# Prepara el servidor empaquetado de OmniGuard en packaging\staging\server (lo consume electron-builder
# como extraResources). Reproducible: descarga a packaging\cache y verifica SHA-256 de cada binario.
#
#   powershell -ExecutionPolicy Bypass -File packaging\preparar-servidor.ps1 [-SinCliente] [-Limpiar]
#
#   -SinCliente  No recompila client\dist (usa el que exista).
#   -Limpiar     Borra packaging\staging antes de empezar (siempre se regenera igualmente).
#
# Contenido resultante (packaging\staging\server):
#   node\node.exe                 Node.js 22 LTS win-x64 (nodejs.org, SHASUMS256.txt verificado)
#   app\server\{src,node_modules} Servidor + dependencias de produccion (npm ci --omit=dev con ese node)
#   app\client\dist               Web compilada
#   mediamtx\                     MediaMTX v1.22.1 windows amd64 (checksums.sha256 verificado)
#   winsw\WinSW.NET461.exe        WinSW v2.12.0 (la release no publica checksum: SHA-256 fijado abajo)
#   ffmpeg\ffmpeg.exe             FFmpeg 9.1 essentials (GPL v3; con LICENSE y README.txt, SHA-256 fijados abajo)
#   omnicontrol-servidor.ps1, mediamtx.yml.tpl   Gestion de servicios usada por el instalador
# Compatible con Windows PowerShell 5.1. Solo ASCII.
param([switch]$SinCliente, [switch]$Limpiar)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'

# ---------- Versiones y hashes fijados ----------
$NodeVersion  = 'v22.24.0'
$NodeZipName  = "node-$NodeVersion-win-x64.zip"
$NodeZipHash  = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$NodeExeHash  = 'f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825'   # win-x64/node.exe en SHASUMS256.txt
$NodeBase     = "https://nodejs.org/dist/$NodeVersion"

$MtxVersion   = 'v1.22.1'
$MtxZipName   = "mediamtx_${MtxVersion}_windows_amd64.zip"
$MtxZipHash   = '6E089BAB90E6BC95AC1493665935C27C6F0C317DF085785F14ED704C366B80A2'
$MtxBase      = "https://github.com/bluenviron/mediamtx/releases/download/$MtxVersion"

$WinswVersion = 'v2.12.0'
$WinswName    = 'WinSW.NET461.exe'
$WinswHash    = 'B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F'   # fijado (la release no publica checksum)
$WinswUrl     = "https://github.com/winsw/winsw/releases/download/$WinswVersion/$WinswName"

$FfmpegVersion = '9.1'
$FfmpegName    = "ffmpeg-$FfmpegVersion-essentials_build"
$FfmpegZipName = "$FfmpegName.zip"
$FfmpegZipHash = 'B9BBBB3ACECE000CBEEC994F856649354E52C773807841E78908374B24D658FD'
$FfmpegExeHash = 'ED8F66CB877087A96F5BBB40A2944F0E764F2AD8870D5CB647360D912E62BC07'
$FfmpegUrl     = "https://github.com/GyanD/codexffmpeg/releases/download/$FfmpegVersion/$FfmpegZipName"

# ---------- Rutas ----------
$Packaging = $PSScriptRoot
$Omni      = Split-Path -Parent $Packaging
$Cache     = Join-Path $Packaging 'cache'
$StageRoot = Join-Path $Packaging 'staging'
$Stage     = Join-Path $StageRoot 'server'
$Recursos  = Join-Path $Packaging 'recursos'

function Info($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Fallar($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }

function Bajar($url, $dest) {
    if (Test-Path -LiteralPath $dest) { return }
    Write-Host "    descargando $url"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $dest
}
function Verificar($archivo, $esperado, $etiqueta) {
    $real = (Get-FileHash -Algorithm SHA256 -LiteralPath $archivo).Hash.ToUpper()
    if ($real -ne $esperado.ToUpper()) {
        Remove-Item -LiteralPath $archivo -Force -ErrorAction SilentlyContinue
        Fallar "SHA-256 no coincide para $etiqueta. Obtenido: $real | esperado: $esperado. Se descarto el archivo."
    }
    Write-Host "    SHA-256 OK ($etiqueta): $real"
}

# ---------- 0. Licencias: el instalador lleva la clave publica definitiva ----------
$clavesJson = Join-Path $Omni 'server\src\license-keys.json'
try { $leidas = Get-Content -LiteralPath $clavesJson -Raw | ConvertFrom-Json } catch { Fallar "No se puede leer server\src\license-keys.json: $($_.Exception.Message)" }
$claves = @($leidas | Where-Object { $_ })
if ($claves.Count -eq 0) { Fallar 'server\src\license-keys.json esta vacio: falta la clave publica de licencias (.pub de OmniGuard Licencias). Sin ella ninguna licencia se podria cargar.' }
foreach ($k in $claves) {
    if (-not $k.keyId -or -not $k.x -or -not $k.y) { Fallar 'server\src\license-keys.json tiene una clave incompleta (keyId, x, y).' }
    if ([string]$k.name -match 'prueba|test') { Fallar "server\src\license-keys.json tiene una clave de prueba ($($k.name)): no se puede distribuir." }
}

New-Item -ItemType Directory -Force $Cache | Out-Null

# ---------- 1. Node.js ----------
Info "Node.js $NodeVersion"
$nodeZip = Join-Path $Cache $NodeZipName
$nodeSums = Join-Path $Cache "SHASUMS256-$NodeVersion.txt"
Bajar "$NodeBase/$NodeZipName" $nodeZip
Bajar "$NodeBase/SHASUMS256.txt" $nodeSums
$oficial = (Get-Content $nodeSums | Where-Object { $_ -match ([regex]::Escape($NodeZipName) + '$') } | Select-Object -First 1)
if (-not $oficial) { Fallar "No aparece $NodeZipName en SHASUMS256.txt." }
$oficialHash = ($oficial.Trim() -split '\s+')[0]
if ($oficialHash.ToUpper() -ne $NodeZipHash.ToUpper()) { Fallar "SHASUMS256.txt ($oficialHash) difiere del hash fijado ($NodeZipHash)." }
Verificar $nodeZip $NodeZipHash $NodeZipName
$nodeDir = Join-Path $Cache "node-$NodeVersion-win-x64"
if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
    Remove-Item -Recurse -Force $nodeDir -ErrorAction SilentlyContinue
    Expand-Archive -LiteralPath $nodeZip -DestinationPath $Cache -Force
}
$nodeExe = Join-Path $nodeDir 'node.exe'
$realExe = (Get-FileHash -Algorithm SHA256 -LiteralPath $nodeExe).Hash.ToUpper()
if ($realExe -ne $NodeExeHash.ToUpper()) { Fallar "node.exe extraido no coincide con SHASUMS256 (win-x64/node.exe): $realExe" }
Write-Host "    node.exe SHA-256 OK: $realExe"
$ver = (& $nodeExe -v).Trim()
if ($ver -ne $NodeVersion) { Fallar "node.exe reporta $ver, se esperaba $NodeVersion." }

# ---------- 2. MediaMTX ----------
Info "MediaMTX $MtxVersion"
$mtxZip = Join-Path $Cache $MtxZipName
$mtxSums = Join-Path $Cache "mediamtx-$MtxVersion-checksums.sha256"
Bajar "$MtxBase/$MtxZipName" $mtxZip
Bajar "$MtxBase/checksums.sha256" $mtxSums
$linea = Get-Content $mtxSums | Where-Object { $_ -match [regex]::Escape($MtxZipName) } | Select-Object -First 1
if (-not $linea) { Fallar "No aparece $MtxZipName en checksums.sha256." }
$mtxOficial = ($linea.Trim() -split '\s+')[0]
if ($mtxOficial.ToUpper() -ne $MtxZipHash.ToUpper()) { Fallar "checksums.sha256 ($mtxOficial) difiere del hash fijado ($MtxZipHash)." }
Verificar $mtxZip $MtxZipHash $MtxZipName

# ---------- 3. WinSW ----------
Info "WinSW $WinswVersion"
$winsw = Join-Path $Cache "WinSW.NET461-$WinswVersion.exe"
Bajar $WinswUrl $winsw
Verificar $winsw $WinswHash "WinSW $WinswVersion"

# ---------- 3b. FFmpeg (conversion de H.265 para los equipos que no lo admiten) ----------
Info "FFmpeg $FfmpegVersion"
$ffmpegZip = Join-Path $Cache $FfmpegZipName
Bajar $FfmpegUrl $ffmpegZip
Verificar $ffmpegZip $FfmpegZipHash $FfmpegZipName

# ---------- 4. Staging ----------
Info 'Preparando staging'
if (Test-Path $StageRoot) {
    # Si quedo una junction de datos (instalacion de prueba), no seguirla al borrar
    $j = Join-Path $Stage 'app\server\data'
    if (Test-Path -LiteralPath $j) { $it = Get-Item -LiteralPath $j -Force; if ($it.Attributes -band [IO.FileAttributes]::ReparsePoint) { & cmd.exe /c rmdir "`"$j`"" | Out-Null } }
    Remove-Item -Recurse -Force $StageRoot
}
New-Item -ItemType Directory -Force (Join-Path $Stage 'node'), (Join-Path $Stage 'winsw'), (Join-Path $Stage 'mediamtx'), (Join-Path $Stage 'app\server'), (Join-Path $Stage 'app\client') | Out-Null

Copy-Item -LiteralPath $nodeExe -Destination (Join-Path $Stage 'node\node.exe')
Copy-Item -LiteralPath (Join-Path $nodeDir 'LICENSE') -Destination (Join-Path $Stage 'node\LICENSE')
Expand-Archive -LiteralPath $mtxZip -DestinationPath (Join-Path $Stage 'mediamtx') -Force
if (-not (Test-Path (Join-Path $Stage 'mediamtx\mediamtx.exe'))) { Fallar 'El zip de MediaMTX no contenia mediamtx.exe.' }
# El mediamtx.yml de la distribucion no se usa (el servicio usa el generado en ProgramData)
Remove-Item -LiteralPath (Join-Path $Stage 'mediamtx\mediamtx.yml') -Force -ErrorAction SilentlyContinue
Copy-Item -LiteralPath $winsw -Destination (Join-Path $Stage 'winsw\WinSW.NET461.exe')
Copy-Item -LiteralPath (Join-Path $Recursos 'omnicontrol-servidor.ps1') -Destination $Stage
Copy-Item -LiteralPath (Join-Path $Recursos 'mediamtx.yml.tpl') -Destination $Stage

# Del zip de FFmpeg solo se extraen el ejecutable, la licencia y el README (enlace al codigo fuente)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$ffmpegDst = Join-Path $Stage 'ffmpeg'
New-Item -ItemType Directory -Force $ffmpegDst | Out-Null
$zip = [IO.Compression.ZipFile]::OpenRead($ffmpegZip)
try {
    foreach ($par in @(@('bin/ffmpeg.exe', 'ffmpeg.exe'), @('LICENSE', 'LICENSE'), @('README.txt', 'README.txt'))) {
        $entrada = $zip.GetEntry("$FfmpegName/$($par[0])")
        if (-not $entrada) { Fallar "El zip de FFmpeg no contiene $($par[0])." }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entrada, (Join-Path $ffmpegDst $par[1]), $true)
    }
} finally { $zip.Dispose() }
$realFfmpeg = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $ffmpegDst 'ffmpeg.exe')).Hash.ToUpper()
if ($realFfmpeg -ne $FfmpegExeHash) { Fallar "ffmpeg.exe extraido no coincide con el hash fijado: $realFfmpeg" }
Write-Host "    ffmpeg.exe SHA-256 OK: $realFfmpeg"

# ---------- 5. Servidor + dependencias de produccion ----------
Info 'Servidor: src + npm ci --omit=dev --ignore-scripts (con el node empaquetado)'
# --ignore-scripts: better-sqlite3 13 trae el binario precompilado en prebuilds\ (win32-x64.node); sin la opcion npm intenta node-gyp rebuild.
$srvSrc = Join-Path $Omni 'server'
$srvDst = Join-Path $Stage 'app\server'
foreach ($f in @('package.json', 'package-lock.json')) {
    if (-not (Test-Path (Join-Path $srvSrc $f))) { Fallar "Falta server\$f." }
    Copy-Item -LiteralPath (Join-Path $srvSrc $f) -Destination $srvDst
}
Copy-Item -LiteralPath (Join-Path $srvSrc 'src') -Destination (Join-Path $srvDst 'src') -Recurse

# Paleta (OMNIGUARD_PALETTE=red|blue, por defecto red; default de los PDF) y version de la build en server\brand.json. La
# version (de desktop\package.json) hace que el servidor copie la base antes de cada actualizacion.
# y, al heredar la variable, la compilacion del client (seccion 6) la fija en la web.
$Paleta = if ($env:OMNIGUARD_PALETTE -eq 'blue') { 'blue' } else { 'red' }
Info "Paleta de la build: $Paleta"
$Version = (Get-Content (Join-Path $Omni 'desktop\package.json') -Raw | ConvertFrom-Json).version
[IO.File]::WriteAllText((Join-Path $srvDst 'brand.json'), ('{"palette":"' + $Paleta + '","version":"' + $Version + '"}' + "`r`n"), (New-Object Text.UTF8Encoding($false)))

$npmCli = Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js'
$pathAntes = $env:PATH
$env:PATH = "$nodeDir;$pathAntes"                       # que los scripts de npm (prebuild-install) usen este node
$env:npm_config_cache = Join-Path $Cache 'npm-cache'
$env:npm_config_update_notifier = 'false'
Push-Location $srvDst
try {
    & $nodeExe $npmCli ci --omit=dev --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { Fallar 'npm ci fallo.' }
} finally { Pop-Location; $env:PATH = $pathAntes }

# Verifica que better-sqlite3 cargue con el node empaquetado
Info 'Verificando better-sqlite3 con node.exe empaquetado'
$pruebaJs = "import Database from 'better-sqlite3'; const d = new Database(':memory:'); d.exec('create table t(x)'); d.prepare('insert into t values (?)').run(1); const v = d.prepare('select sqlite_version() v, count(*) n from t').get(); console.log('better-sqlite3 OK, sqlite ' + v.v + ', filas ' + v.n + ', node ' + process.version + ' abi ' + process.versions.modules);"
Push-Location $srvDst
try {
    $salida = & (Join-Path $Stage 'node\node.exe') --input-type=module -e $pruebaJs
    if ($LASTEXITCODE -ne 0) { Fallar 'better-sqlite3 no carga con el node empaquetado.' }
    Write-Host "    $salida"
} finally { Pop-Location }

# Poda de lo que no hace falta en runtime (fuente de SQLite, binarios de otras plataformas)
$bs = Join-Path $srvDst 'node_modules\better-sqlite3'
foreach ($p in @('deps', 'src')) { Remove-Item -Recurse -Force (Join-Path $bs $p) -ErrorAction SilentlyContinue }
Get-ChildItem (Join-Path $bs 'prebuilds') -Filter *.node -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'win32-x64.node' } | Remove-Item -Force
Push-Location $srvDst
try {
    $salida = & (Join-Path $Stage 'node\node.exe') --input-type=module -e $pruebaJs
    if ($LASTEXITCODE -ne 0) { Fallar 'better-sqlite3 dejo de cargar tras la poda.' }
} finally { Pop-Location }

# Dependencias nuevas (certificados y QR): deben estar en el paquete
Push-Location $srvDst
try {
    & (Join-Path $Stage 'node\node.exe') --input-type=module -e "await import('node-forge'); await import('qrcode-generator'); console.log('node-forge y qrcode-generator OK');"
    if ($LASTEXITCODE -ne 0) { Fallar 'Faltan node-forge o qrcode-generator en el servidor empaquetado.' }
} finally { Pop-Location }

# ---------- 6. Cliente web ----------
$clientDir = Join-Path $Omni 'client'
if (-not $SinCliente) {
    Info 'Compilando client (npm run build)'
    Push-Location $clientDir
    try {
        if (-not (Test-Path (Join-Path $clientDir 'node_modules'))) {
            & $nodeExe $npmCli ci --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { Fallar 'npm ci del client fallo.' }
        }
        # Vite escribe avisos (tamano de chunks, directivas) en stderr: con 'Stop' PowerShell 5.1 los
        # trataria como error fatal. Se decide solo por el codigo de salida.
        $eapPrevio = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        try { & $nodeExe $npmCli run build 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $eapPrevio }
        if ($LASTEXITCODE -ne 0) { Fallar 'La compilacion del client fallo.' }
    } finally { Pop-Location }
}
$dist = Join-Path $clientDir 'dist'
if (-not (Test-Path (Join-Path $dist 'index.html'))) { Fallar 'No existe client\dist\index.html (quite -SinCliente o compile el client).' }
Copy-Item -LiteralPath $dist -Destination (Join-Path $Stage 'app\client\dist') -Recurse

# ---------- 6b. Telefonia: plantillas e instaladores de Asterisk ----------
$astSrc = Join-Path $Omni 'tools\asterisk'
if (Test-Path $astSrc) {
    New-Item -ItemType Directory -Force (Join-Path $Stage 'tools') | Out-Null
    Copy-Item -LiteralPath $astSrc -Destination (Join-Path $Stage 'tools\asterisk') -Recurse
}

# ---------- 6c. La mini aplicacion de licencias y la clave privada nunca se distribuyen ----------
$prohibidos = @(Get-ChildItem -LiteralPath $Stage -Recurse -Force | Where-Object {
    $_.Name -like '*.ogkey' -or $_.Name -like '*.pub' -or $_.Name -like 'OmniGuard-Licencias*.exe' -or ($_.PSIsContainer -and $_.Name -eq 'licencias')
})
if ($prohibidos.Count -gt 0) { Fallar ("El paquete incluye archivos de licencias que no deben distribuirse: " + (($prohibidos | ForEach-Object { $_.FullName }) -join ', ')) }

# ---------- 7. Resumen ----------
$sw = [Diagnostics.Stopwatch]::StartNew()
$bytes = (Get-ChildItem -LiteralPath $Stage -Recurse -File | Measure-Object Length -Sum).Sum
$versionesTxt = @(
    "Node.js $NodeVersion win-x64  zip SHA-256 $NodeZipHash  node.exe SHA-256 $NodeExeHash",
    "MediaMTX $MtxVersion windows_amd64  zip SHA-256 $MtxZipHash",
    "WinSW $WinswVersion $WinswName  SHA-256 $WinswHash (fijado; la release no publica checksum)",
    "FFmpeg $FfmpegVersion essentials (GPL v3)  zip SHA-256 $FfmpegZipHash  ffmpeg.exe SHA-256 $FfmpegExeHash"
) -join "`r`n"
[IO.File]::WriteAllText((Join-Path $Stage 'VERSIONES.txt'), $versionesTxt + "`r`n", (New-Object Text.UTF8Encoding($false)))
Write-Host ''
Write-Host ("Servidor empaquetado listo en {0} ({1:N1} MB)" -f $Stage, ($bytes / 1MB)) -ForegroundColor Green
exit 0
