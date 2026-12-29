-- Niveles 7 a 9: coloca a Beto en puntos fijos (escribiendo en memoria), captura y mide. ARG = nivel (7, 8 o 9).
-- Solo para revisar dibujo y rendimiento; las soluciones se prueban con nivel07 a 09, solo con el mando.
local ffi = require('ffi')
local mem = PCSX.getMemPtr()
local function escribir(dir, valor) ffi.cast('int32_t *', mem + (dir % 0x200000))[0] = valor end
local function colocar(cx, cz, h, giro)
  local x, z, y = math.floor(cx * 256 + 128), math.floor(cz * 256 + 128), h * 64
  local b = sim.beto
  escribir(b + 0, x) escribir(b + 4, y) escribir(b + 8, z)
  escribir(b + 12, x * 16) escribir(b + 16, y * 16) escribir(b + 20, z * 16)
  escribir(b + 36, giro) escribir(b + 40, giro)
end
local SITIOS = {
  [7] = { { 3, 4, 12, 0, 'inicio' }, { 9, 8, 12, 0, 'puerta' }, { 9, 13, 12, 0, 'nave' }, { 20, 15, 12, 0, 'tejon' },
          { 29, 14, 12, 1024, 'caldera' }, { 11, 21, 12, 3072, 'sensor' }, { 20, 27, 12, 0, 'norte' }, { 7, 31, 12, 3072, 'mapache' },
          { 32, 5, 12, 1024, 'patrulla' } },
  [8] = { { 5, 4, 4, 0, 'inicio' }, { 7, 8, 4, 0, 'tarima' }, { 8, 15, 16, 0, 'piso_a' }, { 11, 14, 16, 0, 'chorro' },
          { 10, 23, 32, 1024, 'piso_c' }, { 18, 25, 32, 1024, 'balcon' }, { 5, 24, 22, 1024, 'tarima_oeste' },
          { 9, 30, 40, 1024, 'piso_f' }, { 16, 31, 60, 1024, 'cima' }, { 22, 31, 60, 3072, 'mapache_arriba' },
          { 7, 34, 52, 1024, 'cornisa' }, { 24, 6, 4, 3400, 'desde_abajo' } },
  [9] = { { 4, 4, 12, 0, 'inicio' }, { 6, 9, 12, 0, 'tablero' }, { 8, 15, 12, 0, 'oficina' }, { 30, 15, 12, 0, 'calderas' },
          { 30, 30, 12, 0, 'deposito' }, { 14, 33, 12, 3072, 'puerta_cuarto' }, { 10, 33, 12, 3072, 'cuarto' } },
}
correr_guion(function()
  local niv = tonumber(ARG)
  local idx = 0
  for i = 0, 12 do if mem8(mem32(sim.niveles + 4 * i) + 4) == niv then idx = i break end end
  al_nivel(niv)
  captura('00_al_entrar') medir('entrar')
  esperar(120)
  local k = 0
  for _, s in ipairs(SITIOS[niv]) do
    k = k + 1
    colocar(s[1], s[2], s[3], s[4])
    mirar(s[4])
    for _ = 1, 4 do pulsar(table.unpack(hacia(math.sin(s[4] * math.pi / 2048), math.cos(s[4] * math.pi / 2048), 'L1'))) coroutine.yield() end
    pulsar() esperar(100)
    local suma, max = 0, 0
    for _ = 1, 60 do coroutine.yield() local c = v('g_tiempo_cuadro') suma = suma + c max = math.max(max, c) end
    medir(s[5])
    print('PERF', niv, s[5], 'media', math.floor(suma / 60), 'max', max, 'gpu', v('g_tiempo_gpu'))
    captura(string.format('%02d_%s', k, s[5]))
  end
  for c = 1, 4 do
    toque(c == 1 and 'TRIANGLE' or 'RIGHT') esperar(20)
    captura('cam' .. c) medir('cam' .. c)
  end
end)
