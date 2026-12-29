-- Credencial del nivel 1: empujar el cajón hasta los estantes, subirse y trepar.
local function y() return sv('g_beto_y') end
local k = 0
local function foto(n) k = k + 1 captura(string.format('%02d_%s', k, n)) vigilar() medir(n) end
local antes = false
local function cabecea()
  if v('g_tejon_estado') ~= TEJON.DUERME then antes = true return false end
  return antes
end
local function al_este(limite)
  for _ = 1, limite do pulsar(table.unpack(hacia(1, 0, 'CROSS'))) coroutine.yield() if estado() == EST.CUELGA then break end end
  pulsar() esperar(20)
end

correr_guion(function()
  al_nivel(1)
  ruta({ { 27, 8 }, { 27, 12.3 } })
  turno(2048)
  ruta({ { 32, 14 }, { 32, 31 } })
  turno(2048)
  ruta({ { 8, 31 }, { 8.6, 28 }, { 9, 27 } }, 'R1') foto('cajon')
  encarar(1, 0)
  for _ = 1, 500 do
    pulsar(table.unpack(hacia(1, 0, 'SQUARE'))) coroutine.yield()
    if sv('g_cajon_x') >= 13 * 256 + 100 then break end
  end
  pulsar() esperar(20) foto('cajon_puesto')
  print('cajón en', sv('g_cajon_x') / 256 - .5, sv('g_cajon_z') / 256 - .5)
  mirar(1024) al_este(40) if estado() == EST.CUELGA then toque('CROSS') esperar(60) end ir(13, 27, nil, 30) parar() mirar(1024) foto('sobre_cajon')
  al_este(60) foto('colgado')
  if estado() == EST.CUELGA then toque('CROSS') esperar(60) end
  comprobar(y() > 1300, 'subió a los estantes (y=' .. y() .. ')')
  ir(14.5, 28) esperar(20) foto('credencial')
  comprobar(v('g_credencial') == 1, 'credencial recogida')
end)
