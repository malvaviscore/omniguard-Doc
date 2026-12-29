-- Gana una misión. ARG: intruso (por omisión), acceso, humo o perimetro; con "+noche", el turno nocturno.
local nombre = ARG:match('^(%a+)') or 'intruso'
local cual = ({ intruso = 0, acceso = 1, humo = 2, perimetro = 3 })[nombre]
correr_guion(function()
  a_consola()
  if ARG:find('noche') then toque('R1') esperar(10) end
  empezar(cual)
  _G['robot_' .. nombre](6)
  esperar_resultado()
  captura(nombre .. '_resultado')
  resumen_resultado(nombre)
  toque('CROSS') esperar(90)
  captura(nombre .. '_despues')
end)
