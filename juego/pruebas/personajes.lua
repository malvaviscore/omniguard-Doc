-- Vistas de cada personaje de frente, perfil y espalda, y algunas animaciones de Beto.
correr_guion(function()
  a_consola() esperar(20)
  pulsar('L2', 'R2') esperar(6) pulsar('L2', 'R2', 'TRIANGLE') esperar(6) pulsar() esperar(40)
  comprobar(v('g_pantalla') == PANTALLA.VITRINA, 'se abre la vista de personajes')
  local nombres = { 'beto', 'tejon', 'mapache' }
  for i = 1, 3 do
    captura(nombres[i] .. '_frente') print(nombres[i], 'cpu', v('g_tiempo_cuadro'), 'tris', v('g_triangulos_figuras'))
    toque('RIGHT') toque('RIGHT') esperar(40) captura(nombres[i] .. '_perfil')
    toque('RIGHT') toque('RIGHT') esperar(40) captura(nombres[i] .. '_espalda')
    toque('LEFT') toque('LEFT') toque('LEFT') esperar(40) captura(nombres[i] .. '_tres_cuartos')
    toque('LEFT') esperar(20)
    toque('CROSS') toque('CROSS') toque('CROSS') esperar(30) captura(nombres[i] .. '_caminar') print(nombres[i], 'caminar cpu', v('g_tiempo_cuadro'))
    toque('SQUARE') toque('SQUARE') toque('SQUARE')
    toque('DOWN') esperar(30)
  end
end)
