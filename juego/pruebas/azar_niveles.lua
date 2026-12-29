-- Mando al azar en los niveles 0 y 1 (ARG = «nivel semilla»): nadie atraviesa nada ni sale del mapa y el juego sigue.
local niv, semilla = ARG:match('(%d+) (%d+)')
correr_guion(function()
  al_nivel(tonumber(niv))
  math.randomseed(tonumber(semilla))
  local dirs = { 'UP', 'UP', 'UP', 'DOWN', 'LEFT', 'RIGHT' }
  local atascos = 0
  for tramo = 1, 420 do
    local b = { dirs[math.random(#dirs)] }
    if math.random() < .35 then b[#b+1] = (math.random() < .5) and 'LEFT' or 'RIGHT' end
    if math.random() < .35 then b[#b+1] = 'CROSS' end
    if math.random() < .4 then b[#b+1] = 'R1' elseif math.random() < .15 then b[#b+1] = 'L1' end
    if math.random() < .15 then b[#b+1] = 'SQUARE' end
    if math.random() < .12 then b[#b+1] = 'CIRCLE' end
    if math.random() < .25 then b[#b+1] = (math.random() < .5) and 'L2' or 'R2' end
    pulsar(table.unpack(b))
    for _ = 1, math.random(4, 36) do coroutine.yield() end
    if tramo == 100 or tramo == 300 then
      -- cámaras y plano a mitad de camino
      pulsar() esperar(10) toque('TRIANGLE') esperar(20) toque('RIGHT') esperar(20) toque('CIRCLE') esperar(20)
    end
    if v('g_pantalla') ~= PANTALLA.JUEGO then pulsar() esperar(30) toque('CROSS') esperar(30) end
  end
  pulsar()
  comprobar(v('g_dentro_solido') == 0, 'nunca dentro de un sólido (' .. v('g_dentro_solido') .. ')')
  comprobar(v('g_fuera_mapa') == 0, 'nunca fuera del mapa')
  comprobar(v('g_cam_dentro') == 0, 'la cámara nunca dentro de un sólido (' .. v('g_cam_dentro') .. ')')
  comprobar(v('g_cam_tapado_max') <= 30, 'Beto nunca tapado más de 30 pasos (' .. v('g_cam_tapado_max') .. ')')
  local c = v('g_cuadros') esperar(30)
  comprobar(v('g_cuadros') > c, 'el juego sigue vivo')
  captura('fin') vigilar()
end)
