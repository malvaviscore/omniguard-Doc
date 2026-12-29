# Mata los procesos del simulador registrados en data\pids.json y el node del simulador (data\sim.pid)
$raiz = Split-Path -Parent $PSScriptRoot
$data = Join-Path $raiz 'data'

function Matar($pidNum, $imagenes) {
    $p = Get-Process -Id $pidNum -ErrorAction SilentlyContinue
    if ($p -and ($imagenes -contains ($p.ProcessName.ToLower() + '.exe'))) {
        & taskkill /pid $pidNum /T /F | Out-Null
        Write-Host "Detenido $($p.ProcessName) (PID $pidNum)"
    }
}

# primero el node, para que no relance nada
$simPid = Join-Path $data 'sim.pid'
if (Test-Path $simPid) {
    $n = [int](Get-Content $simPid -Raw).Trim()
    Matar $n @('node.exe')
    Remove-Item $simPid -Force -ErrorAction SilentlyContinue
}
$pids = Join-Path $data 'pids.json'
if (Test-Path $pids) {
    try {
        foreach ($h in (Get-Content $pids -Raw | ConvertFrom-Json)) { Matar ([int]$h.pid) @('mediamtx.exe', 'ffmpeg.exe') }
    } catch { }
    Remove-Item $pids -Force -ErrorAction SilentlyContinue
}
Write-Host 'Listo.'
