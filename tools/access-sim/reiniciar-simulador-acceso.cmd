@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if "%ACCESS_SIM_PORT%"=="" set ACCESS_SIM_PORT=8098

rem Pide al simulador que se reinicie: su ventana lo vuelve a lanzar con el codigo actualizado.
powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post -Uri 'http://localhost:%ACCESS_SIM_PORT%/api/system/restart' -TimeoutSec 5 | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  echo No hay un simulador respondiendo en el puerto %ACCESS_SIM_PORT%: se inicia uno nuevo.
  start "" "%~dp0iniciar-simulador-acceso.cmd"
) else (
  echo Reinicio pedido. El simulador vuelve a estar disponible en unos segundos.
)
timeout /t 4 >nul
