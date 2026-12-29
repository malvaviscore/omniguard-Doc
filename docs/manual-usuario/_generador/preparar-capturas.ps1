param([Parameter(Mandatory)][string]$Origen, [Parameter(Mandatory)][string]$Destino)
# Deja las capturas listas para el manual: corta la barra superior en dos y pasa a JPEG las imágenes pesadas.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
New-Item -ItemType Directory -Force $Destino | Out-Null
$jpeg = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$par = New-Object Drawing.Imaging.EncoderParameters 1
$par.Param[0] = New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality), 90L
foreach ($f in Get-ChildItem $Origen -Filter *.png | Where-Object { $_.Name -notlike 'x-*' }) {
  $img = [Drawing.Bitmap]::FromFile($f.FullName)
  if ($f.BaseName -eq 'barra') {
    $m = [int]($img.Width / 2)
    # El corte va en un hueco entre elementos de la barra.
    $corte = [int]($img.Width * 0.479)
    foreach ($t in @(@('barra-1', 0, $corte), @('barra-2', $corte, ($img.Width - $corte)))) {
      $r = New-Object Drawing.Rectangle $t[1], 0, $t[2], 64
      $c = $img.Clone($r, $img.PixelFormat); $c.Save((Join-Path $Destino ($t[0] + '.png')), [Drawing.Imaging.ImageFormat]::Png); $c.Dispose()
    }
  } elseif ($f.Length -lt 120KB) { Copy-Item $f.FullName $Destino -Force }
  else { $img.Save((Join-Path $Destino ($f.BaseName + '.jpeg')), $jpeg, $par) }
  $img.Dispose()
}
'{0}: {1} imágenes, {2:N1} MB' -f $Destino, (Get-ChildItem $Destino).Count, ((Get-ChildItem $Destino | Measure-Object Length -Sum).Sum / 1MB)
