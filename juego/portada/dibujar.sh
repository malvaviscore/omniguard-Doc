#!/bin/bash
# dibujar.sh salida.png [lado]: dibuja la portada con Edge sin ventana
D=$(cd "$(dirname "$0")" && pwd -W); L=${2:-2400}
"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader --allow-file-access-from-files --hide-scrollbars --no-first-run --user-data-dir="$TEMP/portada_edge" --force-device-scale-factor=$(awk "BEGIN{print $L/1200}") --window-size=1200,1200 --virtual-time-budget=20000 --screenshot="$1" "file:///$D/portada.html" 2>&1 | grep -v "^$" | tail -2
