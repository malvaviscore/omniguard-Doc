# Detiene OmniGuard local y MediaMTX usando los PID guardados en <DataDir>\run
param([string]$DataDir = '')

$Root = Split-Path -Parent $PSScriptRoot
if (-not $DataDir) { $DataDir = Join-Path $Root 'data' }
$RunDir = Join-Path $DataDir 'run'

function Detener-Uno($archivo, $nombreProc, $patronCmd, $etiqueta, $graceful) {
    $f = Join-Path $RunDir $archivo
    if (-not (Test-Path $f)) { Write-Host "${etiqueta}: no estaba corriendo (sin archivo PID)."; return }
    $pidv = 0
    if (-not [int]::TryParse((Get-Content $f -Raw).Trim(), [ref]$pidv)) {
        Write-Host "${etiqueta}: PID invalido, se borra el archivo."; Remove-Item $f -Force; return
    }
    $p = Get-Process -Id $pidv -ErrorAction SilentlyContinue
    if (-not $p) { Write-Host "${etiqueta}: no estaba corriendo (PID $pidv ya no existe)."; Remove-Item $f -Force; return }
    if ($p.ProcessName -ne $nombreProc) {
        Write-Host "${etiqueta}: el PID $pidv ahora es '$($p.ProcessName)', no '$nombreProc'. No se toca; se borra el PID viejo." -ForegroundColor Yellow
        Remove-Item $f -Force; return
    }
    try {
        $cim = Get-CimInstance Win32_Process -Filter "ProcessId = $pidv" -ErrorAction Stop
        if ($cim.CommandLine -and $cim.CommandLine -notlike "*$patronCmd*") {
            Write-Host "${etiqueta}: el PID $pidv no corresponde a este servidor local (linea de comando distinta). No se toca." -ForegroundColor Yellow
            Remove-Item $f -Force; return
        }
    } catch { }
    if ($graceful) {
        try { $null = $p.CloseMainWindow() } catch { }
        if ($p.WaitForExit(3000)) { Write-Host "${etiqueta}: detenido (PID $pidv)."; Remove-Item $f -Force; return }
    }
    Stop-Process -Id $pidv -Force -ErrorAction SilentlyContinue
    Write-Host "${etiqueta}: detenido (PID $pidv)."
    Remove-Item $f -Force
}

Detener-Uno 'server.pid'   'node'      'src\index.js'                   'OmniGuard' $true
Detener-Uno 'mediamtx.pid' 'mediamtx'  'mediamtx-local.generated.yml'   'MediaMTX'    $false
