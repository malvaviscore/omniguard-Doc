-- Recorre las pantallas fuera del nivel con una tarjeta nueva y saca capturas. ARG: menus | escena | tension
local k = 0
local function foto(n) k = k + 1 captura(string.format('%02d_%s', k, n)) medir(n) end
local function espera_pantalla(p) hasta(function() return v('g_pantalla') == p end, 600, 'pantalla ' .. p) esperar(10) end
local partes = {}
function partes.menus()
  esperar(30) foto('titulo')
  toque('START') esperar(20)
  comprobar(v('g_pantalla') == PANTALLA.ESCENA, 'la introducción aparece la primera vez')
  toque('START') esperar(40)
  comprobar(v('g_pantalla') == PANTALLA.CONSOLA, 'Start salta la introducción y abre la consola')
  esperar(100) foto('consola_patio')
  comprobar(v('g_seleccion') == 0, 'empieza en el Patio de práctica')
  toque('DOWN') esperar(10) toque('DOWN') esperar(100) foto('consola_final')
  for _ = 1, 2 do toque('DOWN') end esperar(100) foto('consola_bodega_cerrada')
  toque('R1') esperar(100) foto('consola_oficinas')
  toque('R1') esperar(100) foto('consola_planta')
  toque('R1') esperar(100) foto('consola_mapas')
  toque('R1') esperar(20)
  toque('SQUARE') espera_pantalla(PANTALLA.GUARDANDO) espera_pantalla(PANTALLA.CONSOLA)
  comprobar(v('g_pantalla') == PANTALLA.CONSOLA, 'Cuadrado salta la práctica y vuelve a la consola')
  comprobar(v('g_tarjeta') == 0, 'guardó (tarjeta ' .. v('g_tarjeta') .. ')')
  toque('UP') toque('UP') esperar(100) foto('consola_bodega_abierta')
  toque('CROSS') esperar(60) foto('instrucciones')
  comprobar(v('g_pantalla') == PANTALLA.INSTRUCCIONES, 'instrucciones antes del nivel')
  toque('CIRCLE') esperar(10)
  toque('SELECT') esperar(20) foto('opciones')
  toque('DOWN') toque('CROSS') toque('DOWN') toque('CROSS') esperar(10) foto('opciones_cambiadas')
  for _ = 1, 3 do toque('DOWN') end toque('CROSS') esperar(20) foto('borrar')
  toque('CIRCLE') esperar(10) toque('UP') toque('CROSS') esperar(200) foto('creditos1')
  esperar(400) foto('creditos2')
  toque('START') esperar(10)
  comprobar(v('g_pantalla') == PANTALLA.OPCIONES, 'vuelve de los créditos a las opciones')
  toque('CIRCLE') espera_pantalla(PANTALLA.CONSOLA)
  comprobar(v('g_pantalla') == PANTALLA.CONSOLA, 'guarda las opciones y vuelve a la consola')
  al_nivel(1) esperar(60) foto('nivel')
  toque('START') esperar(20) foto('pausa')
  for _ = 1, 3 do toque('DOWN') end toque('CROSS') esperar(20) foto('controles')
  toque('CIRCLE') esperar(10)
  comprobar(v('g_pantalla') == PANTALLA.PAUSA, 'de controles se vuelve a la pausa')
  toque('DOWN') toque('CROSS') esperar(30)
  comprobar(v('g_pantalla') == PANTALLA.CONSOLA, 'Salir vuelve a la consola')
end
function partes.escena()
  toque('START')
  local marcas = { 40, 90, 150, 215, 270, 340, 395, 425, 500 }
  for _, m in ipairs(marcas) do
    while v('g_escena_t') < m and v('g_pantalla') == PANTALLA.ESCENA do coroutine.yield() end
    foto('escena_' .. m)
  end
  hasta(function() return v('g_pantalla') == PANTALLA.CONSOLA end, 900, 'que termine sola')
  comprobar(v('g_pantalla') == PANTALLA.CONSOLA, 'la escena termina sola y sigue la consola')
end
correr_guion(function() partes[ARG ~= '' and ARG or 'menus']() end)
