-- Pierde una misión sin hacer nada (o haciéndolo mal). ARG como en gana.lua.
local nombre = ARG:match('^(%a+)') or 'intruso'
local cual = ({ intruso = 0, acceso = 1, humo = 2, perimetro = 3 })[nombre]
correr_guion(function()
  a_consola()
  if ARG:find('noche') then toque('R1') esperar(10) end
  empezar(cual)
  local mal = _G['robot_mal_' .. nombre]
  if mal then mal() else
    local n = 0
    while v('g_pantalla') == PANTALLA.MISION do
      n = n + 1
      if n % 900 == 600 then captura(nombre .. '_espera_' .. math.floor(n / 900)) end
      coroutine.yield()
    end
  end
  esperar_resultado()
  captura(nombre .. '_derrota')
  resumen_resultado(nombre)
end)
