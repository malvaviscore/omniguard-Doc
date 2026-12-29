-- Nivel 9 «Se fue la luz», solo con el mando. ARG: '' solución | 'credencial' | 'todo' (credencial y solución) | 'atrapado' | 'espera N' (solución, con N cuadros de demora) | 'directo' (sin la consola) | 'atajo'
local k = 0
local function mx(n) return celda(n == 2 and 'g_m2_x' or 'g_mapache_x') end
local function mz(n) return celda(n == 2 and 'g_m2_z' or 'g_mapache_z') end
local function mira(n)
  print('  >', n, 'beto', celda('g_beto_x'), celda('g_beto_z'), 'circuitos', v('g_circuitos'), 'm1', v('g_mapache_estado'),
        mx(), mz(), 'm2', v('g_m2_estado'), mx(2), mz(2), 'tejon', celda('g_tejon_x'), celda('g_tejon_z'), 'visto', v('g_visto'),
        'destrabados', v('g_destrabados'), 'entregados', v('g_entregados'), 't', v('g_cuadros'))
end
local function foto(n) k = k + 1 captura(string.format('%02d_%s', k, n)) mira(n) medir(n) end
local function lejos(x, z, r)
  return hasta(function()
    local dx, dz = celda('g_tejon_x') - x, celda('g_tejon_z') - z
    return dx * dx + dz * dz > r * r
  end, 2400, 'que Don Tejón esté lejos')
end
local function circuito(bit) return math.floor(v('g_circuitos') / bit) % 2 == 1 end
local function tablero(x, quiero, bit, n)
  ir(x, 9) ir(x, 10.3, 'L1', 50) encarar(0, 1) toque('SQUARE') esperar(40)
  comprobar(circuito(bit) == quiero, n)
end
local function apagar_deposito()
  toque('TRIANGLE') esperar(30) foto('camara_oficina')
  toque('RIGHT') esperar(20) toque('RIGHT') esperar(30) foto('camara_deposito')
  toque('CROSS') esperar(30) foto('apagado_remoto')
  comprobar(not circuito(4), 'apagó el depósito desde la consola')
end
local function esperar_mapache(cond, n)
  comprobar(hasta(cond, 3000, n), n) mira(n)
end
local function agarrar(n)
  ir(mx(n) + .7, mz(n), 'L1', 50) lejos(mx(n), mz(n), 9) encarar(-1, 0) toque('SQUARE') esperar(10)
  if v(n == 2 and 'g_m2_estado' or 'g_mapache_estado') ~= MAP.BRAZOS then      -- se movió: otro intento
    ir(mx(n) + .6, mz(n), 'L1', 40) encarar(-1, 0) toque('SQUARE') esperar(10)
  end
  foto('en_brazos' .. n)
  comprobar(v(n == 2 and 'g_m2_estado' or 'g_mapache_estado') == MAP.BRAZOS, 'atrapó al mapache ' .. n)
end
local function entregar(n)
  ir(31, 4) if v('g_entregados') < n then ir(33.3, 4) end esperar(40)
  comprobar(v('g_entregados') == n, 'entregó ' .. n) foto('entregado' .. n)
end

-- parte 1: el mapache del depósito baja a las calderas
local function parte1()
  tablero(27, true, 2, 'encendió las calderas')
  apagar_deposito()
  toque('CIRCLE') esperar(30)
  esperar_mapache(function() return mz() < 24 and mx() > 28 end, 'el mapache va al farol de las calderas')
  foto('en_calderas')
end
-- parte 2: a la oficina y de ahí a la patrulla, a oscuras
local function parte2()
  tablero(5, true, 1, 'encendió la oficina')
  tablero(27, false, 2, 'apagó las calderas')
  esperar_mapache(function() return mx() < 9 and mz() < 18 end, 'el mapache va al farol de la oficina')
  foto('en_oficina')
  tablero(5, false, 1, 'apagó la oficina')
  lejos(8, 15, 7)
  ir(8.5, 9) ir(8.5, 11) ir(8.5, 13.5, 'L1')
  agarrar(1)
  ir(8.5, 13.5, 'L1') ir(8.5, 11, 'L1') ir(20, 6)
  entregar(1)
end
-- parte 3: apagar el cuarto (tablero del fondo de las calderas), prender las calderas y esperar al segundo
local function parte3()
  lejos(32, 17, 9)
  ir(30.5, 10) ir(30.5, 14, 'L1') ir(33, 16, 'L1') ir(33, 25, 'L1')
  lejos(37, 25, 6)
  ir(37, 25.1, 'L1', 40) encarar(0, 1) toque('SQUARE') esperar(30) foto('tablero_cuarto')
  comprobar(not circuito(8), 'apagó el cuarto')
  ir(33, 25, 'L1') ir(33, 16, 'L1') ir(30.5, 13, 'L1') ir(30.5, 10)
  tablero(27, true, 2, 'encendió las calderas otra vez')
  esperar_mapache(function() return mz(2) < 24 and mx(2) > 28 end, 'el segundo mapache llega al farol de las calderas')
  foto('segundo_en_calderas')
  tablero(27, false, 2, 'apagó las calderas')
  lejos(32, 19, 7)
  ir(30.5, 10) ir(30.5, 14, 'L1') lejos(32, 20, 11)
  agarrar(2)
  -- sale cuando Don Tejón no mira hacia el depósito
  hasta(function() return math.abs((v('g_tejon_giro') - 1024 + 2048) % 4096 - 2048) > 1000 end, 1200, 'que mire a otro lado')
  ir(30.5, 14, 'L1') ir(30.5, 10, 'L1')
  entregar(2)
  comprobar(v('g_resuelto') == 1, 'nivel resuelto')
  esperar(100) foto('remate')
end

correr_guion(function()
  al_nivel(9)
  comprobar(mem8(mem32(sim.niveles + 4 * v('g_nivel')) + 4) == 9, 'es el nivel 9')
  foto('inicio')
  if ARG == 'atrapado' then
    tablero(5, true, 1, 'encendió la oficina')
    ir(8.5, 9) ir(8.5, 11) ir(8.5, 14) ir(8, 14, 'L1', 40) esperar(10)
    comprobar(v('g_punto') >= 1, 'punto de control')
    ir(9, 19, nil, 90)
    hasta(function() return v('g_reapariciones') > 0 end, 3600, 'que lo atrape') esperar(60) foto('vuelta')
    comprobar(v('g_atrapado') > 0, 'con la luz prendida lo atrapa')
    comprobar(celda('g_beto_z') < 16, 'vuelve al punto de control')
    return
  end
  if ARG == 'credencial' or ARG == 'todo' then
    -- el cuarto tiene luz al empezar: se entra por el depósito mirando los fosos
    lejos(30, 18, 9)
    ir(15, 7) ir(26, 9) ir(30.5, 10) ir(30.5, 14) ir(30.5, 26) ir(30.5, 29) ir(16, 33) ir(14, 33, 'L1') ir(11, 33, 'L1') foto('puerta_cuarto')
    ir(10, 33, 'L1') ir(10, 37, 'L1') ir(6, 37.3, 'L1') ir(6, 30, 'L1') ir(2.3, 29.8, 'L1') ir(2, 35, 'L1') esperar(30) foto('credencial')
    comprobar(v('g_credencial') == 1, 'credencial recogida')
    if ARG == 'credencial' then return end
    ruta({ { 2.3, 29.8 }, { 6, 30 }, { 6, 37.3 }, { 10, 37 }, { 10, 33 } }, 'L1')
    lejos(20, 31, 9)
    ir(16, 33) ir(30.5, 29) lejos(30, 18, 9) ir(30.5, 26) ir(30.5, 14) ir(30.5, 10) ir(26, 9) foto('de_vuelta')
  end
  if ARG == 'atajo' then
    -- la palanca del atajo está dentro del cuarto: se abre y se sale por la oficina
    lejos(30, 18, 9)
    ir(15, 7) ir(26, 9) ir(30.5, 10) ir(30.5, 14) ir(30.5, 26) ir(30.5, 29) ir(16, 33) ir(14, 33, 'L1') ir(11, 33, 'L1')
    ir(10, 33, 'L1') ir(10, 37, 'L1') ir(6, 37.3, 'L1') ir(6, 29.85, 'L1', 40) encarar(0, -1) toque('SQUARE') esperar(40) foto('palanca')
    ir(5.5, 29, 'L1') ir(5.5, 25, 'L1') foto('salida_por_el_atajo')
    comprobar(celda('g_beto_x') < 8 and celda('g_beto_z') > 13 and celda('g_beto_z') < 26.5, 'sale a la oficina por el atajo')
    return
  end
  if ARG == 'directo' then
    -- sin consola ni farol: se entra al depósito encendido, se espera a Don Tejón lejos y se vuelve corriendo
    ir(15, 7) ir(26, 9) lejos(30, 20, 11)
    ir(30.5, 10) ir(30.5, 14) ir(30.5, 26) ir(30.5, 29)
    ir(mx() + .9, mz(), 'L1', 50)
    comprobar(hasta(function() return celda('g_tejon_x') < 17 and celda('g_tejon_z') > 17 end, 3000, 'Don Tejón en la oficina'), 'Don Tejón se fue al otro lado')
    ir(mx() + .7, mz(), nil, 50) encarar(-1, 0) toque('SQUARE') esperar(10) foto('directo')
    comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'lo agarra sin farol (chillando)')
    ir(30.5, 29, 'R1') ir(30.5, 26, 'R1') ir(30.5, 14, 'R1') ir(30.5, 10, 'R1')
    entregar(1)
    return
  end
  esperar(tonumber(ARG:match('^espera (%d+)') or 0))          -- cambia el turno de la ronda
  parte1()
  parte2()
  parte3()
end)
