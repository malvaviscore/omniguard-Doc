-- Capturas de arranque y de cada cámara de un nivel. ARG: número de nivel.
correr_guion(function()
  local num = tonumber(ARG)
  for i = 0, 30 do if mem8(mem32(sim.niveles + 4 * i) + 4) == num then al_nivel(num) break end end
  esperar(120) captura('a_inicio') medir('inicio')
  for i = 0, 2 do
    if i == 0 then toque('TRIANGLE') else toque('RIGHT') end
    esperar(40) captura('b_cam' .. i) medir('cam' .. i)
  end
  toque('CIRCLE') esperar(20)
end)
