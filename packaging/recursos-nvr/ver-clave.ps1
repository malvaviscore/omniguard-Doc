# Muestra la clave de emparejamiento del NVR. Se auto-eleva (la clave solo la puede leer un administrador).
# Atajo del menu Inicio: "OmniGuard NVR > Ver clave del NVR". Solo ASCII.
$ErrorActionPreference = 'Stop'
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
    exit 0
}
$salida = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'omniguard-nvr.ps1') -Accion VerClave
Write-Host ''
Write-Host '  Clave de emparejamiento de este NVR (OmniGuard > Dispositivos > Agregar NVR):' -ForegroundColor Cyan
Write-Host ''
if ($LASTEXITCODE -eq 0 -and $salida) { Write-Host "      $(($salida | Select-Object -First 1))" -ForegroundColor Green }
else { Write-Host '      Todavia no hay clave: inicie el servicio OmniGuardNVRAgent.' -ForegroundColor Yellow }
Write-Host ''
Write-Host '  Es secreta: quien la tenga puede administrar este NVR. No la comparta.'
Write-Host ''
Read-Host '  Presione Enter para cerrar' | Out-Null
