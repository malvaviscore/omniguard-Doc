-- Palanca sostenida hacia una pared que queda a espaldas de la cámara (niveles 4, 6 y 13; ARG = nivel): la cámara se
-- ladea sola, pero Beto tiene que seguir hacia el mismo sitio del mundo hasta que se suelta la palanca.
correr_guion(function()
  al_nivel(tonumber(ARG))
  local usado = 0
  for k = 0, 3 do
    mirar(k * 1024) esperar(70)
    pulsar('DOWN') esperar(20)
    local g0, c0 = sv('g_beto_giro'), sv('g_cam_giro')
    local maxg, maxl = 0, 0
    for _ = 1, 110 do
      coroutine.yield()
      if v('g_reapariciones') > 0 then break end
      local l = math.abs(sv('g_cam_ladeado'))
      local d = math.abs((sv('g_beto_giro') - g0 + 2048) % 4096 - 2048)
      if l > maxl then maxl = l end
      if estado() == 1 or estado() == 2 or estado() == 3 then if d > maxg then maxg = d end end
    end
    print('vista', k, 'cámara giró', maxl, 'Beto torció', maxg, 'beto', celda('g_beto_x'), celda('g_beto_z'))
    captura('vista' .. k)
    pulsar() esperar(30)
    if maxl > 200 then usado = usado + 1 comprobar(maxg < maxl / 2 + 60, 'Beto mantiene el rumbo aunque la cámara gire') end
  end
  comprobar(usado > 0, 'la cámara se ladeó en alguna vista')
end)
