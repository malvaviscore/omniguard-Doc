-- Que Don Tejón lo vea: sospecha, persecución, atrapada y regreso al punto de control.
local k = 0
local function foto(n) k = k + 1 captura(string.format('%02d_%s', k, n)) vigilar() medir(n) end
local function yendo(cx, cz, cond)
  local tx, tz = cx * 256 + 128, cz * 256 + 128
  for _ = 1, 900 do
    if cond() then pulsar() return true end
    local x, _, z = pos()
    pulsar(table.unpack(hacia(tx - x, tz - z)))
    coroutine.yield()
  end
  pulsar() return false
end
correr_guion(function()
  al_nivel(1)
  comprobar(v('g_tension') == 0, 'al empezar suena la capa de calma')
  ruta({ { 27, 8 }, { 27, 12.3 } }) foto('punto')
  comprobar(v('g_punto') == 1, 'tocó el punto de control')
  yendo(22, 19, function() return v('g_tejon_det') > 250 end)
  esperar(4) foto('ambar')
  yendo(21, 19, function() return v('g_tejon_estado') == TEJON.PERSIGUE end)
  comprobar(v('g_tejon_estado') == TEJON.PERSIGUE, 'lo persigue')
  for _ = 1, 25 do local x, _, z = pos() pulsar(table.unpack(hacia(27.5 * 256 - x, 12.5 * 256 - z, 'R1'))) coroutine.yield() end
  foto('rojo')
  comprobar(v('g_tension') == 2, 'suena la capa de persecución')
  pulsar()
  hasta(function() return v('g_tejon_estado') == TEJON.ATRAPA end, 600, 'que lo atrape')
  foto('atrapa') esperar(24) foto('gira') esperar(30) foto('vuela')
  hasta(function() return v('g_tejon_estado') ~= TEJON.ATRAPA end, 300, 'fin de la escena')
  esperar(30) foto('regreso')
  comprobar(v('g_atrapado') >= 1, 'quedó anotado')
  local x, _, z = pos()
  comprobar(math.abs(x / 256 - 27) < 1.2 and math.abs(z / 256 - 13) < 1.2, string.format('vuelve al punto de control (%.1f, %.1f)', x / 256, z / 256))
  comprobar(v('g_tejon_estado') == TEJON.VIGILA and v('g_tejon_det') == 0, 'Don Tejón vuelve a su puesto')
  -- menú de pausa
  toque('START') esperar(20) foto('pausa')
end)
