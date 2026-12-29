-- La sandía (Beto a la vista donde Don Tejón no llega) y las tres pistas con Select. Coloca a Beto escribiendo en memoria.
local ffi = require('ffi')
local mem = PCSX.getMemPtr()
local function escribir(dir, valor) ffi.cast('int32_t *', mem + (dir % 0x200000))[0] = valor end
correr_guion(function()
  al_nivel(1)
  for i = 1, 3 do toque('SELECT') esperar(100) captura('pista' .. i) esperar(120) end
  -- sobre los estantes (2,5 m), delante de la silla
  local x, z, y = 15 * 256 + 128, 28 * 256 + 128, 768 + 640
  local b = sim.beto
  local function colocar()
    escribir(b + 0, x) escribir(b + 4, y) escribir(b + 8, z)
    escribir(b + 12, x * 16) escribir(b + 16, y * 16) escribir(b + 20, z * 16)
  end
  colocar()
  local r = v('g_reapariciones')
  local lanzo = false
  for i = 1, 1800 do
    coroutine.yield()
    if v('g_tejon_estado') == TEJON.LANZA and not lanzo then lanzo = true for _ = 1, 30 do coroutine.yield() end captura('sandia') end
    if v('g_reapariciones') > r then break end
    if i == 200 and v('g_tejon_det') == 0 then vigilar() end
  end
  vigilar()
  comprobar(lanzo, 'lanza la sandía')
  comprobar(v('g_reapariciones') > r and v('g_causa') == 2, 'la sandía cuenta como atrapado (causa ' .. v('g_causa') .. ')')
  captura('despues')
end)
