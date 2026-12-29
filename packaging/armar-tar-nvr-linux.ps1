# Arma el paquete para instalar el nodo NVR de OmniGuard a mano en Linux:
#   desktop\release\omniguard-nvr-linux-<version>.tar.gz (+ .sha256)
# Contiene el agente (nvr-agent: src, package.json, mediamtx.yml.tpl) y deploy-nvr\ (instalar-nvr-linux.sh y unidades systemd).
# Node.js 20+ debe estar instalado en el equipo; MediaMTX se descarga (con SHA-256) al instalar.
#   powershell -ExecutionPolicy Bypass -File packaging\armar-tar-nvr-linux.ps1
param([string]$Salida = '')
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Version = (Get-Content "$Root\desktop\package.json" -Raw | ConvertFrom-Json).version
$Name = "omniguard-nvr-$Version"
$Work = Join-Path $env:TEMP "omniguard-nvr-tar-$PID"
$Stage = Join-Path $Work $Name
$Dir = if ($Salida) { $Salida } else { "$Root\desktop\release" }
$Out = Join-Path $Dir "omniguard-nvr-linux-$Version.tar.gz"

if (Test-Path $Work) { Remove-Item $Work -Recurse -Force }
New-Item -ItemType Directory -Force "$Stage\nvr-agent", "$Stage\deploy-nvr" | Out-Null
Copy-Item "$Root\nvr-agent\src" "$Stage\nvr-agent\src" -Recurse
Copy-Item "$Root\nvr-agent\package.json", "$Root\nvr-agent\mediamtx.yml.tpl" "$Stage\nvr-agent\"
Copy-Item "$Root\deploy-nvr\*" "$Stage\deploy-nvr\" -Recurse
Set-Content "$Stage\VERSION" $Version -NoNewline -Encoding ascii

# Finales de linea LF en los archivos de texto que lee Linux
$utf8 = New-Object System.Text.UTF8Encoding($false)
Get-ChildItem $Stage -Recurse -File -Include *.sh, *.service, *.yml, *.tpl, *.md, VERSION | ForEach-Object {
  $t = [IO.File]::ReadAllText($_.FullName) -replace "`r`n", "`n"
  [IO.File]::WriteAllText($_.FullName, $t, $utf8)
}

New-Item -ItemType Directory -Force (Split-Path $Out) | Out-Null
if (Test-Path $Out) { Remove-Item $Out -Force }
& "$env:WINDIR\System32\tar.exe" -czf $Out -C $Work $Name
if ($LASTEXITCODE -ne 0) { throw 'tar fallo' }
Remove-Item $Work -Recurse -Force
$h = (Get-FileHash $Out -Algorithm SHA256).Hash.ToLower()
"$h  $(Split-Path $Out -Leaf)" | Set-Content "$Out.sha256" -Encoding ascii
Write-Host "Listo: $Out ($([math]::Round((Get-Item $Out).Length / 1MB, 2)) MB)"
Write-Host "SHA-256: $h"
