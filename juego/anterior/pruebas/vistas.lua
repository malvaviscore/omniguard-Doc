-- Capturas de las pantallas fuera de la partida y de la primera misión (cámaras incluidas).
correr_guion(function()
  captura('titulo')
  a_consola()
  esperar(40)
  for i = 0, 3 do elegir(i) esperar(120) captura('consola_' .. i) medir('consola ' .. i) end
  for i = 0, 3 do
    elegir(i) toque('CROSS') esperar(150) captura('instr_' .. i)
    toque('CIRCLE') esperar(30)
  end
  empezar(0)
  esperar(100) captura('intruso_1')
  toque('TRIANGLE') esperar(60)
  for k = 1, 5 do esperar(70) captura('camara_' .. k) medir('camara') toque('RIGHT') end
  toque('TRIANGLE') esperar(40) captura('intruso_2')
  toque('START') esperar(30) captura('pausa')
end)
