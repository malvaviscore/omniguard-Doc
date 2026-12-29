@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Simulador de control de acceso - OmniGuard

where node >nul 2>nul
if errorlevel 1 (
  echo No se encontro Node.js. Instale Node 22 o superior desde https://nodejs.org
  pause
  exit /b 1
)
for /f %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODEMAJOR=%%v
if %NODEMAJOR% LSS 22 (
  echo Se necesita Node 22 o superior ^(detectado: %NODEMAJOR%^).
  pause
  exit /b 1
)

if not exist "node_modules\mqtt" (
  echo Instalando dependencias...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo No se pudieron instalar las dependencias.
    pause
    exit /b 1
  )
)

if "%ACCESS_SIM_PORT%"=="" set ACCESS_SIM_PORT=8098
start "" "http://localhost:%ACCESS_SIM_PORT%"

:iniciar
node src\index.js
rem Codigo 75 = reinicio pedido (boton "Reiniciar" o reiniciar-simulador-acceso.cmd): se vuelve a lanzar con el codigo actualizado.
if %errorlevel%==75 (
  echo.
  echo Reiniciando el simulador...
  goto iniciar
)
echo.
echo El simulador se detuvo.
pause
