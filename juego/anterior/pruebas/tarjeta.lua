-- Gana la misión del humo y guarda. ARG "meter": arranca sin tarjeta (--sin-tarjeta) y la inserta con el juego andando.
-- ARG "ver": solo informa el récord leído.
correr_guion(function()
  print('arranque: tarjeta', v('g_tarjeta'))
  if ARG == 'meter' then PCSX.settings.emulator.Mcd1Inserted = true end
  a_consola()
  if ARG == 'ver' then esperar(30) captura('consola') else
    empezar(2) robot_humo(false) esperar_resultado() resumen_resultado('humo') captura('resultado')
  end
  terminar()
end)
