-- Nivel 11, solo con el mando. ARG: '' solución | 'atajo' (persigue por las tablas del medio) | 'credencial' | 'atrapado'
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
local function W(k) return sv(k) end
local function empujar(dx, dz, celdas)          -- agarra el cajón que tiene delante y lo empuja
  encarar(dx, dz)
  for _ = 1, 12 do pulsar(table.unpack(hacia(dx, dz))) coroutine.yield() end
  pulsar('SQUARE') esperar(8)
  local x0, _, z0 = pos()
  for _ = 1, 300 do
    local x, _, z = pos()
    if math.abs(x - x0) + math.abs(z - z0) >= celdas * 256 - 6 then break end
    pulsar(table.unpack(hacia(dx, dz, 'SQUARE'))) coroutine.yield()
  end
  pulsar() esperar(30)
end
local function bateria()
  por({ { 19.8, 29 } })
  empujar(1, 0, 2)
  ir(21.5, 30.3) ir(23, 30.3)
  empujar(0, -1, 2)
  foto('cajon_al_taller')
  ir(23, 29.5)
  for n = 1, 240 do
    local _, y = pos()
    if y >= 1340 and estado() <= 3 then break end
    if n % 24 < 12 then pulsar(table.unpack(hacia(0, -1, 'CROSS'))) else pulsar(table.unpack(hacia(0, -1))) end
    coroutine.yield()
  end
  pulsar() esperar(30)
  local _, y = pos()
  comprobar(y >= 1340, 'sube al techo del taller (y ' .. y .. ')') foto('en_el_taller')
  hasta(function() return celda('g_tejon_x') < 17 and celda('g_tejon_z') > 33 end, 2500, 'que Don Tejón vuelva a su puesto')
  ir(25, 24.4) encarar(0, -1) toque('SQUARE') esperar(20)
  comprobar(v('g_bateria') == 1, 'toma la batería')
end
local function porton()
  ir(27, 21) por({ { 27, 15 } }) encarar(0, -1) toque('SQUARE') esperar(50) foto('portón')
end
local function al_volante()
  por({ { 27, 20.5 }, { 18, 21 } })
  ir(17.2, 21) encarar(-1, 0) toque('SQUARE') esperar(12) toque('SQUARE') esperar(12)
  comprobar(v('g_fase') == 1, 'sube al vehículo y empieza la persecución') foto('al_volante')
end
local VUELTA = { { 8, 25 }, { 8, 36 }, { 9, 47 }, { 13, 53 }, { 21, 55 }, { 31, 55 }, { 42, 54 }, { 51, 52 }, { 55, 46 }, { 56, 36 },
  { 55, 26 }, { 55, 15 }, { 51, 9 }, { 42, 7 }, { 31, 8 }, { 20, 9 }, { 10, 11 }, { 8, 17 } }
local ATAJO = { { 8, 25 }, { 8, 36 }, { 9, 47 }, { 14, 48.5 }, { 24, 48.5 }, { 31, 48.5 }, { 38, 48.5 }, { 49, 48.5 }, { 55, 46 }, { 56, 36 },
  { 55, 26 }, { 55, 15 }, { 51, 9 }, { 42, 7 }, { 31, 8 }, { 20, 9 }, { 10, 11 }, { 8, 17 } }
local por_las_tablas = false
if ARG == 'atajo' then VUELTA = ATAJO end
local function volante(tx, tz)                  -- un paso de manejo hacia (tx, tz)
  local x, z = W('g_auto_x'), W('g_auto_z')
  local a = math.atan2(tx - x, tz - z) * 2048 / math.pi
  local d = (a - W('g_auto_giro') + 2048) % 4096 - 2048
  local b = { 'CROSS' }
  if d > 60 then b[2] = 'RIGHT' elseif d < -60 then b[2] = 'LEFT' end
  pulsar(table.unpack(b))
end
local function perseguir(limite)
  local golpes, foton = 0, 0
  for n = 1, limite or 5400 do
    if v('g_fase') ~= 1 then break end
    local x, z = W('g_auto_x'), W('g_auto_z')
    local cx, cz = W('g_carro_x'), W('g_carro_z')
    local tx, tz = cx, cz
    if (cx - x) ^ 2 + (cz - z) ^ 2 > 1100 ^ 2 then
      local mejor, md = 1, 1e18
      for i, p in ipairs(VUELTA) do
        local d = (p[1] * 256 + 128 - x) ^ 2 + (p[2] * 256 + 128 - z) ^ 2
        if d < md then mejor, md = i, d end
      end
      local p = VUELTA[mejor % #VUELTA + 1]
      tx, tz = p[1] * 256 + 128, p[2] * 256 + 128
    end
    volante(tx, tz)
    if x > 28 * 256 and x < 35 * 256 and z > 47.5 * 256 and z < 50.5 * 256 then por_las_tablas = true end
    coroutine.yield()
    if n == 90 or n == 300 then foto('persecución') end
    if v('g_golpes') > golpes then golpes = v('g_golpes') foto('golpe' .. golpes) end
    if n % 300 == 0 then print('auto', x / 256, z / 256, 'carro', cx / 256, cz / 256, 'golpes', v('g_golpes'), 'trabado', v('g_trabado')) end
    if n % 60 == 0 then vigilar() medir('manejando') end
  end
  pulsar() esperar(100)
end
local function guardar_mapache()
  comprobar(v('g_golpes') >= 3 and v('g_fase') == 2, 'tres golpes: el carrito se estrella') foto('estrellado')
  ir(52.5, 32.2, nil, 90) encarar(0, -1) toque('SQUARE') esperar(30)
  print('mapache', v('g_mapache_estado'), 'mochila', v('g_mochila'), 'aparato', v('g_aparato'))
  comprobar(v('g_mochila') == 1, 'mapache guardado') foto('mochila')
  ir(50, 33.5) encarar(0, 1) toque('SQUARE') esperar(30)
  comprobar(v('g_aparato') == AP.PATINES, 'toma los patines') foto('patines')
end
local function saltar_quebrada(z)
  elegir(AP.PATINES)
  ir(50.5, z, 'R1') encarar(-1, 0)
  toque('CIRCLE')
  for n = 1, 90 do
    local x, y = pos()
    if x < 37 * 256 and estado() <= 3 then break end
    pulsar(table.unpack(hacia(-1, 0))) coroutine.yield()
    if n % 6 == 0 then print('salto', x / 256, y, estado()) end
  end
  toque('CIRCLE')               -- apaga los cohetes al otro lado
  pulsar() esperar(45)
end
correr_guion(function()
  al_numero(11)
  esperar(20)
  foto('inicio')
  bateria()
  porton()
  al_volante()
  if ARG == 'atrapado' then
    for _ = 1, 120 do volante(8 * 256, 30 * 256) coroutine.yield() end
    pulsar() esperar(6)
    toque('START') esperar(20) foto('pausa')
    toque('DOWN') toque('CROSS') esperar(40) toque('CROSS') esperar(60)
    comprobar(v('g_fase') == 0, 'vuelve al punto: la persecución se reinicia en el depósito')
    comprobar(v('g_bateria') == 1, 'conserva la batería') foto('reiniciado')
    al_volante()
    return
  end
  perseguir()
  if ARG == 'atajo' then comprobar(por_las_tablas, 'cruzó el agua por las tablas del atajo') end
  guardar_mapache()
  hasta(function() return celda('g_tejon_x') < 15 and celda('g_tejon_z') > 33 and math.abs(v('g_tejon_giro') - 1024) < 200 end,
    3600, 'que Don Tejón se vaya al fondo del depósito')
  if ARG == 'credencial' then
    local c = v('g_reapariciones')
    ir(49, 33.5, 'R1') ir(49, 39, 'R1')
    saltar_quebrada(40)
    if v('g_credencial') == 0 then ir(38.5, 40) end
    comprobar(v('g_credencial') == 1 and v('g_reapariciones') == c, 'con impulso llega a la credencial') foto('credencial')
    return
  end
  local caidas = v('g_reapariciones')
  saltar_quebrada(32)
  comprobar(celda('g_beto_x') < 38 and v('g_reapariciones') == caidas, 'salta el puente roto (x ' .. celda('g_beto_x') .. ')') foto('salto')
  for _, p in ipairs({ { 31, 29.5 }, { 30, 20 }, { 23, 19 }, { 17, 16 } }) do ir(p[1], p[2], 'R1', 90) end
  esperar(90)
  comprobar(v('g_resuelto') == 1, 'nivel resuelto') foto('entregado')
  esperar(60) foto('remate')
  esperar(60) foto('remate2')
end)
