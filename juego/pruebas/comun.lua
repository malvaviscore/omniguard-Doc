-- Ayudas comunes de los guiones de prueba. Los robots juegan solo con el mando; leen la memoria para saber
-- qué pasa, pero no escriben nada: el juego corre igual que en la consola.
PANTALLA = { TITULO = 0, CONSOLA = 1, OPCIONES = 2, JUEGO = 3, PAUSA = 4, VITRINA = 5, GUARDANDO = 6, CAMARA = 7, RESULTADO = 8,
             INSTRUCCIONES = 9, CONTROLES = 10, ESCENA = 11, CREDITOS = 12 }
EST = { QUIETO = 0, SIGILO = 1, CAMINA = 2, CORRE = 3, SALTA = 4, CAE = 5, ATERRIZA = 6, CUELGA = 7, TREPA = 8, EMPUJA = 9,
      CARGA = 10, LANZA = 11, APARATO = 12, ESCONDIDO = 13, ATRAPADO = 14, CELEBRA = 15, SENTADO = 16, HUNDE = 17 }
function v(k) return mem32(sim[k]) end
function sv(k) return mems32(sim[k]) end
function esperar(n) for _ = 1, n do coroutine.yield() end end
function toque(b) pulsar(b) esperar(6) pulsar() esperar(6) end
function medir(t)
  print(t, 'prims', v('g_prims'), 'cpu', v('g_tiempo_cuadro'), 'gpu', v('g_tiempo_gpu'), 'lentos', v('g_cuadros_lentos'),
        'descartados', v('g_descartados'), 'bytes', v('g_max_bytes'), 'caras', v('g_caras_dibujadas'), 'recortadas', v('g_caras_recortadas'),
        'tris', v('g_triangulos_figuras'), 'sect', v('g_sectores_vistos'),
        'T logica', v('g_t_logica'), 'cielo', v('g_t_cielo'), 'nivel', v('g_t_nivel'), 'obj', v('g_t_objetos'), 'fig', v('g_t_figuras'), '2d', v('g_t_2d'))
end
-- máximos de líneas por cuadro mientras el nivel está en pantalla
MAX = { cpu = 0, gpu = 0, muestras = 0, sobre420 = 0 }
function anotar_maximo()
  if v('g_pantalla') ~= PANTALLA.JUEGO or v('g_cuadros') < 60 then return end
  local c, g = v('g_tiempo_cuadro'), v('g_tiempo_gpu')
  if c > 1500 or g > 1500 then return end
  MAX.muestras = MAX.muestras + 1
  if c > MAX.cpu then MAX.cpu = c end
  if g > MAX.gpu then MAX.gpu = g end
  if c > 420 or g > 420 then MAX.sobre420 = MAX.sobre420 + 1 end
end
function informe()
  print('MAXIMOS cpu', MAX.cpu, 'gpu', MAX.gpu, 'muestras', MAX.muestras, 'sobre420', MAX.sobre420, 'lentos', v('g_cuadros_lentos'),
        'descartados', v('g_descartados'), 'bytes', v('g_max_bytes'))
  print('VIGILANCIA dentro_solido', v('g_dentro_solido'), 'fuera_mapa', v('g_fuera_mapa'), 'camara_dentro', v('g_cam_dentro'),
        'tapado_max_pasos', v('g_cam_tapado_max'), 'reapariciones', v('g_reapariciones'))
end
FALLOS = 0
function comprobar(cond, texto)
  if cond then print('BIEN  ' .. texto) else FALLOS = FALLOS + 1 print('MAL   ' .. texto) end
end
function correr_guion(f)
  local g = coroutine.create(function()
    while v('g_cuadros') < 40 or v('g_cuadros') > 1000000 do coroutine.yield() end
    esperar(ESPERA)
    f()
    pulsar()
    informe()
    print('FALLOS', FALLOS)
    terminar()
  end)
  local visto = 0
  function cuadro(n)
    if n % 7 == 0 then anotar_maximo() end
    if v('g_pantalla') == PANTALLA.JUEGO and v('g_visto') < 1000 and v('g_visto') ~= visto then
      visto = v('g_visto')
      print('LO VE: beto', sv('g_beto_x') / 256 - .5, sv('g_beto_z') / 256 - .5, 'tejon', sv('g_tejon_x') / 256 - .5, sv('g_tejon_z') / 256 - .5, 'giro', v('g_tejon_giro'), 'caja', v('g_caja'), 'est', v('g_tejon_estado'), 't', v('g_cuadros'))
    end
    local ok, e = coroutine.resume(g)
    if not ok then print('ERROR DEL GUION: ' .. tostring(e)) terminar() end
  end
end

-- ---------------------------------------------------------------- menús
function a_consola()
  if v('g_pantalla') == PANTALLA.TITULO then toque('START') esperar(20) end
  if v('g_pantalla') == PANTALLA.ESCENA then toque('START') esperar(20) end      -- la introducción se salta
end
local function atajo(b)               -- atajos de la consola para pruebas: L2 + R2 + botón
  pulsar('L2', 'R2') esperar(6) pulsar('L2', 'R2', b) esperar(6) pulsar() esperar(6)
end
function al_nivel(num)                -- num: número del nivel (0 práctica, 1 primero... 99 campo de pruebas)
  a_consola()
  esperar(10)
  num = num or 0
  if num == 99 then
    atajo('SQUARE')
  else
    atajo('SELECT')                   -- todo abierto, sin tocar la partida
    local zona = (num >= 1 and num <= 12) and math.floor((num - 1) / 3)
    local k = 0
    while zona and v('g_pestana') ~= zona and k < 8 do toque('R1') k = k + 1 end
    k = 0
    while v('g_seleccion') ~= num and k < 12 do toque('DOWN') k = k + 1 end
    toque('CROSS') esperar(10)        -- instrucciones
    toque('CROSS') esperar(20)
    if v('g_pantalla') == PANTALLA.ESCENA then toque('START') esperar(20) end   -- la escena de la zona se salta
  end
  local k = 0
  while v('g_pantalla') ~= PANTALLA.JUEGO and k < 20 do esperar(10) k = k + 1 end
  esperar(30)
end

-- ---------------------------------------------------------------- moverse
function pos() return sv('g_beto_x'), sv('g_beto_y'), sv('g_beto_z') end
function estado() return v('g_beto_estado') end
local OCHO = { { 'UP' }, { 'UP', 'RIGHT' }, { 'RIGHT' }, { 'DOWN', 'RIGHT' }, { 'DOWN' }, { 'DOWN', 'LEFT' }, { 'LEFT' }, { 'UP', 'LEFT' } }
-- botones de dirección hacia (dx, dz) del mundo, relativos a la cámara. Si la cámara se ladeó sola, el botón que ya está
-- puesto sigue apuntando adonde apuntaba (camara_mando): se mantiene si todavía sirve y, si no, se suelta para renovarlo.
local puesto = 0
function hacia(dx, dz, ...)
  local a = math.atan2(dx, dz) * 4096 / (2 * math.pi)
  local ladeado = sv('g_cam_ladeado')
  local i = math.floor((a - sv('g_cam_giro') + 256) / 512) % 8
  local b
  if ladeado ~= 0 then
    local d = (sv('g_cam_giro') - ladeado + puesto * 512 - a + 2048) % 4096 - 2048
    if math.abs(d) <= 320 then i = puesto elseif i == puesto then b = {} end
  end
  puesto = i
  b = b or { table.unpack(OCHO[i + 1]) }
  for _, x in ipairs({ ... }) do b[#b + 1] = x end
  return b
end
-- camina hasta el centro de la celda (cx, cz); devuelve true si llegó
function ir(cx, cz, extra, tol, limite)
  local tx, tz = math.floor(cx * 256 + 128), math.floor(cz * 256 + 128)
  tol = tol or 70
  for _ = 1, limite or 900 do
    local x, _, z = pos()
    local dx, dz = tx - x, tz - z
    local d = math.sqrt(dx * dx + dz * dz)
    if d <= tol then pulsar() return true end
    local lento = d < 160 and not extra
    if lento then pulsar(table.unpack(hacia(dx, dz, 'L1'))) else pulsar(table.unpack(hacia(dx, dz, extra))) end
    coroutine.yield()
  end
  pulsar()
  local x, y, z = pos()
  print('no llegó a', cx, cz, 'quedó en', x / 256 - .5, y, z / 256 - .5)
  return false
end
function parar() pulsar() esperar(24) end
-- gira la cámara con L2/R2 hasta un ángulo
function mirar(a)
  for _ = 1, 200 do
    local d = (a - sv('g_cam_giro') + 2048) % 4096 - 2048
    if math.abs(d) < 90 then break end
    pulsar(d > 0 and 'R2' or 'L2')
    coroutine.yield()
  end
  pulsar() esperar(30)
end

-- ---------------------------------------------------------------- Don Tejón y mapaches
TEJON = { DUERME = 1, VIGILA = 2, SOSPECHA = 3, PERSIGUE = 4, BUSCA = 5, REGRESA = 6, ATRAPA = 7, LANZA = 8 }
MAP = { COME = 0, SIGUE = 1, GALLETA = 2, SUSTO = 3, VUELVE = 4, QUIETO = 5, BRAZOS = 6, VUELA = 7, ATURDIDO = 8, CAJON = 9,
        ENTREGADO = 10 }
-- espera sin moverse hasta que se cumpla la condición
function hasta(cond, limite, que)
  pulsar()
  for _ = 1, limite or 1200 do if cond() then return true end coroutine.yield() end
  print('se acabó la espera:', que or '?')
  return false
end
-- recorre una lista de celdas {x, z}
function ruta(l, extra)
  for _, p in ipairs(l) do if not ir(p[1], p[2], extra, p[3]) then return false end end
  return true
end
-- camina unos pasos para quedar mirando hacia (dx, dz)
function encarar(dx, dz)
  for _ = 1, 5 do pulsar(table.unpack(hacia(dx, dz, 'L1'))) coroutine.yield() end
  parar()
end
function vigilar()
  local bx, by, bz = pos()
  print('  t', v('g_cuadros'), 'beto', bx / 256 - .5, by, bz / 256 - .5, 'e', estado())
  print('tejon', v('g_tejon_estado'), 'giro', v('g_tejon_giro'), 'det', v('g_tejon_det'), 'visto', v('g_visto'), 'atrapado', v('g_atrapado'),
        'mapache', v('g_mapache_estado'), sv('g_mapache_x') / 256 - .5, sv('g_mapache_z') / 256 - .5)
end

-- ---------------------------------------------------------------- aparatos
AP = { GALLETAS = 0, VENTILADOR = 1, CAJA = 2 }
function elegir(ap)
  for _ = 1, 4 do
    if v('g_aparato') == ap then return true end
    pulsar('CIRCLE') esperar(6) pulsar('CIRCLE', 'RIGHT') esperar(6) pulsar() esperar(8)
  end
  return v('g_aparato') == ap
end
-- va a (x, z), queda mirando hacia (dx, dz) y usa el aparato
function dejar(ap, x, z, dx, dz)
  elegir(ap)
  ir(x, z, nil, 40) parar() encarar(dx, dz)
  toque('CIRCLE') esperar(20)
end
function celda(k) return sv(k) / 256 - .5 end
-- camina hasta (x, z) pero se queda quieto mientras Don Tejón mira hacia Beto
function sin_que_lo_vea(x, z, limite)
  local tx, tz = x * 256 + 128, z * 256 + 128
  for _ = 1, limite or 1800 do
    local bx, _, bz = pos()
    if math.sqrt((tx - bx) ^ 2 + (tz - bz) ^ 2) < 80 then pulsar() return true end
    local dx, dz = bx - sv('g_tejon_x'), bz - sv('g_tejon_z')
    local a = math.atan2(dx, dz) * 2048 / math.pi
    local dif = math.abs((a - v('g_tejon_giro') + 2048) % 4096 - 2048)
    if v('g_tejon_estado') ~= TEJON.DUERME and (v('g_tejon_det') > 0 or (dif < 700 and math.sqrt(dx * dx + dz * dz) < 3600)) then pulsar()
    else pulsar(table.unpack(hacia(tx - bx, tz - bz))) end
    coroutine.yield()
  end
  pulsar()
  return false
end
function por(lista)
  for _, p in ipairs(lista) do
    if not sin_que_lo_vea(p[1], p[2]) then print('no llegó sin ser visto a', p[1], p[2]) end
  end
end
-- Don Tejón recién se vuelve hacia el rumbo a: es el momento de cruzar a sus espaldas
function turno(a, limite)
  local function en() return v('g_tejon_estado') == TEJON.VIGILA and math.abs((v('g_tejon_giro') - a + 2048) % 4096 - 2048) < 200 end
  hasta(function() return math.abs((v('g_tejon_giro') - a + 2048) % 4096 - 2048) > 600 end, limite or 900, 'que deje de mirar')
  return hasta(en, limite or 900, 'su turno')
end
