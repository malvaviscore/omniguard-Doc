# Dibuja una sola vez los signos de Rajdhani y los deja en herramientas/fuente_rajdhani.txt (cobertura 0..15).
# gen_fuente.py arma con eso la textura. Solo hace falta repetirlo si se cambia el tamaño o el juego de signos.
Add-Type -AssemblyName System.Drawing
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$fuentes = New-Object System.Drawing.Text.PrivateFontCollection
$fuentes.AddFontFile((Resolve-Path "$aqui\..\..\sitio\publico\fuentes\Rajdhani-Bold.ttf").Path)
$familia = $fuentes.Families[0]
$signos = @(); 32..126 | ForEach-Object { $signos += $_ }
$signos += 0xE1,0xE9,0xED,0xF3,0xFA,0xC1,0xC9,0xCD,0xD3,0xDA,0xF1,0xD1,0xBF,0xA1,0xFC,0xDC,0xB7,0xD7
$lineas = @()
foreach ($t in @(@(0, 13), @(1, 22))) {
  $tam = $t[0]; $em = $t[1]
  $estilo = [System.Drawing.FontStyle]::Regular
  if (-not $familia.IsStyleAvailable($estilo)) { $estilo = [System.Drawing.FontStyle]::Bold }
  $font = New-Object System.Drawing.Font($familia, $em, $estilo, [System.Drawing.GraphicsUnit]::Pixel)
  foreach ($cp in $signos) {
    $bmp = New-Object System.Drawing.Bitmap 48, 40
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::Black)
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $sf = [System.Drawing.StringFormat]::GenericTypographic.Clone()
    $sf.FormatFlags = $sf.FormatFlags -bor [System.Drawing.StringFormatFlags]::MeasureTrailingSpaces
    $s = [string][char]$cp
    $ancho = $g.MeasureString($s, $font, 100, $sf).Width
    $g.DrawString($s, $font, [System.Drawing.Brushes]::White, 8, 6, $sf)
    $px = New-Object System.Text.StringBuilder
    for ($y = 0; $y -lt 40; $y++) { for ($x = 0; $x -lt 48; $x++) {
      $v = [int][math]::Round($bmp.GetPixel($x, $y).G / 17.0)
      [void]$px.Append('0123456789abcdef'[$v])
    } }
    $lineas += "$tam $cp $([math]::Round($ancho)) $($px.ToString())"
    $g.Dispose(); $bmp.Dispose()
  }
}
[System.IO.File]::WriteAllLines("$aqui\fuente_rajdhani.txt", $lineas)
"signos: $($lineas.Count)"
