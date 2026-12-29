-- Diez cambios de misión seguidos (entrar, jugar unos segundos, salir por la pausa), para detectar cuelgues.
correr_guion(function()
  a_consola()
  local botones = { { 'UP' }, { 'CROSS' }, { 'UP', 'SQUARE' }, { 'LEFT' }, { 'CIRCLE' }, { 'RIGHT', 'CROSS' } }
  for i = 1, 10 do
    local m = (i - 1) % 4
    empezar(m)
    for k = 1, 12 do
      if v('g_pantalla') == PANTALLA.MISION then pulsar(table.unpack(botones[(k + i) % #botones + 1])) end
      esperar(30)
    end
    pulsar() esperar(6)
    medir('cambio ' .. i .. ' mision ' .. m)
    toque('START') esperar(20)
    toque('DOWN') toque('DOWN') toque('CROSS') esperar(40)
    local n = 0
    while v('g_pantalla') ~= PANTALLA.CONSOLA and n < 6 do toque('CROSS') esperar(60) n = n + 1 end
    print('vuelta', i, 'pantalla', v('g_pantalla'), 'cuadros', v('g_cuadros'))
  end
  captura('largo_fin')
end)
