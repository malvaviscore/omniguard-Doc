-- Pausa, controles y vuelta al punto en un nivel (ARG = número): nada del nivel debe quedar escrito sobre el panel.
correr_guion(function()
  al_nivel(tonumber(ARG)) esperar(150)
  toque('START') esperar(20) captura('pausa')
  comprobar(v('g_pantalla') == PANTALLA.PAUSA, 'pausa')
  toque('DOWN') toque('CROSS') esperar(40)
  comprobar(v('g_pantalla') == PANTALLA.JUEGO, 'vuelve al punto') captura('punto')
  toque('TRIANGLE') esperar(40) captura('camara')
end)
