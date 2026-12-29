# Genera los instaladores de OmniGuard con paleta FIJA (rojo y/o azul). Misma app (appId, servicios, datos): se
# reemplazan entre si; el selector Rojo/Azul no existe en la build.
#
#   powershell -ExecutionPolicy Bypass -File packaging\build-paletas.ps1 [-Paleta red|blue|ambas] [-SinLinux] [-SinNvr]
#
# Por paleta: OMNIGUARD_PALETTE=<paleta> -> packaging\preparar-servidor.ps1 (compila client, escribe server\brand.json)
#   -> npm run dist en desktop (compila el renderer y corre electron-builder) -> tar Linux renombrado.
# Salida en desktop\release:
#   OmniGuard-Setup-<ver>-Rojo.exe | OmniGuard-Setup-<ver>-Azul.exe
#   omnicontrol-linux-<ver>-rojo.tar.gz | omnicontrol-linux-<ver>-azul.tar.gz  (+ .sha256)
#   OmniGuard-NVR-Setup-<ver>.exe | omniguard-nvr-linux-<ver>.tar.gz  (nodo NVR; -SinNvr lo omite)
# Cada paleta tarda varios minutos. Compatible con Windows PowerShell 5.1. Solo ASCII.
param(
    [ValidateSet('red', 'blue', 'ambas')][string]$Paleta = 'ambas',
    [switch]$SinLinux,
    [switch]$SinNvr
)
$ErrorActionPreference = 'Stop'
$Packaging = $PSScriptRoot
$Root = Split-Path -Parent $Packaging
$Desktop = Join-Path $Root 'desktop'
$Release = Join-Path $Desktop 'release'
$Version = (Get-Content (Join-Path $Desktop 'package.json') -Raw | ConvertFrom-Json).version

function Info($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Fallar($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }

function Build-Paleta([string]$p) {
    $sufijo = if ($p -eq 'blue') { 'Azul' } else { 'Rojo' }
    Info "=== Paleta $p ($sufijo), version $Version ==="
    $env:OMNIGUARD_PALETTE = $p
    try {
        # 1. Servidor empaquetado (+ client compilado con la paleta + server\brand.json)
        Info 'preparar-servidor.ps1'
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Packaging 'preparar-servidor.ps1')
        if ($LASTEXITCODE -ne 0) { Fallar "preparar-servidor.ps1 fallo (paleta $p)." }

        # 2. Renderer de escritorio + instalador. La roja usa los valores de desktop\package.json;
        #    la azul sobreescribe iconos y nombre del instalador por linea de comandos (sin editar package.json).
        Info 'npm run dist (desktop)'
        $extra = @()
        if ($p -eq 'blue') {
            $extra = @(
                '-c.win.icon=build/icons-blue/icon.ico',
                '-c.nsis.installerIcon=build/icons-blue/icon.ico',
                '-c.nsis.uninstallerIcon=build/icons-blue/icon.ico',
                '-c.nsis.installerHeaderIcon=build/icons-blue/icon.ico',
                '-c.nsis.artifactName=OmniGuard-Setup-${version}-Azul.${ext}'
            )
        }
        Push-Location $Desktop
        try {
            $eapPrevio = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
            try { & npm.cmd run dist -- @extra 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $eapPrevio }
            if ($LASTEXITCODE -ne 0) { Fallar "npm run dist fallo (paleta $p)." }
        } finally { Pop-Location }
        $exe = Join-Path $Release "OmniGuard-Setup-$Version-$sufijo.exe"
        if (-not (Test-Path $exe)) { Fallar "No se genero $exe." }
        Write-Host ("    {0} ({1:N1} MB)" -f $exe, ((Get-Item $exe).Length / 1MB)) -ForegroundColor Green

        # 3. Tar Linux (reutiliza client\dist recien compilado con la paleta)
        if (-not $SinLinux) {
            Info 'armar-tar-linux.ps1 -SinCompilar'
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Packaging 'armar-tar-linux.ps1') -SinCompilar
            if ($LASTEXITCODE -ne 0) { Fallar "armar-tar-linux.ps1 fallo (paleta $p)." }
            $orig = Join-Path $Release "omnicontrol-linux-$Version.tar.gz"
            $dest = Join-Path $Release ("omnicontrol-linux-$Version-" + $sufijo.ToLower() + '.tar.gz')
            Move-Item -LiteralPath $orig -Destination $dest -Force
            Remove-Item -LiteralPath "$orig.sha256" -Force -ErrorAction SilentlyContinue
            $h = (Get-FileHash $dest -Algorithm SHA256).Hash.ToLower()
            "$h  $(Split-Path $dest -Leaf)" | Set-Content "$dest.sha256" -Encoding ascii
            Write-Host ("    {0} ({1:N1} MB)" -f $dest, ((Get-Item $dest).Length / 1MB)) -ForegroundColor Green
        }
    } finally {
        Remove-Item Env:\OMNIGUARD_PALETTE -ErrorAction SilentlyContinue
    }
}

$lista = switch ($Paleta) { 'red' { @('red') } 'blue' { @('blue') } default { @('red', 'blue') } }
foreach ($p in $lista) { Build-Paleta $p }
# Paquetes del nodo NVR (no dependen de la paleta): OmniGuard-NVR-Setup-<ver>.exe y omniguard-nvr-linux-<ver>.tar.gz
if (-not $SinNvr) {
    Info 'build-nvr.ps1'
    $nvrArgs = @()
    if ($SinLinux) { $nvrArgs += '-SinLinux' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Packaging 'build-nvr.ps1') @nvrArgs
    if ($LASTEXITCODE -ne 0) { Fallar 'build-nvr.ps1 fallo.' }
}
Info 'Listo. Archivos en desktop\release.'
exit 0
