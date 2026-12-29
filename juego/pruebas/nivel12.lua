-- Nivel 12, solo con el mando. ARG: '' solución | 'veletas' (solución sin esperar el viento) | 'a_pie' (baja al mapache en brazos, sin globo) | 'credencial' | 'todo' (credencial y solución) | 'atrapado'
-- Ayudas de los guiones de la zona Perímetro (se cargan después de comun.lua con dofile).
AP.IMAN, AP.PATINES, AP.GLOBOS, AP.SOMBRILLA = 16, 17, 18, 14
function al_numero(num)       -- entra al nivel por su número, esté donde esté en la lista
  for i = 0, 30 do
    if mem8(mem32(sim.niveles + 4 * i) + 4) == num then al_nivel(num) return end
  end
end
local k = 0
function foto(n)
  k = k + 1
  captura(string.format('%02d_%s', k, n))
  vigilar()
  medir(n)
end
local function info(t)
  local x, y, z = pos()
  print('pos', t, x / 256 - .5, y, z / 256 - .5, 'globo', celda('g_globo_x'), sv('g_globo_y'), celda('g_globo_z'), v('g_globo_n'),
    'caja', celda('g_cajon_g_x'), sv('g_cajon_g_y'), celda('g_cajon_g_z'), 'viento', v('g_viento'), v('g_viento_falta'))
end
local VELETAS = { { 10, 13 }, { 16, 34 }, { 35, 37 } }
local function girar_veleta(f, falta)   -- va a la veleta más cercana y la gira hasta que sople f, y vuelve
  if v('g_viento') == f and v('g_viento_falta') > falta - 45 then return end
  local x, _, z = pos()
  local ox, oz = x / 256 - .5, z / 256 - .5
  local w, md = VELETAS[1], 1e9
  for _, p in ipairs(VELETAS) do
    local d = (p[1] - ox) ^ 2 + (p[2] - oz) ^ 2
    if d < md then w, md = p, d end
  end
  ir(w[1], w[2] - 0.6, nil, 40) encarar(0, 1)
  local n = 0
  while n < 4 and v('g_viento') ~= f do toque('SQUARE') esperar(100) n = n + 1 end
  local bx, _, bz = pos()
  print('veleta', w[1], w[2], 'beto', bx / 256 - .5, bz / 256 - .5, 'toques', n, 'viento', v('g_viento'), v('g_viento_falta'))
  ir(ox, oz)
end
local function viento(f, falta)         -- espera a que sople f y queden «falta» pasos (o menos)
  local t0 = v('g_cuadros')
  if ARG == 'veletas' then
    girar_veleta(f, falta)
    local ok = hasta(function() return v('g_viento') == f and v('g_viento_falta') <= falta and v('g_viento_falta') > falta - 90 end, 3000,
      'viento ' .. f)
    print('espera', v('g_cuadros') - t0)
    return ok
  end
  return hasta(function() return v('g_viento') == f and v('g_viento_falta') <= falta and v('g_viento_falta') > falta - 30 end, 3000,
    'viento ' .. f)
end
local function cortar()                 -- va debajo del globo y corta la cuerda
  for _ = 1, 300 do
    if v('g_globo_n') == 0 then break end
    local x, _, z = pos()
    local dx, dz = sv('g_globo_x') - x, sv('g_globo_z') - z
    if dx * dx + dz * dz < 200 ^ 2 then pulsar() esperar(4) toque('SQUARE') break end
    pulsar(table.unpack(hacia(dx, dz, 'R1'))) coroutine.yield()
  end
  pulsar() esperar(60)
end
local function globos_del_casillero()
  ir(6, 8) encarar(0, 1) toque('SQUARE') esperar(20)
  comprobar(v('g_aparato') == AP.GLOBOS, 'toma los globos') foto('globos')
end
local function cajon_escalon()
  ir(8.1, 8) ir(8.1, 15) encarar(-1, 0)
  viento(3, 205)
  toque('CIRCLE') esperar(10)
  comprobar(v('g_globo_n') == 1, 'ata el cajón a través de la reja') foto('cajon_atado')
  ir(10, 12, 'R1') ir(10.5, 9, 'R1')
  hasta(function() return celda('g_globo_z') <= 8.6 end, 700, 'que baje al sur')
  info('sur')
  for _ = 1, 500 do
    if celda('g_globo_x') >= 12.7 then break end
    local x = pos()
    if x < sv('g_globo_x') - 200 then pulsar(table.unpack(hacia(1, 0))) else pulsar() end
    coroutine.yield()
  end
  info('antes de cortar') foto('volando')
  cortar()
  info('cortado')
  comprobar(celda('g_cajon_g_x') > 12.3 and celda('g_cajon_g_x') < 13.7 and sv('g_cajon_g_y') == 768, 'el cajón queda de escalón')
end
local function subir_a()
  local cz = celda('g_cajon_g_z')
  ir(11.2, cz)
  for n = 1, 300 do
    local x, y, z = pos()
    local lx, lz = math.max(256, 15.5 * 256 - x), (cz + .5) * 256 - z          -- corrige hacia el centro del cajón
    if y >= 1400 and estado() <= 3 and x > 14 * 256 then break end
    if n % 22 < 12 then pulsar(table.unpack(hacia(lx, lz, 'CROSS'))) else pulsar(table.unpack(hacia(lx, lz))) end
    coroutine.yield()
  end
  pulsar() esperar(30) info('mesa A')
  local _, y = pos()
  comprobar(y >= 1400, 'sube a la meseta A') foto('meseta_a')
end
local function subir_b()
  ruta({ { 15, 14 }, { 15, 21 }, { 15, 27 }, { 15, 31.5 }, { 12, 34 } })
  local _, y = pos()
  comprobar(y >= 2290, 'sube a la meseta B (y ' .. y .. ')') foto('meseta_b')
  ir(7, 34) encarar(-1, 0) toque('SQUARE') esperar(20)
  comprobar(v('g_aparato') == AP.SOMBRILLA, 'toma la sombrilla')
end
local function planear()
  ir(14, 32) 
  viento(0, 340)
  local foton = false
  for n = 1, 400 do
    local x, y = pos()
    if x > 30 * 256 and estado() <= 3 then break end
    if x > 17.9 * 256 then pulsar(table.unpack(hacia(1, 0, 'R1', 'CROSS'))) else pulsar(table.unpack(hacia(1, 0, 'R1'))) end
    if x > 24 * 256 and not foton then foton = true foto('planeando') end
    coroutine.yield()
  end
  pulsar() esperar(30) info('mesa C')
  local x, y = pos()
  comprobar(x > 29 * 256 and y >= 1660 and y < 1800, 'planea hasta la meseta C') foto('meseta_c')
end
local function mapache_al_cielo()
  ir(40, 30) encarar(1, 0) toque('SQUARE') esperar(20)
  comprobar(v('g_galletas') == 5, 'toma las galletas')
  viento(2, 200)
  dejar(AP.GALLETAS, 37, 34.8, 0, 1)
  comprobar(hasta(function() return v('g_mapache_estado') == MAP.GALLETA end, 400, 'que coma'), 'el mapache se pone a comer')
  if ARG == 'a_pie' then return end
  elegir(AP.GLOBOS)
  print('estado mapache', v('g_mapache_estado'), v('g_aparato')) encarar(0, 1) viento(3, 355) if ARG == 'veletas' then ir(37, 34.8, nil, 40) encarar(0, 1) end toque('CIRCLE') esperar(10)
  info('atado')
  comprobar(v('g_globo_n') == 1, 'ata al mapache') foto('mapache_atado')
end
correr_guion(function()
  al_numero(12)
  esperar(20)
  foto('inicio')
  globos_del_casillero()
  cajon_escalon()
  subir_a()
  if ARG == 'atrapado' then
    local r = v('g_reapariciones')
    ir(23, 12, 'R1') ir(23, 22, 'R1') hasta(function() return v('g_reapariciones') > r end, 2400, 'que lo atrape')
    comprobar(v('g_reapariciones') > r, 'lo atrapan y vuelve al punto de control')
    esperar(60) foto('tras_atrapado') info('tras')
    comprobar(v('g_aparato') == AP.GLOBOS, 'conserva los globos')
    return
  end
  subir_b()
  planear()
  if ARG == 'credencial' or ARG == 'todo' then
    ir(celda('g_cred_x') > 30 and celda('g_cred_x') or 35, 31)
    hasta(function() return v('g_credencial') == 1 end, 2400, 'que pase el globo suelto')
    comprobar(v('g_credencial') == 1, 'atrapa la credencial del globo suelto') foto('credencial')
    if ARG == 'credencial' then return end
  end
  mapache_al_cielo()
  if ARG ~= 'a_pie' then
    hasta(function() return celda('g_globo_z') <= 23 end, 900, 'viaje al sur')
    info('sur')
    foto('viaje')
    cortar() info('cortado')
    comprobar(v('g_globo_n') == 0, 'corta la cuerda desde abajo') foto('soltado')
    hasta(function() return v('g_mapache_estado') ~= MAP.VUELA end, 300, 'que caiga')
  end
  for i = 1, 6 do
    local x, _, z = pos()
    local mx, mz = sv('g_mapache_x'), sv('g_mapache_z')
    local dx, dz = mx - x, mz - z
    if dx * dx + dz * dz > 150 ^ 2 then ir(mx / 256 - .5, mz / 256 - .5, 'R1', 140, 150) end
    local nx, _, nz = pos()
    encarar(sv('g_mapache_x') - nx, sv('g_mapache_z') - nz) toque('SQUARE') esperar(12)
    if v('g_mapache_estado') == MAP.BRAZOS then break end
  end
  comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'lo alza') foto('en_brazos')
  por({ { 31, 17 }, { 28, 10 }, { 24.5, 7 } })
  esperar(90)
  comprobar(v('g_resuelto') == 1, 'nivel resuelto') foto('entregado')
  esperar(60) foto('remate')
  esperar(60) foto('remate2')
end)
