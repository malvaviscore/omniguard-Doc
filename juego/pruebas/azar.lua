-- Mando al azar (ARG = semilla): nadie atraviesa nada, la cámara no queda dentro de un sólido ni tapada mucho rato.
correr_guion(function()
  al_nivel(99)
  math.randomseed(tonumber(ARG) or 1)
  local lugares = { {20,3}, {5,7}, {10,15}, {5,18}, {11,18}, {20,21}, {30,29}, {18,31}, {12,30}, {5,34} }
  local dirs = { 'UP', 'UP', 'UP', 'DOWN', 'LEFT', 'RIGHT' }
  local n = 0
  for tramo = 1, 260 do
    local b = { dirs[math.random(#dirs)] }
    if math.random() < .35 then b[#b+1] = (math.random() < .5) and 'LEFT' or 'RIGHT' end
    if math.random() < .4 then b[#b+1] = 'CROSS' end
    if math.random() < .4 then b[#b+1] = 'R1' elseif math.random() < .15 then b[#b+1] = 'L1' end
    if math.random() < .12 then b[#b+1] = 'SQUARE' end
    if math.random() < .25 then b[#b+1] = (math.random() < .5) and 'L2' or 'R2' end
    pulsar(table.unpack(b))
    for _ = 1, math.random(4, 36) do
      coroutine.yield() n = n + 1
      if v('g_cam_tapado') == 32 then local x, y, z = pos() print('TAPADO', x/256, y, z/256, 'cam', sv('g_cam_x')/256, sv('g_cam_y'), sv('g_cam_z')/256, 'est', estado()) captura('tapado_' .. tramo) end
    end
  end
  pulsar()
  comprobar(v('g_dentro_solido') == 0, 'nunca dentro de un sólido (' .. v('g_dentro_solido') .. ')')
  comprobar(v('g_fuera_mapa') == 0, 'nunca fuera del mapa')
  comprobar(v('g_cam_dentro') == 0, 'la cámara nunca dentro de un sólido (' .. v('g_cam_dentro') .. ')')
  comprobar(v('g_cam_tapado_max') <= 30, 'Beto nunca tapado más de 30 pasos (' .. v('g_cam_tapado_max') .. ')')
  print('segundos', n / 60)
  captura('fin')
end)
