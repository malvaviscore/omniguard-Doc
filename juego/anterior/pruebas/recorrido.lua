-- Título, consola con cada alerta, opciones, instrucciones, misión, cámaras y pausa.
--   python ../herramientas/probar.py ../disco/OmniGuard-Turno-de-noche.cue recorrido.lua <salida> --elf <obra>/juego.elf --estricto
local function v(k) return mem32(sim[k]) end
local function esperar(n) for _ = 1, n do coroutine.yield() end end
local function toque(b) pulsar(b) esperar(6) pulsar() esperar(6) end
local function medir(t)
  print(t, 'pantalla', v('g_pantalla'), 'prims', v('g_prims'), 'cpu', v('g_tiempo_cuadro'), 'gpu', v('g_tiempo_gpu'),
        'lentos', v('g_cuadros_lentos'), 'descartados', v('g_descartados'), 'bytes', v('g_max_bytes'))
end
local guion = coroutine.create(function()
  while v('g_cuadros') < 40 or v('g_cuadros') > 100000 do coroutine.yield() end
  print('tarjeta', v('g_tarjeta'))
  captura('01_titulo') medir('titulo')
  toque('START') esperar(100) captura('02_consola_1') medir('consola')
  for i = 2, 4 do toque('DOWN') esperar(90) captura('02_consola_' .. i) medir('consola') end
  toque('SELECT') esperar(40) captura('03_opciones')
  toque('CIRCLE') esperar(30)
  toque('DOWN') esperar(30)
  toque('CROSS') esperar(120) captura('04_instrucciones')
  toque('CROSS') esperar(150) captura('05_mision') medir('mision')
  toque('TRIANGLE') esperar(30)
  for i = 1, 6 do
    captura('06_camara_' .. i) medir('camara')
    toque('RIGHT') esperar(40)
  end
  toque('TRIANGLE') esperar(30)
  toque('START') esperar(30) captura('07_pausa')
  toque('DOWN') toque('DOWN') toque('CROSS') esperar(90) captura('08_volvio') medir('consola')
  terminar()
end)
function cuadro() local ok, e = coroutine.resume(guion) if not ok then print('ERROR DEL GUION: ' .. tostring(e)) terminar() end end
