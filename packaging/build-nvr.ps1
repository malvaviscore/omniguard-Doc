# Genera los paquetes del nodo NVR de OmniGuard (version = desktop\package.json, sin modificarlo):
#   desktop\release\OmniGuard-NVR-Setup-<ver>.exe          Instalador Windows (NSIS): Node + MediaMTX + WinSW + agente
#   desktop\release\omniguard-nvr-linux-<ver>.tar.gz       Paquete Linux (+ .sha256): deploy-nvr\instalar-nvr-linux.sh
#
#   powershell -ExecutionPolicy Bypass -File packaging\build-nvr.ps1 [-SinLinux] [-SinWindows]
#
# Reutiliza los binarios de packaging\cache (mismos SHA-256 fijados que preparar-servidor.ps1; si faltan, los descarga y verifica).
# Staging propio: packaging\staging-nvr (no toca packaging\staging del servidor). Compatible con Windows PowerShell 5.1. Solo ASCII.
param([switch]$SinLinux, [switch]$SinWindows, [string]$Salida = '')  # -Salida: carpeta de salida alternativa (pruebas)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'

$Packaging = $PSScriptRoot
$Omni      = Split-Path -Parent $Packaging
$Cache     = Join-Path $Packaging 'cache'
$StageRoot = Join-Path $Packaging 'staging-nvr'
$Stage     = Join-Path $StageRoot 'win'
$Recursos  = Join-Path $Packaging 'recursos-nvr'
$Release   = if ($Salida) { $Salida } else { Join-Path $Omni 'desktop\release' }
$Agente    = Join-Path $Omni 'nvr-agent'
$Version   = (Get-Content (Join-Path $Omni 'desktop\package.json') -Raw | ConvertFrom-Json).version

# ---------- Versiones y hashes fijados (los mismos de preparar-servidor.ps1) ----------
$NodeVersion  = 'v22.24.0'
$NodeZipName  = "node-$NodeVersion-win-x64.zip"
$NodeZipHash  = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$NodeExeHash  = 'f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825'
$NodeBase     = "https://nodejs.org/dist/$NodeVersion"
$MtxVersion   = 'v1.22.1'
$MtxZipName   = "mediamtx_${MtxVersion}_windows_amd64.zip"
$MtxZipHash   = '6E089BAB90E6BC95AC1493665935C27C6F0C317DF085785F14ED704C366B80A2'
$MtxBase      = "https://github.com/bluenviron/mediamtx/releases/download/$MtxVersion"
$WinswVersion = 'v2.12.0'
$WinswName    = 'WinSW.NET461.exe'
$WinswHash    = 'B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F'
$WinswUrl     = "https://github.com/winsw/winsw/releases/download/$WinswVersion/$WinswName"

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
    Write-Host "    SHA-256 OK ($etiqueta)"
}

New-Item -ItemType Directory -Force $Cache, $Release | Out-Null
Info "OmniGuard NVR $Version"
if (-not (Test-Path (Join-Path $Agente 'src\index.js'))) { Fallar 'Falta nvr-agent\src\index.js.' }

# ---------- Pruebas del agente (no se empaqueta algo que no pasa sus pruebas) ----------
Info 'Pruebas del agente NVR'
Push-Location $Agente
try {
    & node.exe --test "test/*.test.js"
    if ($LASTEXITCODE -ne 0) { Fallar 'Las pruebas de nvr-agent fallaron.' }
} finally { Pop-Location }

# ==================== Windows ====================
if (-not $SinWindows) {
    $nodeZip = Join-Path $Cache $NodeZipName
    $nodeSums = Join-Path $Cache "SHASUMS256-$NodeVersion.txt"
    Bajar "$NodeBase/$NodeZipName" $nodeZip
    Bajar "$NodeBase/SHASUMS256.txt" $nodeSums
    $oficial = (Get-Content $nodeSums | Where-Object { $_ -match ([regex]::Escape($NodeZipName) + '$') } | Select-Object -First 1)
    if (-not $oficial) { Fallar "No aparece $NodeZipName en SHASUMS256.txt." }
    if ((($oficial.Trim() -split '\s+')[0]).ToUpper() -ne $NodeZipHash.ToUpper()) { Fallar 'SHASUMS256.txt difiere del hash fijado de Node.' }
    Verificar $nodeZip $NodeZipHash $NodeZipName
    $nodeDir = Join-Path $Cache "node-$NodeVersion-win-x64"
    if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
        Remove-Item -Recurse -Force $nodeDir -ErrorAction SilentlyContinue
        Expand-Archive -LiteralPath $nodeZip -DestinationPath $Cache -Force
    }
    $nodeExe = Join-Path $nodeDir 'node.exe'
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $nodeExe).Hash.ToUpper() -ne $NodeExeHash.ToUpper()) { Fallar 'node.exe extraido no coincide con SHASUMS256.' }

    $mtxZip = Join-Path $Cache $MtxZipName
    $mtxSums = Join-Path $Cache "mediamtx-$MtxVersion-checksums.sha256"
    Bajar "$MtxBase/$MtxZipName" $mtxZip
    Bajar "$MtxBase/checksums.sha256" $mtxSums
    $linea = Get-Content $mtxSums | Where-Object { $_ -match [regex]::Escape($MtxZipName) } | Select-Object -First 1
    if (-not $linea) { Fallar "No aparece $MtxZipName en checksums.sha256." }
    if ((($linea.Trim() -split '\s+')[0]).ToUpper() -ne $MtxZipHash.ToUpper()) { Fallar 'checksums.sha256 difiere del hash fijado de MediaMTX.' }
    Verificar $mtxZip $MtxZipHash $MtxZipName

    $winsw = Join-Path $Cache "WinSW.NET461-$WinswVersion.exe"
    Bajar $WinswUrl $winsw
    Verificar $winsw $WinswHash "WinSW $WinswVersion"

    Info 'Staging Windows'
    if (Test-Path $StageRoot) { Remove-Item -Recurse -Force $StageRoot }
    New-Item -ItemType Directory -Force (Join-Path $Stage 'node'), (Join-Path $Stage 'winsw'), (Join-Path $Stage 'mediamtx'), (Join-Path $Stage 'agent') | Out-Null
    Copy-Item -LiteralPath $nodeExe -Destination (Join-Path $Stage 'node\node.exe')
    Copy-Item -LiteralPath (Join-Path $nodeDir 'LICENSE') -Destination (Join-Path $Stage 'node\LICENSE')
    Expand-Archive -LiteralPath $mtxZip -DestinationPath (Join-Path $Stage 'mediamtx') -Force
    if (-not (Test-Path (Join-Path $Stage 'mediamtx\mediamtx.exe'))) { Fallar 'El zip de MediaMTX no contenia mediamtx.exe.' }
    Remove-Item -LiteralPath (Join-Path $Stage 'mediamtx\mediamtx.yml') -Force -ErrorAction SilentlyContinue
    Copy-Item -LiteralPath $winsw -Destination (Join-Path $Stage 'winsw\WinSW.NET461.exe')
    Copy-Item -LiteralPath (Join-Path $Agente 'package.json') -Destination (Join-Path $Stage 'agent')
    Copy-Item -LiteralPath (Join-Path $Agente 'src') -Destination (Join-Path $Stage 'agent\src') -Recurse
    Copy-Item -LiteralPath (Join-Path $Agente 'mediamtx.yml.tpl') -Destination $Stage
    Copy-Item -LiteralPath (Join-Path $Recursos 'omniguard-nvr.ps1') -Destination $Stage
    Copy-Item -LiteralPath (Join-Path $Recursos 'ver-clave.ps1') -Destination $Stage
    Copy-Item -LiteralPath (Join-Path $Omni 'desktop\build\icon.ico') -Destination (Join-Path $Stage 'icono.ico')
    # El agente empaquetado debe arrancar con el node empaquetado
    $v = (& (Join-Path $Stage 'node\node.exe') (Join-Path $Stage 'agent\src\index.js') --version).Trim()
    if ($LASTEXITCODE -ne 0 -or $v -ne $Version) { Write-Host "    AVISO: nvr-agent/package.json dice '$v' y la version del paquete es '$Version'." -ForegroundColor Yellow }

    $makensis = $env:MAKENSIS
    if (-not $makensis) {
        $cand = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache') -Recurse -Filter makensis.exe -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\(Bin|linux|mac)\\' } | Select-Object -First 1
        if ($cand) { $makensis = $cand.FullName }
    }
    if (-not $makensis -or -not (Test-Path $makensis)) { Fallar 'No se encontro makensis.exe (defina la variable MAKENSIS o genere antes el instalador de escritorio para que electron-builder lo descargue).' }
    $out = Join-Path $Release "OmniGuard-NVR-Setup-$Version.exe"
    Remove-Item -LiteralPath $out -Force -ErrorAction SilentlyContinue
    Info "makensis -> $out"
    & $makensis /V2 "/DVERSION=$Version" "/DSTAGE=$Stage" "/DOUTFILE=$out" "/DICONO=$(Join-Path $Omni 'desktop\build\icon.ico')" (Join-Path $Recursos 'instalador-nvr.nsi')
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $out)) { Fallar 'makensis fallo.' }
    $h = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
    "$h  $(Split-Path $out -Leaf)" | Set-Content "$out.sha256" -Encoding ascii
    Write-Host ("    {0} ({1:N1} MB)" -f $out, ((Get-Item $out).Length / 1MB)) -ForegroundColor Green
}

# ==================== Linux ====================
if (-not $SinLinux) {
    Info 'Paquete Linux'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Packaging 'armar-tar-nvr-linux.ps1') -Salida $Release
    if ($LASTEXITCODE -ne 0) { Fallar 'armar-tar-nvr-linux.ps1 fallo.' }
}
Info 'Listo. Archivos en desktop\release.'
exit 0
