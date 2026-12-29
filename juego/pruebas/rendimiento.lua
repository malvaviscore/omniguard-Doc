-- Líneas por cuadro en puntos fijos (coloca a Beto escribiendo en memoria). ARG = nivel. Media y máximo de 30 cuadros.
local ffi = require('ffi')
local mem = PCSX.getMemPtr()
local function escribir(dir, valor) ffi.cast('int32_t *', mem + (dir % 0x200000))[0] = valor end
local function colocar(cx, cz, y, giro)
  local x, z = math.floor(cx * 256 + 128), math.floor(cz * 256 + 128)
  local b = sim.beto
  escribir(b + 0, x) escribir(b + 4, y) escribir(b + 8, z)
  escribir(b + 12, x * 16) escribir(b + 16, y * 16) escribir(b + 20, z * 16)
  escribir(b + 36, giro) escribir(b + 40, giro)
end
local SITIOS = {
  [0] = { { 9.5, 5, 768, 0, 'inicio' }, { 9.5, 27, 768, 0, 'cajon' }, { 10, 33, 1408, 0, 'carton' }, { 11, 45, 768, 0, 'patio' },
          { 11, 48, 768, 3072, 'corral' }, { 10, 37, 1408, 0, 'pesado' } },
  [1] = { { 27, 5, 768, 0, 'inicio' }, { 27, 12, 768, 3072, 'tejon' }, { 20, 26, 768, 2048, 'mapache_y_tejon' },
          { 12, 28, 768, 1024, 'estantes' }, { 30, 6, 768, 1024, 'patrulla' } },
  [2] = { { 5, 4, 768, 1024, 'inicio' }, { 23, 12, 768, 3072, 'reja' }, { 23, 16, 768, 3072, 'tablon' }, { 24, 26, 768, 2048, 'isla' }, { 34, 12, 768, 3072, 'galletas' } },
  [3] = { { 7, 3, 768, 0, 'inicio' }, { 16, 10, 768, 1024, 'cinta' }, { 30, 10, 768, 0, 'muelle' }, { 34, 23, 768, 3072, 'jaula' }, { 36, 20, 768, 2048, 'mapache' } },
  [10] = { { 8, 2, 768, 0, 'inicio' }, { 17, 5, 768, 0, 'canal' }, { 8, 13, 768, 0, 'embarcadero' }, { 18, 21, 768, 3072, 'islote' }, { 22, 12, 768, 1024, 'patrulla_sur' }, { 36, 31, 768, 3072, 'orilla_norte' } },
  [11] = { { 17, 16, 768, 0, 'inicio' }, { 20, 29, 768, 1024, 'taller' }, { 25, 15, 768, 2048, 'palanca' }, { 8, 30, 768, 0, 'camino_oeste' }, { 30, 55, 960, 1024, 'camino_norte' }, { 55, 34, 768, 2048, 'camino_este' }, { 49, 32, 768, 3072, 'quebrada' } },
  [12] = { { 6, 4, 768, 0, 'inicio' }, { 10, 15, 768, 3072, 'corral' }, { 17, 10, 1408, 0, 'meseta_a' }, { 10, 34, 2304, 1024, 'meseta_b' }, { 35, 35, 1664, 2048, 'meseta_c' }, { 23, 30, 640, 0, 'hondonada' } },
  [4] = { { 20, 3, 768, 0, 'inicio_5_figuras' }, { 20, 16, 768, 0, 'centro' } },
}
correr_guion(function()
  local niv = tonumber(ARG)
  al_nivel(niv)
  for _, s in ipairs(SITIOS[niv]) do
    colocar(s[1], s[2], s[3], s[4])
    escribir(sim.camara + 0, sv('g_beto_x'))
    for _ = 1, 5 do pulsar(table.unpack(hacia(math.sin(s[4] * math.pi / 2048), math.cos(s[4] * math.pi / 2048), 'L1'))) coroutine.yield() end
    pulsar() esperar(150)
    local suma, max, lg = 0, 0, 0
    for _ = 1, 60 do coroutine.yield() local c = v('g_tiempo_cuadro') suma = suma + c max = math.max(max, c) end
    medir(s[5])
    print('PERF', niv, s[5], 'media', math.floor(suma / 60), 'max', max)
    captura(s[5])
  end
end)
