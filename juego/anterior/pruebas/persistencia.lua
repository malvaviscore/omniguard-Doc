-- Arranca y muestra título y consola: con la misma carpeta de salida que gana.lua (misma tarjeta) debe verse el
-- progreso; con --sin-tarjeta debe avisar y dejar jugar.
local function v(k) return mem32(sim[k]) end
local function esperar(n) for _ = 1, n do coroutine.yield() end end
local function toque(b) pulsar(b) esperar(6) pulsar() esperar(6) end
local guion = coroutine.create(function()
  while v('g_cuadros') < 40 or v('g_cuadros') > 100000 do coroutine.yield() end
  print('tarjeta', v('g_tarjeta'))
  captura('30_titulo')
  toque('START') esperar(90) captura('31_consola')
  toque('CROSS') esperar(60) toque('CROSS') esperar(90) captura('32_mision')
  terminar()
end)
function cuadro() local ok, e = coroutine.resume(guion) if not ok then print('ERROR DEL GUION: ' .. tostring(e)) terminar() end end
