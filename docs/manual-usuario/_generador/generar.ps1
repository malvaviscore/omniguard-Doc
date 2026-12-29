param([ValidateSet('Azul', 'Rojo', 'ambas')][string]$Paleta = 'ambas', [string]$PngDir)
# Genera OmniGuard-Manual-de-Usuario-<Paleta>.docx y .pdf (requiere Microsoft Word y Python).
$ErrorActionPreference = 'Stop'
$docs = Split-Path (Split-Path $PSScriptRoot)
$gen = Join-Path $docs 'manual-instalacion\_generador'
foreach ($p in $(if ($Paleta -eq 'ambas') { 'Azul', 'Rojo' } else { $Paleta })) {
  $base = Join-Path (Split-Path $PSScriptRoot) "OmniGuard-Manual-de-Usuario-$p"
  python (Join-Path $gen 'build_docx.py') (Join-Path (Split-Path $docs) "brand\OmniGuard-$p\editables\word\OmniGuard-Plantilla.dotx") (Join-Path $PSScriptRoot 'contenido.py') "$base.docx" (Join-Path $PSScriptRoot ('capturas\' + $p.ToLower()))
  if ($LASTEXITCODE) { throw "No se pudo generar $p" }
  $a = @{ Docx = "$base.docx"; Pdf = "$base.pdf" }
  if ($PngDir) { $a.PngDir = Join-Path $PngDir $p }
  & (Join-Path $gen 'render.ps1') @a
  python (Join-Path $PSScriptRoot 'limpiar-autor.py') "$base.docx"
  if ($LASTEXITCODE) { throw "No se pudo limpiar el autor de $p" }
}
