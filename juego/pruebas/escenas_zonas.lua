-- Escenas de entrada de Planta (antes del 7) y Perímetro (antes del 10). ARG = «nivel» o «nivel saltar».
local niv = tonumber(ARG:match('%d+'))
local saltar = ARG:find('saltar') ~= nil
local BIT = { [7] = 3, [10] = 4 }
correr_guion(function()
  a_consola() esperar(10)
  pulsar('L2', 'R2') esperar(6) pulsar('L2', 'R2', 'SELECT') esperar(6) pulsar() esperar(6)
  local zona, k = math.floor((niv - 1) / 3), 0
  while v('g_pestana') ~= zona and k < 8 do toque('R1') k = k + 1 end
  k = 0
  while v('g_seleccion') ~= niv and k < 12 do toque('DOWN') k = k + 1 end
  toque('CROSS') esperar(10) toque('CROSS') esperar(20)
  comprobar(v('g_pantalla') == PANTALLA.ESCENA, 'empieza la escena antes del nivel')
  if saltar then
    toque('START') esperar(30)
  else
    local i, ultimo = 0, 0
    while v('g_pantalla') == PANTALLA.ESCENA and i < 1500 do
      local t = v('g_escena_t')
      for n, m in ipairs({ 60, 140, 250, 300 }) do
        if t >= m and ultimo < n then ultimo = n captura('0' .. n .. '_escena' .. niv) medir('escena' .. niv .. '_' .. n) end
      end
      coroutine.yield() i = i + 1
    end
    print('duracion en cuadros', i)
    esperar(30)
  end
  local bit = math.floor(mem16(sim.progreso + 10) / 2 ^ BIT[niv]) % 2
  comprobar(v('g_pantalla') == PANTALLA.JUEGO, 'sigue en el nivel')
  comprobar(bit == 1, 'queda marcada como vista (bit ' .. BIT[niv] .. ')')
end)
