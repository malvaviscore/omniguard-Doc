@echo off
rem Acepta los mismos parametros que scripts\iniciar.ps1 (ej.: iniciar-servidor-local.cmd -Port 3100).
rem Hace pausa al final salvo que la variable de entorno NOPAUSE este definida (set NOPAUSE=1).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\iniciar.ps1" %*
if not defined NOPAUSE pause
