-- Nivel 3. ARG: '' solución | 'credencial'
local k = 0
local function foto(n) k = k + 1 captura(string.format('%02d_%s', k, n)) vigilar() print('  gal', v('g_galletas'), 'ap', v('g_aparato'), 'caja', v('g_caja'), 'cam', v('g_camara_nivel')) medir(n) end
local function poner_caja(si)
  elegir(AP.CAJA)
  if (v('g_caja') == 1) ~= si then toque('CIRCLE') esperar(10) end
end

correr_guion(function()
  al_nivel(3)
  esperar(20)
  if ARG == 'credencial' then
    ruta({ { 8, 8 }, { 7, 20 }, { 7, 23.8 } })
    mirar(0)
    hasta(function() return math.abs(celda('g_movil_x') - 7) < 1 end, 1500, 'la plataforma')
    for i = 1, 45 do pulsar(table.unpack(hacia(0, 1, i < 25 and 'CROSS' or 'L1'))) coroutine.yield() if celda('g_beto_z') > 25 then break end end
    pulsar() esperar(20) foto('en_plataforma')
    comprobar(sv('g_beto_y') > 800, 'sube a la plataforma (y ' .. sv('g_beto_y') .. ')')
    hasta(function() return celda('g_beto_x') > 9.2 end, 1500, 'que llegue a la pasarela')
    mirar(0)
    for _ = 1, 30 do if celda('g_beto_z') > 26 then break end pulsar(table.unpack(hacia(0, 1))) coroutine.yield() end
    pulsar() esperar(6)
    print('antes del salto', celda('g_beto_x'), sv('g_beto_y'), celda('g_beto_z'))
    for _ = 1, 60 do pulsar(table.unpack(hacia(0, 1, 'CROSS'))) coroutine.yield() if estado() == EST.CUELGA then break end end
    pulsar() esperar(20) foto('colgado')
    if estado() == EST.CUELGA then toque('CROSS') esperar(60) end
    ir(11, 28) esperar(20) foto('credencial')
    comprobar(v('g_credencial') == 1, 'credencial recogida')
    return
  end
  ir(12, 3) encarar(1, 0) toque('SQUARE') esperar(20)
  comprobar(v('g_aparato') == AP.CAJA, 'tiene la caja') foto('casillero')
  ruta({ { 14, 7 }, { 17, 8 }, { 17, 10 } })
  poner_caja(true) foto('caja_puesta')
  ir(18.3, 10) parar()
  hasta(function() return celda('g_beto_x') > 22 end, 1500, 'cruzar el muro') foto('en_la_cinta')
  hasta(function() return celda('g_beto_x') > 26.6 end, 1500, 'llegar al otro lado') foto('otro_lado')
  comprobar(celda('g_beto_x') > 26 and v('g_visto') == 0, 'viaja en la caja sin que lo vean')
  poner_caja(false)
  ruta({ { 28, 7 }, { 36, 6 }, { 39, 7 } }) foto('por_el_borde') -- la jaula: palanca, y el cajón de peso sobre la placa
  ruta({ { 39, 18 }, { 35, 22 } })
  ir(34, 23.7, nil, 30) parar() encarar(0, -1) toque('SQUARE') esperar(40) foto('palanca')
  ruta({ { 30, 24 }, { 30, 27 } }) encarar(1, 0)
  for _ = 1, 500 do pulsar(table.unpack(hacia(1, 0, 'SQUARE'))) coroutine.yield() if celda('g_cajon_x') >= 33.9 then break end end
  pulsar() esperar(40) foto('placa')
  comprobar(celda('g_cajon_x') >= 33.7, 'el cajón queda en la placa (x ' .. celda('g_cajon_x') .. ')')
  ruta({ { 33, 28.5 }, { 35, 28 }, { 38, 28 } }) foto('jaula_abierta')
  comprobar(celda('g_beto_x') > 37, 'entra en la jaula')
  ir(40, 27)
  encarar(0, 1) toque('SQUARE') esperar(20)
  comprobar(v('g_galletas') == 5, 'tomó las galletas') foto('golosinas')
  ruta({ { 38, 28 }, { 35, 28 }, { 33, 29 }, { 30, 25 }, { 35, 21 } }) dejar(AP.GALLETAS, 39, 21, -1, 0) foto('galleta')
  ir(40, 19)
  comprobar(hasta(function() return v('g_mapache_estado') == MAP.GALLETA end, 900, 'que coma'), 'el mapache come')
  ir(celda('g_mapache_x') + .7, celda('g_mapache_z'), nil, 40) encarar(-1, 0) toque('SQUARE') esperar(10) foto('en_brazos')
  comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'lo carga mientras come')
  ruta({ { 39, 19 }, { 39, 7 }, { 36, 6 }, { 29, 7 }, { 27, 8.7 } })
  encarar(0, 1) toque('SQUARE') esperar(20) foto('en_el_cajon')
  comprobar(v('g_mapache_estado') == MAP.CAJON, 'el mapache queda en el cajón abierto')
  toque('TRIANGLE') esperar(20) toque('RIGHT') esperar(20) foto('consola_camara2')
  comprobar(v('g_pantalla') == PANTALLA.CAMARA and v('g_camara_nivel') == 1, 'consola en la cámara 2')
  toque('CROSS') esperar(30) foto('accionada')
  esperar(60)
  comprobar(v('g_pantalla') == PANTALLA.JUEGO, 'vuelve al juego')
  poner_caja(true)
  ir(27, 10, nil, 60) parar()
  hasta(function() return celda('g_beto_x') < 23 end, 1500, 'volver a cruzar') foto('vuelta')
  hasta(function() return celda('g_beto_x') < 18.6 end, 1500, 'llegar') foto('muelle')
  comprobar(celda('g_mapache_x') < 19, 'el cajón llegó con el mapache (x ' .. celda('g_mapache_x') .. ')')
  poner_caja(false)
  ir(celda('g_mapache_x'), 9.3, nil, 40) encarar(0, 1) toque('SQUARE') esperar(10) foto('lo_saca')
  comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'lo saca del cajón')
  ruta({ { 16, 7 }, { 8, 7 }, { 4, 5.6 } })
  esperar(40) foto('entregado')
  comprobar(v('g_resuelto') == 1, 'nivel resuelto')
  print('atrapado', v('g_atrapado'), 'visto', v('g_visto'))
end)
