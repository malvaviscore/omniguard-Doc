<#
.SYNOPSIS
  Exporta las piezas de la carcasa EPSILON 1 a STL con OpenSCAD.
.DESCRIPTION
  Busca openscad.exe en el PATH o en C:\Program Files\OpenSCAD\openscad.exe y genera
  carcasa\stl\cuerpo.stl, tapa.stl y placa_pared.stl (llamando a epsilon1_carcasa.scad
  con -D pieza="..."). El cuerpo y la tapa salen orientados para imprimir.
  Si OpenSCAD no esta instalado, informa y termina con codigo 1 (no instala nada).
.PARAMETER SoloMostrar
  Solo imprime los comandos que ejecutaria, sin correr OpenSCAD.
#>
param([switch]$SoloMostrar)

$ErrorActionPreference = "Stop"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$scad = Join-Path $aqui "epsilon1_carcasa.scad"
$salida = Join-Path $aqui "stl"

# --- localizar openscad.exe ---
$exe = $null
$cmd = Get-Command openscad.exe -ErrorAction SilentlyContinue
if ($cmd) { $exe = $cmd.Source }
if (-not $exe) {
    foreach ($c in @((Join-Path $env:LOCALAPPDATA "Programs\OpenSCAD\openscad-2021.01\openscad.exe"),
                     "C:\Program Files\OpenSCAD\openscad.exe",
                     "C:\Program Files (x86)\OpenSCAD\openscad.exe")) {
        if (Test-Path $c) { $exe = $c; break }
    }
}
if (-not $exe -and -not $SoloMostrar) {
    Write-Host "No se encontro openscad.exe (ni en el PATH ni en C:\Program Files\OpenSCAD)." -ForegroundColor Red
    Write-Host "Instale OpenSCAD 2021.01 o superior (https://openscad.org) y vuelva a ejecutar este script."
    exit 1
}
if (-not $exe) { $exe = "openscad.exe" }

if (-not $SoloMostrar -and -not (Test-Path $salida)) { New-Item -ItemType Directory -Path $salida | Out-Null }

# pieza -> parametros extra
$piezas = @(
    @{ nombre = "cuerpo";      extra = "-D orientar_impresion=true" },
    @{ nombre = "tapa";        extra = "-D orientar_impresion=true" },
    @{ nombre = "placa_pared"; extra = "" }
)

$fallos = 0
foreach ($p in $piezas) {
    $stl = Join-Path $salida ($p.nombre + ".stl")
    # \" = comilla literal en la linea de comandos de Windows (valido en PS 5.1 y 7)
    $lineaArgs = "-o `"$stl`" -D pieza=\`"$($p.nombre)\`" $($p.extra) `"$scad`""
    if ($SoloMostrar) { Write-Host "`"$exe`" $lineaArgs"; continue }
    Write-Host "Exportando $($p.nombre) -> $stl"
    $proc = Start-Process -FilePath $exe -ArgumentList $lineaArgs -Wait -NoNewWindow -PassThru
    if ($proc.ExitCode -ne 0 -or -not (Test-Path $stl)) {
        Write-Host "  FALLO ($($proc.ExitCode))" -ForegroundColor Red
        $fallos++
    } else {
        Write-Host ("  OK  {0:N0} bytes" -f (Get-Item $stl).Length)
    }
}
if ($fallos -gt 0) { exit 1 }

