-- Gana las cuatro misiones seguidas; con ARG "noche" activa antes el turno nocturno (debe estar habilitado).
-- Deja la tarjeta de prueba con lo ganado y captura el cierre del turno.
local NOMBRES = { [0] = 'intruso', 'acceso', 'humo', 'perimetro' }
correr_guion(function()
  a_consola()
  if ARG:find('noche') then toque('R1') esperar(20) captura('consola_noche') end
  for i = 0, 3 do
    local n = NOMBRES[i]
    empezar(i)
    _G['robot_' .. n](false)
    esperar_resultado()
    resumen_resultado(n)
    captura('res_' .. n)
    toque('CROSS') esperar(100)
  end
  print('pantalla', v('g_pantalla'))
  captura('cierre')
  if v('g_pantalla') == PANTALLA.TURNO then
    toque('CROSS') esperar(120)
    captura('tras_cierre') print('pantalla', v('g_pantalla'))
    if v('g_pantalla') == PANTALLA.CREDITOS then toque('CROSS') esperar(90) captura('fin') print('pantalla', v('g_pantalla')) end
  end
end)
