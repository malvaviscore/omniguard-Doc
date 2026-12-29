-- Caer en diagonal sobre la esquina de una caja fija estando a menos de un escalón por debajo de la tapa:
-- Beto tiene que quedar encima, nunca dentro. Es el caso que encontró el mando al azar en el nivel 12 (semilla 2),
-- con la pila de (12, 2). Se coloca a Beto en el aire escribiendo en memoria.
local ffi = require('ffi')
local mem = PCSX.getMemPtr()
local function escribir(campo, valor) ffi.cast('int32_t *', mem + ((sim.beto + 4 * campo) % 0x200000))[0] = valor end
correr_guion(function()
  al_nivel(12)
  esperar(30)
  for i, c in ipairs({ { 3330, 958, 547, -416, 160 }, { 3336, 970, 540, -480, 320 }, { 3070, 956, 540, 416, 320 }, { 3340, 990, 740, -480, -320 } }) do
    local x, y, z, vx, vz = c[1], c[2], c[3], c[4], c[5]
    local antes = v('g_dentro_solido')
    -- x, y, z, fx, fy, fz, vx, vy, vz (campos 0 a 8); estado 11, en_suelo 13, margen 18, saltando 20, cima 21
    for k, val in pairs({ [0] = x, y, z, x * 16, y * 16, z * 16, vx, -600, vz }) do escribir(k, val) end
    escribir(11, 5) escribir(13, 0) escribir(18, 0) escribir(20, 0) escribir(21, y)
    esperar(40)
    local px, py, pz = pos()
    print('caida', i, px, py, pz, estado())
    comprobar(v('g_dentro_solido') == antes, 'caída ' .. i .. ': nunca dentro de la pila')
  end
end)
