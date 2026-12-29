<#
.SYNOPSIS
  Regenera docs\EPSILON1-plano.svg, docs\EPSILON1-diseno.html y docs\EPSILON1-diseno.pdf.
.DESCRIPTION
  1) generar_plano.py  -> EPSILON1-plano.svg (cotas y posiciones definidas en ese script, ver diseno.md §6)
  2) generar_html.py   -> EPSILON1-diseno.html (convierte el .md a HTML e incrusta el SVG)
  3) Edge headless     -> EPSILON1-diseno.pdf (A4 + plano en A3 horizontal)
  No modifica EPSILON1-diseno.md ni el CSV. Requiere python en el PATH y Microsoft Edge.
#>
$ErrorActionPreference = "Stop"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$docs = Split-Path -Parent $aqui
python -I (Join-Path $aqui "generar_plano.py")
python -I (Join-Path $aqui "generar_html.py")

$edge = $null
foreach ($c in @("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                 "C:\Program Files\Microsoft\Edge\Application\msedge.exe")) {
    if (Test-Path $c) { $edge = $c; break }
}
if (-not $edge) { Write-Host "No se encontro msedge.exe; se omite el PDF." -ForegroundColor Yellow; exit 1 }
$html = Join-Path $docs "EPSILON1-diseno.html"
$pdf  = Join-Path $docs "EPSILON1-diseno.pdf"
$perfil = Join-Path $env:TEMP "epsilon1_edge_perfil"
if (Test-Path $pdf) { Remove-Item $pdf }
$uri = "file:///" + ($html -replace "\\", "/")
Start-Process -FilePath $edge -Wait -NoNewWindow -ArgumentList "--headless --disable-gpu --no-pdf-header-footer --user-data-dir=`"$perfil`" --print-to-pdf=`"$pdf`" `"$uri`""
Start-Sleep -Seconds 2
if ((Test-Path $pdf) -and (Get-Item $pdf).Length -gt 0) { Write-Host ("PDF OK: {0:N0} bytes" -f (Get-Item $pdf).Length) }
else { Write-Host "No se genero el PDF" -ForegroundColor Red; exit 1 }
