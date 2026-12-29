# Compila OmniGuard Licencias y sus pruebas con el compilador incluido en Windows. Sin descargas.
$ErrorActionPreference = 'Stop'
$aqui = $PSScriptRoot
$fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $fw 'csc.exe'
$icono = Join-Path $aqui '..\..\desktop\build\icons-blue\icon.ico'
$salida = Join-Path $aqui 'dist'
if (-not (Test-Path $csc)) { throw "No se encontró el compilador: $csc" }
if (-not (Test-Path $icono)) { throw "No se encontró el ícono: $icono" }
New-Item -ItemType Directory -Force -Path $salida | Out-Null

$comun = @(
    '/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/utf8output',
    "/r:$fw\WPF\PresentationFramework.dll", "/r:$fw\WPF\PresentationCore.dll", "/r:$fw\WPF\WindowsBase.dll",
    "/r:$fw\System.Xaml.dll", "/r:$fw\System.Core.dll", "/r:$fw\System.Web.Extensions.dll",
    "/resource:$aqui\Ventana.xaml,Ventana.xaml", "/resource:$icono,icono.ico"
)
$fuentes = @('Formato.cs', 'Clave.cs', 'Registro.cs', 'Ventana.cs', 'App.cs', 'Ensamblado.cs') | ForEach-Object { Join-Path $aqui $_ }

Write-Host 'Compilando la aplicación...'
& $csc @comun '/target:winexe' "/win32manifest:$aqui\app.manifest" "/win32icon:$icono" "/main:OmniGuard.Licencias.App" "/out:$salida\OmniGuard-Licencias.exe" @fuentes
if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación de la aplicación.' }

Write-Host 'Compilando las pruebas...'
& $csc @comun '/target:exe' "/win32manifest:$aqui\app.manifest" "/main:OmniGuard.Licencias.Pruebas" "/out:$salida\Pruebas.exe" @fuentes (Join-Path $aqui 'Pruebas.cs')
if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación de las pruebas.' }

Write-Host "Listo: $salida\OmniGuard-Licencias.exe"
