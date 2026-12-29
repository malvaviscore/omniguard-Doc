-- Recorre la bodega con el mando (capturas en varios lugares), cierra un portón desde una cámara y lo abre a pie.
local CELDA = 512
local PLANO = {
  "######################", "#oooo#...............#", "#oooo#.EEE.EEEE.EEE..#", "#ooooP...............#",
  "#oooo#.EEE.EEEE.EEE..#", "##.###...............#", "#......EEE.EEEE.EEE..#", "#.,,,,...............#",
  "#.,..,.EEE.EEEE.EEE..#", "#.,,,,...............#", "####P##########P#.####", "#,,,,,,,,#...........#",
  "#,,,,,,,,P...EE..EE..#", "G,,,,,,,,#..........SX", "#,,,,,,,,#...EE..EE..#", "####X#################" }
local function v(k) return mem32(sim[k]) end
local function sv(k) return mems32(sim[k]) end
local function esperar(n) for _ = 1, n do coroutine.yield() end end
local function toque(b) pulsar(b) esperar(6) pulsar() esperar(6) end
local function medir(t)
  print(t, 'pantalla', v('g_pantalla'), 'prims', v('g_prims'), 'cpu', v('g_tiempo_cuadro'), 'gpu', v('g_tiempo_gpu'),
        'lentos', v('g_cuadros_lentos'), 'descartados', v('g_descartados'), 'bytes', v('g_max_bytes'))
end
local function libre(c, f)
  local l = PLANO[f + 1]
  if not l or c < 0 or c > 21 then return false end
  local k = l:sub(c + 1, c + 1)
  return k == '.' or k == ',' or k == 'o' or k == 'P'
end
local function camino(c0, f0, c1, f1)        -- devuelve la siguiente celda desde (c0,f0) hacia (c1,f1)
  local de, cola, i = { [f1 * 32 + c1] = -1 }, { { c1, f1 } }, 1
  while cola[i] do
    local c, f = cola[i][1], cola[i][2] i = i + 1
    for _, d in ipairs({ { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } }) do
      local a, b = c + d[1], f + d[2]
      if libre(a, b) and not de[b * 32 + a] then
        de[b * 32 + a] = f * 32 + c
        if a == c0 and b == f0 then return c, f end
        cola[#cola + 1] = { a, b }
      end
    end
  end
  return c1, f1
end
local function hacia(dx, dz, correr)          -- botones de dirección, relativos a la cámara
  local a = (math.atan2(dx, dz) * 4096 / (2 * math.pi) - sv('g_cam_giro')) % 4096
  local o = math.floor((a + 256) / 512) % 8
  local t = { { 'UP' }, { 'UP', 'RIGHT' }, { 'RIGHT' }, { 'DOWN', 'RIGHT' }, { 'DOWN' }, { 'DOWN', 'LEFT' }, { 'LEFT' }, { 'UP', 'LEFT' } }
  local b = { table.unpack(t[o + 1]) }
  if correr then b[#b + 1] = 'SQUARE' end
  return b
end
local guion = coroutine.create(function()
  while v('g_cuadros') < 40 or v('g_cuadros') > 100000 do coroutine.yield() end
  toque('START') esperar(60)
  toque('CROSS') esperar(60)
  toque('CROSS') esperar(60)
  toque('TRIANGLE') esperar(20) toque('RIGHT') toque('RIGHT') esperar(20)
  toque('CROSS') esperar(30) captura('40_porton_cerrado') print('portones', v('g_portones'), 'camara', v('g_camara'))
  toque('TRIANGLE') esperar(20)
  local destinos = { { 4, 9, 'porton' }, { 4, 12, 'carga' }, { 13, 12, 'deposito' }, { 19, 13, 'salida' },
                     { 7, 7, 'centro' }, { 6, 2, 'puerta_oficina' }, { 2, 2, 'oficina' }, { 1, 7, 'oeste' }, { 19, 3, 'este' } }
  for i, m in ipairs(destinos) do
    local n, ux, uz, trabado = 0, 0, 0, 0
    while v('g_pantalla') == 4 and n < 1500 do
      n = n + 1
      local gx, gz = sv('g_guardia_x'), sv('g_guardia_z')
      local c0, f0 = math.floor(gx / CELDA), 15 - math.floor(gz / CELDA)
      if c0 == m[1] and f0 == m[2] then break end
      local c, f = camino(c0, f0, m[1], m[2])
      local b = hacia(c * CELDA + 256 - gx, (15 - f) * CELDA + 256 - gz, false)
      if n % 8 == 0 then
        if math.abs(gx - ux) + math.abs(gz - uz) < 30 then trabado = trabado + 1 else trabado = 0 end
        ux, uz = gx, gz
      end
      if trabado > 1 and n % 16 < 6 then b[#b + 1] = 'CROSS' end
      if trabado > 6 and n % 40 < 12 then b = { 'LEFT' } end
      pulsar(table.unpack(b))
      coroutine.yield()
    end
    pulsar() esperar(20)
    captura('41_lugar_' .. i .. '_' .. m[3]) medir(m[3])
    print('  guardia', math.floor(sv('g_guardia_x') / CELDA), 15 - math.floor(sv('g_guardia_z') / CELDA), 'portones', v('g_portones'), 'quedan', v('g_tiempo_restante'), 'estado', v('g_intruso_estado'))
    if v('g_pantalla') ~= 4 then break end
  end
  terminar()
end)
function cuadro() local ok, e = coroutine.resume(guion) if not ok then print('ERROR DEL GUION: ' .. tostring(e)) terminar() end end
