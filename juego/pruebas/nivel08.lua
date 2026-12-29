-- Nivel 8 «Todo sube», solo con el mando. ARG: '' solución | 'credencial' | 'atrapado' | 'caida' | 'fallo' (yerra el salto grande y reintenta) | 'atajo' (palanca escondida en planta baja: chorro fijo del segundo piso al de arriba)
local k = 0
local RES, SOM = 13, 14
local function guardar_resorte()
  if v('g_resorte_puesto') == 1 then elegir(13) toque('CIRCLE') esperar(50) end
end
local function alt() local _, y = pos() return y / 64 end
local function suelo() return v('g_beto_en_suelo') == 1 end
local function mira(n)
  print('  >', n, 'beto', celda('g_beto_x'), celda('g_beto_z'), 'h', alt(), 'e', estado(), 'punto', v('g_punto'), 'mapache', v('g_mapache_estado'),
        'saltos', v('g_saltos'), v('g_saltos_grandes'), 't', v('g_cuadros'))
end
local function foto(n) k = k + 1 captura(string.format('%02d_%s', k, n)) vigilar() mira(n) medir(n) end
local function rumbo(tx, tz, ...)
  pulsar(table.unpack(hacia(tx * 256 + 128 - sv('g_beto_x'), tz * 256 + 128 - sv('g_beto_z'), ...)))
end
-- va hacia (x, z) manteniendo los botones hasta que se cumpla la condición
local function volar(x, z, cond, n, ...)
  for _ = 1, n or 600 do
    if cond and cond() then pulsar() return true end
    local d = math.abs(sv('g_beto_x') - (x * 256 + 128)) + math.abs(sv('g_beto_z') - (z * 256 + 128))
    if d > 110 then rumbo(x, z, ...) else local t = { ... } pulsar(table.unpack(t)) end
    coroutine.yield()
    if TRAZA and _ % 4 == 0 and _ < 160 then print('     ', _, celda('g_beto_x'), celda('g_beto_z'), alt(), estado()) end
  end
  pulsar() mira('no se cumplió') return false
end
-- salto corto con dirección y después sigue hasta aterrizar
local function saltar(x, z, extra)
  for _ = 1, 8 do rumbo(x, z, 'CROSS', extra) coroutine.yield() end
end
-- deja el resorte delante, mirando a (dx, dz), y salta encima; vuela hasta (x, z)
local function resorte(px, pz, dx, dz, x, z, hmin)
  ir(px, pz, 'L1', 50) encarar(dx, dz) elegir(RES) toque('CIRCLE') esperar(50)
  comprobar(v('g_resorte_puesto') == 1, 'resorte puesto')
  local s = v('g_saltos')
  toque('CROSS', 8) esperar(10)
  comprobar(hasta(function() return v('g_saltos') > s end, 120, 'el resorte'), 'sale disparado')
  volar(x, z, function() return suelo() and alt() >= hmin end, 260)
end

-- Chorro: espera a que abra, sube hasta h y planea hasta (x, z)
local function chorro(vx, vz, h, x, z, hfin)
  ir(vx, vz + 0, 'L1', 60)
  local antes = v('g_beto_y')
  comprobar(hasta(function()
    pulsar('CROSS') return v('g_beto_y') > antes + 100
  end, 900, 'que abra el chorro'), 'el chorro lo levanta')
  volar(vx, vz, function() return alt() >= h end, 1200, 'CROSS')
  mira('arriba')
  volar(x, z, function() return suelo() and alt() >= hfin end, 700, 'CROSS')
end

local function a_la_torre()
  ir(10, 3.9) encarar(0, 1) toque('SQUARE') esperar(20)
  foto('resorte')
  resorte(7, 10.3, 0, 1, 7, 13.5, 16)
  comprobar(alt() >= 16, 'subió a la primera tarima') foto('piso_a')
  ir(7, 15) esperar(5)
  comprobar(v('g_punto') >= 1, 'primer punto de control')
  ir(4.9, 16) encarar(-1, 0) toque('SQUARE') esperar(20) foto('sombrilla')
end

local function al_piso_c()
  ir(9, 16) chorro(11, 17, 40, 11, 23, 32)
  comprobar(alt() >= 32, 'planeó hasta el segundo piso') foto('piso_c')
  ir(10, 24) esperar(5) comprobar(v('g_punto') >= 2, 'segundo punto de control')
end

local function al_piso_f()
  -- resorte en la tarima del oeste y de vuelta arriba por el escalón
  ir(8.6, 22.4) ir(7, 22.5) foto('escalon_abajo')
  ir(5.6, 22.8) mira('tarima')
  ir(4.9, 27.3, 'L1', 40) encarar(1, 0) guardar_resorte() elegir(RES) toque('CIRCLE') esperar(50)
  comprobar(v('g_resorte_puesto') == 1, 'resorte puesto en la tarima') foto('resorte_oeste')
  ir(5.5, 23, 'L1') mira('al pie')
  saltar(7, 23) volar(7, 23, function() return suelo() and alt() >= 27 end, 120)
  mira('escalon')
  saltar(9, 23) volar(9, 23, function() return suelo() and alt() >= 32 end, 120)
  comprobar(alt() >= 32, 'volvió arriba por el escalón')
  ir(9.5, 27.3, 'L1', 40) mira('borde')
  local s = v('g_saltos_grandes')
  if ARG == 'fallo' then
    local n = v('g_reintentos')
    volar(5.5, 23, function() return v('g_reintentos') > n end, 300, 'R1')   -- salta desviado al sur: no cae en el resorte
    esperar(20) mira('reintento')
    comprobar(v('g_reintentos') > n and alt() >= 32, 'vuelve al borde para reintentar, sin recorrer nada')
    esperar(30) foto('reintento')
    ir(9.5, 27.3, 'L1', 40)
  end
  volar(5, 27.3, function() return v('g_saltos_grandes') > s or (suelo() and alt() < 30) end, 200, 'R1')
  mira('tras la caida') print('  resorte en', celda('g_resorte_x'), celda('g_resorte_z'))
  comprobar(v('g_saltos_grandes') > s, 'salto grande')
  volar(6, 30, function() return suelo() and alt() >= 40 end, 300)
  comprobar(alt() >= 40, 'llegó al piso de arriba') foto('piso_f')
  ir(8, 30) esperar(5) comprobar(v('g_punto') >= 3, 'tercer punto de control')
end

correr_guion(function()
  al_nivel(8)
  comprobar(mem8(mem32(sim.niveles + 4 * v('g_nivel')) + 4) == 8, 'es el nivel 8')
  if ARG == 'atajo' then
    ir(22, 18.7) ir(22, 19.35, 'L1', 40) encarar(0, 1) toque('SQUARE') esperar(30) foto('palanca')
    ir(10, 8)
  end
  a_la_torre()
  al_piso_c()
  if ARG == 'atrapado' then
    local r = v('g_reapariciones')
    ir(18, 24, nil, 90) mira('a la vista')
    hasta(function() return v('g_atrapado') > 0 end, 900, 'que lo vea') esperar(90) foto('vuelta')
    comprobar(v('g_atrapado') > 0, 'desde el balcón lo atrapa si se queda a la vista')
    comprobar(alt() >= 32, 'vuelve al punto de control, sin bajar')
    return
  end
  if ARG == 'atajo' then
    chorro(11, 25.5, 46, 8, 30.5, 40) foto('por_el_atajo')
    comprobar(alt() >= 40, 'llegó al piso de arriba sin el salto grande')
    ir(8, 30) esperar(5) comprobar(v('g_punto') >= 3, 'tercer punto de control')
    return
  end
  al_piso_f()
  if ARG == 'credencial' then
    ir(5.5, 31) chorro(4, 31, 56, 8, 34, 52) foto('cornisa')
    volar(10, 34, function() return v('g_credencial') == 1 end, 400)
    comprobar(v('g_credencial') == 1, 'credencial recogida') foto('credencial')
    return
  end
  ir(10.5, 31) chorro(12, 31, 57.5, 17, 31, 54)
  comprobar(alt() >= 54, 'planeó hasta lo más alto') foto('cima')
  ir(16, 31) esperar(5) comprobar(v('g_punto') >= 4, 'último punto de control')
  if ARG == 'caida' then
    volar(16, 24, function() return v('g_reapariciones') > 0 end, 900)
    esperar(30) foto('vuelta')
    comprobar(alt() >= 54, 'una caída solo cuesta volver al punto de control')
    return
  end
  -- galleta no hace falta: se le llega agachado
  ir(celda('g_mapache_x') - .7, celda('g_mapache_z'), 'L1', 45) encarar(1, 0) toque('SQUARE') esperar(10) foto('en_brazos')
  comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'atrapó al mapache')
  ir(22, 29.5, nil, 80) mira('borde sur')
  volar(27, 4.5, function() return suelo() and alt() <= 10 end, 2000, 'CROSS')
  foto('abajo')
  if v('g_resuelto') == 0 then ir(28.3, 4) end esperar(40) foto('entregado')
  comprobar(v('g_resuelto') == 1, 'nivel resuelto')
  esperar(60) foto('remate')
end)
