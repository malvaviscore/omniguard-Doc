-- Velocidades, saltos, foso de 3 m, colgarse y trepar, cajón, plataforma, cinta, puente y agua. ARG elige la parte.
local function y() return sv('g_beto_y') end
local function x() return sv('g_beto_x') end
local function z() return sv('g_beto_z') end
local function cajon_z() return sv('g_cajon_z') end

local function velocidad(nombre, mod, esperado)
  mirar(0)
  local x0, _, z0 = pos()
  pulsar('UP', mod) esperar(40)
  local a = z() esperar(60) local b = z()
  pulsar() parar()
  local v = (b - a) / 256        -- metros en un segundo (60 vsync)
  comprobar(math.abs(v - esperado) < esperado * 0.12, string.format('%s: %.2f m/s (esperado %.1f)', nombre, v, esperado))
end

local partes = {}

function partes.velocidad()
  ir(20, 3) parar() velocidad('sigilo', 'L1', 1.1)
  ir(20, 3) parar() velocidad('caminar', nil, 2.8)
  ir(20, 3) parar() velocidad('correr', 'R1', 4.6)
  ir(20, 3) parar()
  local base = y()
  pulsar('CROSS') esperar(4) pulsar()
  local alto = 0 for _ = 1, 60 do alto = math.max(alto, y() - base) coroutine.yield() end
  comprobar(alto > 40 and alto < 240, 'salto corto: ' .. alto / 256 .. ' m')
  local corto = alto
  esperar(20)
  pulsar('CROSS') alto = 0 for i = 1, 70 do alto = math.max(alto, y() - base) coroutine.yield() if i == 12 then captura('salto') end end pulsar()
  comprobar(alto > 290 and alto < 370 and alto > corto + 60, 'salto completo: ' .. alto / 256 .. ' m (esperado 1,25)')
end

-- corre hacia el norte y salta cuando los pies llegan a la coordenada dada
local function saltar_en(borde, correr, sostener)
  local mod = correr and 'R1' or nil
  for _ = 1, 500 do
    if z() >= borde then break end
    pulsar('UP', mod) coroutine.yield()
  end
  for i = 1, sostener or 46 do
    pulsar('UP', mod, 'CROSS') coroutine.yield()
  end
  pulsar('UP') esperar(4) pulsar() esperar(90)
end

function partes.foso()
  ir(22, 6) ir(30, 8) parar() mirar(0)
  captura('foso_antes')
  saltar_en(11 * 256 - 50, true)
  comprobar(y() == 768 and z() > 13 * 256 and v('g_reapariciones') == 0, 'cruza el foso de 2 m corriendo (z ' .. z() / 256 .. ', y ' .. y() .. ')')
  ir(30, 14) parar() mirar(0)
  saltar_en(17 * 256 - 50, true)
  comprobar(y() == 768 and z() > 20 * 256 and v('g_reapariciones') == 0, 'cruza el foso de 3 m corriendo (z ' .. z() / 256 .. ', y ' .. y() .. ')')
  captura('foso_cruzado')
  -- caminando no alcanza: cae y vuelve al punto de control
  ir(30, 21) parar() mirar(2048)
  local antes = v('g_reapariciones')
  for _ = 1, 500 do if z() <= 20 * 256 + 40 then break end pulsar('UP') coroutine.yield() end
  for i = 1, 46 do pulsar('UP', 'CROSS') coroutine.yield() if i == 30 then captura('foso_cae') end end
  pulsar() esperar(200)
  comprobar(v('g_reapariciones') == antes + 1, 'caminando no cruza 3 m: vuelve al punto de control')
  comprobar(y() == 768, 'reaparece en el suelo')
end

function partes.trepar()
  ir(13, 7) ir(13, 18) ir(5, 17.4) parar() mirar(0)
  captura('muro_antes')
  local colgado = false
  for _ = 1, 300 do if z() >= 19 * 256 - 130 then break end pulsar('UP') coroutine.yield() end
  for i = 1, 60 do
    pulsar('UP', 'CROSS') coroutine.yield()
    if estado() == EST.CUELGA then colgado = true break end
  end
  pulsar() esperar(30)
  comprobar(colgado and estado() == EST.CUELGA, 'se cuelga del muro de 1,75 m (estado ' .. estado() .. ', y ' .. y() .. ')')
  captura('colgado')
  pulsar('CROSS') esperar(8) pulsar() esperar(20) captura('trepando') esperar(60)
  comprobar(y() == 19 * 64 and z() > 19 * 256, 'trepa arriba (y ' .. y() .. ', z ' .. z() / 256 .. ')')
  captura('arriba_del_muro')
end

function partes.cajon()
  ir(13, 7) ir(13, 15.8) ir(10, 15.8) ir(10, 16.2, nil, 40) parar() mirar(0)
  pulsar('UP') esperar(16) pulsar() esperar(10)
  local c0 = cajon_z()
  pulsar('SQUARE') esperar(10)
  comprobar(estado() == EST.EMPUJA, 'agarra el cajón con Cuadrado')
  pulsar('SQUARE', 'UP') esperar(30) captura('empuja') local c1 = cajon_z()
  comprobar(c1 > c0 + 100, 'empuja: el cajón avanza ' .. (c1 - c0) / 256 .. ' m')
  pulsar('SQUARE', 'DOWN') esperar(40) captura('arrastra') local c2 = cajon_z()
  comprobar(c2 < c1 - 100, 'arrastra: el cajón retrocede ' .. (c1 - c2) / 256 .. ' m')
  pulsar('SQUARE', 'UP')
  for _ = 1, 400 do if cajon_z() >= 19 * 256 + 122 then break end coroutine.yield() end
  pulsar() esperar(60)
  comprobar(cajon_z() == 19 * 256 + 128, 'al soltar se acomoda en la rejilla (z ' .. cajon_z() / 256 .. ')')
  -- desde el suelo, el borde de 2,5 m no se alcanza; desde el cajón sí
  local b = y()
  ir(12, 17.8) ir(12, 19.3) parar() mirar(0)
  pulsar('UP', 'CROSS') local col = false for _ = 1, 60 do coroutine.yield() if estado() == EST.CUELGA then col = true end end pulsar() esperar(40)
  comprobar(not col and y() == 768, 'desde el suelo no alcanza el borde de 2,5 m')
  ir(10, 17.6) parar() mirar(0)
  for _ = 1, 200 do if z() >= 18 * 256 + 120 then break end pulsar('UP') coroutine.yield() end
  for i = 1, 30 do pulsar('UP', 'CROSS') coroutine.yield() end
  pulsar() esperar(40)
  comprobar(y() == 1024, 'sube al cajón de un salto (y ' .. y() .. ')')
  captura('sobre_el_cajon')
  col = false
  for i = 1, 60 do pulsar('UP', 'CROSS') coroutine.yield() if estado() == EST.CUELGA or y() == 22 * 64 then col = true break end end
  pulsar() esperar(20)
  comprobar(col, 'desde el cajón alcanza el borde de 2,5 m')
  captura('colgado_alto')
  pulsar('CROSS') esperar(8) pulsar() esperar(70)
  comprobar(y() == 22 * 64, 'trepa a 2,5 m (y ' .. y() .. ')')
end

function partes.cinta_puente()
  ir(22, 7) ir(22, 24) ir(25.5, 24, nil, 60)
  pulsar() local a = x() esperar(60) local b = x()
  comprobar(b - a > 150, 'la cinta arrastra: ' .. (b - a) / 256 .. ' m por segundo')
  captura('cinta')
  ir(24, 26) ir(19, 26) ir(19, 31) parar() mirar(0)
  local dentro = v('g_dentro_solido')
  captura('bajo_puente_antes')
  ir(19, 32.5, nil, 70) parar() captura('bajo_puente')
  ir(19, 34, nil, 70)
  comprobar(y() == 768 and z() > 33 * 256, 'pasa por debajo del puente (y ' .. y() .. ')')
  -- y por arriba: rampa, plataforma y puente
  ir(19, 26) ir(14.5, 23) ir(14.5, 29, nil, 70, 900)
  comprobar(y() > 1100, 'sube la rampa (y ' .. y() .. ')')
  ir(14.8, 32.5) ir(17, 32.5) captura('sobre_el_puente') ir(20, 32.5)
  comprobar(y() == 20 * 64, 'camina sobre el puente (y ' .. y() .. ')')
  comprobar(v('g_dentro_solido') == dentro, 'sin meterse en nada')
end

function partes.agua_movil()
  ir(13.5, 7) ir(13.5, 12) ir(13.5, 17) ir(13.5, 21) ir(12.8, 24) ir(12.8, 28) ir(12, 29)
  comprobar(v('g_punto') >= 1, 'toca un punto de control')
  local px = v('g_punto')
  -- cae al agua
  local antes = v('g_reapariciones')
  ir(11.4, 30.5) parar()
  pulsar(table.unpack(hacia(-1, 0))) for _ = 1, 200 do coroutine.yield() if estado() == EST.HUNDE then break end pulsar(table.unpack(hacia(-1, 0))) end
  captura('agua') pulsar() esperar(150)
  comprobar(v('g_reapariciones') == antes + 1 and y() == 768, 'al agua y vuelta al punto de control')
  -- plataforma móvil: esperar a que esté al este, subir y viajar al oeste
  ir(11.3, 28.4)
  parar() mirar(3072)
  for _ = 1, 900 do if sv('g_movil_x') >= 9.5 * 256 + 120 then break end coroutine.yield() end
  ir(9.8, 28.4, nil, 50, 200) parar()
  comprobar(y() == 768, 'sube a la plataforma (y ' .. y() .. ')')
  local a = x()
  for _ = 1, 900 do if sv('g_movil_x') <= 3 * 256 + 20 then break end coroutine.yield() end
  captura('plataforma')
  comprobar(x() < a - 1000 and y() == 768, 'la plataforma lo lleva ' .. (a - x()) / 256 .. ' m')
  ir(1.3, 28.4, nil, 60, 200) parar()
  comprobar(y() == 768 and x() < 2 * 256, 'baja en la otra orilla')
end

correr_guion(function()
  al_nivel(99)
  partes[ARG]()
end)
