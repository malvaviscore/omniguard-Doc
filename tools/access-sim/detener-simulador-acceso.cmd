@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if "%ACCESS_SIM_PORT%"=="" set ACCESS_SIM_PORT=8098

rem Pide al simulador que se detenga (desconecta los dispositivos de forma ordenada).
powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post -Uri 'http://localhost:%ACCESS_SIM_PORT%/api/system/stop' -TimeoutSec 5 | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  echo No hay un simulador respondiendo en el puerto %ACCESS_SIM_PORT%.
  echo Si la ventana del simulador sigue abierta, cerrala o presiona Ctrl+C en ella.
) else (
  echo Simulador detenido.
)
timeout /t 4 >nul
