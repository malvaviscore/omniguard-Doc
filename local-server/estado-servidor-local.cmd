@echo off
rem Acepta los parametros de scripts\estado.ps1 (ej.: -DataDir "C:\ruta"). Pausa salvo que NOPAUSE este definida.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\estado.ps1" %*
if not defined NOPAUSE pause
