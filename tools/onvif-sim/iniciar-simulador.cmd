@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Simulador ONVIF - OmniGuard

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

if not exist "bin\mediamtx\mediamtx.exe" (
  echo Falta MediaMTX. Descargando...
  powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\descargar-mediamtx.ps1"
  if errorlevel 1 (
    echo No se pudo descargar MediaMTX.
    pause
    exit /b 1
  )
)

set HAYFF=0
if defined FFMPEG_PATH set HAYFF=1
if exist "bin\ffmpeg" (
  dir /s /b "bin\ffmpeg\ffmpeg.exe" >nul 2>nul && set HAYFF=1
)
where ffmpeg >nul 2>nul && set HAYFF=1
if "%HAYFF%"=="0" (
  echo.
  echo No se encontro ffmpeg: sin el, las camaras responden ONVIF pero no transmiten video.
  echo Alternativa manual: winget install --id Gyan.FFmpeg -e
  choice /C SN /M "Descargar ffmpeg ahora (unos 100 MB)"
  if not errorlevel 2 (
    powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\descargar-ffmpeg.ps1"
  )
)

if "%SIM_UI_PORT%"=="" set SIM_UI_PORT=8099
start "" "http://localhost:%SIM_UI_PORT%"
node src\index.js
echo.
echo El simulador se detuvo.
pause
