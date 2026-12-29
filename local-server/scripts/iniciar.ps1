# Inicia OmniGuard local (server\ + client\dist) y MediaMTX en Windows.
# Compatible con Windows PowerShell 5.1.
param(
    [int]$Port = 3000,
    [int]$MqttPort = 1883,
    [int]$MqttWsPort = 8883,
    [int]$ApiPort = 9997,
    [int]$RtspPort = 8554,
    [int]$WebrtcPort = 8889,
    [int]$IcePort = 8189,
    [string]$DataDir = '',
    [string]$LanIp = '',
    [switch]$SinMediamtx
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root      = Split-Path -Parent $PSScriptRoot
$OmniRoot  = Split-Path -Parent $Root
$ServerDir = Join-Path $OmniRoot 'server'
$ClientIdx = Join-Path $OmniRoot 'client\dist\index.html'
if (-not $DataDir) { $DataDir = Join-Path $Root 'data' }
$MtxExe    = Join-Path $Root 'bin\mediamtx\mediamtx.exe'

function Fallar($msg) {
    Write-Host ''
    Write-Host "ERROR: $msg" -ForegroundColor Red
    exit 1
}

# ---------- 1. Node 22 ----------
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Fallar "No se encontro Node.js. Instala Node 22 LTS desde https://nodejs.org (o con: winget install OpenJS.NodeJS.LTS --version 22.14.0) y volve a intentar."
}
$nodeVer = (& $nodeCmd.Source -v).Trim()
if ($nodeVer -notmatch '^v(\d+)\.') { Fallar "No pude interpretar la version de Node: $nodeVer" }
if ([int]$Matches[1] -ne 22) {
    Fallar "Se necesita Node 22 y tenes $nodeVer. Instala Node 22 LTS desde https://nodejs.org (o: winget install OpenJS.NodeJS --version 22.14.0)."
}
Write-Host "Node $nodeVer OK"

# ---------- 2. Dependencias del server ----------
if (-not (Test-Path (Join-Path $ServerDir 'package.json'))) { Fallar "No encuentro $ServerDir\package.json." }
if (-not (Test-Path (Join-Path $ServerDir 'node_modules\better-sqlite3'))) {
    $npm = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $npm) { Fallar 'Faltan las dependencias del server y no encuentro npm.' }
    Write-Host 'Faltan las dependencias del server: instalando (puede tardar unos minutos)...' -ForegroundColor Yellow
    Push-Location $ServerDir
    try {
        if (Test-Path (Join-Path $ServerDir 'package-lock.json')) { & $npm.Source ci --omit=dev } else { & $npm.Source install --omit=dev }
        if ($LASTEXITCODE -ne 0) { Fallar 'npm no pudo instalar las dependencias del server.' }
    } finally { Pop-Location }
}

# ---------- 3. Cliente compilado ----------
if (-not (Test-Path $ClientIdx)) {
    Write-Host 'AVISO: no existe client\dist\index.html. La API funciona igual, pero no habra interfaz web.' -ForegroundColor Yellow
    Write-Host '       Para compilarla: cd client; npm ci; npm run build' -ForegroundColor Yellow
}

# ---------- 4. Carpetas y secreto ----------
$LogsDir = Join-Path $DataDir 'logs'
$RunDir  = Join-Path $DataDir 'run'
foreach ($d in @($DataDir, $LogsDir, $RunDir)) { New-Item -ItemType Directory -Force $d | Out-Null }
$DataDir = (Resolve-Path $DataDir).Path
$LogsDir = Join-Path $DataDir 'logs'
$RunDir  = Join-Path $DataDir 'run'

$SecretFile = Join-Path $DataDir '.secret'
if (-not (Test-Path $SecretFile)) {
    $bytes = New-Object byte[] 48
    $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $hex = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
    [IO.File]::WriteAllText($SecretFile, $hex)
    Write-Host 'Secreto de sesion generado.'
}
$Secret = ([IO.File]::ReadAllText($SecretFile)).Trim()
$DbFile = Join-Path $DataDir 'omnicontrol.db'

# ---------- 5. Instancia ya corriendo ----------
foreach ($f in @('server.pid', 'mediamtx.pid')) {
    $p = Join-Path $RunDir $f
    if (Test-Path $p) {
        $pidv = 0
        if ([int]::TryParse((Get-Content $p -Raw).Trim(), [ref]$pidv) -and (Get-Process -Id $pidv -ErrorAction SilentlyContinue)) {
            Fallar "Ya hay una instancia corriendo (PID $pidv, archivo $f). Usa detener-servidor-local.cmd antes de iniciar de nuevo."
        }
        Remove-Item $p -Force
    }
}

# ---------- 6. Puertos libres ----------
$tcpPorts = [ordered]@{ 'Port (web)' = $Port; 'MqttPort' = $MqttPort; 'MqttWsPort' = $MqttWsPort }
if (-not $SinMediamtx) {
    $tcpPorts['ApiPort (MediaMTX)'] = $ApiPort
    $tcpPorts['RtspPort'] = $RtspPort
    $tcpPorts['WebrtcPort'] = $WebrtcPort
    $tcpPorts['IcePort (TCP)'] = $IcePort
}
$ocupados = @()
foreach ($k in $tcpPorts.Keys) {
    $n = $tcpPorts[$k]
    $c = Get-NetTCPConnection -State Listen -LocalPort $n -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) {
        $pr = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
        $nom = if ($pr) { "$($pr.ProcessName) (PID $($c.OwningProcess))" } else { "PID $($c.OwningProcess)" }
        $ocupados += "TCP $n [$k] ocupado por $nom"
    }
}
if (-not $SinMediamtx) {
    $u = Get-NetUDPEndpoint -LocalPort $IcePort -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($u) {
        $pr = Get-Process -Id $u.OwningProcess -ErrorAction SilentlyContinue
        $nom = if ($pr) { "$($pr.ProcessName) (PID $($u.OwningProcess))" } else { "PID $($u.OwningProcess)" }
        $ocupados += "UDP $IcePort [IcePort] ocupado por $nom"
    }
}
if ($ocupados.Count -gt 0) {
    Fallar ("Hay puertos ocupados:`n  - " + ($ocupados -join "`n  - ") + "`nCerra ese programa o elegi otros puertos (por ejemplo: -Port 3100).")
}

# ---------- 7. IP LAN ----------
if (-not $LanIp) {
    try {
        $rutas = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction Stop |
            Sort-Object { $_.RouteMetric + $_.InterfaceMetric }
        foreach ($r in $rutas) {
            $ip = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $r.InterfaceIndex -ErrorAction SilentlyContinue |
                Where-Object { $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -ne '127.0.0.1' } | Select-Object -First 1
            if ($ip) { $LanIp = $ip.IPAddress; break }
        }
    } catch { }
    if (-not $LanIp) {
        $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -ne '127.0.0.1' } | Select-Object -First 1
        if ($ip) { $LanIp = $ip.IPAddress }
    }
}
if (-not $LanIp) {
    $LanIp = '127.0.0.1'
    Write-Host 'AVISO: no detecte IP de red local; se usa solo 127.0.0.1.' -ForegroundColor Yellow
}
Write-Host "IP LAN: $LanIp"

$iniciados = @()
function Detener-Todo {
    foreach ($pp in $script:iniciados) {
        try { Stop-Process -Id $pp -Force -ErrorAction SilentlyContinue } catch { }
    }
    Remove-Item (Join-Path $RunDir '*.pid') -Force -ErrorAction SilentlyContinue
}

# ---------- 8. MediaMTX ----------
$mtxProc = $null
$mtxErrLog = Join-Path $LogsDir 'mediamtx.err.log'
if (-not $SinMediamtx) {
    if (-not (Test-Path $MtxExe)) {
        Write-Host 'No esta MediaMTX: descargando...' -ForegroundColor Yellow
        & (Join-Path $PSScriptRoot 'descargar-mediamtx.ps1')
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path $MtxExe)) { Fallar 'No se pudo obtener MediaMTX.' }
    }
    $hosts = @($LanIp)
    if ($LanIp -ne '127.0.0.1') { $hosts += '127.0.0.1' }
    $hostsTxt = ($hosts | ForEach-Object { '"' + $_ + '"' }) -join ', '
    $yml = Get-Content (Join-Path $Root 'mediamtx-local.yml') -Raw
    $yml = $yml.Replace('__HTTP_PORT__', "$Port").Replace('__API_PORT__', "$ApiPort").Replace('__RTSP_PORT__', "$RtspPort").
        Replace('__WEBRTC_PORT__', "$WebrtcPort").Replace('__ICE_PORT__', "$IcePort").Replace('__LAN_HOSTS__', $hostsTxt)
    $ymlOut = Join-Path $DataDir 'mediamtx-local.generated.yml'
    [IO.File]::WriteAllText($ymlOut, $yml, (New-Object System.Text.UTF8Encoding($false)))

    $mtxProc = Start-Process -FilePath $MtxExe -ArgumentList ('"' + $ymlOut + '"') -WorkingDirectory (Split-Path $MtxExe) `
        -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $LogsDir 'mediamtx.log') -RedirectStandardError $mtxErrLog
    $iniciados += $mtxProc.Id
    Set-Content -Path (Join-Path $RunDir 'mediamtx.pid') -Value $mtxProc.Id
    Write-Host "MediaMTX iniciado (PID $($mtxProc.Id))"
}

# ---------- 9. OmniGuard ----------
$srvErrLog = Join-Path $LogsDir 'server.err.log'
$srvProc = $null
$vars = 'PORT','MQTT_PORT','MQTT_WS_PORT','DB_FILE','SESSION_SECRET','MEDIAMTX_API','MEDIAMTX_PUBLIC_URL'
try {
    $env:PORT = "$Port"
    $env:MQTT_PORT = "$MqttPort"
    $env:MQTT_WS_PORT = "$MqttWsPort"
    $env:DB_FILE = $DbFile
    $env:SESSION_SECRET = $Secret
    $env:MEDIAMTX_API = "http://127.0.0.1:$ApiPort"
    if ($WebrtcPort -ne 8889) {
        $env:MEDIAMTX_PUBLIC_URL = "http://${LanIp}:$WebrtcPort"
        Write-Host "AVISO: WebrtcPort != 8889; el video se pedira a http://${LanIp}:$WebrtcPort" -ForegroundColor Yellow
    }
    $srvProc = Start-Process -FilePath $nodeCmd.Source -ArgumentList 'src\index.js' -WorkingDirectory $ServerDir `
        -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $LogsDir 'server.log') -RedirectStandardError $srvErrLog
} finally {
    foreach ($v in $vars) { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
}
$iniciados += $srvProc.Id
Set-Content -Path (Join-Path $RunDir 'server.pid') -Value $srvProc.Id
Write-Host "OmniGuard iniciado (PID $($srvProc.Id))"

# ---------- 10. Espera ----------
function Probar-Http($url) {
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 3 | Out-Null
        return $true
    } catch {
        if ($_.Exception.Response) { return $true }   # respondio con algun codigo HTTP
        return $false
    }
}
$limite = (Get-Date).AddSeconds(30)
$webOk = $false; $apiOk = $SinMediamtx.IsPresent
while ((Get-Date) -lt $limite) {
    if ($srvProc.HasExited -or ($mtxProc -and $mtxProc.HasExited)) {
        $cual = if ($srvProc.HasExited) { 'OmniGuard' } else { 'MediaMTX' }
        $lg = if ($srvProc.HasExited) { $srvErrLog } else { $mtxErrLog }
        Write-Host "El proceso de $cual termino inesperadamente. Ultimas lineas de ${lg}:" -ForegroundColor Red
        if (Test-Path $lg) { Get-Content $lg -Tail 30 }
        Detener-Todo
        Fallar "No se pudo iniciar $cual."
    }
    if (-not $webOk) { $webOk = Probar-Http "http://127.0.0.1:$Port/" }
    if (-not $apiOk) { $apiOk = Probar-Http "http://127.0.0.1:$ApiPort/v3/paths/list" }
    if ($webOk -and $apiOk) { break }
    Start-Sleep -Milliseconds 700
}
if (-not ($webOk -and $apiOk)) {
    Write-Host 'Tiempo agotado (30 s). Ultimas lineas del log de errores:' -ForegroundColor Red
    foreach ($lg in @($srvErrLog, $mtxErrLog)) { if (Test-Path $lg) { Write-Host "--- $lg"; Get-Content $lg -Tail 30 } }
    Detener-Todo
    Fallar 'El servidor no respondio a tiempo y se detuvo todo.'
}

# ---------- 11. Resumen ----------
Write-Host ''
Write-Host 'OmniGuard local esta corriendo.' -ForegroundColor Green
Write-Host "  Web:            http://localhost:$Port   |   http://${LanIp}:$Port"
Write-Host "  App escritorio: URL del servidor = http://localhost:$Port"
Write-Host "  MQTT:           ${LanIp}:$MqttPort  (WebSocket: $MqttWsPort)"
if (-not $SinMediamtx) {
    Write-Host "  Video WebRTC:   puerto $WebrtcPort  |  ICE: $IcePort (TCP y UDP)  |  API MediaMTX: 127.0.0.1:$ApiPort"
} else {
    Write-Host '  Video:          desactivado (-SinMediamtx)'
}
Write-Host '  Primer ingreso: usuario admin, sin contrasena (la app te obliga a cambiarla).'
Write-Host "  Datos:          $DataDir"
Write-Host "  Logs:           $LogsDir"
$extra = ''
if ($DataDir -ne (Join-Path $Root 'data')) { $extra = ' -DataDir "' + $DataDir + '"' }
Write-Host ('  Detener:        detener-servidor-local.cmd' + $extra)
