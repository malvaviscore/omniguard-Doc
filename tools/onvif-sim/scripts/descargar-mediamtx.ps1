# Descarga MediaMTX v1.22.1 (Windows amd64), verifica el hash y lo extrae a bin\mediamtx\
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$version = 'v1.22.1'
$hashFijado = '6E089BAB90E6BC95AC1493665935C27C6F0C317DF085785F14ED704C366B80A2'
$zipNombre = "mediamtx_${version}_windows_amd64.zip"
$base = "https://github.com/bluenviron/mediamtx/releases/download/$version"

$raiz = Split-Path -Parent $PSScriptRoot
$destino = Join-Path $raiz 'bin\mediamtx'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("mediamtx-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $tmp | Out-Null
try {
    $zip = Join-Path $tmp $zipNombre
    $sums = Join-Path $tmp 'checksums.sha256'
    Write-Host "Descargando $zipNombre ..."
    Invoke-WebRequest "$base/$zipNombre" -OutFile $zip -UseBasicParsing
    Invoke-WebRequest "$base/checksums.sha256" -OutFile $sums -UseBasicParsing

    $real = (Get-FileHash $zip -Algorithm SHA256).Hash.ToUpper()
    $linea = Get-Content $sums | Where-Object { $_ -match [regex]::Escape($zipNombre) } | Select-Object -First 1
    if (-not $linea) { throw "checksums.sha256 no incluye $zipNombre" }
    $oficial = ($linea -split '\s+')[0].ToUpper()

    if ($real -ne $oficial -or $real -ne $hashFijado.ToUpper()) {
        Remove-Item $zip -Force -ErrorAction SilentlyContinue
        throw "El hash no coincide (descargado=$real, checksums=$oficial, fijado=$hashFijado). Se aborta."
    }
    Write-Host "Hash verificado: $real"
    New-Item -ItemType Directory -Force $destino | Out-Null
    Expand-Archive $zip $destino -Force
    Write-Host "MediaMTX extraído en $destino"
}
finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
