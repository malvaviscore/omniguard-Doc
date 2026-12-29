-- Opciones (sonido y borrar el progreso) y «Reiniciar» desde la pausa. Úsese con la carpeta de salida de
-- gana.lua para partir de una tarjeta con progreso.
local function v(k) return mem32(sim[k]) end
local function esperar(n) for _ = 1, n do coroutine.yield() end end
local function toque(b) pulsar(b) esperar(6) pulsar() esperar(6) end
local guion = coroutine.create(function()
  while v('g_cuadros') < 40 or v('g_cuadros') > 100000 do coroutine.yield() end
  toque('START') esperar(60) captura('50_antes')
  toque('SELECT') esperar(20) toque('CROSS') esperar(10) captura('51_opciones')
  toque('DOWN') toque('CROSS') esperar(20) captura('52_confirmar')
  toque('DOWN') toque('CROSS') esperar(10)
  while v('g_pantalla') == 7 do coroutine.yield() end
  esperar(60) captura('53_borrado') print('tras borrar: pantalla', v('g_pantalla'), 'tarjeta', v('g_tarjeta'))
  toque('CROSS') esperar(60) toque('CROSS') esperar(60)
  pulsar('UP') esperar(60) pulsar() esperar(10) captura('54_avanzado') print('guardia', v('g_guardia_x'), v('g_guardia_z'), v('g_tiempo_restante'))
  toque('START') esperar(20) toque('DOWN') toque('CROSS') esperar(60)
  captura('55_reiniciado') print('guardia', v('g_guardia_x'), v('g_guardia_z'), v('g_tiempo_restante'), 'pantalla', v('g_pantalla'))
  terminar()
end)
function cuadro() local ok, e = coroutine.resume(guion) if not ok then print('ERROR DEL GUION: ' .. tostring(e)) terminar() end end
