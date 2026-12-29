# Descarga MediaMTX v1.22.1 (Windows amd64), verifica SHA-256 y extrae en ..\bin\mediamtx
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$version  = 'v1.22.1'
$zipName  = "mediamtx_${version}_windows_amd64.zip"
$base     = "https://github.com/bluenviron/mediamtx/releases/download/$version"
$hashFijo = '6E089BAB90E6BC95AC1493665935C27C6F0C317DF085785F14ED704C366B80A2'

$raiz = Split-Path -Parent $PSScriptRoot
$dest = Join-Path $raiz 'bin\mediamtx'
$tmp  = Join-Path ([IO.Path]::GetTempPath()) ('mediamtx-dl-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $tmp | Out-Null

try {
    $zip = Join-Path $tmp $zipName
    $sums = Join-Path $tmp 'checksums.sha256'
    Write-Host "Descargando $zipName ..."
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$zipName" -OutFile $zip
    Invoke-WebRequest -UseBasicParsing -Uri "$base/checksums.sha256" -OutFile $sums

    $real = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash.ToUpper()
    $linea = Get-Content $sums | Where-Object { $_ -match [regex]::Escape($zipName) } | Select-Object -First 1
    if (-not $linea) { throw "No se encontro $zipName en checksums.sha256." }
    $oficial = ($linea.Trim() -split '\s+')[0].ToUpper()

    if ($real -ne $oficial -or $real -ne $hashFijo) {
        throw "El SHA-256 no coincide. Descargado: $real | checksums.sha256: $oficial | fijado: $hashFijo. Se descarta la descarga."
    }
    Write-Host "SHA-256 verificado: $real"

    New-Item -ItemType Directory -Force $dest | Out-Null
    Expand-Archive -Path $zip -DestinationPath $dest -Force
    if (-not (Test-Path (Join-Path $dest 'mediamtx.exe'))) { throw 'El zip no contenia mediamtx.exe.' }
    Write-Host "MediaMTX $version instalado en $dest"
}
catch {
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
