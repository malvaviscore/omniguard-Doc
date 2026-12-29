-- En los niveles 2 y 3 (ARG): ir hacia Don Tejón hasta que lo atrape y volver al punto de control.
correr_guion(function()
  local n = tonumber(ARG)
  al_nivel(n)
  if n == 3 then
    local ffi = require('ffi')
    local mem = PCSX.getMemPtr()
    local function escribir(dir, valor) ffi.cast('int32_t *', mem + (dir % 0x200000))[0] = valor end
    local x, z = 27 * 256, 8 * 256
    escribir(sim.beto + 0, x) escribir(sim.beto + 8, z) escribir(sim.beto + 12, x * 16) escribir(sim.beto + 20, z * 16)
    esperar(20)
  end
  local x0, z0 = sv('g_punto_x'), sv('g_punto_z')
  for i = 1, 1500 do
    if v('g_tejon_estado') == TEJON.ATRAPA then break end
    local x, _, z = pos()
    pulsar(table.unpack(hacia(sv('g_tejon_x') - x, sv('g_tejon_z') - z)))
    coroutine.yield()
  end
  pulsar()
  comprobar(v('g_tejon_estado') == TEJON.ATRAPA, 'lo atrapa')
  captura('atrapado')
  hasta(function() return v('g_tejon_estado') ~= TEJON.ATRAPA end, 400, 'fin de la escena') esperar(30)
  local x, _, z = pos()
  comprobar(math.abs(x - sv('g_punto_x')) < 300 and math.abs(z - sv('g_punto_z')) < 300, string.format('vuelve al punto de control (%.1f, %.1f)', x / 256, z / 256))
  comprobar(v('g_atrapado') >= 1, 'quedó anotado')
  captura('regreso')
end)
