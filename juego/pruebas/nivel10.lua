-- Nivel 10, solo con el mando. ARG: '' solución | 'credencial' | 'atrapado'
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
local function P() local x, y, z = pos() return x, y, z end
local function iman(hacia_x, hacia_z, cond, limite, que)
  encarar(hacia_x, hacia_z)
  pulsar('CIRCLE')
  local ok = false
  for _ = 1, limite or 500 do if cond() then ok = true break end coroutine.yield() end
  pulsar() esperar(20)
  if not ok then print('imán sin efecto:', que) end
  return ok
end
local function quieta()         -- espera a que la balsa se detenga
  local ax, az, n = 0, 0, 0
  return function()
    local x, z = v('g_balsa_x'), v('g_balsa_z')
    if x == ax and z == az then n = n + 1 else n = 0 end
    ax, az = x, z
    return n > 30
  end
end
local function balsa(dx, dz, nombre)
  iman(dx, dz, quieta(), 600, nombre)
  print('balsa en', celda('g_balsa_x'), celda('g_balsa_z'), 'beto', celda('g_beto_x'), sv('g_beto_y'), celda('g_beto_z'))
end

local function casillero_iman()
  ir(5, 3) encarar(-1, 0) toque('SQUARE') esperar(20)
  comprobar(v('g_aparato') == AP.IMAN, 'tiene el imán') foto('iman')
end

local function canal()
  ir(17, 6.2) iman(0, 1, function() return sv('g_cajon_m1y') == 512 end, 500, 'cajón 1') foto('cajon1')
  iman(0, 1, function() return sv('g_cajon_m2y') == 512 end, 500, 'cajón 2') foto('cajon2')
  comprobar(sv('g_cajon_m1y') == 512 and sv('g_cajon_m2y') == 512, 'los dos cajones quedan de puente')
  ir(17, 4)
  for _ = 1, 150 do
    local x, _, z = pos()
    if z > 13 * 256 then break end
    local tx, tz = 17.5 * 256 - x, z + 700 - z
    if z > 6.7 * 256 and z < 8.4 * 256 then pulsar(table.unpack(hacia(tx, tz, 'R1', 'CROSS'))) else pulsar(table.unpack(hacia(tx, tz, 'R1'))) end
    coroutine.yield()
  end
  pulsar() esperar(30) foto('cruzado')
  comprobar(celda('g_beto_z') > 10.5 and v('g_reapariciones') == 0, 'cruza el canal (z ' .. celda('g_beto_z') .. ')')
end

local function al_islote()
  elegir(AP.IMAN)
  ir(8, 13) ir(6.5, 15.5) parar() foto('en_balsa')
  balsa(1, 0, 'poste A')
  comprobar(celda('g_balsa_x') > 9.5, 'el poste tira de la balsa hacia el este')
  balsa(0, 1, 'poste B')
  comprobar(celda('g_balsa_z') > 19, 'la balsa sube al norte') foto('balsa_norte')
  balsa(1, 0, 'poste C')
  comprobar(celda('g_balsa_x') > 13.8, 'la balsa toca el islote') foto('balsa_islote')
  ir(16.6, 20.6)
  comprobar(celda('g_beto_x') > 15.6 and sv('g_beto_y') == 768, 'pisa el islote')
end

local function lejos()          -- Don Tejón está en la punta oeste de la orilla norte
  return hasta(function() return sv('g_tejon_z') > 28 * 256 and sv('g_tejon_x') < 26 * 256 end, 3600, 'que Don Tejón se aleje')
end
local function corre(lista)
  for _, p in ipairs(lista) do ir(p[1], p[2], 'R1', 90) end
end
local function galletas()
  por({ { 22, 12.3 } })
  lejos()
  corre({ { 29, 12 }, { 36.5, 12.5 }, { 36.5, 28 }, { 40.5, 31.3 } })
  ir(40, 32.2) encarar(0, 1) toque('SQUARE') esperar(20)
  comprobar(v('g_galletas') == 5, 'toma las galletas') foto('galletas')
  lejos()
  corre({ { 36.5, 28 }, { 36.5, 12.5 }, { 29, 12 }, { 22, 12.3 } })
end

local function grua()
  toque('TRIANGLE') esperar(20) foto('consola_grua')
  comprobar(v('g_pantalla') == PANTALLA.CAMARA, 'consola abierta')
  toque('CROSS') esperar(30) foto('grua_en_marcha') esperar(60)
end

correr_guion(function()
  al_numero(10)
  esperar(20)
  casillero_iman()
  canal()
  if ARG == 'atrapado' then
    local r = v('g_reapariciones')
    hasta(function() return false end, 10)
    ruta({ { 22, 12 } }) ir(29, 13) hasta(function() return v('g_reapariciones') > r end, 2400, 'que lo atrape')
    comprobar(v('g_reapariciones') > r, 'lo atrapan y vuelve al punto de control')
    esperar(60) foto('tras_atrapado')
    comprobar(v('g_aparato') == AP.IMAN and sv('g_cajon_m1y') == 512, 'conserva el imán y el puente')
    return
  end
  if ARG == 'credencial' then
    ir(8, 13) ir(6.5, 15.5) parar()
    balsa(0, 1, 'poste H')
    comprobar(v('g_credencial') == 1, 'credencial bajo el muelle') foto('muelle')
    return
  end
  galletas()
  al_islote()
  dejar(AP.GALLETAS, 16.8, 21, 1, 0) foto('galleta_en_jaula')
  comprobar(hasta(function() return sv('g_jaula_map') == 0 end, 900, 'que entre en la jaula'), 'el mapache entra en la jaula')
  foto('en_jaula')
  grua()
  comprobar(celda('g_jaula_z') > 29, 'la grúa lo deja en la orilla norte (z ' .. celda('g_jaula_z') .. ')')
  grua()
  comprobar(celda('g_jaula_z') < 14, 'segunda vez: orilla sur') foto('entregada_sur')
  elegir(AP.IMAN)
  ir(15, 20.6) parar()
  balsa(-1, 0, 'poste D')
  balsa(0, -1, 'poste E')
  foto('de_vuelta')
  por({ { 10, 13.5 }, { 16, 12.5 }, { 24, 12 } })
  comprobar(celda('g_beto_z') < 15, 'vuelve a la orilla sur')
  print('jaula', celda('g_jaula_x'), celda('g_jaula_z'), v('g_mapache_estado'))
  ir(26.5, 12, nil, 40) encarar(1, 0) toque('SQUARE') esperar(10) foto('lo_saca')
  comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'lo saca de la jaula sin chillido')
  por({ { 18, 12.5 }, { 11, 12 }, { 8, 12 } })
  esperar(60) foto('entregado')
  comprobar(v('g_resuelto') == 1, 'nivel resuelto')
  print('atrapado', v('g_atrapado'), 'visto', v('g_visto'))
  esperar(60) foto('remate')
end)
