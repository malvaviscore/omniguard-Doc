@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Simulador BioStar X - OmniGuard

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
if "%BSX_SIM_PORT%"=="" set BSX_SIM_PORT=8443

echo Iniciando el simulador de BioStar X en https://127.0.0.1:%BSX_SIM_PORT% ...
node src\index.js
echo.
echo El simulador se detuvo.
pause
