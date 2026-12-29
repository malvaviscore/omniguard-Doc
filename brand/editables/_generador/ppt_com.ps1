param([string]$File, [string]$Pdf)
# Abre un .pptx/.potx en PowerPoint por COM (solo lectura, sin ventana) y exporta a PDF.
$ErrorActionPreference = 'Stop'
$a = New-Object -ComObject PowerPoint.Application
try {
    $p = $a.Presentations.Open($File, -1, 0, 0)
    "Diapositivas: " + $p.Slides.Count + " | Disenos: " + $p.SlideMaster.CustomLayouts.Count
    $p.SaveAs($Pdf, 32)
    $p.Close()
}
finally { $a.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($a) }
