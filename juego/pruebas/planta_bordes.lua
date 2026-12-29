-- Niveles 7 a 9: casos límite. Coloca a Beto escribiendo en memoria (no es una prueba de recorrido).
-- ARG: 'relojes' | 'vapor' | 'resorte' | 'pistas7' | 'pistas8' | 'pistas9' | 'mapache9'
local ffi = require('ffi')
local mem = PCSX.getMemPtr()
local function escribir(dir, valor) ffi.cast('int32_t *', mem + (dir % 0x200000))[0] = valor end
local function colocar(cx, cz, h)
  local x, z, y = math.floor(cx * 256 + 128), math.floor(cz * 256 + 128), h * 64
  local b = sim.beto
  escribir(b + 0, x) escribir(b + 4, y) escribir(b + 8, z)
  escribir(b + 12, x * 16) escribir(b + 16, y * 16) escribir(b + 20, z * 16)
  esperar(20)
end
local function alt() local _, y = pos() return y / 64 end
local function celda_(k) return sv(k) / 256 - .5 end
local function datos(n)
  print('  >', n, 'beto', celda_('g_beto_x'), celda_('g_beto_z'), 'h', alt(), 'relojes', v('g_relojes'), v('g_reloj_estado'), celda_('g_reloj_x'), celda_('g_reloj_z'),
        'resorte', v('g_resorte_puesto'), 'mapache', v('g_mapache_estado'), celda_('g_mapache_x'), celda_('g_mapache_z'), 'destrabados', v('g_destrabados'))
  captura(n)
end
local function ir_nivel(num)
  for i = 0, 12 do if mem8(mem32(sim.niveles + 4 * i) + 4) == num then al_nivel(num) esperar(120) return end end
end
local function subir(x, z, h, n)           -- se para sobre un chorro con Cruz apretada y anota la altura máxima
  colocar(x, z, h)
  local m = 0
  for i = 1, n or 500 do pulsar('CROSS') coroutine.yield() m = math.max(m, alt()) if i % 90 == 89 then pulsar() coroutine.yield() end end
  pulsar() esperar(60) return m
end

correr_guion(function()
  if ARG == 'relojes' then
    ir_nivel(7)
    colocar(9, 3.9, 12) encarar(0, 1) toque('SQUARE') esperar(20)
    comprobar(v('g_relojes') == 2, 'tiene los relojes')
    -- contra una pared
    colocar(16, 1, 12) encarar(0, -1) elegir(12) toque('CIRCLE') esperar(30) datos('reloj_pared')
    comprobar(v('g_relojes') == 1 and celda_('g_reloj_z') > 0.4, 'contra la pared no se mete en ella')
    esperar(500)
    -- en el borde de la tarima, mirando hacia afuera
    colocar(35, 11.1, 14) encarar(0, -1) elegir(12) toque('CIRCLE') esperar(60) datos('reloj_borde')
    comprobar(v('g_reloj_estado') > 0, 'en el borde queda apoyado')
    esperar(600)
    -- al agua (charco puesto solo para esta prueba)
    colocar(9, 3.9, 12) encarar(0, 1) elegir(12) toque('CIRCLE') esperar(60)
    local antes = v('g_relojes')
    comprobar(antes == 2, 'con los dos en la mano')
    colocar(19, 2, 12) encarar(0, 1) elegir(12)
    for _ = 1, 10 do pulsar(table.unpack(hacia(0, 1000))) coroutine.yield() end
    local b = hacia(0, 1000) b[#b + 1] = 'CIRCLE'
    for _ = 1, 4 do pulsar(table.unpack(b)) coroutine.yield() end
    pulsar() esperar(14) datos('reloj_lanzado') esperar(60) datos('reloj_agua')
    comprobar(v('g_relojes') == antes, 'en el agua se hunde y vuelve a la mano')
    -- correr con el mapache en brazos
    colocar(celda_('g_mapache_x') + .7, celda_('g_mapache_z'), 12) encarar(-1, 0) toque('SQUARE') esperar(20)
    comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'mapache en brazos')
    for _ = 1, 90 do pulsar(table.unpack(hacia(1000, 0, 'R1'))) coroutine.yield() end
    pulsar() datos('corre_con_mapache')
  elseif ARG == 'vapor' then
    ir_nivel(8)
    local sin = subir(11, 17, 16)
    comprobar(sin < 20, 'sin sombrilla el chorro no lo sube') print('  máximo sin sombrilla', sin)
    colocar(4.9, 16, 16) encarar(-1, 0) toque('SQUARE') esperar(30)
    local s4 = subir(24, 12, 4) print('  s4 sube hasta', s4) comprobar(s4 >= 18, 'el chorro este 4 sube')
    local s5 = subir(16, 9, 4) print('  s5 sube hasta', s5) comprobar(s5 >= 18, 'el chorro este 5 sube')
    datos('chorros_este')
  elseif ARG == 'resorte' then
    ir_nivel(8)
    colocar(10, 3.9, 4) encarar(0, 1) toque('SQUARE') esperar(20)
    -- mapache: se deja el resorte y se le apoya el mapache encima
    colocar(19, 31, 54) encarar(-1, 0) elegir(13) toque('CIRCLE') esperar(50)
    comprobar(v('g_resorte_puesto') == 1, 'resorte puesto')
    colocar(celda_('g_mapache_x') - .7, celda_('g_mapache_z'), 54) encarar(1, 0) toque('SQUARE') esperar(20)
    comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'mapache en brazos')
    colocar(19, 31, 54) encarar(-1, 0) toque('SQUARE')
    local vuela = hasta(function() return v('g_mapache_estado') == MAP.VUELA end, 120, 'que salte')
    datos('resorte_mapache') comprobar(vuela, 'el resorte lanza al mapache')
    local baja = hasta(function() return v('g_mapache_estado') ~= MAP.VUELA end, 900, 'que aterrice')
    datos('mapache_cae') comprobar(baja, 'el mapache aterriza')
    -- cajón (puesto solo para esta prueba): se empuja sobre el resorte
    colocar(16, 5, 4) encarar(1, 0) elegir(13) if v('g_resorte_puesto') == 1 then toque('CIRCLE') esperar(50) end
    colocar(15, 5, 4) encarar(1, 0) toque('CIRCLE') esperar(50) datos('resorte_antes')
    colocar(18.9, 5, 4) encarar(-1, 0)
    for _ = 1, 240 do pulsar('SQUARE', table.unpack(hacia(-1000, 0))) coroutine.yield() if v('g_resorte_puesto') == 0 then break end end
    pulsar() esperar(90) datos('resorte_cajon')
    comprobar(v('g_resorte_puesto') == 0, 'al recibir el cajón el resorte se guarda')
  elseif ARG == 'mapache9' then
    ir_nivel(9)
    colocar(27, 10.3, 12) encarar(0, 1) toque('SQUARE') esperar(40)
    colocar(5, 10.3, 12)
    toque('TRIANGLE') esperar(30) toque('RIGHT') esperar(20) toque('RIGHT') esperar(30) toque('CROSS') esperar(30) toque('CIRCLE')
    local x, z, salto = sv('g_mapache_x'), sv('g_mapache_z'), 0
    for _ = 1, 1800 do
      coroutine.yield()
      local a, b = sv('g_mapache_x'), sv('g_mapache_z')
      salto = math.max(salto, math.abs(a - x) + math.abs(b - z)) x, z = a, b
    end
    print('  mayor salto por cuadro (unidades)', salto) datos('mapache_va_a_la_luz')
    comprobar(salto < 128, 'no se teletransporta')
  else
    ir_nivel(tonumber(ARG:sub(-1)))
    for k = 1, 3 do toque('SELECT') esperar(170) datos(ARG .. '_' .. k) esperar(120) end
  end
end)
