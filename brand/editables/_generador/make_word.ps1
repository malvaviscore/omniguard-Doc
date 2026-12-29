# Regenera los tres archivos de Word. El indice del manual se calcula midiendo las paginas con Word (COM) hasta converger.
param([string]$Pdf = '')
$g = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = Join-Path $g 'venv\Scripts\python.exe'
Set-Location $g
$tocFile = Join-Path $g 'toc_OmniGuard-Manual-de-Marca.docx.json'
$tmp = Join-Path $env:TEMP 'oc_toc_probe.json'
Remove-Item $tocFile -ErrorAction SilentlyContinue
& $py build_word.py template letterhead manual | Out-Null
$docx = Join-Path $g '..\word\OmniGuard-Manual-de-Marca.docx'
for ($i = 0; $i -lt 4; $i++) {
    & powershell -NoProfile -File (Join-Path $g 'word_com.ps1') -File (Resolve-Path $docx).Path -Json $tmp | Out-Null
    if ((Test-Path $tocFile) -and ((Get-Content $tocFile -Raw) -eq (Get-Content $tmp -Raw))) { "TOC convergido en iteracion $i"; break }
    Copy-Item $tmp $tocFile -Force
    & $py build_word.py manual | Out-Null
}
if ($Pdf) {
    & powershell -NoProfile -File (Join-Path $g 'word_com.ps1') -File (Resolve-Path $docx).Path -Pdf (Join-Path $Pdf 'manual.pdf') | Out-Null
    foreach ($n in 'OmniGuard-Plantilla.dotx', 'OmniGuard-Hoja-Membretada.dotx') {
        & powershell -NoProfile -File (Join-Path $g 'word_com.ps1') -File (Resolve-Path (Join-Path $g "..\word\$n")).Path -Pdf (Join-Path $Pdf ($n + '.pdf')) | Out-Null
    }
}
