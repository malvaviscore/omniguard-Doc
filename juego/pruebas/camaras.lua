-- Todas las cámaras de la consola de un nivel (ARG = número): una captura y las líneas por cuadro de cada una.
correr_guion(function()
  al_nivel(tonumber(ARG)) esperar(130)
  toque('TRIANGLE') esperar(40)
  local primera = v('g_camara_nivel')
  for k = 1, 8 do
    captura('cam' .. k) medir('cam' .. k)
    toque('RIGHT') esperar(40)
    if v('g_camara_nivel') == primera then break end
  end
end)
