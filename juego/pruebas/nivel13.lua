-- Nivel 13 «Don Tejón», solo con el mando.
-- ARG: '' solución, escena final, créditos y consola | 'credencial' | 'atrapado1' | 'atrapado2' | 'atrapado3' | 'alternativa'
local ffi = require('ffi')
local n_foto = 0
local function foto(n)
  n_foto = n_foto + 1
  captura(string.format('%02d_%s', n_foto, n))
  medir(n)
end
local FASE = { SUENO = 1, CAIDA = 2, ESPERA = 3, PILARES = 4, VUELO = 5, FIN = 6 }
local J = { ANDA = 0, AVISA = 1, CARGA = 2, MAREADO = 3, ATADO = 4, LANZA = 5, TROPIEZA = 6, ATRAPA = 7 }
local function fase() return v('g_fase13') end
local function bx() local x = pos() return x / 256 - .5 end
local function bz() local _, _, z = pos() return z / 256 - .5 end
local function punto() return sv('g_punto_x') / 256 - .5, sv('g_punto_z') / 256 - .5 end
local function info(t)
  local x, y, z = pos()
  print(t, 't', v('g_cuadros'), 'beto', x / 256 - .5, y, z / 256 - .5, 'fase', fase(), 'jefe', celda('g_jefe_x'), celda('g_jefe_z'),
    v('g_jefe_est'), 'racimos', v('g_racimos'), 'tramo', v('g_tramo13'), 'vientos', v('g_vientos'), 'reloj', v('g_reloj13'),
    celda('g_reloj13_x'), celda('g_reloj13_z'), 'tejon', v('g_tejon_estado'), celda('g_tejon_x'), celda('g_tejon_z'))
end
-- salta hacia (dx, dz) hasta que se cumpla la condición
local function trepar(dx, dz, listo)
  for k = 1, 400 do
    if listo() and estado() <= 3 then pulsar() return true end
    if k % 22 < 12 then pulsar(table.unpack(hacia(dx, dz, 'CROSS'))) else pulsar(table.unpack(hacia(dx, dz))) end
    coroutine.yield()
  end
  pulsar()
  return false
end
local function empujar_oeste(hasta_x)
  for _ = 1, 1800 do
    if bx() <= hasta_x then break end
    pulsar(table.unpack(hacia(-1, 0, 'SQUARE'))) coroutine.yield()
  end
  pulsar() esperar(30)
end

local function tomar_reloj()
  ir(18, 3, nil, 50) parar() encarar(0, 1) toque('SQUARE') esperar(15)
  comprobar(v('g_reloj13') == 1, 'toma el despertador')
end
local function palanca()
  ir(32.4, 2) comprobar(trepar(1, 0, function() local _, y = pos() return y >= 1000 and bx() > 34 end), 'sube a la tarima')
  ir(35.45, 2, nil, 40) parar() encarar(1, 0) toque('SQUARE') esperar(25)
  foto('palanca')
  ir(31, 2)
end
local function reloj_a_la_cinta()
  ir(15, 4.6, 'R1') ir(9, 3.2) ir(9, 4.15, nil, 30) parar() encarar(0, 1) toque('SQUARE') esperar(6)
  info('dejado')
  comprobar(v('g_reloj13') == 2 and math.abs(celda('g_reloj13_x') - 9) < .7, 'deja el despertador en la cinta')
end
local function paso1(sin_palanca)
  tomar_reloj()
  foto('con_despertador')
  if not sin_palanca then palanca() end
  reloj_a_la_cinta()
  foto('en_cinta')
  ir(15, 4.4, 'R1') ir(21, 4, 'R1')
  local visto = false
  for _ = 1, 900 do
    if fase() >= FASE.CAIDA then break end
    if v('g_tejon_estado') ~= TEJON.DUERME and not visto then visto = true info('despierta') foto('despierta') end
    coroutine.yield()
  end
  info('trampilla')
  comprobar(fase() >= FASE.CAIDA, 'Don Tejón camina a apagarlo y cae por la trampilla')
  esperar(30) foto('cayendo')
  hasta(function() return fase() == FASE.ESPERA end, 300, 'que termine de caer')
  esperar(30)
end
local function a_la_arena()
  ir(28, 6, 'R1') ir(31.5, 11, 'R1') foto('puerta') ir(31.5, 17, 'R1')
  local x, z = punto()
  comprobar(fase() == FASE.PILARES, 'baja a la arena')
  comprobar(math.abs(x - 31.5) < 1.5 and z > 13, 'punto de control del paso 2')
  info('arena') foto('arena')
end

local PILARES = { { 12, 22 }, { 30, 22 }, { 10, 33 }, { 32, 33 }, { 17, 38 }, { 26, 38 } }
local function correr_a(tx, tz, tol)
  local x, _, z = pos()
  local dx, dz = (tx + .5) * 256 - x, (tz + .5) * 256 - z
  if dx * dx + dz * dz > (tol or 90) ^ 2 then pulsar(table.unpack(hacia(dx, dz, 'R1'))) else pulsar() end
end
-- juega los pilares hasta tener «meta» racimos
local function pilares(meta)
  local P, lado, vistos = nil, 1, {}
  for i = 1, 9000 do
    if fase() ~= FASE.PILARES or v('g_racimos') >= meta then break end
    local st, t = v('g_jefe_est'), v('g_jefe_t')
    local jx, jz = celda('g_jefe_x'), celda('g_jefe_z')
    if st == J.MAREADO then
      if not vistos.mareo then vistos.mareo = true esperar(20) foto('mareado') end
      local dx, dz = jx - bx(), jz - bz()
      if dx * dx + dz * dz > 1.1 ^ 2 then correr_a(jx, jz) else pulsar() esperar(3) toque('SQUARE') esperar(10) info('atado') foto('atado') vistos = {} P = nil end
    elseif v('g_sandia_t') > 0 then
      if not vistos.sandia and v('g_sandia_t') > 24 then vistos.sandia = true foto('sandia') end
      local sx, sz = celda('g_sandia_x'), celda('g_sandia_z')
      local dx, dz = bx() - sx, bz() - sz
      if dx * dx + dz * dz < 1.6 ^ 2 then
        local ex, ez = 21 - sx, 28 - sz
        local d = math.max(.1, math.sqrt(ex * ex + ez * ez))
        correr_a(sx - ez / d * 3, sz + ex / d * 3)
      else pulsar() end
      P = nil
    elseif st == J.AVISA or st == J.CARGA then
      local a = v('g_jefe_giro') * 2 * math.pi / 4096
      local fx, fz = math.sin(a), math.cos(a)
      local rx, rz = bx() - jx, bz() - jz
      local lat = rx * fz - rz * fx          -- distancia al carril
      local lock = 40 - math.min(v('g_racimos'), 2) * 4 - 16
      if st == J.AVISA and t < lock then pulsar()
      else
        if not vistos.aviso then vistos.aviso = true foto('aviso') end
        if math.abs(lat) < 1.9 then
          local s = lat >= 0 and 1 or -1
          pulsar(table.unpack(hacia(fz * s, -fx * s, 'R1')))
        else pulsar() end
      end
      P = nil
    else
      -- ponerse delante de un pilar que quede lejos del jefe
      if not P then
        local mejor = 1e9
        for _, p in ipairs(PILARES) do
          local dj = math.sqrt((p[1] - jx) ^ 2 + (p[2] - jz) ^ 2)
          local yo = math.sqrt((p[1] - bx()) ^ 2 + (p[2] - bz()) ^ 2)
          if dj > 5 and yo < mejor then mejor = yo P = p end
        end
      end
      if P then
        local dx, dz = jx - P[1], jz - P[2]
        local d = math.max(.1, math.sqrt(dx * dx + dz * dz))
        if d < 3.5 then P = nil else correr_a(P[1] + dx / d * 1.7, P[2] + dz / d * 1.7, 100) end
      else pulsar() end
    end
    coroutine.yield()
  end
  pulsar()
end

local V = { SUBE = 0, VIENTO = 1, BAJA = 2 }
-- espera sobre la placa (o donde esté), espantando mapaches y esquivando sandías, hasta que avance el tramo
local function cuidar(tramo, casa_x, casa_z)
  local fotos = {}
  for i = 1, 5000 do
    if fase() ~= FASE.VUELO or v('g_tramo13') > tramo then break end
    local m = v('g_map13_est')
    if v('g_sandia_t') > 0 and (celda('g_sandia_x') - bx()) ^ 2 + (celda('g_sandia_z') - bz()) ^ 2 < 1.7 ^ 2 then
      if not fotos.s then fotos.s = true foto('sandia_aire') end
      correr_a(celda('g_sandia_x'), celda('g_sandia_z') - 2.6)
    elseif v('g_sandia_t') > 20 then pulsar()
    elseif m == 1 or m == 2 then
      if not fotos.m then fotos.m = true foto('mapache') end
      correr_a(celda('g_map13_x'), celda('g_map13_z'), 300)
    else
      if tramo == 2 and v('g_consola13') == 0 and (v('g_map13_est') == 0 or v('g_map13_est') == 3) then
        pulsar() esperar(6) toque('TRIANGLE') esperar(20)
        if not fotos.c then fotos.c = true foto('consola') end
        toque('CROSS') esperar(45)
        if v('g_pantalla') == PANTALLA.CAMARA then toque('CIRCLE') esperar(10) end
      end
      if casa_x then correr_a(casa_x, casa_z, 80) else pulsar() end
    end
    if i == 90 then info('tramo ' .. tramo) foto('volando' .. tramo) end
    coroutine.yield()
  end
  pulsar()
  info('fin tramo ' .. tramo)
end
local function paso3(limite)
  hasta(function() return v('g_jefe_est') == V.VIENTO end, 300, 'que suba')
  local x, z = punto()
  comprobar(math.abs(x - 8) < 1.5 and math.abs(z - 26) < 2, 'punto de control del paso 3')
  foto('flota')
  ir(9, 27, 'R1') ir(7, 27)
  esperar(20)
  comprobar(v('g_vientos') % 2 == 1, 'la placa 1 enciende el ventilador 1') foto('placa1')
  cuidar(0, 7, 27)
  comprobar(v('g_tramo13') == 1, 'primer tramo')
  ir(12, 25.0, 'R1') ir(12, 23, 'R1') ir(20, 23, 'R1') ir(19.3, 25) parar() encarar(-1, 0)
  empujar_oeste(15.25)
  info('cajon')
  comprobar(v('g_vientos') % 4 >= 2, 'el cajón deja pisada la placa 2') foto('cajon_placa')
  cuidar(1)
  comprobar(v('g_tramo13') == 2, 'segundo tramo')
  ir(20, 23, 'R1')
  cuidar(2)
  comprobar(v('g_tramo13') == 3, 'tercer tramo: está sobre la patrulla')
end
local function hasta_el_vuelo()
  paso1() a_la_arena() pilares(3)
  comprobar(v('g_racimos') == 3, 'ata los tres racimos')
  hasta(function() return fase() == FASE.VUELO end, 200, 'que despegue')
end

correr_guion(function()
  al_nivel(13)
  esperar(100)
  foto('inicio')
  if ARG == 'credencial' then
    ir(6, 2.6) ir(7.3, 4) parar() encarar(-1, 0)
    empujar_oeste(3.3)
    info('cajon')
    ir(4.4, 4)
    local sube = false
    for k = 1, 500 do
      local _, y = pos()
      if y >= 1400 and estado() <= 3 then sube = true break end
      local dx, dz = 1.5 - bx(), (4 - bz()) * 2
      if k % 22 < 12 then pulsar(table.unpack(hacia(dx, dz, 'CROSS'))) else pulsar(table.unpack(hacia(dx, dz))) end
      coroutine.yield()
    end
    pulsar()
    comprobar(sube, 'sube a la repisa') info('arriba') foto('repisa')
    ir(1, 4.6)
    comprobar(v('g_credencial') == 1, 'recoge la credencial') foto('credencial')
    return
  end
  if ARG == 'atrapado1' then
    tomar_reloj() palanca()
    ir(18, 8.2, 'R1') parar()
    local lado = 1
    local r = v('g_reapariciones')
    for i = 1, 2400 do
      if v('g_reapariciones') > r then break end
      -- se queda a la vista, haciendo ruido junto a la reja
      if bx() > 19.5 then lado = -1 elseif bx() < 16.5 then lado = 1 end
      if v('g_tejon_estado') == TEJON.DUERME then pulsar(table.unpack(hacia(lado, (8.2 - bz()) / 2, 'R1'))) else pulsar() end
      if i % 300 == 0 then info('acecho') end
      coroutine.yield()
    end
    pulsar() esperar(60)
    info('tras')
    comprobar(v('g_reapariciones') > r, 'una sandía lo alcanza')
    local x, z = punto()
    comprobar(math.abs(bx() - x) < 1 and math.abs(bz() - z) < 1 and z < 12, 'vuelve al punto de control del paso 1')
    comprobar(fase() == FASE.SUENO and v('g_reloj13') == 0, 'Don Tejón vuelve a dormir y el despertador a la mesita') foto('tras_atrapado')
    ir(14, 3, 'R1') paso1(true)  -- la palanca queda como la dejó
    return
  end
  if ARG == 'alternativa' then       -- sin la cinta no se puede: afuera no lo oye
    tomar_reloj()
    ir(12, 7.4) parar() encarar(0, 1) toque('SQUARE') esperar(330)
    info('afuera')
    comprobar(fase() == FASE.SUENO and v('g_tejon_estado') == TEJON.DUERME, 'afuera del dormitorio no lo despierta')
    esperar(480)
    comprobar(v('g_reloj13') == 0, 'el despertador vuelve a la mesita')
    return
  end
  if ARG == 'atrapado2' then
    paso1() a_la_arena() pilares(1)
    local r = v('g_reapariciones')
    hasta(function() return v('g_reapariciones') > r end, 1500, 'que lo embista')
    esperar(60) info('tras')
    comprobar(v('g_reapariciones') > r, 'lo alcanza en los pilares')
    local x, z = punto()
    comprobar(math.abs(bx() - x) < 1 and math.abs(bz() - z) < 1 and z > 13, 'vuelve al punto de control del paso 2')
    comprobar(fase() == FASE.PILARES and v('g_racimos') == 1, 'conserva el racimo atado') foto('tras_atrapado')
    toque('START') esperar(20) toque('DOWN') toque('CROSS') esperar(40)
    info('punto desde la pausa')
    comprobar(v('g_pantalla') == PANTALLA.JUEGO and fase() == FASE.PILARES and v('g_racimos') == 1, 'volver al punto desde la pausa')
    pilares(3)
    comprobar(v('g_racimos') == 3, 'termina el paso 2 después')
    return
  end
  hasta_el_vuelo()
  if ARG == 'atrapado3' then
    hasta(function() return v('g_jefe_est') == V.VIENTO end, 300, 'que suba')
    ir(9, 27, 'R1') ir(7, 27)
    cuidar(0, 7, 27)
    local r = v('g_reapariciones')
    ir(19, 27, 'R1')
    hasta(function() return v('g_reapariciones') > r end, 2400, 'una sandía')
    esperar(60) info('tras')
    comprobar(v('g_reapariciones') > r, 'lo alcanza en el vuelo')
    local x, z = punto()
    comprobar(math.abs(bx() - x) < 1 and math.abs(bz() - z) < 1 and math.abs(x - 21) < 2, 'vuelve al punto de control del tramo 2')
    comprobar(fase() == FASE.VUELO and v('g_tramo13') == 1, 'el vuelo no retrocede') foto('tras_atrapado')
    toque('START') esperar(20) toque('DOWN') toque('CROSS') esperar(40)
    info('punto desde la pausa')
    comprobar(v('g_pantalla') == PANTALLA.JUEGO and fase() == FASE.VUELO and v('g_tramo13') == 1, 'volver al punto desde la pausa')
    return
  end
  paso3()
  hasta(function() return v('g_resuelto') == 1 end, 600, 'que baje')
  comprobar(v('g_resuelto') == 1, 'nivel resuelto') foto('resuelto')
  esperar(60) foto('patrulla')
  hasta(function() return v('g_pantalla') == PANTALLA.RESULTADO end, 900, 'resultado')
  esperar(320) foto('resultado')
  comprobar(math.floor(mem16(sim.progreso + 10) / 32768) % 2 == 1, 'la partida anota el juego terminado')
  toque('CROSS') esperar(30)
  comprobar(v('g_pantalla') == PANTALLA.ESCENA, 'empieza la escena final')
  esperar(100) foto('escena1') esperar(200) foto('escena2') esperar(300) foto('escena3') esperar(300) foto('escena4')
  hasta(function() return v('g_pantalla') == PANTALLA.CREDITOS end, 1500, 'créditos')
  comprobar(v('g_pantalla') == PANTALLA.CREDITOS, 'después, los créditos')
  esperar(300) foto('creditos') esperar(600) foto('creditos2')
  toque('START') esperar(30)
  comprobar(v('g_pantalla') == PANTALLA.CONSOLA, 'Start vuelve a la consola') foto('consola')
end)
