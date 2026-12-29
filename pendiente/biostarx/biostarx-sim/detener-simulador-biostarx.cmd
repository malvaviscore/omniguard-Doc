@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if "%BSX_SIM_PORT%"=="" set BSX_SIM_PORT=8443

rem Pide al simulador que se detenga (el certificado es autofirmado, por eso se omite su validacion solo para esta orden local).
node -e "const https=require('https');const r=https.request({host:'127.0.0.1',port:process.env.BSX_SIM_PORT,path:'/sim/api/stop',method:'POST',rejectUnauthorized:false,headers:{'Content-Type':'application/json','Content-Length':2}},s=>{s.resume();s.on('end',()=>process.exit(0))});r.on('error',()=>process.exit(1));r.end('{}')"
if errorlevel 1 (
  echo No hay un simulador respondiendo en el puerto %BSX_SIM_PORT%.
  echo Si la ventana del simulador sigue abierta, cerrala o presiona Ctrl+C en ella.
) else (
  echo Simulador detenido.
)
timeout /t 4 >nul
