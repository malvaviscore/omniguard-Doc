# Arma el paquete para instalar OmniGuard a mano en Linux:
#   desktop\release\omnicontrol-linux-<version>.tar.gz
# Contiene server (src, package.json, package-lock.json, scripts), client\dist y deploy\ (servicios, mediamtx.yml,
# instalar-linux.sh). Las dependencias se instalan en Linux con npm ci (better-sqlite3 nativo por arquitectura).
#   powershell -ExecutionPolicy Bypass -File packaging\armar-tar-linux.ps1 [-SinCompilar]
param([switch]$SinCompilar)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Version = (Get-Content "$Root\desktop\package.json" -Raw | ConvertFrom-Json).version
$Name = "omnicontrol-$Version"
$Work = Join-Path $env:TEMP "omnicontrol-tar-$PID"
$Stage = Join-Path $Work $Name
$Out = "$Root\desktop\release\omnicontrol-linux-$Version.tar.gz"

# Licencias: el paquete lleva la clave publica definitiva
$leidas = Get-Content -LiteralPath "$Root\server\src\license-keys.json" -Raw | ConvertFrom-Json
$claves = @($leidas | Where-Object { $_ })
if ($claves.Count -eq 0) { throw 'server\src\license-keys.json esta vacio: falta la clave publica de licencias (.pub de OmniGuard Licencias).' }
foreach ($k in $claves) {
  if (-not $k.keyId -or -not $k.x -or -not $k.y) { throw 'server\src\license-keys.json tiene una clave incompleta (keyId, x, y).' }
  if ([string]$k.name -match 'prueba|test') { throw "server\src\license-keys.json tiene una clave de prueba ($($k.name)): no se puede distribuir." }
}

if (-not $SinCompilar) {
  Push-Location "$Root\client"
  try { npm run build; if ($LASTEXITCODE -ne 0) { throw "npm run build fallo" } } finally { Pop-Location }
}
if (-not (Test-Path "$Root\client\dist\index.html")) { throw 'Falta client\dist' }

if (Test-Path $Work) { Remove-Item $Work -Recurse -Force }
New-Item -ItemType Directory -Force "$Stage\server", "$Stage\client", "$Stage\deploy" | Out-Null
Copy-Item "$Root\server\src" "$Stage\server\src" -Recurse
Copy-Item "$Root\server\package.json", "$Root\server\package-lock.json" "$Stage\server\"
if (Test-Path "$Root\server\scripts") { Copy-Item "$Root\server\scripts" "$Stage\server\scripts" -Recurse }
Copy-Item "$Root\client\dist" "$Stage\client\dist" -Recurse
# Paleta (OMNIGUARD_PALETTE=red|blue; default de los PDF) y version de la build (copia previa a actualizaciones)
$Paleta = if ($env:OMNIGUARD_PALETTE -eq 'blue') { 'blue' } else { 'red' }
[IO.File]::WriteAllText("$Stage\server\brand.json", ('{"palette":"' + $Paleta + '","version":"' + $Version + '"}' + "`n"), (New-Object System.Text.UTF8Encoding($false)))
Copy-Item "$Root\deploy\*" "$Stage\deploy\" -Recurse
# Telefonia (Asterisk): plantillas e instaladores
if (Test-Path "$Root\tools\asterisk") { New-Item -ItemType Directory -Force "$Stage\tools" | Out-Null; Copy-Item "$Root\tools\asterisk" "$Stage\tools\asterisk" -Recurse }
Set-Content "$Stage\VERSION" $Version -NoNewline -Encoding ascii

# Finales de linea LF en los archivos de texto que lee Linux (sh, systemd, yml, md)
$utf8 = New-Object System.Text.UTF8Encoding($false)
Get-ChildItem $Stage -Recurse -File -Include *.sh, *.service, *.yml, *.md, VERSION | ForEach-Object {
  $t = [IO.File]::ReadAllText($_.FullName) -replace "`r`n", "`n"
  [IO.File]::WriteAllText($_.FullName, $t, $utf8)
}

# La mini aplicacion de licencias y la clave privada nunca se distribuyen
$prohibidos = @(Get-ChildItem -LiteralPath $Stage -Recurse -Force | Where-Object {
  $_.Name -like '*.ogkey' -or $_.Name -like '*.pub' -or $_.Name -like 'OmniGuard-Licencias*.exe' -or ($_.PSIsContainer -and $_.Name -eq 'licencias')
})
if ($prohibidos.Count -gt 0) {
  $lista = ($prohibidos | ForEach-Object { $_.FullName }) -join ', '
  Remove-Item $Work -Recurse -Force
  throw "El paquete incluye archivos de licencias que no deben distribuirse: $lista"
}

if (Test-Path $Out) { Remove-Item $Out -Force }
& "$env:WINDIR\System32\tar.exe" -czf $Out -C $Work $Name
if ($LASTEXITCODE -ne 0) { throw 'tar fallo' }
Remove-Item $Work -Recurse -Force
$h = (Get-FileHash $Out -Algorithm SHA256).Hash.ToLower()
"$h  $(Split-Path $Out -Leaf)" | Set-Content "$Out.sha256" -Encoding ascii
Write-Host "Listo: $Out ($([math]::Round((Get-Item $Out).Length / 1MB, 1)) MB)"
Write-Host "SHA-256: $h"
