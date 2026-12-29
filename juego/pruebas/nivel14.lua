-- Nivel 14 «Turno al revés», solo con el mando.
-- ARG: '' solución, remate, resultado y consola | 'credencial' | 'atrapado' | 'tarjeta' (abre con 42 insignias)
local n_foto = 0
local function foto(n) n_foto = n_foto + 1 captura(string.format('%02d_%s', n_foto, n)) medir(n) end
local function bx() return celda('g_beto_x') end
local function bz() return celda('g_beto_z') end
local function info(t)
  print(t, 't', v('g_cuadros'), 'beto', bx(), sv('g_beto_y'), bz(), 'lleva', v('g_lleva14'), 'robados', v('g_robados14'),
    'guardia', celda('g_tejon_x'), celda('g_tejon_z'), v('g_tejon_estado'), 'reap', v('g_reapariciones'))
end
local function guardia_a(x, z) local dx, dz = celda('g_tejon_x') - x, celda('g_tejon_z') - z return math.sqrt(dx * dx + dz * dz) end
local DEN = { 39, 18 }
-- espera a que el guardia esté lejos del camino y la cámara de Vigi no mire
local function esperar_hueco(puntos, lejos)
  hasta(function()
    for _, p in ipairs(puntos) do if guardia_a(p[1], p[2]) < (lejos or 8) then return false end end
    return v('g_tejon_estado') == TEJON.VIGILA
  end, 2400, 'que el guardia se aleje')
end
local function andar(l)
  local r = v('g_reapariciones')
  for _, p in ipairs(l) do
    if not ir(p[1], p[2], nil, 90, 700) or v('g_reapariciones') > r then pulsar() return false end
  end
  return true
end
-- va por un sándwich y lo lleva a la madriguera; si lo atrapan, vuelve a intentar
local function robar(nombre, ida, vuelta, lejos)
  local antes = v('g_robados14')
  for intento = 1, 6 do
    esperar_hueco({ ida[#ida], ida[math.max(1, #ida - 1)] }, lejos)
    andar(ida) pulsar()
    if v('g_lleva14') > 0 then
      foto('con_' .. nombre)
      esperar_hueco({ ida[#ida] }, 5)
      if antes < 4 then andar(vuelta) pulsar() esperar(20)
      else                                          -- el último: se suelta el mando al entregarlo, para ver el remate
        local corta = { table.unpack(vuelta, 1, #vuelta - 1) }
        andar(corta)
        for _ = 1, 700 do
          if v('g_robados14') == 5 then break end
          local x, _, z = pos()
          pulsar(table.unpack(hacia(DEN[1] * 256 + 128 - x, DEN[2] * 256 + 128 - z))) coroutine.yield()
        end
        pulsar()
      end
    end
    if v('g_robados14') > antes then info(nombre) return true end
    info('reintento_' .. nombre)
    andar({ { 33, 22 }, ESTE, DEN })
  end
  return false
end
local ESTE = { 37, 22 }
local SUR = { 37, 8 }
local RUTA = {
  { 's1', { ESTE, { 33, 22 }, { 31, 17 }, { 30, 17 } }, { { 33, 22 }, ESTE, DEN } },
  { 's4', { ESTE, { 33, 22 }, { 23, 19 }, { 21, 18 } }, { { 23, 19 }, { 33, 22 }, ESTE, DEN } },
  { 's2', { ESTE, { 33, 22 }, { 26, 27 }, { 16, 27 }, { 10, 27 }, { 3, 26 }, { 3, 20 } },
          { { 3, 26 }, { 10, 27 }, { 16, 27 }, { 26, 27 }, { 33, 22 }, ESTE, DEN } },
  { 's3', { ESTE, { 33, 22 }, { 26, 27 }, { 16, 27 }, { 10, 27 }, { 3, 26 }, { 3, 31 } },
          { { 3, 26 }, { 10, 27 }, { 16, 27 }, { 26, 27 }, { 33, 22 }, ESTE, DEN } },
  { 's5', { ESTE, { 33, 22 }, { 26, 27 }, { 16, 27 }, { 11, 26 }, { 11, 13 }, { 8, 12 }, { 8, 8 }, { 8, 5 } },
          { { 8, 8 }, { 8, 12 }, { 11, 13 }, { 11, 26 }, { 16, 27 }, { 26, 27 }, { 33, 22 }, ESTE, DEN } },
}
correr_guion(function()
  if ARG == 'tarjeta' then                          -- sin atajos: partida preparada con las 42
    esperar(60) a_consola() esperar(30)
    comprobar(v('g_total_insignias') == 42, 'la partida trae 42 insignias (' .. v('g_total_insignias') .. ')')
    local k = 0
    while v('g_seleccion') ~= 14 and k < 12 do toque('DOWN') k = k + 1 end
    esperar(120) captura('01_consola_origen')
    comprobar(v('g_seleccion') == 14, 'aparece la alerta secreta')
    toque('CROSS') esperar(30) captura('02_instrucciones')
    toque('CROSS') esperar(60) captura('03_empieza')
    comprobar(v('g_pantalla') == PANTALLA.JUEGO and v('g_robados14') == 0 and v('g_tejon_estado') > 0, 'se juega sin atajos')
    return
  end
  al_nivel(14) esperar(150)
  foto('inicio')
  if ARG == 'credencial' then
    esperar_hueco({ { 30, 30 }, { 33, 28 } })
    andar({ ESTE, { 33, 22 }, { 34, 30 }, { 30, 30 } }) pulsar() esperar(30)
    info('caseta')
    comprobar(v('g_credencial') == 1, 'trepa a la caseta y toma la credencial de Beto') foto('credencial')
    return
  end
  if ARG == 'atrapado' then
    robar_ida = RUTA[1][2]
    esperar_hueco({ { 30, 17 } })
    andar(robar_ida) pulsar()
    comprobar(v('g_lleva14') > 0, 'toma un sándwich')
    local r, antes = v('g_reapariciones'), v('g_robados14')
    for i = 1, 3000 do                              -- corre hacia el guardia y se queda a la vista
      if v('g_reapariciones') > r then break end
      local dx, dz = sv('g_tejon_x') - sv('g_beto_x'), sv('g_tejon_z') - sv('g_beto_z')
      if math.abs(dx) + math.abs(dz) > 700 then pulsar(table.unpack(hacia(dx, dz, 'R1'))) else pulsar() end
      if i % 300 == 0 then info('buscando') end
      if v('g_tejon_estado') == TEJON.ATRAPA and not visto_foto then visto_foto = true foto('atrapado') end
      coroutine.yield()
    end
    pulsar() esperar(60) info('tras')
    comprobar(v('g_reapariciones') > r, 'Beto lo atrapa')
    comprobar(v('g_lleva14') == 0 and v('g_robados14') == antes, 'pierde solo el que llevaba')
    local x, z = sv('g_punto_x') / 256 - .5, sv('g_punto_z') / 256 - .5
    comprobar(math.abs(bx() - x) < 1 and math.abs(bz() - z) < 1, 'vuelve al punto de control') foto('tras_atrapado')
    return
  end
  for i, r in ipairs(RUTA) do
    comprobar(robar(r[1], r[2], r[3], i == 2 and 7 or 8), 'sándwich ' .. i .. ' a la madriguera')
  end
  esperar(50) foto('remate1')
  esperar(150) foto('remate2')
  comprobar(v('g_robados14') == 5, 'cinco sándwiches')
  hasta(function() return v('g_pantalla') == PANTALLA.RESULTADO end, 900, 'resultado')
  esperar(320) foto('resultado')
  toque('CROSS') esperar(120) foto('consola')
  comprobar(v('g_pantalla') == PANTALLA.CONSOLA, 'vuelve a la consola')
end)
