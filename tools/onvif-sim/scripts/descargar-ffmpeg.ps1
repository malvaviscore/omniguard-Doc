# Descarga el build "essentials" de ffmpeg para Windows (gyan.dev, enlazado desde ffmpeg.org),
# verifica el SHA-256 publicado y lo extrae a bin\ffmpeg\
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$url = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
$raiz = Split-Path -Parent $PSScriptRoot
$destino = Join-Path $raiz 'bin\ffmpeg'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("ffmpeg-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $tmp | Out-Null
try {
    $zip = Join-Path $tmp 'ffmpeg.zip'
    Write-Host 'Descargando ffmpeg (unos 100 MB) ...'
    Invoke-WebRequest $url -OutFile $zip -UseBasicParsing
    $esperado = ((Invoke-WebRequest "$url.sha256" -UseBasicParsing).Content.ToString().Trim() -split '\s+')[0].ToUpper()
    $real = (Get-FileHash $zip -Algorithm SHA256).Hash.ToUpper()
    if ($real -ne $esperado) {
        Remove-Item $zip -Force -ErrorAction SilentlyContinue
        throw "El hash no coincide (descargado=$real, esperado=$esperado). Se aborta."
    }
    Write-Host "Hash verificado: $real"
    New-Item -ItemType Directory -Force $destino | Out-Null
    Expand-Archive $zip $destino -Force
    Write-Host "ffmpeg extraído en $destino"
}
finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
