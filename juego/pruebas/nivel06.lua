-- Nivel 6 «Ascensor sin servicio», solo con el mando. ARG: '' solución | 'credencial' | 'atrapado' | órdenes: 'baja' 'solo_arriba' 'freno_antes' 'al_vacio' | 'volver'
local k = 0
local function movil(i) local b = sim.moviles + 72 * i return (mems32(b + 4) / 256) - .5, mems32(b + 8), (mems32(b + 12) / 256) - .5 end
local function mapache(i) local b = sim.mapaches + 440 * i return mems32(b + 384) / 256 - .5, mems32(b + 392) / 256 - .5, mem32(b + 400) end
local function foto(n)
  k = k + 1 captura(string.format('%02d_%s', k, n)) medir(n) vigilar()
  local bx, by, bz = pos() print('  beto', bx / 256 - .5, by, bz / 256 - .5) print('  c1', movil(1)) print('  c2', movil(2)) print('  m1', mapache(0))
  print('  soga1', sv('g_altura_a'), mem32(sim.g_balanza_libre), 'soga2', mems32(sim.g_altura_a + 4), mems32(sim.g_balanza_libre + 4), 'visto', v('g_visto'))
end
-- empuja el cajón i en la dirección (dx, dz) hasta que su coordenada llegue a la meta
local function empujar(i, dx, dz, meta)
  local x, _, z = movil(i)
  ir(x - dx * 1.05, z - dz * 1.05, nil, 40) parar() encarar(dx, dz)
  for _ = 1, 500 do
    local bx, _, bz = movil(i)
    if (dx > 0 and bx >= meta) or (dx < 0 and bx <= meta) or (dz > 0 and bz >= meta) or (dz < 0 and bz <= meta) then break end
    pulsar(table.unpack(hacia(dx, dz, 'SQUARE')))
    coroutine.yield()
  end
  pulsar() esperar(20)
end
-- salta caminando hacia (x, z)
local function saltar(x, z, n)
  local tx, tz = x * 256 + 128, z * 256 + 128
  for i = 1, n or 40 do
    local bx, _, bz = pos()
    if math.abs(tx - bx) + math.abs(tz - bz) < 90 then break end
    pulsar(table.unpack(hacia(tx - bx, tz - bz, (i % 30) < 14 and 'CROSS' or nil)))
    coroutine.yield()
  end
  pulsar() esperar(14)
end
-- mira la cámara n (0..3) de la consola y acciona lo que haya
local function accionar(n)
  toque('TRIANGLE') esperar(30)
  for _ = 1, 6 do if v('g_camara_nivel') == n then break end toque('RIGHT') esperar(12) end
  captura('camara' .. n)
  toque('CROSS') esperar(90)
  if v('g_pantalla') ~= PANTALLA.JUEGO then toque('CIRCLE') esperar(30) end
end
-- usa la palanca o manivela en (x, z) parado en (px, pz)
local function usar(px, pz, x, z)
  ir(px, pz, nil, 40) parar() encarar(x - celda('g_beto_x'), z - celda('g_beto_z')) toque('SQUARE') esperar(20)
end
local function altura(n) return mems32(sim.g_altura_a + 4 * n) end
local function subir_primera()
  ir(8.2, 7.8) saltar(8.2, 9.3, 30) ir(8.1, 9.2, nil, 40) parar() foto('en_la_plataforma')
  usar(8.1, 9.2, 7.2, 8.6)
  comprobar(hasta(function() return altura(0) >= 1856 end, 700, 'que suba'), 'la primera soga lo sube') esperar(30) foto('piso1')
end

local puerta1, puerta2 = false, false     -- las puertas de la consola quedan abiertas
-- pausa: «Volver al punto de control»
local function volver()
  toque('START') esperar(20) toque('DOWN') toque('CROSS') esperar(60)
  comprobar(v('g_pantalla') == PANTALLA.JUEGO, 'vuelve del punto de control')
  local x, y, z = pos() print('  VOLVER: beto', x / 256 - .5, y, z / 256 - .5)
end
local faltan = {}            -- momentos en los que todavía hay que volver
local function toca_volver(donde)
  if not faltan[donde] then return false end
  faltan[donde] = nil volver() return true
end
local function arriba() return select(2, pos()) > 2500 end
local resolver
function resolver_desde_piso2()
  esperar(10)
  ir(20, 24.5)
  if not puerta2 then accionar(3) puerta2 = true end foto('puerta2_abierta')
  empujar(2, 0, -1, 23.0)
  empujar(2, -1, 0, 21.05)
  empujar(2, 0, -1, 21.0) foto('contrapeso')
  ruta({ { 16, 26.5 }, { 11, 26.3 }, { 8, 25.5 }, { 5, 26.6 } })
  ir(3.7, 27, nil, 40) parar() encarar(-1, 0) toque('SQUARE') esperar(12)
  comprobar(v('g_beto_cargando') == 1, 'carga al mapache') foto('en_brazos')
  if toca_volver('con_mapache') then if arriba() then return resolver_desde_piso2() else return resolver() end end
  ruta({ { 5, 26 }, { 11, 26 }, { 16, 26.5 }, { 20, 23.5 }, { 20, 20.5 } })
  comprobar(hasta(function() return altura(1) <= 1856 end, 900, 'que baje'), 'baja con el mapache') esperar(30) foto('abajo1')
  if toca_volver('abajo') then if arriba() then return resolver_desde_piso2() else return resolver() end end
  ruta({ { 20, 18 }, { 17, 16.5 }, { 13, 16.5 }, { 8, 13 }, { 8, 9.5 } })
  comprobar(hasta(function() return altura(0) <= 768 end, 900, 'que baje'), 'baja a la planta baja') esperar(30) foto('planta_baja')
  ir(8, 7)
  accionar(0) foto('puerta0')
  ruta({ { 14, 4.5 }, { 21, 4.5 }, { 25, 4.5 }, { 26, 5 } })
  esperar(90)
  comprobar(v('g_resuelto') == 1 and v('g_entregados') == 1, 'nivel resuelto') foto('resuelto')
end
function resolver()
  ir(8, 14)
  if not puerta1 then accionar(1) puerta1 = true end foto('puerta1_abierta')
  -- la caja grande sale de la segunda plataforma y va a la primera, para la vuelta
  ruta({ { 13, 16.5 }, { 17, 16.5 }, { 21.2, 19 }, { 21.2, 21.2 }, { 20, 21.3 } })
  empujar(1, 0, -1, 16.05) foto('caja_fuera')
  empujar(1, -1, 0, 9.05) foto('caja_junto_a_la_soga')
  empujar(1, 0, -1, 10.0) foto('caja_cargada')
  comprobar(movil(1) < 9.6, 'la caja llega a la primera plataforma')
  if toca_volver('caja_cargada') then return resolver() end
  ruta({ { 10.5, 14 }, { 13, 16.5 }, { 17, 16.5 }, { 20, 19 }, { 20.5, 20.5 } })
  accionar(2)
  comprobar(hasta(function() return altura(1) >= 2944 end, 900, 'que suba'), 'la segunda soga lo sube') esperar(30) foto('piso2')
  resolver_desde_piso2()
end
-- lleva el cajón grande (que está en su sitio, piso 1) junto a la primera plataforma y lo carga en ella
local function cajon_a_la_primera()
  ir(8, 14)
  if not puerta1 then accionar(1) puerta1 = true end
  ruta({ { 13, 16.5 }, { 17, 16.5 }, { 21.2, 19 }, { 21.2, 21.2 }, { 20, 21.3 } })
  empujar(1, 0, -1, 16.05) empujar(1, -1, 0, 9.05) empujar(1, 0, -1, 10.0)
end
local function y_cajon(i) local _, y = movil(i) return y end
local function vuelve_a_su_sitio(que)
  local ok = hasta(function() local x, y, z = movil(1) return math.abs(x - 20) < .6 and math.abs(z - 20) < .6 and y == 1856 end, 1500, que)
  comprobar(ok, que .. ': el cajón vuelve a su piso') esperar(30)
end

-- Órdenes de acciones que podrían dejar el nivel sin salida. Cada uno termina resolviendo el nivel entero.
local function ordenes(caso)
  if caso == 'baja' then
    -- el cajón del piso 1 baja en la plataforma hasta la planta baja y se queda allá
    subir_primera() cajon_a_la_primera()
    ruta({ { 8.2, 11.5 }, { 8.1, 9.3 } })
    comprobar(hasta(function() return altura(0) <= 768 end, 900, 'que baje'), 'baja con el cajón') esperar(20)
    usar(8.1, 9.3, 7.2, 8.6)                     -- se frena abajo: el cajón no vuelve solo
    foto('cajon_abajo')
    ruta({ { 8.2, 6 }, { 14, 4.5 } })
    vuelve_a_su_sitio('desde la planta baja')
    ir(8.2, 7.8) saltar(8.2, 9.3, 30) ir(8.1, 9.2, nil, 40) parar()
    usar(8.1, 9.2, 7.2, 8.6)                     -- soltar el freno otra vez
    comprobar(hasta(function() return altura(0) >= 1856 end, 700, 'que suba'), 'vuelve a subir') esperar(30)
    resolver()
  elseif caso == 'solo_arriba' then
    -- el cajón sube solo al piso 2 en la segunda soga
    subir_primera() ir(8, 14)
    accionar(2)                                  -- freno de la segunda, sin subirse
    comprobar(hasta(function() return y_cajon(1) >= 2944 end, 900, 'que suba solo'), 'el cajón sube solo') foto('cajon_arriba')
    vuelve_a_su_sitio('desde el piso 2')
    -- quedó debajo de la plataforma: la manivela la baja cuando se lo corre
    accionar(2)                                  -- freno puesto
    accionar(1) puerta1 = true
    ruta({ { 13, 16.5 }, { 17, 16.5 }, { 21.2, 19 }, { 21.2, 21.2 }, { 20, 21.3 } })
    empujar(1, 0, -1, 16.05) foto('cajon_corrido')
    usar(23, 20.1, 23, 21)
    comprobar(hasta(function() return altura(1) <= 1856 end, 900, 'que baje'), 'la manivela devuelve la soga')
    empujar(1, -1, 0, 9.05) empujar(1, 0, -1, 10.0)
    ruta({ { 10.5, 14 }, { 13, 16.5 }, { 17, 16.5 }, { 20, 19 }, { 20.5, 20.5 } })
    accionar(2)
    comprobar(hasta(function() return altura(1) >= 2944 end, 900, 'que suba'), 'la segunda soga lo sube')
    resolver_desde_piso2()
  elseif caso == 'freno_antes' then
    -- se suelta el freno de la primera soga sin estar en la plataforma
    usar(8.1, 8.4, 7.2, 8.6)
    comprobar(hasta(function() return altura(0) >= 1856 end, 700, 'que suba'), 'sube vacía') foto('sube_vacia')
    ruta({ { 10, 6.5 }, { 14, 7.5 } })
    usar(15, 9.2, 15, 10)
    comprobar(hasta(function() return altura(0) <= 768 end, 700, 'que baje'), 'la manivela la trae de vuelta') esperar(20)
    ruta({ { 14, 6.5 }, { 8.2, 6.5 } })
    subir_primera() resolver()
  elseif caso == 'al_vacio' then
    -- el cajón se cae del piso 1 a la planta baja
    subir_primera() ir(8, 14) accionar(1) puerta1 = true
    ruta({ { 13, 16.5 }, { 17, 16.5 }, { 21.2, 19 }, { 21.2, 21.2 }, { 20, 21.3 } })
    empujar(1, 0, -1, 16.05) empujar(1, 0, -1, 10.4)   -- derecho hasta el borde: cae a la planta baja
    foto('cajon_caido')
    vuelve_a_su_sitio('después de caerse')
    if select(2, pos()) < 1500 then
      comprobar(false, 'Beto no tenía que caerse con el cajón')
    end
    ruta({ { 17, 16.5 }, { 13, 16.5 }, { 10.5, 14 } })
    resolver()
  end
end

correr_guion(function()
  al_nivel(6)
  esperar(20)
  if ARG == 'volver' then
    faltan = { caja_cargada = true, con_mapache = true, abajo = true }
    subir_primera() resolver() return
  end
  if ARG ~= '' and ARG ~= 'atrapado' and ARG ~= 'credencial' then
    ordenes(ARG) return
  end
  if ARG == 'atrapado' then
    subir_primera()
    ir(8, 14)
    accionar(1)
    ruta({ { 13, 16 }, { 20, 16 } })
    local x0, z0 = celda('g_punto_x'), celda('g_punto_z')
    for i = 1, 1500 do
      if v('g_tejon_estado') == TEJON.ATRAPA then break end
      local x, _, z = pos()
      pulsar(table.unpack(hacia(sv('g_tejon_x') - x, sv('g_tejon_z') - z, 'R1', (i % 40) < 20 and 'CROSS' or nil)))
      coroutine.yield()
    end
    pulsar()
    comprobar(v('g_tejon_estado') == TEJON.ATRAPA, 'si lo despierta, lo atrapa') foto('atrapado')
    hasta(function() return v('g_tejon_estado') ~= TEJON.ATRAPA end, 400, 'fin') esperar(40)
    comprobar(math.abs(celda('g_beto_x') - x0) < 1.5 and math.abs(celda('g_beto_z') - z0) < 1.5, 'vuelve al punto de control ' .. x0 .. ',' .. z0)
    foto('regreso')
    return
  end
  if ARG == 'credencial' then
    subir_primera()
    -- desde la plataforma alta se salta a la azotea del ascensor
    ir(8.8, 9.3, nil, 30) parar() encarar(0, -1)
    saltar(9, 8, 60) esperar(20) foto('credencial')
    comprobar(v('g_credencial') == 1, 'credencial recogida')
    return
  end
  foto('inicio')
  subir_primera()
  resolver()
  print('atrapado', v('g_atrapado'), 'visto', v('g_visto'))
end)
