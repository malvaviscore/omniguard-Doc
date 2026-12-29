-- Nivel 7 «Ni un ruido», solo con el mando. ARG: '' solución | 'credencial' | 'atrapado' | 'sin_silbato' | 'atajo' (palanca y vuelta por esa puerta; no es la partida completa)
local k = 0
local DESP, GAL = 12, 0
local function reloj() return v('g_relojes'), v('g_reloj_estado') end
local function foto(n)
  k = k + 1 captura(string.format('%02d_%s', k, n)) vigilar()
  print('  reloj en mano', v('g_relojes'), 'estado', v('g_reloj_estado'), celda('g_reloj_x'), celda('g_reloj_z'), 'silba', v('g_silbato'), 'tejon', celda('g_tejon_x'), celda('g_tejon_z'), 'cam', sv('g_cam_giro'))
  medir(n)
end
local function sig(x, z, tol) return ir(x, z, 'L1', tol or 80, 2000) end
local function sigue(l) for _, p in ipairs(l) do sig(p[1], p[2]) end end
local function tx() return celda('g_tejon_x') end
local function tz() return celda('g_tejon_z') end

-- en marcha, Círculo lanza
local function lanzar(x, z, dx, dz)
  ir(x, z, 'L1', 60) parar()
  for _ = 1, 12 do pulsar(table.unpack(hacia(dx, dz))) coroutine.yield() end
  local b = hacia(dx, dz) b[#b + 1] = 'CIRCLE'
  for _ = 1, 4 do pulsar(table.unpack(b)) coroutine.yield() end
  for _ = 1, 4 do pulsar(table.unpack(hacia(dx, dz))) coroutine.yield() end
  pulsar() esperar(12)
end

local function mira(n)
  print('  >', n, 'beto', celda('g_beto_x'), celda('g_beto_z'), 'tejon', tx(), tz(), v('g_tejon_estado'), 'e', estado(), 'cam', sv('g_cam_giro'))
end

local function casillero()
  ir(9, 3.9) encarar(0, 1) toque('SQUARE') esperar(20)
  comprobar(v('g_relojes') == 2, 'tiene los dos despertadores') foto('casillero')
end

local function a_la_nave() ruta({ { 9, 8 }, { 9, 11 } }) sig(8.5, 12) esperar(10) comprobar(v('g_punto') >= 2, 'punto de control de la nave') end

-- despertador en la cinta: se lo lleva al este y Don Tejón va detrás
local function cinta()
  sigue({ { 16, 12 }, { 22, 12.4 } })
  dejar(DESP, 22, 12.45, 0, 1) foto('en_la_cinta')
  comprobar(v('g_relojes') == 1, 'dejó un despertador en la cinta')
  sigue({ { 19, 14 } })
  comprobar(hasta(function() return v('g_reloj_estado') == 2 end, 300, 'que suene'), 'suena a los 4 s') foto('sonando')
  comprobar(celda('g_reloj_x') > 24, 'la cinta se lo llevó al este')
  sigue({ { 17.5, 16.5 } })
  hasta(function() return tz() < 19.5 and tx() > 23 end, 400, 'que Don Tejón vaya') foto('se_va')
  comprobar(tz() < 19.5, 'Don Tejón dejó la puerta')
end

local function esconder_credencial()
  -- hasta el pulsador, en silencio, y esperar el silbato
  sigue({ { 14.5, 20.5 } })
  sig(13.6, 20.5, 60) parar() encarar(-1, 0)
  if ARG ~= 'sin_silbato' then comprobar(hasta(function() return v('g_silbato') == 1 end, 800, 'el silbato'), 'la caldera silba') end
  toque('SQUARE') foto('pulsa')
  for _ = 1, 260 do
    local x = celda('g_beto_x')
    if x < 3.6 then break end
    local tz2 = x > 7 and 19.9 or 20.4
    local tx2 = x > 7 and 6.5 or 3
    pulsar(table.unpack(hacia(tx2 * 256 + 128 - sv('g_beto_x'), tz2 * 256 + 128 - sv('g_beto_z'), 'R1')))
    coroutine.yield()
  end
  pulsar() foto('corrida')
end

correr_guion(function()
  al_nivel(7)
  comprobar(v('g_nivel') >= 0 and mem8(mem32(sim.niveles + 4 * v('g_nivel')) + 4) == 7, 'es el nivel 7')
  casillero()
  a_la_nave()
  if ARG == 'atrapado' then
    ruta({ { 14, 16 }, { 19, 21 }, { 20, 22.5 } }, 'R1')
    hasta(function() return v('g_reapariciones') > 0 end, 400, 'que lo atrape') esperar(60) foto('vuelta')
    comprobar(v('g_atrapado') == 1 and v('g_reapariciones') == 1, 'corriendo sobre chapa lo atrapa')
    comprobar(celda('g_beto_z') < 14 and v('g_relojes') == 2, 'vuelve al punto de control con los despertadores')
    return
  end
  if ARG == 'credencial' or ARG == 'sin_silbato' then
    if ARG == 'sin_silbato' then
      hasta(function() return v('g_silbato') == 1 end, 800) hasta(function() return v('g_silbato') == 0 end, 300)
    end
    sigue({ { 12, 14 }, { 14, 20.5 } })
    esconder_credencial()
    if ARG == 'sin_silbato' then
      esperar(100) foto('cerrada')
      comprobar(celda('g_beto_x') > 4.6, 'sin el silbato la puerta se cierra: no entra')
      return
    end
    comprobar(celda('g_beto_x') < 4.6, 'entró mientras silbaba')
    ir(2, 22, 'L1') esperar(20) foto('credencial')
    comprobar(v('g_credencial') == 1, 'credencial recogida')
    sigue({ { 4, 19.2 } }) sig(4, 18.9, 60) parar() encarar(0, -1) toque('SQUARE') esperar(30) foto('salida')
    sigue({ { 2.5, 18 }, { 2.5, 15 } })
    comprobar(celda('g_beto_z') < 16.5, 'sale por la puerta de atrás')
    return
  end
  if ARG == 'atajo' then
    -- la palanca del atajo (de puntillas) y la vuelta por la puerta que abre, hasta junto a la patrulla
    sigue({ { 16, 12 }, { 22, 14 }, { 30, 15 }, { 30, 19 }, { 36, 21.8 } }) ir(36, 22.35, 'L1', 40) encarar(0, 1) toque('SQUARE') esperar(30) foto('palanca')
    sigue({ { 34, 20 }, { 29.5, 20 }, { 29.5, 14.5 }, { 30.5, 12 }, { 30.5, 8 } }) foto('por_el_atajo') print('  > atajo', celda('g_beto_x'), celda('g_beto_z'), v('g_atrapado'), v('g_reapariciones'), tx(), tz())
    comprobar(celda('g_beto_z') < 9.5, 'vuelve a la entrada por el atajo')
    return
  end
  cinta()
  ruta({ { 18, 20 }, { 20, 22.5 }, { 20, 26 } }) esperar(10) foto('norte')
  comprobar(celda('g_beto_z') > 25, 'pasó la puerta')
  -- galletas al noreste
  ruta({ { 24, 26 }, { 30, 26 }, { 35, 30 } }) ir(36, 32.3, nil, 40) encarar(0, 1) toque('SQUARE') esperar(20) foto('galletas')
  comprobar(v('g_galletas') == 5, 'tomó las galletas')
  -- al mapache: galleta, y con la otra mano un despertador lanzado al paso de arriba
  local function tranquilo() return v('g_tejon_estado') == TEJON.VIGILA and tz() < 23.5 end
  ruta({ { 33, 32 }, { 30, 26.5 } })
  hasta(tranquilo, 900, 'que Don Tejón esté abajo') mira('tranquilo')
  sigue({ { 22, 26 }, { 19, 27.5 }, { 15, 27 }, { 14, 31.5 }, { 10, 32.5 }, { 8, 32 } }) mira('mapache')
  -- primero el segundo despertador (al paso de arriba) y después la galleta
  elegir(DESP)
  local antes = v('g_relojes')
  lanzar(9, 33, 1, 0) foto('lanzado')
  comprobar(v('g_relojes') == antes - 1, 'lanzó el segundo despertador')
  dejar(GAL, 7, 32, -1, 0) foto('galleta')
  comprobar(hasta(function() return v('g_mapache_estado') == MAP.GALLETA end, 400, 'que coma'), 'el mapache come la galleta')
  ir(celda('g_mapache_x') + .6, celda('g_mapache_z'), 'L1', 60) encarar(-1, 0)
  toque('SQUARE') esperar(6) foto('en_brazos') print('  > carga', celda('g_beto_x'), celda('g_beto_z'), celda('g_mapache_x'), celda('g_mapache_z'), v('g_mapache_estado'), 'atr', v('g_atrapado'), 'rea', v('g_reapariciones'), v('g_aparato'), v('g_galletas'))
  comprobar(v('g_mapache_estado') == MAP.BRAZOS and v('g_atrapado') == 0, 'lo carga sin chillido')
  -- salir por el paso de abajo cuando Don Tejón suba a apagar el timbre
  sigue({ { 10, 26 } })
  hasta(function() return tz() > 28 end, 500, 'que suba a apagarlo') foto('sube')
  ruta({ { 14, 25.6 }, { 20, 25.6 }, { 20, 22 }, { 15, 18 }, { 9, 12 }, { 9, 8 }, { 20, 5 }, { 31, 4 } })
  ir(33, 4) esperar(40) foto('entregado')
  comprobar(v('g_resuelto') == 1, 'nivel resuelto')
  print('atrapado', v('g_atrapado'), 'visto', v('g_visto'))
  esperar(60) foto('remate')
end)
