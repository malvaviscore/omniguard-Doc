"""Juega el disco en PCSX-Redux, sin ventana, y guarda capturas.

  python probar.py disco.cue guion.lua carpeta_salida [--bios completa] [--limite 60] [--velocidad 8] [--estricto]

El guion Lua define la función cuadro(n), que se llama en cada cuadro de video (60 por segundo). Dispone de:
  pulsar('CROSS','UP',...)  deja pulsados SOLO esos botones desde este cuadro (sin argumentos suelta todo)
  captura('nombre')         guarda nombre.png en la carpeta de salida
  terminar()                cierra el emulador
  mem8/mem16/mem32(dir), con signo: mems16/mems32   leen la RAM de la consola
  sim.NOMBRE                dirección de la variable global NOMBRE del programa (si hay juego.elf junto al .cue o en --elf)
Si junto al guion hay un comun.lua, se antepone.
Botones: UP DOWN LEFT RIGHT CROSS CIRCLE SQUARE TRIANGLE L1 L2 L3 R1 R2 R3 START SELECT
"""
import argparse, os, struct, subprocess, sys, time, zlib
BASE = os.environ.get('PS1_HERRAMIENTAS', 'C:/Users/fabia/tools/ps1')
SDK = BASE + '/sdk/PSn00bSDK-0.24-win32'
REDUX = BASE + '/redux'

PRELUDIO = r'''
local ffi = require('ffi')
local bit = require('bit')
local ram = PCSX.getMemPtr()
local pad = PCSX.SIO0.slots[1].pads[1]
local B = PCSX.CONSTS.PAD.BUTTON
local puestos = {}
local bitacora = Support.File.open(SALIDA .. '_registro.txt', 'TRUNCATE')
function print(...)
  local t = {}
  for i = 1, select('#', ...) do t[i] = tostring(select(i, ...)) end
  bitacora:write(table.concat(t, ' ') .. '\n')
end
PCSX.settings.spu.Mute = true        -- no suena en el equipo donde se prueba
PCSX.settings.spu.Speed = VELOCIDAD
pcall(function() PCSX.settings.emulator.GpuDrawTiming = ESTRICTO end)
pcall(function() PCSX.settings.emulator.StrictHardware = ESTRICTO end)
if SIN_TARJETA then PCSX.settings.emulator.Mcd1Inserted = false end
function pulsar(...)
  local nuevos = {}
  for _, k in ipairs({...}) do nuevos[k] = true end
  for k in pairs(puestos) do if not nuevos[k] then pad.clearOverride(B[k]) end end
  for k in pairs(nuevos) do if not puestos[k] then pad.setOverride(B[k]) end end
  puestos = nuevos
end
function mem8(d) return ram[bit.band(d, 0x1fffff)] end
function mem16(d) return mem8(d) + 256 * mem8(d + 1) end
function mem32(d) return mem16(d) + 65536 * mem16(d + 2) end
function mems16(d) local v = mem16(d) if v >= 32768 then v = v - 65536 end return v end
function mems32(d) local v = mem32(d) if v >= 2147483648 then v = v - 4294967296 end return v end
function captura(nombre)
  local s = PCSX.GPU.takeScreenShot()
  local f = Support.File.open(SALIDA .. nombre .. '_' .. s.width .. 'x' .. s.height .. '_' .. tonumber(s.bpp) .. '.raw', 'TRUNCATE')
  f:writeMoveSlice(s.data) f:close()
  print('captura ' .. nombre)
end
local fin = false
function terminar() if not fin then fin = true bitacora:close() PCSX.quit(0) end end
local n = 0
ESCUCHA = PCSX.Events.createEventListener('GPU::Vsync', function()
  if fin then return end
  n = n + 1
  local ok, e = pcall(cuadro, n)
  if not ok then print('ERROR DEL GUION: ' .. tostring(e)) terminar() end
end)
'''

def png(ruta, w, h, filas):
    def t(n, d): return struct.pack('>I', len(d)) + n + d + struct.pack('>I', zlib.crc32(n + d))
    open(ruta, 'wb').write(b'\x89PNG\r\n\x1a\n' + t(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
                           + t(b'IDAT', zlib.compress(b''.join(b'\0' + f for f in filas))) + t(b'IEND', b''))

def convertir(ruta, escala=2):
    nombre, tam, bpp = os.path.basename(ruta)[:-4].rsplit('_', 2)
    w, h = map(int, tam.split('x')); d = open(ruta, 'rb').read(); filas = []
    for y in range(h):
        f = bytearray()
        for x in range(w):
            if bpp == '0':
                p = struct.unpack_from('<H', d, (y * w + x) * 2)[0]
                c = bytes(((p >> s & 31) * 255 // 31) for s in (0, 5, 10))
            else:
                c = d[(y * w + x) * 3:][:3]
            f += c * escala
        filas += [bytes(f)] * escala
    destino = os.path.join(os.path.dirname(ruta), nombre + '.png')
    png(destino, w * escala, h * escala, filas); os.remove(ruta); return destino

def main():
    a = argparse.ArgumentParser(); a.add_argument('cue'); a.add_argument('guion'); a.add_argument('salida')
    a.add_argument('--bios', default='rapida'); a.add_argument('--limite', type=int, default=60); a.add_argument('--elf')
    a.add_argument('--velocidad', type=int, default=8, help='veces la velocidad real')
    a.add_argument('--estricto', action='store_true', help='tiempos de dibujo y fallos como en la consola real')
    a.add_argument('--espera', type=int, default=0, help='cuadros que el guion espera antes de empezar (cambia el azar)')
    a.add_argument('--arg', default='', help='dato libre para el guion (variable ARG)')
    a.add_argument('--sin-tarjeta', action='store_true', help='sin tarjeta de memoria en la ranura 1')
    a = a.parse_args(); os.makedirs(a.salida, exist_ok=True)
    sal = os.path.abspath(a.salida).replace('\\', '/') + '/'
    elf = a.elf or os.path.join(os.path.dirname(os.path.abspath(a.cue)), 'juego.elf'); sim = ''
    if os.path.exists(elf):
        r = subprocess.run([SDK + '/bin/mipsel-none-elf-nm', elf], capture_output=True, text=True).stdout
        sim = '\n'.join(f"sim['{l.split()[2]}']=0x{l.split()[0][-8:]}" for l in r.splitlines()
                        if len(l.split()) == 3 and l.split()[1] in 'bBdDsSgGrRtT' and "'" not in l)
    lua = sal + '_guion.lua'
    lib = os.path.join(os.path.dirname(os.path.abspath(a.guion)), 'comun.lua')     # ayudas comunes de los guiones
    biblioteca = open(lib, encoding='utf-8').read() if os.path.exists(lib) else ''
    open(lua, 'w', encoding='utf-8').write(f"SALIDA='{sal}'\nVELOCIDAD={a.velocidad}\nESTRICTO={str(a.estricto).lower()}\nSIN_TARJETA={str(a.sin_tarjeta).lower()}\nsim={{}}\nESPERA={a.espera}\nARG='{a.arg}'\n{sim}\n" + PRELUDIO + biblioteca + open(a.guion, encoding='utf-8').read())
    bios = REDUX + ('/openbios.bin' if a.bios == 'completa' else '/openbios-fastboot.bin')
    t = time.time()
    # La salida va a un archivo para no perderla si se corta. El lanzador deja un proceso hijo: si se pasa del
    # tiempo se cierra ese árbol (solo este emulador).
    with open(sal + '_salida.txt', 'w', encoding='utf-8', errors='replace') as f:
        r = subprocess.Popen([REDUX + '/pcsx-redux.exe', '-no-ui', '-no-webserver', '-no-gdb', '-noupdate', '-portable', sal,
                              '-bios', bios, '-iso', os.path.abspath(a.cue), '-run', '-stdout', '-dofile', lua],
                             stdout=f, stderr=subprocess.STDOUT, cwd=sal)
        try:
            cod = r.wait(timeout=a.limite)
        except subprocess.TimeoutExpired:
            subprocess.run(['taskkill', '/T', '/F', '/PID', str(r.pid)], capture_output=True)
            cod = 'LÍMITE DE TIEMPO'
    texto = open(sal + '_salida.txt', encoding='utf-8', errors='replace').read()
    if os.path.exists(sal + '_registro.txt'): texto += open(sal + '_registro.txt', encoding='utf-8', errors='replace').read()
    print('\n'.join(texto.splitlines()[-60:]))
    for f in sorted(os.listdir(sal)):
        if f.endswith('.raw'): print(convertir(sal + f))
    print(f'fin: {cod}, {time.time() - t:.0f} s')

if __name__ == '__main__': main()
