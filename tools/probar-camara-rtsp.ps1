# Prueba una cámara RTSP con ffprobe (independiente de OmniGuard).
# La clave se pide oculta y no se guarda ni se muestra (en la salida aparece como ****).
# Uso:
#   powershell -ExecutionPolicy Bypass -File probar-camara-rtsp.ps1                (prueba todas las combinaciones)
#   powershell -ExecutionPolicy Bypass -File probar-camara-rtsp.ps1 -Url rtsp://192.168.1.2:554/11 -Usuario admin
param(
  [string]$Ip = '192.168.1.2',
  [string]$Url = '',
  [string]$Usuario = ''
)
$ffprobe = Join-Path $PSScriptRoot 'onvif-sim\bin\ffmpeg\ffmpeg-9.1-essentials_build\bin\ffprobe.exe'
if (-not (Test-Path $ffprobe)) { Write-Host "No se encontró ffprobe en $ffprobe"; exit 1 }

$urls = if ($Url) { @($Url) } else { @("rtsp://${Ip}:554/onvif1", "rtsp://$Ip/onvif1", "rtsp://${Ip}:554/11", "rtsp://${Ip}:554/onvif2", "rtsp://${Ip}:554/12") }
$usuarios = if ($Usuario) { @($Usuario) } else { @('admin', 'user') }

$sec = Read-Host 'Clave de la cámara' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
$ErrorActionPreference = 'Continue'
$resultados = @()
try {
  $clave = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $enc = [Uri]::EscapeDataString($clave)
  foreach ($us in $usuarios) {
    foreach ($base in $urls) {
      $u = [Uri]$base
      $auth = if ($u.IsDefaultPort -or $base -notmatch ':\d+/') { $u.Host } else { $u.Authority }
      $conCred = "$($u.Scheme)://$([Uri]::EscapeDataString($us)):$enc@$auth$($u.PathAndQuery)"
      foreach ($t in 'tcp', 'udp') {
        Write-Host "Probando $us @ $base ($t)..."
        $salida = & $ffprobe -v error -rtsp_transport $t -timeout 6000000 -show_entries stream=codec_type,codec_name,width,height -of compact -i $conCred 2>&1
        $codigo = $LASTEXITCODE
        $texto = (($salida | ForEach-Object { "$_" }) -join ' | ').Replace($clave, '****').Replace($enc, '****')
        if ($texto.Length -gt 160) { $texto = $texto.Substring(0, 160) + '…' }
        $resultados += [pscustomobject]@{ Usuario = $us; URL = $base; Transporte = $t; Resultado = $(if ($codigo -eq 0) { 'OK' } else { 'FALLA' }); Detalle = $texto }
        if ($codigo -eq 0) { break }
      }
    }
  }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  $clave = $null; $enc = $null; $conCred = $null
}
Write-Host ''
$resultados | Format-Table -AutoSize -Wrap
if ($resultados.Resultado -contains 'OK') { Write-Host 'Hay al menos una combinación que funciona: usá esa en OmniGuard.' }
else { Write-Host 'Ninguna combinación funcionó.' }
