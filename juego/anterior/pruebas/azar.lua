-- Botones al azar: tres minutos (simulados) en la misión ARG (intruso, acceso, humo, perimetro) o en los menús
-- (ARG = menus). Siempre debe poder volverse a la consola.
local cual = ({ intruso = 0, acceso = 1, humo = 2, perimetro = 3 })[ARG]
correr_guion(function()
  math.randomseed(12345 + ESPERA)
  local teclas = { 'UP', 'DOWN', 'LEFT', 'RIGHT', 'CROSS', 'CIRCLE', 'SQUARE', 'TRIANGLE', 'L1', 'R1', 'START', 'SELECT' }
  local pantallas, entradas, n = {}, 0, 0
  a_consola()
  while n < 180 * 60 do
    local p = v('g_pantalla')
    pantallas[p] = (pantallas[p] or 0) + 1
    if cual and p ~= PANTALLA.MISION and p ~= PANTALLA.PAUSA and p ~= PANTALLA.GUARDANDO then
      -- fuera de la misión: volver a entrar
      pulsar() esperar(10)
      if p == PANTALLA.RESULTADO then toque('CROSS') esperar(40)
      elseif p == PANTALLA.OPCIONES then toque('CIRCLE') esperar(20)
      else empezar(cual) entradas = entradas + 1 end
      n = n + 60
    else
      local b = {}
      for _ = 1, math.random(0, 3) do
        local k = teclas[math.random(#teclas)]
        -- la pausa se toca poco para que la misión avance
        if (k ~= 'START' or not cual or math.random(20) == 1) then b[#b + 1] = k end
      end
      -- en los menús no se borra el progreso ni importa lo que se elija
      pulsar(table.unpack(b))
      local t = math.random(4, 40)
      esperar(t) n = n + t
    end
  end
  pulsar() esperar(30)
  local s = ''
  for k, c in pairs(pantallas) do s = s .. ' p' .. k .. '=' .. c end
  print('pantallas visitadas' .. s, 'entradas', entradas)
  local antes = v('g_cuadros') esperar(120)
  print('sigue corriendo', v('g_cuadros') > antes, 'pantalla', v('g_pantalla'))
  captura('azar_fin')
end)
