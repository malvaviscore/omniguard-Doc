"""Juega varios niveles seguidos en la misma partida, sin atajos: entra por la consola, resuelve y guarda, como un jugador.
Une los guiones de cada nivel en uno solo. Llamar otra vez con la misma carpeta es apagar, encender y seguir.

  python pruebas/campana.py carpeta juego.elf "0 1 2 3" [variante] [límite]     variante: '' solución | ambas (credencial y, en el mismo intento, la solución)
"""
import os, re, subprocess, sys
AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(AQUI)
SALIDA, ELF, NIVELES = sys.argv[1], sys.argv[2], [int(x) for x in sys.argv[3].split()]
VAR = sys.argv[4] if len(sys.argv) > 4 else ''
LIMITE = sys.argv[5] if len(sys.argv) > 5 else '600'
GUION = {0: 'practica', 1: 'nivel1', 2: 'nivel2', 3: 'nivel3', **{n: f'nivel{n:02d}' for n in range(4, 15)}}

lua = r'''
local FS, CRED, correr, captura_real = {}, {}, correr_guion, captura
local actual = 0
function correr_guion(f) FS[#FS + 1] = f end
function captura(n)                       -- pocas fotos: las del final de cada nivel
  if n:find('resultado') or n:find('consola') or n:find('campana') then captura_real(string.format('n%02d_%s', actual, n)) end
end
local function insignias(num) return mem8(sim.progreso + 16 + 4 * num) end
local function a_la_consola()
  for _ = 1, 40 do
    local p = v('g_pantalla')
    if p == PANTALLA.CONSOLA then esperar(20) return true end
    if p == PANTALLA.RESULTADO then esperar(320) toque('CROSS')
    elseif p == PANTALLA.ESCENA or p == PANTALLA.CREDITOS then toque('START') end
    esperar(60)
  end
  return false
end
function al_nivel(num)                    -- como un jugador: sin abrir nada con los atajos
  comprobar(a_la_consola(), 'está en la consola')
  local zona, k = (num >= 1 and num <= 12) and math.floor((num - 1) / 3), 0
  while zona and v('g_pestana') ~= zona and k < 8 do toque('R1') k = k + 1 end
  k = 0
  while v('g_seleccion') ~= num and k < 12 do toque('DOWN') k = k + 1 end
  captura('consola_antes')
  toque('CROSS') esperar(10)
  comprobar(v('g_pantalla') == PANTALLA.INSTRUCCIONES, 'el nivel ' .. num .. ' está abierto')
  toque('CROSS') esperar(20)
  for _ = 1, 30 do
    if v('g_pantalla') == PANTALLA.JUEGO then break end
    if v('g_pantalla') == PANTALLA.ESCENA then toque('START') end
    esperar(10)
  end
  esperar(30)
end
'''
for n in NIVELES:
    t = open(f'{AQUI}/{GUION[n]}.lua', encoding='utf-8').read()
    lua += f'\n;(function()\n{t}\nend)()\n'
if VAR == 'ambas' and 1 in NIVELES:             # la credencial del nivel 1 tiene guion propio
    lua += '\nlocal guardar = correr_guion\nfunction correr_guion(f) CRED[1] = f end\n;(function()\n' + open(f'{AQUI}/credencial1.lua', encoding='utf-8').read() + '\nend)()\ncorrer_guion = guardar\n'
lua += f"\nlocal LISTA, VARIANTE = {{ {', '.join(map(str, NIVELES))} }}, '{VAR}'\n" + r'''
correr(function()
  a_consola() esperar(60)
  print('AL ENCENDER: insignias', v('g_total_insignias'), 'tarjeta', v('g_tarjeta')) captura('campana_inicio')
  for i, num in ipairs(LISTA) do
    actual = num
    ARG = VARIANTE == 'ambas' and 'credencial' or VARIANTE
    MAX = { cpu = 0, gpu = 0, muestras = 0, sobre420 = 0 }
    local antes, t = FALLOS, v('g_cuadros')
    ;(ARG == 'credencial' and CRED[num] or FS[i])()
    if VARIANTE == 'ambas' and v('g_pantalla') == PANTALLA.JUEGO and v('g_resuelto') == 0 then
      print('CREDENCIAL', v('g_credencial'))
      pulsar() esperar(40) toque('START') esperar(20) toque('DOWN') toque('CROSS') esperar(90)     -- pausa: volver al punto de control
      local entrar = al_nivel
      al_nivel, ARG = function() end, ''
      FS[i]()
      al_nivel = entrar
    end
    hasta(function() return v('g_pantalla') == PANTALLA.RESULTADO or v('g_pantalla') == PANTALLA.CONSOLA end, 1800, 'resultado de ' .. num)
    comprobar(a_la_consola(), 'vuelve a la consola tras el nivel ' .. num)
    comprobar(insignias(num) % 2 == 1, 'nivel ' .. num .. ' resuelto en la partida')
    print('NIVEL', num, 'fallos', FALLOS - antes, 'insignias', insignias(num), 'total', v('g_total_insignias'), 'tarjeta', v('g_tarjeta'),
          'max cpu', MAX.cpu, 'gpu', MAX.gpu, 'sobre420', MAX.sobre420, 'de', MAX.muestras)
  end
end)
'''
os.makedirs(SALIDA, exist_ok=True)
g = f'{SALIDA}/_campana.lua'
open(g, 'w', encoding='utf-8').write(open(f'{AQUI}/comun.lua', encoding='utf-8').read() + lua)
r = subprocess.run([sys.executable, RAIZ + '/herramientas/probar.py', RAIZ + '/disco/OmniGuard-Operacion-Mapache.cue', g, SALIDA, '--elf', ELF,
                    '--estricto', '--limite', LIMITE], capture_output=True, text=True, encoding='utf-8', errors='replace',
                   env={**os.environ, 'PYTHONUTF8': '1'})
reg = open(SALIDA + '/_registro.txt', encoding='utf-8', errors='replace').read()
print('\n'.join(l for l in reg.splitlines() if re.match('NIVEL|MAL|FALLOS|ERROR|AL ENC|VIGIL|no lleg|se acab', l)))
print(r.stdout.splitlines()[-1] if r.stdout else r.stderr[-800:])
