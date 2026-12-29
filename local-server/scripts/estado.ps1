# Muestra el estado de OmniGuard local
param([string]$DataDir = '', [int]$Lineas = 8)

$Root = Split-Path -Parent $PSScriptRoot
if (-not $DataDir) { $DataDir = Join-Path $Root 'data' }
$RunDir = Join-Path $DataDir 'run'
$LogsDir = Join-Path $DataDir 'logs'

function Estado-Uno($archivo, $etiqueta) {
    $f = Join-Path $RunDir $archivo
    if (-not (Test-Path $f)) { Write-Host "${etiqueta}: detenido"; return $null }
    $pidv = 0
    [void][int]::TryParse((Get-Content $f -Raw).Trim(), [ref]$pidv)
    $p = if ($pidv) { Get-Process -Id $pidv -ErrorAction SilentlyContinue } else { $null }
    if ($p) { Write-Host "${etiqueta}: CORRIENDO (PID $pidv, $($p.ProcessName))" -ForegroundColor Green; return $pidv }
    Write-Host "${etiqueta}: detenido (PID $pidv viejo)" -ForegroundColor Yellow
    return $null
}

Write-Host "Datos: $DataDir"
$s = Estado-Uno 'server.pid' 'OmniGuard'
$m = Estado-Uno 'mediamtx.pid' 'MediaMTX'

foreach ($id in @($s, $m)) {
    if (-not $id) { continue }
    $con = Get-NetTCPConnection -State Listen -OwningProcess $id -ErrorAction SilentlyContinue | Sort-Object LocalPort -Unique
    $udp = Get-NetUDPEndpoint -OwningProcess $id -ErrorAction SilentlyContinue
    $txt = @()
    if ($con) { $txt += ('TCP ' + (($con | ForEach-Object { $_.LocalPort }) -join ', ')) }
    if ($udp) { $txt += ('UDP ' + (($udp | ForEach-Object { $_.LocalPort } | Sort-Object -Unique) -join ', ')) }
    Write-Host "  PID ${id} escucha en: $($txt -join ' | ')"
}

foreach ($l in @('server.log', 'server.err.log', 'mediamtx.log', 'mediamtx.err.log')) {
    $f = Join-Path $LogsDir $l
    if ((Test-Path $f) -and (Get-Item $f).Length -gt 0) {
        Write-Host ''
        Write-Host "--- $l (ultimas $Lineas lineas)" -ForegroundColor Cyan
        Get-Content $f -Tail $Lineas -Encoding UTF8
    }
}
