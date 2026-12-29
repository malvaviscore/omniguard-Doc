-- Tarjeta de memoria. ARG: escribir | leer | sin | llena | formato | otro | resultado
local function espera_pantalla(p) hasta(function() return v('g_pantalla') == p end, 900, 'pantalla ' .. p) esperar(10) end
local function p8(k) return mem8(sim.progreso + k) end
local function informar()
  print('TARJETA', v('g_tarjeta'), 'sonido', p8(6), 'invertir', p8(7), 'ayuda', p8(8), 'salto', p8(9),
        'patio', p8(16), 'mejor', mem16(sim.progreso + 18), 'escenas', mem16(sim.progreso + 10))
end
correr_guion(function()
  esperar(120) informar() captura('titulo')
  a_consola() esperar(30) captura('consola')
  if ARG == 'leer' then informar() return end
  -- salta la práctica (guarda) y cambia una opción (guarda otra vez)
  toque('R1') toque('R1') toque('R1') toque('R1')
  toque('SQUARE')
  espera_pantalla(PANTALLA.GUARDANDO) espera_pantalla(PANTALLA.CONSOLA)
  informar() captura('guardado')
  toque('SELECT') esperar(20) toque('DOWN') toque('DOWN') toque('CROSS') toque('CIRCLE')
  espera_pantalla(PANTALLA.GUARDANDO) espera_pantalla(PANTALLA.CONSOLA)
  informar() captura('guardado2')
end)
