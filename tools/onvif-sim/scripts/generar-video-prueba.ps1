# Genera data\videos\prueba-testsrc.mp4 (30 s, 1280x720, 25 fps, H.264 sin B-frames)
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$ff = $env:FFMPEG_PATH
if ($ff -and (Test-Path $ff -PathType Container)) { $ff = Join-Path $ff 'ffmpeg.exe' }
if (-not $ff -or -not (Test-Path $ff)) {
    $f = Get-ChildItem (Join-Path $raiz 'bin\ffmpeg') -Recurse -Filter ffmpeg.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($f) { $ff = $f.FullName } else {
        $c = Get-Command ffmpeg -ErrorAction SilentlyContinue
        if ($c) { $ff = $c.Source } else { throw 'No se encontró ffmpeg. Ejecute scripts\descargar-ffmpeg.ps1' }
    }
}
$dir = Join-Path $raiz 'data\videos'
New-Item -ItemType Directory -Force $dir | Out-Null
$out = Join-Path $dir 'prueba-testsrc.mp4'
& $ff -hide_banner -loglevel error -y -f lavfi -i 'testsrc=size=1280x720:rate=25' -t 30 -c:v libx264 -pix_fmt yuv420p -bf 0 -g 50 $out
if ($LASTEXITCODE -ne 0) { throw 'ffmpeg falló' }
Write-Host "Video generado: $out"
