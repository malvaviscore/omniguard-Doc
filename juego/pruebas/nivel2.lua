-- Nivel 2. ARG: '' solución (ventilador detrás de la reja) | 'cerca' segunda posición | 'tentadora' | 'tablon' | 'credencial'
local k = 0
local function foto(n) k = k + 1 captura(string.format('%02d_%s', k, n)) vigilar() print('  vent', v('g_vent_estado'), 'gal', v('g_galletas'), 'ap', v('g_aparato')) medir(n) end

local function ventilador_y_galletas()
  ir(3, 5) encarar(0, 1) toque('SQUARE') esperar(20)
  comprobar(v('g_vent_estado') == 1, 'tiene el ventilador') foto('casillero')
  ruta({ { 8, 8 }, { 16, 8 }, { 21, 12 } })
  dejar(AP.VENTILADOR, 23, 12, 1, 0)
  comprobar(v('g_vent_estado') == 2, 'ventilador puesto') foto('molinete')
  ruta({ { 29, 13.5 }, { 29.5, 12.5 }, { 33, 12.5 }, { 35, 12 } }) encarar(1, 0) toque('SQUARE') esperar(20)
  comprobar(v('g_galletas') == 5, 'entró por la puerta y tomó las galletas') foto('galletas')
  ruta({ { 33, 12.5 }, { 29.5, 12.5 }, { 29, 13.5 }, { 24.1, 12 } })
  encarar(-1, 0) print('beto', celda('g_beto_x'), celda('g_beto_z'), estado()) toque('SQUARE') esperar(20) foto('recoge')
  comprobar(v('g_vent_estado') == 1, 'recuperó el ventilador')
end

local function cruzo() return v('g_mapache_estado') == MAP.GALLETA and celda('g_mapache_z') < 17 end

local function entregar()
  ir(celda('g_mapache_x'), celda('g_mapache_z') - .7, nil, 40) encarar(0, 1)
  toque('SQUARE') esperar(10) foto('en_brazos')
  comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'lo carga del lado de Beto')
  sin_que_lo_vea(23, 15) sin_que_lo_vea(24, 11) foto('ronda')
  sin_que_lo_vea(31, 6) sin_que_lo_vea(34, 4.2)
  esperar(40) foto('entregado')
  comprobar(v('g_resuelto') == 1, 'nivel resuelto')
  print('atrapado', v('g_atrapado'), 'visto', v('g_visto'))
end

correr_guion(function()
  al_nivel(2)
  esperar(20)
  if ARG == 'tablon' then
    ruta({ { 8, 9 }, { 14, 12 }, { 14, 16 }, { 19, 16 } })
    foto('antes')
    local r = v('g_reapariciones')
    for _ = 1, 90 do pulsar(table.unpack(hacia(0, 1, 'L1'))) coroutine.yield() if v('g_reapariciones') > r then break end end
    pulsar() foto('quiebra') esperar(200)
    comprobar(v('g_reapariciones') > r, 'el tablón se quiebra con Beto y vuelve al punto de control')
    esperar(60) foto('despues')
    return
  end
  if ARG == 'credencial' then
    ruta({ { 8, 9 }, { 10, 13 } }) foto('cajon')
    encarar(-1, 0)
    for _ = 1, 500 do pulsar(table.unpack(hacia(-1, 0, 'SQUARE'))) coroutine.yield() if sv('g_cajon_x') <= 6 * 256 + 160 then break end end
    pulsar() esperar(20)
    print('cajón en', celda('g_cajon_x'), celda('g_cajon_z'))
    local function al_oeste()
      for _ = 1, 50 do pulsar(table.unpack(hacia(-1, 0, 'CROSS'))) coroutine.yield() if estado() == EST.CUELGA then break end end
      pulsar() esperar(20)
      if estado() == EST.CUELGA then toque('CROSS') esperar(60) end
    end
    mirar(3072) print('beto', celda('g_beto_x'), celda('g_beto_z'), 'cajon', celda('g_cajon_x'), celda('g_cajon_z'))
    al_oeste() ir(6, 13, nil, 30) parar() foto('sobre_cajon') mirar(3072) al_oeste() foto('cornisa')
    ir(2, 14) esperar(20) foto('credencial')
    comprobar(v('g_credencial') == 1, 'credencial recogida')
    return
  end
  ventilador_y_galletas()
  -- la galleta, frente al tablón (del lado de Beto)
  ruta({ { 23.5, 13 }, { 23, 15.5 } })
  dejar(AP.GALLETAS, 19, 16, 0, -1) foto('galleta')
  ruta({ { 23, 15.5 }, { 23.5, 12 } })
  if ARG == 'tentadora' then
    dejar(AP.VENTILADOR, 19, 7.6, 0, 1) foto('tentadora')
    hasta(function() return v('g_mapache_estado') ~= MAP.COME end, 700)
    comprobar(v('g_mapache_estado') == MAP.COME, 'detrás de la pared el olor no llega')
    foto('nada')
    return
  end
  if ARG == 'cerca' then
    ruta({ { 23.5, 13 }, { 22, 15 } })
    dejar(AP.VENTILADOR, 19, 14.2, 0, 1) foto('ventilador_cerca')
  else
    dejar(AP.VENTILADOR, 19, 11.3, 0, 1) foto('ventilador_reja')
  end
  comprobar(hasta(function() return v('g_mapache_estado') == MAP.SIGUE end, 300, 'que huela'), 'el mapache huele la galleta con el viento')
  foto('huele')
  if ARG ~= 'cerca' then ruta({ { 23.5, 12 }, { 23, 15.5 } }) end
  ir(21.5, 15.5)
  comprobar(hasta(cruzo, 900, 'que cruce y coma'), 'cruza el tablón y come')
  foto('cruzo')
  entregar()
end)
