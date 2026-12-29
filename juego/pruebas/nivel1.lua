-- Nivel 1 por la solución prevista (ARG vacío). ARG = 'dormido': agarrarlo dormido ahora despierta a Don Tejón. Con 'credencial', va por ella.
local function mx() return sv('g_mapache_x') / 256 - .5 end
local function mz() return sv('g_mapache_z') / 256 - .5 end
local function dormido() return v('g_tejon_estado') == TEJON.DUERME end
local function mira(a) return v('g_tejon_estado') == TEJON.VIGILA and math.abs((v('g_tejon_giro') - a + 2048) % 4096 - 2048) < 200 end
local function recien_dormido()
  if not dormido() then visto_despierto = true return false end
  return visto_despierto
end
local k = 0
local function foto(n) k = k + 1 captura(string.format('%02d_%s', k, n)) vigilar() medir(n) end

local function galleta(x, z, dx, dz)
  ir(x, z, nil, 45) parar() encarar(dx, dz)
  toque('CIRCLE') esperar(20)
end

local function a_las_galletas()
  foto('inicio')
  ruta({ { 27, 8 }, { 27, 12.3 } }) foto('hueco')
  turno(2048)
  ruta({ { 32, 14 }, { 32, 22 } }) foto('este')
  ruta({ { 32, 31 } }) foto('rincon')
  turno(2048)
  ruta({ { 22, 31 } }, 'R1') foto('fondo')
  ruta({ { 14, 31 }, { 5, 31 }, { 3, 32 } }, 'R1')
  encarar(0, 1)
  toque('SQUARE') esperar(30)
  comprobar(v('g_galletas') == 5, 'tomó las galletas (' .. v('g_galletas') .. ')') foto('casillero')
end

local function entregar()
  toque('SQUARE') esperar(20)
end

local function a_la_patrulla()
  ruta({ { 10, 29 }, { 10, 20 } }) foto('cargando_oeste')
  ruta({ { 10, 14 }, { 13, 12 } })
  hasta(dormido, 900, 'que se duerma') foto('espera_cruce')
  ir(20, 12) foto('cruce')
  ruta({ { 27, 12 }, { 27, 8 }, { 31, 5 } })
end

local function fin()
  esperar(30) foto('entregado')
  comprobar(v('g_entregados') == 1, 'mapache entregado')
  comprobar(v('g_resuelto') == 1, 'nivel resuelto')
  comprobar(v('g_atrapado') == 0, 'sin ser atrapado (' .. v('g_atrapado') .. ')')
  hasta(function() return v('g_pantalla') == PANTALLA.RESULTADO end, 400, 'resultado')
  esperar(30) foto('resultado')
end

correr_guion(function()
  al_nivel(1)
  esperar(20)
  if ARG == 'dormido' then
    -- se esconde cerca, espera que cabecee y lo agarra en su sitio
    ruta({ { 27, 8 }, { 27, 12.3 } })
    turno(2048)
    ruta({ { 32, 14 }, { 32, 31 } })
    turno(2048)
    ruta({ { 20, 31 }, { 16, 30 } }, 'R1')
    hasta(function() return dormido() end, 900, 'que se duerma') foto('duerme')
    ir(20, 25) ir(20, 23.5, nil, 30) encarar(0, -1)
    vigilar() print('a mano', sv('g_beto_giro'))
    toque('SQUARE') esperar(10) foto('agarrado')
    comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'lo tiene en brazos')
    esperar(20) foto('despierta')
    comprobar(v('g_tejon_estado') ~= TEJON.DUERME, 'el chillido lo despierta (estado ' .. v('g_tejon_estado') .. ')')
    return
  end
  a_las_galletas()
  galleta(12, 30.6, 0, -1) foto('galleta3')
  turno(2048)
  galleta(16, 30.4, 0, -1)
  ir(12, 31.5, 'R1') turno(2048) foto('su_espalda')
  ruta({ { 13, 31 }, { 17, 30.5 } }) galleta(17, 26, 0, -1) foto('galleta1')
  ruta({ { 17, 30.5 }, { 13, 31 }, { 10.8, 29.8 } }) foto('esperando')
  hasta(function() return v('g_mapache_estado') == MAP.GALLETA and mx() < 13.5 end, 1500, 'que llegue a la tercera galleta')
  foto('come')
  comprobar(v('g_mapache_estado') == MAP.GALLETA, 'comiendo detrás de los estantes')
  ir(mx() - .7, mz(), nil, 40) parar()
  toque('SQUARE') esperar(10) foto('en_brazos')
  comprobar(v('g_mapache_estado') == MAP.BRAZOS, 'lo tiene en brazos')
  comprobar(v('g_visto') == 0, 'nadie lo vio hasta aquí')
  a_la_patrulla()
  fin()
end)
