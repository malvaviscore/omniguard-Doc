-- Casos que el mando solo no alcanza fácil: aquí sí se escribe en memoria para colocar las cosas.
-- ARG: caida | cajon_agua | vista | mapache | lanzar
local ffi = require('ffi')
local mem = PCSX.getMemPtr()
local function escribir(dir, valor) ffi.cast('int32_t *', mem + (dir % 0x200000))[0] = valor end
local function colocar(cx, cz, y, giro)
  local x, z = math.floor(cx * 256 + 128), math.floor(cz * 256 + 128)
  local b = sim.beto
  escribir(b + 0, x) escribir(b + 4, y) escribir(b + 8, z)
  escribir(b + 12, x * 16) escribir(b + 16, y * 16) escribir(b + 20, z * 16)
  if giro then escribir(b + 36, giro) escribir(b + 40, giro) end
end
local partes = {}
function partes.caida()
  al_nivel(99)
  local _, y = pos()
  colocar(15, 5, y + 6 * 256)
  escribir(sim.beto + 44, EST.CAE) escribir(sim.beto + 52, 0) escribir(sim.beto + 84, y + 6 * 256)
  for _ = 1, 120 do if estado() == EST.SENTADO then break end coroutine.yield() end
  comprobar(estado() == EST.SENTADO, 'caída de 6 m: queda sentado (estado ' .. estado() .. ')')
  esperar(10) captura('caida')
  esperar(200)
  comprobar(estado() == EST.QUIETO, 'se levanta (estado ' .. estado() .. ')')
end
function partes.cajon_agua()
  al_nivel(99)
  local x0, z0 = sv('g_cajon_x'), sv('g_cajon_z')
  local m = sim.moviles
  escribir(m + 4, 5 * 256 + 128) escribir(m + 12, 29 * 256 + 128) escribir(m + 8, 768 + 256)
  local hundido = false
  for _ = 1, 20 do coroutine.yield() end
  captura('cajon_cayendo')
  comprobar(sv('g_cajon_x') == 5 * 256 + 128, 'el cajón está sobre el agua')
  for _ = 1, 400 do
    coroutine.yield()
    if sv('g_cajon_x') == x0 and sv('g_cajon_z') == z0 then hundido = true break end
  end
  comprobar(hundido, 'el cajón que cae al agua vuelve a su sitio')
  esperar(20)
end
function partes.vista()
  al_nivel(99)
  esperar(30)
  local a = sv('g_cam_giro')
  for _ = 1, 30 do pulsar('R2') coroutine.yield() end
  local b = sv('g_cam_giro')
  pulsar()
  local grados = ((b - a) % 4096) * 360 / 4096 * 2
  comprobar(grados > 150 and grados < 300, string.format('R2 gira la vista a %.0f grados por segundo', grados))
end
function partes.mapache()
  a_consola()
  escribir(sim.cuerpo_modelo, 2) escribir(sim.cuerpo_radio, 56) escribir(sim.cuerpo_alto, 200)
  al_nivel(99)
  ir(20, 6) captura('mapache_manejado')
  local x0, _, z0 = pos()
  comprobar(math.abs(z0 / 256 - 6.5) < .5, 'el mapache manejado camina')
  local base = sv('g_beto_y') local alto = 0
  pulsar('CROSS') for _ = 1, 40 do coroutine.yield() alto = math.max(alto, sv('g_beto_y') - base) end pulsar()
  comprobar(alto > 200, 'salta ' .. alto / 256 .. ' m')
  esperar(20) captura('mapache_salto')
end
function partes.lanzar()
  al_nivel(1)
  colocar(20, 23.6, 768, 2048)
  esperar(2)
  toque('SQUARE')
  comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'lo carga (estado ' .. v('g_mapache_estado') .. ')')
  colocar(32, 20, 768, 0)
  esperar(20)
  local x0, z0 = sv('g_beto_x'), sv('g_beto_z')
  toque('CIRCLE') captura('lanzado')
  esperar(40)
  local d = math.sqrt((sv('g_mapache_x') - x0) ^ 2 + (sv('g_mapache_z') - z0) ^ 2) / 256
  comprobar(d > 1.8 and d < 3.4, string.format('lo lanza a %.2f m', d))
  comprobar(v('g_mapache_estado') == MAP.ATURDIDO, 'queda aturdido (estado ' .. v('g_mapache_estado') .. ')')
  esperar(10) captura('aturdido')
end
correr_guion(function() partes[ARG]() end)
