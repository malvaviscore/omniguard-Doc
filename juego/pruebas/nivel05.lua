-- Nivel 5 «Uno más de la banda», solo con el mando. ARG: '' solución | 'alterna' (con las galletas de la despensa) | 'todo' (credencial y solución seguidas) | 'volver' (usa la pausa a medias) | 'credencial' | 'atrapado'
local k = 0
local function movil(i) local b = sim.moviles + 72 * i return (mems32(b + 4) / 256) - .5, mems32(b + 8), (mems32(b + 12) / 256) - .5 end
local function mapache(i) local b = sim.mapaches + 440 * i return mems32(b + 384) / 256 - .5, mems32(b + 392) / 256 - .5, mem32(b + 400) end
local function foto(n)
  k = k + 1 captura(string.format('%02d_%s', k, n)) medir(n) vigilar()
  print('  m1', mapache(0)) print('  gal', v('g_galletas'), 'disfraz', v('g_disfraz'), 'llave', v('g_llave'), 'comida', v('g_comida'), 'apagon', v('g_apagon'), 'visto', v('g_visto'))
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
local DISFRAZ = 8
local function ponerse()
  ir(3, 5) encarar(-1, 0) toque('SQUARE') esperar(20)
  comprobar(elegir(DISFRAZ), 'tiene el disfraz')
  toque('CIRCLE') esperar(15)
  comprobar(v('g_disfraz') == 1, 'se pone el disfraz') foto('disfraz')
end
-- carga al mapache mientras come (queda entretenido)
local function cargar()
  for _ = 1, 4 do
    local x, z = mapache(0)
    local bx, bz = celda('g_beto_x'), celda('g_beto_z')
    local dx, dz = x - bx, z - bz
    local d = math.max(math.sqrt(dx * dx + dz * dz), .01)
    if d > .75 then ir(x - dx / d * .6, z - dz / d * .6, nil, 40) end
    x, z = mapache(0)
    encarar(x - celda('g_beto_x'), z - celda('g_beto_z'))
    toque('SQUARE') esperar(10)
    if v('g_beto_cargando') == 1 then return true end
  end
  return false
end
local function galleta(dx, dz)
  elegir(AP.GALLETAS) encarar(dx, dz) toque('CIRCLE')
  return hasta(function() local _, _, e = mapache(0) return e == MAP.GALLETA end, 400, 'que coma')
end

-- pausa: «Volver al punto de control»
local function volver()
  toque('START') esperar(20) toque('DOWN') toque('CROSS') esperar(60)
  comprobar(v('g_pantalla') == PANTALLA.JUEGO, 'vuelve del punto de control')
  local x, y, z = pos() print('  VOLVER: beto', x / 256 - .5, y, z / 256 - .5)
end

correr_guion(function()
  al_nivel(5)
  esperar(20)
  if ARG == 'atrapado' then
    ponerse()
    ruta({ { 14, 5 }, { 18, 8 }, { 19, 12 } })
    local x0, z0 = celda('g_punto_x'), celda('g_punto_z')
    for _ = 1, 2400 do
      if v('g_tejon_estado') == TEJON.ATRAPA then break end
      local x, _, z = pos()
      pulsar(table.unpack(hacia(sv('g_tejon_x') - x, sv('g_tejon_z') - z, 'R1')))
      coroutine.yield()
    end
    pulsar()
    comprobar(v('g_tejon_estado') == TEJON.ATRAPA, 'corriendo disfrazado lo descubre y lo atrapa') foto('atrapado')
    hasta(function() return v('g_tejon_estado') ~= TEJON.ATRAPA end, 400, 'fin') esperar(40)
    comprobar(math.abs(celda('g_beto_x') - x0) < 1.5 and math.abs(celda('g_beto_z') - z0) < 1.5, 'vuelve al punto de control ' .. x0 .. ',' .. z0)
    comprobar(v('g_disfraz') == 0, 'se le cae el disfraz') foto('regreso')
    return
  end
  if ARG == 'credencial' then
    ponerse()
    ruta({ { 14, 5 }, { 18, 8 }, { 19, 12 }, { 28, 12 }, { 28, 27 } })
    hasta(function() return v('g_apagon') == 1 end, 3000, 'el apagón de la torta') foto('apagon')
    saltar(30, 28, 90) ir(32, 28) esperar(20) foto('credencial')
    comprobar(v('g_credencial') == 1, 'credencial recogida')
    return
  end
  foto('inicio')
  ponerse()
  local function tomar(z)
    ir(3, z) encarar(-1, 0) toque('SQUARE') esperar(20)
    comprobar(v('g_galletas') > 0, 'toma las galletas')
  end
  if ARG ~= 'alterna' then tomar(7) end
  ruta({ { 14, 5 }, { 18, 8 }, { 19, 12 } }) foto('fiesta')
  if ARG == 'todo' then
    ruta({ { 28, 12 }, { 28, 27 } })
    hasta(function() return v('g_apagon') == 1 end, 3000, 'el apagón de la torta')
    saltar(30, 28, 90) ir(32, 28) esperar(20)
    comprobar(v('g_credencial') == 1, 'credencial recogida') foto('credencial')
    ir(28, 27)
  end
  for _, p in ipairs({ { 28, 12 }, { 28, 16 }, { 28, 20 }, { 28, 26 }, { 27, 28.7 }, { 23, 29 }, { 22, 31 }, { 20, 31.2 } }) do ir(p[1], p[2]) end foto('tras_la_cabecera')
  for i = 1, 60 do pulsar((i % 30) < 14 and 'CROSS' or nil) coroutine.yield() if v('g_llave') == 1 then break end end
  pulsar() esperar(30)
  comprobar(v('g_llave') == 1, 'descuelga la llave') foto('llave')
  ruta({ { 17.5, 31 }, { 14, 28 }, { 10, 28 }, { 9, 29 } }) encarar(-1, 0) toque('SQUARE') esperar(40) foto('despensa_abierta')
  local paradas, volvio = 0, false
  local function llevar()
    ruta({ { 9, 27.5 }, { 7, 27.5 }, { 5, 29 } })
    if ARG == 'alterna' then ruta({ { 4, 26 } }) tomar(24) ruta({ { 5, 29 } }) end
    comprobar(galleta(-1, 0), 'come la primera galleta') foto('galleta')
    comprobar(cargar(), 'lo carga mientras come') foto('en_brazos')
    -- se avanza con él en brazos; cuando a la galleta le queda poco, se lo suelta, se le deja otra y se sigue
    for _, p in ipairs({ { 6, 27.5 }, { 9, 27.5 }, { 10.2, 24 }, { 10.2, 18 }, { 10.2, 12 }, { 15, 11.5 }, { 18.5, 11.5 },
                         { 18.5, 9 }, { 18.5, 6 }, { 24, 5.6 }, { 30, 5.5 }, { 34, 4 } }) do
      for _ = 1, 8 do
        if v('g_comida') < 90 and v('g_beto_cargando') == 1 then
          toque('SQUARE') esperar(12)
          local x, z = mapache(0)
          galleta(x - celda('g_beto_x'), z - celda('g_beto_z'))
          cargar() paradas = paradas + 1
          if paradas == 1 then foto('segunda') end
        end
        if ir(p[1], p[2], nil, 90, 60) then break end
      end
      if ARG == 'volver' and not volvio and p[2] == 6 then
        volvio = true
        volver()                                  -- el mapache vuelve a la despensa y se cae el disfraz
        comprobar(v('g_disfraz') == 0 and v('g_galletas') > 0, 'sin disfraz y con galletas')
        elegir(DISFRAZ) toque('CIRCLE') esperar(15) comprobar(v('g_disfraz') == 1, 'se lo vuelve a poner')
        ruta({ { 18.5, 11.5 }, { 10.2, 12 }, { 10.2, 18 }, { 10.2, 24 } })
        llevar()
        return
      end
    end
end
  llevar()
  print('  paradas para darle galletas:', paradas)
  comprobar(paradas >= 2, 'hay que darle más galletas por el camino') foto('tercera')
  esperar(90)
  comprobar(v('g_resuelto') == 1, 'nivel resuelto') foto('resuelto')
  print('atrapado', v('g_atrapado'), 'visto', v('g_visto'))
end)
