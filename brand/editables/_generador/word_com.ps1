param([string]$File, [string]$Pdf, [string]$Json)
# Abre un .docx/.dotx en Word por COM (solo lectura), exporta a PDF y opcionalmente vuelca titulos (numero, texto, pagina) a JSON.
$ErrorActionPreference = 'Stop'
$w = New-Object -ComObject Word.Application
$w.Visible = $false
$w.DisplayAlerts = 0
try {
    $d = $w.Documents.Open([ref]$File, [ref]$false, [ref]$true)
    $d.Repaginate()
    if ($Json) {
        $list = @()
        foreach ($p in $d.Paragraphs) {
            $lvl = $p.OutlineLevel
            if ($lvl -ge 1 -and $lvl -le 3) {
                $txt = $p.Range.Text.Trim([char]13, [char]7, ' ')
                $num = $p.Range.ListFormat.ListString
                $pg = $p.Range.Information(3)
                $list += [pscustomobject]@{ level = $lvl; num = $num; text = $txt; page = $pg }
            }
        }
        $out = ConvertTo-Json -InputObject @($list) -Compress
        [IO.File]::WriteAllText($Json, $out, (New-Object Text.UTF8Encoding $false))
    }
    if ($Pdf) { $d.ExportAsFixedFormat($Pdf, 17) }
    "Paginas: " + $d.ComputeStatistics(2)
    $d.Close([ref]$false)
}
finally {
    $w.Quit([ref]$false)
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($w)
}
