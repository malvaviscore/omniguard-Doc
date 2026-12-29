-- Nivel 4 «Puerta para dos», solo con el mando. ARG: '' solución | 'alterna' (el segundo cajón traba la puerta) | 'todo' (credencial y solución seguidas) | 'volver' (usa la pausa a medias) | 'credencial' | 'atrapado'
local k = 0
local function movil(i) local b = sim.moviles + 72 * i return (mems32(b + 4) / 256) - .5, mems32(b + 8), (mems32(b + 12) / 256) - .5 end
local function mapache(i) local b = sim.mapaches + 440 * i return mems32(b + 384) / 256 - .5, mems32(b + 392) / 256 - .5, mem32(b + 400) end
local function foto(n)
  k = k + 1 captura(string.format('%02d_%s', k, n)) medir(n) vigilar()
  print('  c0', movil(0)) print('  c1', movil(1)) print('  c2', movil(2)) print('  m1', mapache(0)) print('  m2', mapache(1))
  print('  gal', v('g_galletas'), 'entregados', v('g_entregados'), 'visto', v('g_visto'))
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
local function entrar_sala() ir(6, 8, nil, 60) saltar(6, 12, 90) comprobar(celda('g_beto_z') > 10.6, 'pasa el escalón') end
-- recorre celdas quedándose quieto mientras Don Tejón mira
local function cauto(l) for _, p in ipairs(l) do if not sin_que_lo_vea(p[1], p[2], 2400) then print('no llegó a', p[1], p[2]) end end end
local function cargar(i)
  local x, z = mapache(i)
  ir(x - .65, z, nil, 50) parar() encarar(1, 0) toque('SQUARE') esperar(12)
  if v('g_beto_cargando') ~= 1 then x, z = mapache(i) ir(x, z - .65, nil, 50) parar() encarar(0, 1) toque('SQUARE') esperar(12) end
end

-- pausa: «Volver al punto de control»
local function volver()
  toque('START') esperar(20) toque('DOWN') toque('CROSS') esperar(60)
  comprobar(v('g_pantalla') == PANTALLA.JUEGO, 'vuelve del punto de control')
  local x, y, z = pos() print('  VOLVER: beto', x / 256 - .5, y, z / 256 - .5)
end

correr_guion(function()
  al_nivel(4)
  esperar(20)
  if ARG == 'atrapado' then
    empujar(0, 1, 0, 11) esperar(30)
    entrar_sala()
    ir(6.5, 12) esperar(20)
    local x0, z0 = celda('g_punto_x'), celda('g_punto_z')
    for _ = 1, 1500 do
      if v('g_tejon_estado') == TEJON.ATRAPA then break end
      local x, _, z = pos()
      pulsar(table.unpack(hacia(sv('g_tejon_x') - x, sv('g_tejon_z') - z)))
      coroutine.yield()
    end
    pulsar()
    comprobar(v('g_tejon_estado') == TEJON.ATRAPA, 'lo atrapa') foto('atrapado')
    hasta(function() return v('g_tejon_estado') ~= TEJON.ATRAPA end, 400, 'fin') esperar(40)
    comprobar(math.abs(celda('g_beto_x') - x0) < 1.5 and math.abs(celda('g_beto_z') - z0) < 1.5, 'vuelve al punto de control ' .. x0 .. ',' .. z0)
    comprobar(movil(0) > 10.5, 'la caja del hueco sigue en su sitio') foto('regreso')
    return
  end
  if ARG == 'credencial' then
    entrar_sala()
    ruta({ { 12, 25.7 }, { 16.8, 26.3 }, { 17.3, 29 } })
    saltar(19, 29, 60) foto('archivadores')
    ir(21, 29) ir(23, 29) esperar(20) foto('credencial')
    comprobar(v('g_credencial') == 1, 'credencial recogida')
    return
  end
  local peso, sale = 1, 0
  -- alternativa: el segundo cajón no va a la placa sino que queda bajo el portón, que así no puede cerrarse
  local meta, paso = 21.05, 16.5
  if ARG == 'alterna' then meta, paso = 26.0, 17.3 end
  foto('inicio')
  empujar(0, 1, 0, 10.9) esperar(40) foto('caja_en_el_hueco')
  ruta({ { 10, 3.5 }, { 12.5, 3.5 }, { 16, 3.8 } }) encarar(1, 0) toque('SQUARE') esperar(30)
  comprobar(v('g_galletas') > 0, 'toma las galletas') foto('galletas')
  ruta({ { 12, 3 }, { 8, 6 } })
  entrar_sala()
  if ARG == 'todo' then
    ruta({ { 12, 25.7 }, { 16.8, 26.3 }, { 17.3, 29 } })
    saltar(19, 29, 60) ir(21, 29) ir(23, 29) esperar(20)
    comprobar(v('g_credencial') == 1, 'credencial recogida') foto('credencial')
    ir(21, 29) saltar(17.3, 29, 60)
    ruta({ { 16.8, 26.3 }, { 12, 25.7 }, { 12, 14 } })
  end
  cauto({ { 12, 12 }, { 13.6, 22 } }) empujar(1, 1, 0, 20.9) foto('caja_en_placa')
  comprobar(movil(1) > 20.6, 'la primera caja queda en la placa')
  -- un mapache pesa en la otra placa y el otro sale en brazos
  dejar(AP.GALLETAS, 20, 16, 1, 0) hasta(function() local _, _, e = mapache(peso) return e == MAP.GALLETA end, 300, 'que coma') foto('galleta')
  ruta({ { 19.8, 17 }, { 19.8, 22 } })
  cargar(sale) comprobar(v('g_beto_cargando') == 1, 'carga al primer mapache') foto('en_brazos')
  ruta({ { 20, 20 }, { 23, 16.5 }, { 28, 16.5 } }) foto('cruza_la_puerta')
  comprobar(celda('g_beto_x') > 27, 'cruza la puerta')
  ruta({ { 31, 13 }, { 34, 12 } }) esperar(60)
  comprobar(v('g_entregados') == 1, 'primer mapache entregado') foto('entregado')
  local function por_arriba()
    ruta({ { 28.3, 19.5 }, { 30.3, 22.5 } })
    saltar(29, 22.5) saltar(28, 22.5) saltar(27, 22.5) saltar(26, 22.5)
    ir(24.3, 22, nil, 90) esperar(30)
  end
  local function calma() hasta(function() return v('g_tejon_estado') == TEJON.VIGILA and celda('g_tejon_x') < 14 end, 900, 'que Don Tejón se aleje') end
  local function segundo_cajon()
  for intento = 1, 3 do
    if movil(2) < meta + .45 then break end
    if celda('g_beto_x') > 25.6 then por_arriba() end      -- quedó afuera con la puerta cerrada
    if intento > 1 then calma() end
    dejar(AP.GALLETAS, 20, 16, 1, 0)
    hasta(function() local x, z = mapache(peso) return math.abs(x - 21) < .8 and math.abs(z - 16) < .8 end, 400, 'mapache en la placa')
    local x2 = movil(2)
    if x2 > 27 then ruta({ { 24.5, 17 }, { 29, 17 }, { 31, 17.3 } }) end
    empujar(2, -1, 0, meta) esperar(30)
  end
  end
  -- después de volver: la primera caja está otra vez en su sitio y puede que Beto esté afuera
  local function rearmar()
    volver()
    if celda('g_beto_x') > 25.6 then ruta({ { 32, 20 } }) por_arriba() end
    for intento = 1, 3 do
      if movil(1) > 20.6 then break end
      calma() cauto({ { 12, 12 }, { 13.6, 22 } }) empujar(1, 1, 0, 20.9) esperar(20)
    end
    comprobar(movil(1) > 20.6, 'tras volver, la primera caja queda en la placa')
  end
  if ARG == 'volver' then
    rearmar() segundo_cajon()
    comprobar(movil(2) < meta + .45, 'tras volver, el segundo cajón entra')
    rearmar() segundo_cajon()
  else
    ruta({ { 32, 20 } }) por_arriba()
    comprobar(celda('g_beto_x') < 25.6, 'vuelve adentro')
    if v('g_galletas') == 0 then comprobar(false, 'quedan galletas') end
    segundo_cajon()
  end
  foto('dos_cajas')
  comprobar(movil(2) < meta + .45, ARG == 'alterna' and 'el segundo cajón queda bajo el portón' or 'el segundo cajón queda en la placa')
  for intento = 1, 3 do
    if v('g_resuelto') == 1 then break end
    if celda('g_beto_x') > 25.6 then por_arriba() end
    calma()
    cargar(peso) foto('segundo')
    ruta({ { 23, paso }, { 28, paso }, { 31, 13 }, { 34, 12 } }) esperar(90)
  end
  comprobar(v('g_entregados') == 2 and v('g_resuelto') == 1, 'nivel resuelto') foto('resuelto')
  print('atrapado', v('g_atrapado'), 'visto', v('g_visto'))
end)
