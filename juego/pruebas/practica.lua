-- El patio de práctica entero, como lo haría quien va leyendo los carteles. ARG = 'todo': además, la credencial.
local function x() return sv('g_beto_x') / 256 - .5 end
local function z() return sv('g_beto_z') / 256 - .5 end
local function y() return sv('g_beto_y') end
local k = 0
local function foto(n) k = k + 1 captura(string.format('%02d_%s', k, n)) vigilar() medir(n) end
-- avanza hacia el norte hasta la fila «borde» y salta sosteniendo
local function saltar(borde, extra)
  for _ = 1, 300 do if z() >= borde then break end pulsar(table.unpack(hacia(0, 1, extra))) coroutine.yield() end
  for i = 1, 40 do pulsar(table.unpack(hacia(0, 1, 'CROSS', extra))) coroutine.yield() if estado() == EST.CUELGA then break end end
  pulsar() esperar(20)
end
local function trepar() if estado() == EST.CUELGA then toque('CROSS') esperar(60) end end

correr_guion(function()
  al_nivel(0)
  foto('inicio')
  ir(9.5, 7) foto('escalon')
  saltar(7.6) esperar(20)
  comprobar(z() > 8.4, 'subió el escalón (z=' .. z() .. ')')
  ir(9.5, 13) foto('foso')
  saltar(13.9, 'R1') esperar(30)
  comprobar(z() > 16.5 and y() >= 700, 'saltó el foso (z=' .. z() .. ')')
  ir(9.5, 20) foto('muro')
  saltar(20.8) foto('colgado')
  comprobar(estado() == EST.CUELGA, 'colgado del muro')
  trepar()
  comprobar(z() > 21.5 and y() > 1100, 'trepó el muro')
  ir(9.5, 26) ir(10, 26.6) foto('cajon')
  encarar(0, 1)
  for _ = 1, 500 do
    pulsar(table.unpack(hacia(0, 1, 'SQUARE'))) coroutine.yield()
    if sv('g_cajon_z') >= 31 * 256 + 100 then break end
  end
  pulsar() esperar(20) foto('cajon_puesto')
  print('cajón en', sv('g_cajon_x') / 256 - .5, sv('g_cajon_z') / 256 - .5)
  saltar(z() + .1) esperar(20) foto('sobre_cajon')
  saltar(z()) foto('colgado2') trepar()
  comprobar(y() > 1300, 'subió a la plataforma (y=' .. y() .. ')')
  if ARG == 'todo' then ir(17, 32.8) esperar(20) foto('credencial') comprobar(v('g_credencial') == 1, 'credencial de la plataforma') end
  ir(10, 33.3) foto('plataforma')
  ir(10, 35.5) foto('carton')
  hasta(function() return v('g_tejon_giro') > 1900 end, 600, 'que mire al sur')
  ir(11, 42, 'R1') 
  for _ = 1, 30 do pulsar('L1') coroutine.yield() end
  foto('arbusto')
  comprobar(estado() == EST.ESCONDIDO, 'escondido en el arbusto (estado ' .. estado() .. ')')
  local n = v('g_reapariciones')
  for _ = 1, 300 do pulsar('L1') coroutine.yield() end
  comprobar(v('g_reapariciones') == n, 'escondido no lo ve')
  for _ = 1, 600 do if v('g_tejon_giro') > 1900 then break end pulsar('L1') coroutine.yield() end
  ir(10, 47, 'R1') foto('pasado')
  comprobar(z() > 45.5, 'pasó al Tejón de cartón (z=' .. z() .. ')')
  ir(14, 45.8) encarar(0, 1) toque('SQUARE') esperar(30)
  comprobar(v('g_galletas') == 5, 'galletas') foto('casillero')
  ir(11, 46) ir(11, 50) ir(10.1, 50, nil, 40) encarar(-1, 0)
  toque('CIRCLE') esperar(20) foto('galleta')
  ir(12, 48)
  hasta(function() return v('g_mapache_estado') == MAP.GALLETA end, 900, 'que coma') foto('come')
  ir(sv('g_mapache_x') / 256 + .2, sv('g_mapache_z') / 256 - .5, nil, 40) encarar(-1, 0)
  toque('SQUARE') esperar(10) foto('en_brazos')
  comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'mapache en brazos')
  ir(11, 49.5) ir(13.6, 51)
  esperar(40) foto('entregado')
  comprobar(v('g_resuelto') == 1, 'práctica resuelta')
  hasta(function() return v('g_pantalla') == PANTALLA.RESULTADO end, 600, 'resultado')
  esperar(20) foto('resultado_una')
  esperar(200) foto('resultado')
  comprobar(v('g_tarjeta') == 0, 'guardó al resolver (tarjeta ' .. v('g_tarjeta') .. ')')
  toque('CROSS') esperar(60) foto('consola_despues')
  comprobar(v('g_pantalla') == PANTALLA.CONSOLA and v('g_total_insignias') >= 1, 'insignias en la consola: ' .. v('g_total_insignias'))
end)
