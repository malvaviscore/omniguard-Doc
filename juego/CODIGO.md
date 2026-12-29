# OmniGuard: Operación Mapache. Guía del código

Juego de sigilo para PS1 en C (PSn00bSDK 0.24). Textos al jugador en español, de usted; código y comentarios en español.
Reglas fijas: sin `malloc`, nada se lee del disco después de arrancar, todo original. No tocar el mecanismo de la tarjeta
(`guardado.c`) ni el enganche de la interrupción del mando (`mando_vsync`).

## Unidades y convenciones

- 256 unidades = 1 m = una celda del mapa. Vuelta completa = 4096. x al este, z al norte, **y hacia arriba**.
- En el GTE la y va negada: al pasar a la pantalla se usa `-y`.
- La lógica da 30 pasos por segundo. Las alturas del mapa van en escalones de 64 (0,25 m); el piso base es B = 12 (y = 768).
- El tiempo de cuadro se mide en líneas de barrido: 526 es el presupuesto a 30 cuadros; la meta es 420 o menos.

## Cómo está hecho

| Archivo (src/) | Qué hace |
|---|---|
| main.c, consola.c, hud.c, texto.c | pantallas, menú, marcador, letras |
| juego.c | un paso y un cuadro del nivel: orden de todo, ruido, reaparición, final, pistas |
| nivel.c | descomprime el nivel y dibuja la malla por sectores de 4x4 celdas |
| fisica.c | piso, apoyos, cajas sólidas, móviles (cajón, plataforma) |
| beto.c, camara.c | el jugador y la cámara |
| tejon.c | Don Tejón: estados, vista (cono), oído, atrapada y lanzamiento de la sandía |
| mapache.c, ruta.c | mapaches y búsqueda de camino (repartida en varios pasos) |
| aparatos.c | galletas, ventilador, caja con patas, y el despacho de aparatos de zona |
| mecanismos.c | placas, palancas, puertas, molinetes, cintas, casilleros, adornos, objetos de zona |
| vigilancia.c | cámaras del nivel y accionamiento remoto |
| modelos.c, personajes.c, video.c | dibujo de objetos, figuras animadas y primitivas |
| zonas.c, zona_*.c | lo que suma cada zona sin tocar el código común |

Herramientas (herramientas/): `gen_niveles.py` (niveles, `generado/zonas.h`, `generado/paletas.c`), `gen_personajes.py`
(mallas), `zonas_carga.py` + `zonas/*.py`, `revisar_nivel.py`, `construir.py`, `probar.py`. No editar `src/generado/`.

## Zonas: trabajar en paralelo sin pisarse

Cada zona es dueña de `src/zona_X.c` y `herramientas/zonas/X.py` (bodega, oficinas, planta, perimetro, final).
La tabla del C (ver `zonas.h`):

```c
const Zona zona_X = { tipos, n_tipos, aparatos, n_aparatos, niveles, n_niveles };
```

El módulo de Python admite (todo opcional, explicado en `zonas_carga.py`): `TIPOS`, `PARAMETROS`, `VALORES`,
`SOLIDOS`, `MATERIALES`, `PALETAS`, `APARATOS`, `modelos(g)`, `figuras(g)`. Cada zona tiene 16 números de tipo
(desde 40 + 16*zona) y 4 de aparato (desde 4 + 4*zona). Las letras de piso y los nombres no se pueden repetir.
`zona_bodega.c` y `zonas/bodega.py` sirven de ejemplo (tablón que se quiebra, camión, contenedor, barrera).

### Sumar un objeto de adorno o un mecanismo

1. En el `.py`: el nombre en `TIPOS`; si estorba, `SOLIDOS[nombre] = (medio ancho, medio fondo, alto)`; su malla en
   `modelos(g)` con `g.bloque(centro, medios, color, grosor)` y `g.tubo(...)`.
2. En el `.c`: una fila `TipoObjeto` `{ OBJ_X, fuente, MODELO_X, sombra, iniciar, reponer, paso, dibujar, ayuda, usar }`.
   Con `modelo >= 0` se dibuja solo. `fuente = 1` hace que active lo que tenga por `enlace` (como una placa);
   el estado activo se pone con `mecanismos_poner(i, activo)`.
3. `reponer` se llama al «Volver al punto de control»; `ayuda` da el texto de abajo; `usar` atiende Cuadrado.

Lo que no es de zona se agrega en `TIPOS_OBJ` de `gen_niveles.py` (mismo orden que el enum de `nivel.h`) y en
`mecanismos.c`.

### Sumar un aparato

`APARATOS` en el `.py`, y una fila `AparatoZona` `{ AP_X, aviso, iniciar, reponer, usar, paso, dibujar, icono }`.
Se entrega con un casillero (`aparato=nombre`). `usar` es el toque de Círculo; `icono` dibuja abajo a la derecha.

### Sumar una figura (animada)

`figuras(g)` devuelve `(nombre, (piezas, juntas), poses)`; vea `poses_mapache` en `gen_personajes.py`. Se maneja con
`figura_anim`, `figura_paso` y el dibujo de `personajes.c`. La malla de lejos solo existe para las tres primeras.

### Sumar comportamiento o escena de un nivel

Una fila `GanchosNivel` `{ numero, iniciar, paso, dibujar, al_atrapar, remate }`. `remate(t)` corre con el nivel ya
resuelto y devuelve 1 mientras dure la escena final: el resultado espera (`g_remate_sigue`). La ayuda de botones de una zona va con
`juego_ayuda(texto)` en cada cuadro, así no se pisa con los avisos. La escena de atrapado está en
`tejon.c` (`escena`).

## Sumar un nivel

`niveles/NN_nombre.txt` (NN es su número y su orden en la lista). Secciones: `[datos]`, `[suelo]`, `[altura]`,
`[rampa]`, `[objetos]`, `[tejon]`, `[camaras]`. La primera fila del mapa es el norte.

- `[datos]`: nombre, modulo, inicio (x z giro), objetivo, pista1..3, paleta, vista (metros, por defecto 11).
- `[objetos]`: `id tipo x z giro [clave=valor]`; los espacios de un texto se escriben con `_`.
  `enlace=id` une una placa, palanca o molinete con su puerta: **todas** las fuentes deben estar activas.
- `puerta largo=2 eje=1`; `cinta hasta_x hasta_z remoto=1 vuelve=40` (se acciona desde la consola y vuelve sola);
  `casillero aparato=galletas|ventilador|caja`; `plataforma hasta_x hasta_z lado arriba vel espera`.
- `[tejon]`: `puesto x z giro pasos [duerme]`, se recorren en orden.
- `[camaras]`: `id x z altura giro inclinación nombre`.

Hoy los .txt 00 a 03 son la versión válida (el guion que los generó no es parte del proyecto). Después de editar:
`construir.py` y `revisar_nivel.py` (solo comprueba alcance: no sabe de miradas ni de puertas).

Lo que funcionó al diseñar: a 13 m de vista, cada tramo largo necesita cobertura o un turno en que Don Tejón mire a
otro lado; un tabique corto frente a un hueco da dónde esperar; no poner barreras ni pilas sobre los pasos de 1 m.

## Trampas conocidas

GTE:
- Las macros que cargan datos no declaran que leen memoria: `EN_MEMORIA(p)` antes de `gte_ldv0`, `gte_SetRotMatrix`
  y `gte_SetTransMatrix` (`video.h`).
- Las coordenadas son de 16 bits y la y va negada.
- Mezcla: las sombras restan y dejan puesto su modo; todo polígono aditivo agrega su propio `DR_TPAGE` (ver `mezclado`
  en `tejon.c`).

Movimiento y física:
- Al caer, el piso se busca desde la altura anterior (`MAXIMO(beto.y, beto.y - vy) - SUBE_SOLO`); buscarlo desde la
  nueva permite atravesar un borde y salirse del mapa.
- Foso y agua solo se pisan si algo los cubre (puente, tablón): `ruta.c` y `mapache.c` usan `suelo_en`.
- Un objeto sólido sobre un paso estrecho detiene a mapaches y robots sin aviso.
- El mapache chilla al cargarlo si no está comiendo, y eso despierta a Don Tejón. Correr se oye a 8 m, caminar a 3 m
  (más en grava y lámina).

Cajas fijas (`g_niv->cajas`): `fisica.c` las indexa por celda al cargar, así que no se mueven en juego. Lo que se mueve o
aparece va en `puertas[]` o `moviles[]`. Las consultas con radio mayor de 128 recorren todas.

Sonido y pantallas: `sonido.h` lista efectos y bucles; la música y su tensión las decide `main.c`. Textos de cada nivel en
`fichas.c`. Escenas en tablas con `escena.h` (vea `escenas.c`). La consola se llena sola con los niveles que existan.

Rendimiento: `POR_PASO` (ruta.c) y los rayos del cono por paso (tejon.c) reparten la lógica; el dibujo del nivel es lo
más caro en vistas abiertas.

## Compilar y probar

```
cd juego/herramientas
PYTHONUTF8=1 python construir.py [--datos] [--limpio]
cd ../pruebas
PYTHONUTF8=1 python ../herramientas/probar.py ../disco/OmniGuard-Operacion-Mapache.cue nivel2.lua \
  C:/Users/fabia/tools/ps1/obra/n2 --elf C:/Users/fabia/tools/ps1/obra/juego.elf --estricto --limite 58 --arg ""
```

El resultado real está en `<salida>/_registro.txt` (BIEN, MAL, FALLOS). Pruebas en paralelo: carpetas de salida
distintas y como mucho 6 a la vez.

`comun.lua` se antepone a cada guion: `al_nivel(i)` (0 práctica, 1 a 3, el último campo de pruebas), `ir`, `ruta`, `parar`,
`mirar`, `encarar`, `hasta`, `toque`, `comprobar`, `vigilar`, `elegir` y `dejar` (aparatos), `sin_que_lo_vea`, `turno`
(esperar a que Don Tejón se vuelva a un rumbo). Imprime `LO VE` cada vez que ve a Beto.

| Guion | ARG |
|---|---|
| practica, atrapado, credencial1, sandia, vistas | ninguno |
| nivel1 | vacío o `dormido` |
| nivel2 | vacío, `cerca`, `tentadora`, `tablon`, `credencial` |
| nivel3 | vacío o `credencial` |
| atrapado_n | `2` o `3` |
| movimiento | `velocidad`, `foso`, `trepar`, `cajon`, `cinta_puente`, `agua_movil` |
| pendientes | `caida`, `cajon_agua`, `vista`, `mapache`, `lanzar` |
| azar / azar_niveles | semilla / «nivel semilla» |
| rendimiento / vistazo | número de nivel |

Variables que leen los guiones (direcciones en `sim.*`):

- Beto: `g_beto_x/y/z`, `g_beto_estado`, `g_beto_giro`, `g_beto_en_suelo`, `g_beto_cargando`; cámara `g_cam_giro`,
  `g_cam_dentro`, `g_cam_tapado_max`.
- Don Tejón: `g_tejon_x/z/giro/estado/det/ve`. Mapache (el primero): `g_mapache_x/z/estado`; `g_entregados`.
- Aparatos: `g_aparato`, `g_galletas`, `g_vent_estado` (0 no, 1 en la mano, 2 puesto), `g_caja`.
- Nivel: `g_nivel`, `g_resuelto`, `g_credencial`, `g_atrapado`, `g_visto`, `g_causa` (2 = sandía), `g_punto`,
  `g_punto_x/z`, `g_reapariciones`, `g_cajon_x/y/z`, `g_movil_x/z`, `g_camara_nivel`, `g_pantalla`, `g_cuadros`.
- Salud: `g_dentro_solido`, `g_fuera_mapa`, `g_tiempo_cuadro`, `g_tiempo_gpu`, `g_cuadros_lentos`, `g_descartados`,
  `g_t_logica/cielo/nivel/objetos/figuras/2d`.

Una variable nueva para pruebas se declara global (`int g_...;`) y aparece sola en `sim`.
Para probar un caso difícil se puede colocar a Beto escribiendo en memoria (`pendientes.lua`, `rendimiento.lua`,
`sandia.lua`); las soluciones de nivel se prueban solo con el mando.

### Cámara junto a muros, mando y marcadores

- `camara.c`: con menos de 420 unidades libres por detrás, la cámara se ladea sola hacia el lado abierto (`ladear`).
- `camara_mando()` da el rumbo para leer la palanca: si la cámara se ladeó sola, la palanca que ya estaba puesta sigue
  apuntando al mismo sitio del mundo. `g_cam_ladeado` lo expone para el robot (`hacia` en `pruebas/comun.lua`).
- `marcador()` en `hud.c`: renglones de arriba a la derecha con fondo oscuro. `gen_fuente.py` no deja que una letra cruce un
  bloque de 16 columnas, porque el emulador ahí repite una columna y el 0 parecía una C.
