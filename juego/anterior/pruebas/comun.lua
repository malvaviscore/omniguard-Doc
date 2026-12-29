-- Ayudas comunes de los guiones de prueba. Los robots juegan solo con el mando; leen la memoria para saber
-- qué hay en pantalla, pero no escriben nada: el juego corre igual que en la consola.
CELDA = 512
PANTALLA = { TITULO = 0, CONSOLA = 1, OPCIONES = 2, INSTRUCCIONES = 3, MISION = 4, PAUSA = 5, RESULTADO = 6, GUARDANDO = 7, TURNO = 8, CREDITOS = 9 }
function v(k) return mem32(sim[k]) end
function sv(k) return mems32(sim[k]) end
function esperar(n) for _ = 1, n do coroutine.yield() end end
function toque(b) pulsar(b) esperar(6) pulsar() esperar(6) end
function medir(t)
  print(t, 'pantalla', v('g_pantalla'), 'prims', v('g_prims'), 'cpu', v('g_tiempo_cuadro'), 'gpu', v('g_tiempo_gpu'),
        'lentos', v('g_cuadros_lentos'), 'descartados', v('g_descartados'), 'bytes', v('g_max_bytes'))
end
-- Vigila el máximo de líneas por cuadro mientras corre el guion (por pantalla y misión).
MAXIMOS = {}
function anotar_maximo()
  if v('g_cuadros') < 60 or v('g_cuadros') > 1000000 then return end
  local k = 'p' .. v('g_pantalla') .. '_m' .. sv('g_mision_actual')
  local t = v('g_tiempo_cuadro')
  MAXIMOS[k] = MAXIMOS[k] or { 0, 0, 0 }
  local m = MAXIMOS[k]
  if t > 1500 then return end      -- la carga de una misión es un único cuadro largo
  if t > m[1] then m[1] = t end
  m[2] = m[2] + 1
  if t > 400 then m[3] = m[3] + 1 end
end
function informe_maximos()
  for k, m in pairs(MAXIMOS) do print('cpu', k, 'max', m[1], 'muestras', m[2], 'sobre400', m[3]) end
  print('bytes max', v('g_max_bytes'), 'descartados', v('g_descartados'), 'lentos', v('g_cuadros_lentos'))
end
function correr_guion(f)
  local g = coroutine.create(function()
    while v('g_cuadros') < 40 or v('g_cuadros') > 1000000 do coroutine.yield() end
    esperar(ESPERA)
    f()
    pulsar()
    informe_maximos()
    terminar()
  end)
  function cuadro(n)
    if n % 7 == 0 then anotar_maximo() end
    local ok, e = coroutine.resume(g)
    if not ok then print('ERROR DEL GUION: ' .. tostring(e)) terminar() end
  end
end

-- ---------------------------------------------------------------- menús
function a_consola()
  if v('g_pantalla') == PANTALLA.TITULO then toque('START') esperar(20) end
end
function elegir(i)        -- marca la alerta i (0..3) en la consola
  local k = 0
  while v('g_seleccion') ~= i and k < 8 do toque('DOWN') k = k + 1 end
end
function empezar(i)
  a_consola()
  esperar(10)
  elegir(i)
  toque('CROSS') esperar(30)
  local k = 0
  while v('g_pantalla') ~= PANTALLA.MISION and k < 8 do toque('CROSS') esperar(30) k = k + 1 end
  print('pantalla al empezar', v('g_pantalla'), 'mando tipo', sim.crudo and mem8(sim.crudo + 1))
end
function esperar_resultado()
  local k = 0
  while v('g_pantalla') == PANTALLA.GUARDANDO and k < 600 do coroutine.yield() k = k + 1 end
  esperar(60)
end

-- ---------------------------------------------------------------- el mapa
local SOLIDAS = '#BMEGXVH '
function ancho() return v('W') end
function alto() return v('H') end
function libre(x, z)
  local W, H = ancho(), alto()
  if x < 0 or z < 0 or x >= W or z >= H then return false end
  local k = string.char(mem8(sim.celdas + z * W + x))
  if SOLIDAS:find(k, 1, true) then return false end
  return mem8(sim.bloqueada + z * W + x) == 0
end
-- Camino más corto en celdas; devuelve la lista desde (x0,z0) hasta (x1,z1), sin la primera.
function camino(x0, z0, x1, z1)
  local W = ancho()
  local de, cola, i = { [z1 * W + x1] = -1 }, { { x1, z1 } }, 1
  while cola[i] do
    local x, z = cola[i][1], cola[i][2] i = i + 1
    for _, d in ipairs({ { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } }) do
      local a, b = x + d[1], z + d[2]
      if not de[b * W + a] and (libre(a, b) or (a == x0 and b == z0)) then
        de[b * W + a] = z * W + x
        if a == x0 and b == z0 then
          local r, c = {}, b * W + a
          while de[c] and de[c] >= 0 do c = de[c] r[#r + 1] = { c % W, math.floor(c / W) } end
          return r
        end
        cola[#cola + 1] = { a, b }
      end
    end
  end
  return {}
end
-- Botones de dirección hacia (dx,dz), relativos a la cámara.
function hacia(dx, dz, correr)
  local a = (math.atan2(dx, dz) * 4096 / (2 * math.pi) - sv('g_cam_giro')) % 4096
  local o = math.floor((a + 256) / 512) % 8
  local t = { { 'UP' }, { 'UP', 'RIGHT' }, { 'RIGHT' }, { 'DOWN', 'RIGHT' }, { 'DOWN' }, { 'DOWN', 'LEFT' }, { 'LEFT' }, { 'UP', 'LEFT' } }
  local b = { table.unpack(t[o + 1]) }
  if correr then b[#b + 1] = 'SQUARE' end
  return b
end
-- Un paso de marcha a pie hacia el punto (tx,tz): devuelve los botones a apretar.
function marcha(tx, tz, correr)
  local gx, gz = sv('g_guardia_x'), sv('g_guardia_z')
  local c0, z0 = math.floor(gx / CELDA), math.floor(gz / CELDA)
  local c1, z1 = math.floor(tx / CELDA), math.floor(tz / CELDA)
  local mx, mz = tx, tz
  if math.abs(c1 - c0) + math.abs(z1 - z0) > 1 then
    local r = camino(c0, z0, c1, z1)
    if r[1] then mx, mz = r[1][1] * CELDA + 256, r[1][2] * CELDA + 256 end
  end
  return hacia(mx - gx, mz - gz, correr)
end

-- ---------------------------------------------------------------- Intruso en bodega
-- Persigue al intruso por el camino más corto (sabe dónde está: es el robot "perfecto").
function robot_intruso(capturas)
  local n, fotos, ux, uz, trabado = 0, 0, 0, 0, 0
  while v('g_pantalla') == PANTALLA.MISION do
    n = n + 1
    local gx, gz, ix, iz = sv('g_guardia_x'), sv('g_guardia_z'), sv('g_intruso_x'), sv('g_intruso_z')
    local d = math.sqrt((ix - gx) ^ 2 + (iz - gz) ^ 2)
    local b = marcha(ix, iz, d > 300)
    if n % 8 == 0 then
      if math.abs(gx - ux) + math.abs(gz - uz) < 30 then trabado = trabado + 1 else trabado = 0 end
      ux, uz = gx, gz
    end
    if (d < 380 or trabado > 2) and n % 10 < 4 then b[#b + 1] = 'CROSS' end
    pulsar(table.unpack(b))
    if capturas and n % 240 == 60 and fotos < capturas then
      fotos = fotos + 1
      captura('intruso_' .. fotos) medir('mision')
      print('  quedan', v('g_tiempo_restante'), 'estado', v('g_intruso_estado'), 'robados', v('g_robados'))
    end
    coroutine.yield()
  end
  pulsar()
end
function resumen_resultado(t)
  print(t, 'calificacion', v('g_res_calif'), 'puntaje', v('g_res_puntaje'), 'segundos', v('g_res_tiempo'), 'tarjeta', v('g_tarjeta'))
end

-- ---------------------------------------------------------------- Tarjeta no válida
-- Decide leyendo si la persona es válida; espera un rato antes, como alguien que compara los datos.
local function jugar_acceso(mal, capturas)
  local fotos, k, ultima, vista = 0, 0, -1, {}
  local function foto(n) if capturas and not vista[n] then vista[n] = true captura('acceso_' .. n) end end
  while v('g_pantalla') == PANTALLA.MISION do
    local f = v('g_acc_fase')
    if f == 0 then esperar(30) foto('regla' .. v('g_acc_persona')) toque('CROSS')
    elseif f == 2 then
      k = k + 1
      if k == 30 then
        local p = v('g_acc_persona')
        if p == 0 or p == 5 or p == 11 then foto('decide' .. p) medir('acceso') end
        local ok = v('g_acc_valida') == 1
        if mal then ok = not ok end
        toque(ok and 'CROSS' or 'CIRCLE') k = 0 esperar(6) foto('tras' .. ((p == 0 or p == 6) and p or 'x'))
      else coroutine.yield() end
    elseif f == 5 then
      if not mal then
        esperar(10) pulsar('SQUARE') esperar(20) foto('forzada')
        while v('g_acc_fase') == 5 do coroutine.yield() end
        pulsar()
      else esperar(10) foto('forzada') while v('g_acc_fase') == 5 do coroutine.yield() end end
    else k = 0 if f == 6 then foto('fin') end coroutine.yield() end
  end
  pulsar()
end
function robot_acceso(c) jugar_acceso(false, c) end
function robot_mal_acceso() jugar_acceso(true, true) end

-- ---------------------------------------------------------------- Alerta en el perímetro
-- Conduce por el camino más corto en celdas: apunta dos celdas adelante, frena en las curvas y al llegar.
function robot_perimetro(capturas)
  local n, fotos, ruta, atras, ux, uz, quieto = 0, 0, {}, 0, 0, 0, 0
  while v('g_pantalla') == PANTALLA.MISION do
    n = n + 1
    local x, z, g, vel = sv('g_veh_x'), sv('g_veh_z'), v('g_veh_giro'), v('g_veh_vel')
    local ox, oz, sosp = sv('g_obj_x'), sv('g_obj_z'), v('g_obj_sosp')
    local d = math.sqrt((ox - x) ^ 2 + (oz - z) ^ 2)
    local b = {}
    if n % 4 == 1 then ruta = camino(math.floor(x / CELDA), math.floor(z / CELDA), math.floor(ox / CELDA), math.floor(oz / CELDA)) end
    local m = ruta[math.min(3, #ruta)]
    local tx, tz = ox, oz
    if m and d > 800 then tx, tz = m[1] * CELDA + 256, m[2] * CELDA + 256 end
    local a = (math.atan2(tx - x, tz - z) * 4096 / (2 * math.pi) - g + 2048) % 4096 - 2048
    local parar = (sosp == 0 and d < 260) or (sosp == 1 and d < 520)
    local tope = 92
    if math.abs(a) > 300 then tope = 40 end
    if math.abs(a) > 700 then tope = 24 end
    if d < 1800 then tope = math.min(tope, 34) end
    if d < 700 then tope = math.min(tope, 16) end
    if parar then tope = 0 end
    if vel > tope + 6 then b[#b + 1] = 'SQUARE' elseif vel < tope then b[#b + 1] = 'CROSS' end
    if a > 60 then b[#b + 1] = 'RIGHT' elseif a < -60 then b[#b + 1] = 'LEFT' end
    if n % 16 == 0 then
      if math.abs(x - ux) + math.abs(z - uz) < 40 and not parar then quieto = quieto + 1 else quieto = 0 end
      ux, uz = x, z
    end
    if quieto > 3 then atras = 40 quieto = 0 end
    if atras > 0 then atras = atras - 1 b = { 'SQUARE', a > 0 and 'LEFT' or 'RIGHT' } end
    if parar and vel <= 3 then b = {} end
    pulsar(table.unpack(b))
    if capturas and n % 300 == 40 and fotos < capturas + 2 then
      fotos = fotos + 1
      captura('perimetro_' .. fotos) medir('mision')
      print('  quedan', v('g_tiempo_ronda'), 'punto', v('g_punto'), 'dano', v('g_dano'), 'dist', math.floor(d))
    end
    coroutine.yield()
  end
  pulsar()
end
function robot_mal_perimetro()      -- acelera siempre y no dobla: choca hasta que se acaba el tiempo o el vehículo
  local n = 0
  while v('g_pantalla') == PANTALLA.MISION do
    n = n + 1
    pulsar((n % 200) < 150 and 'CROSS' or 'SQUARE')
    if n % 500 == 300 then captura('perimetro_mal_' .. math.floor(n / 500)) end
    coroutine.yield()
  end
  pulsar()
end

-- ---------------------------------------------------------------- Humo en sala eléctrica
local CASOS = { [0] = 'llamas', 'humo', 'vapor' }
function robot_humo(capturas)
  local n, fotos, vistos = 0, 0, {}
  print('caso del humo', CASOS[v('g_hum_caso')])
  local function foto(k) if capturas and not vistos[k] then vistos[k] = true captura('humo_' .. CASOS[v('g_hum_caso')] .. '_' .. k) medir('humo') end end
  while v('g_pantalla') == PANTALLA.MISION do
    n = n + 1
    local paso = v('g_hum_paso')
    if n == 40 then foto('inicio') end
    if v('g_hum_pregunta') == 1 then
      esperar(capturas and not vistos.pregunta and 110 or 20) foto('pregunta')
      local k = 0
      while v('g_hum_sel') ~= v('g_hum_caso') and k < 4 do toque('DOWN') k = k + 1 end
      toque('CROSS')
    else
      local gx, gz = sv('g_guardia_x'), sv('g_guardia_z')
      local tx, tz = sv('g_hum_x'), sv('g_hum_z')
      local d = math.sqrt((tx - gx) ^ 2 + (tz - gz) ^ 2)
      local b = {}
      if d > 250 then b = marcha(tx, tz, v('g_hum_aire') < 600)
      elseif paso ~= 7 and paso ~= 10 then
        if n % 200 < 180 then b = { 'CROSS' } end
      end
      pulsar(table.unpack(b))
      if paso >= 2 and paso < 10 and d < 700 then foto('paso' .. paso) end
      coroutine.yield()
    end
  end
  print('errores', v('g_hum_errores'), 'aire', v('g_hum_aire'), 'cubierto', v('g_hum_cubierto'))
  pulsar()
end
function robot_mal_humo()      -- responde mal y se queda respirando humo en la sala
  print('caso del humo', CASOS[v('g_hum_caso')])
  local n = 0
  while v('g_pantalla') == PANTALLA.MISION do
    n = n + 1
    if v('g_hum_pregunta') == 1 then
      esperar(10)
      local k = 0
      while v('g_hum_sel') == v('g_hum_caso') and k < 4 do toque('DOWN') k = k + 1 end
      toque('CROSS')
    else
      local tx, tz = 2 * CELDA + 256, 9 * CELDA + 256
      local gx, gz = sv('g_guardia_x'), sv('g_guardia_z')
      if math.abs(tx - gx) + math.abs(tz - gz) > 300 then pulsar(table.unpack(marcha(tx, tz, false))) else pulsar() end
      if n % 900 == 450 then captura('humo_mal_' .. math.floor(n / 900)) print('  aire', v('g_hum_aire'), 'cubierto', v('g_hum_cubierto')) end
      coroutine.yield()
    end
  end
  pulsar()
end
