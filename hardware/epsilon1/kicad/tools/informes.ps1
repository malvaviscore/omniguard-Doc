# Corre ERC y DRC (con paridad esquematico-PCB) de ambas placas y deja los JSON + un resumen en ..\informes\
# Uso:  powershell -File informes.ps1 [-Prefijo despues]
param([string]$KiCadBin = 'C:\Program Files\KiCad\10.0\bin')
$cli = Join-Path $KiCadBin 'kicad-cli.exe'
$kicad = Split-Path -Parent $PSScriptRoot
$out = Join-Path $kicad 'informes'
New-Item -ItemType Directory -Force $out | Out-Null
$resumen = @("# Resumen ERC / DRC (generado por tools\informes.ps1)", "")
foreach ($b in 'principal', 'frontal') {
    $d = Join-Path $kicad $b
    & $cli sch erc --format json --severity-all -o (Join-Path $out "erc_$b.json") (Join-Path $d "epsilon1-$b.kicad_sch") | Out-Null
    & $cli pcb drc --format json --severity-all --schematic-parity --all-track-errors -o (Join-Path $out "drc_$b.json") (Join-Path $d "epsilon1-$b.kicad_pcb") | Out-Null
    foreach ($t in 'erc', 'drc') {
        $j = Get-Content (Join-Path $out "${t}_$b.json") -Raw -Encoding UTF8 | ConvertFrom-Json
        $all = @()
        if ($j.sheets) { foreach ($s in $j.sheets) { $all += $s.violations } }
        foreach ($p in 'violations', 'unconnected_items', 'schematic_parity') { if ($j.$p) { $all += $j.$p } }
        $resumen += "## $($t.ToUpper()) $b - total $($all.Count)"
        foreach ($g in ($all | Group-Object type | Sort-Object Count -Descending)) {
            $resumen += "- $($g.Name): $($g.Count)"
        }
        $resumen += ""
    }
}
$resumen | Set-Content (Join-Path $out 'resumen_automatico.md') -Encoding UTF8
$resumen
