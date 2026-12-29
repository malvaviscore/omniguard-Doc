-- Líneas por cuadro en puntos fijos de los niveles 4 a 6 (coloca a Beto escribiendo en memoria). ARG = nivel.
local ffi = require('ffi')
local mem = PCSX.getMemPtr()
local function escribir(dir, valor) ffi.cast('int32_t *', mem + (dir % 0x200000))[0] = valor end
local function colocar(cx, cz, paso, giro)
  local x, z, y = math.floor(cx * 256 + 128), math.floor(cz * 256 + 128), paso * 64
  local b = sim.beto
  escribir(b + 0, x) escribir(b + 4, y) escribir(b + 8, z)
  escribir(b + 12, x * 16) escribir(b + 16, y * 16) escribir(b + 20, z * 16)
  escribir(b + 36, giro) escribir(b + 40, giro)
end
local SITIOS = {
  [4] = { { 3, 3, 12, 0, 'inicio' }, { 6, 12, 12, 0, 'entrada' }, { 12, 14, 12, 1024, 'pasillo' }, { 18, 22, 12, 3072, 'norte' },
          { 23, 16, 12, 1024, 'puerta' }, { 33, 14, 12, 3072, 'cochera' }, { 3, 24, 12, 2048, 'rincon' } },
  [5] = { { 18, 4, 12, 3072, 'inicio' }, { 18, 12, 12, 0, 'entrada' }, { 24, 12, 12, 3400, 'pista' }, { 10, 24, 12, 1024, 'oeste' },
          { 20, 14, 12, 0, 'centro' }, { 24, 30, 12, 2300, 'desde_cabecera' }, { 30, 12, 12, 0, 'escenario' }, { 32, 26, 18, 3072, 'tarima' } },
  [6] = { { 4, 2, 12, 0, 'inicio' }, { 20, 3, 12, 0, 'puerta0' }, { 8, 15, 29, 1024, 'piso1' }, { 20, 18, 29, 0, 'soga2' },
          { 22, 26, 46, 3072, 'piso2' }, { 5, 26, 46, 1024, 'mapache' } },
}
correr_guion(function()
  local niv = tonumber(ARG)
  al_nivel(niv)
  for _, s in ipairs(SITIOS[niv]) do
    colocar(s[1], s[2], s[3], s[4])
    for _ = 1, 5 do pulsar(table.unpack(hacia(math.sin(s[4] * math.pi / 2048), math.cos(s[4] * math.pi / 2048), 'L1'))) coroutine.yield() end
    pulsar() esperar(130)
    local suma, max = 0, 0
    for _ = 1, 60 do coroutine.yield() local c = v('g_tiempo_cuadro') suma = suma + c max = math.max(max, c) end
    medir(s[5])
    print('PERF', niv, s[5], 'media', math.floor(suma / 60), 'max', max)
    captura(s[5])
  end
end)
