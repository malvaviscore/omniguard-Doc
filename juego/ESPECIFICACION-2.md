# Operación Mapache — especificación técnica de la etapa 1

Complementa `PLAN-2.md` (qué se hace) con el cómo. Unidades del proyecto: 256 = 1 m, 4096 = una vuelta, solo enteros.
Textos de pantalla en español con «usted», breves. Comentarios y nombres del código en español, como el código actual.

## 0. Reglas

- Trabajar solo en `omnicontrol/juego/` (nunca en `anterior/` ni en la carpeta de PCSX-Redux que dejó el usuario) y en
  `C:\Users\fabia\tools\ps1\obra*`. No tocar otras carpetas de `omnicontrol/`. Sin descargas. Sin git.
- **No cambiar el mecanismo de la tarjeta** (`consultar`, `estado`, `_card_write` al sector 63, esperas, `video_vsync_suspender`) ni
  el enganche de la interrupción (`mando_vsync`, `suspendido`): costó hacerlos fiables. Solo cambian nombre de archivo y contenido.
- Todo original: ni nombres, ni aspecto, ni textos, ni melodías de otros juegos.
- Nada de `malloc`. Nada se lee del disco después de arrancar.
- `EN_MEMORIA(p)` antes de las macros del GTE que leen memoria; sin ella el compilador borra escrituras previas.
- Nunca más de 1 minuto por comando de prueba: usar `--velocidad 8`, guiones cortos y varios emuladores en paralelo, cada uno con
  su carpeta de salida. Detener solo los emuladores propios.
- El emulador siempre en silencio (ya lo hace `probar.py`).

## 1. Qué queda y qué sale

Quedan: `comun`, `texto`, `mando`, `sonido`, `guardado`, `hud`, `video` (se amplía), Vigi de `modelos`, `consola` y `main` (se adaptan),
herramientas y `comun.lua` (parte de menús y ayudas).
Salen de `src/`: `mision_*.c`, `mision.h`, `mundo.*`, `peaton.*`, personas y vehículo viejos de `modelos`, `gen_parque.py` y lo que nadie
use después. Hay copia en `anterior/`.
En `construir.py`: `NOMBRE = 'OmniGuard-Operacion-Mapache'`. Cuando el disco nuevo funcione, `disco/` contiene solo el nuevo
(el viejo está en `anterior/disco/`, comprobado).

## 2. Nivel: datos y malla

**Celda de 1 m (256).** Mapa máximo 64×64. Altura por celda en pasos de 0,25 m (64 unidades), 0..63.

Cada nivel es `niveles/NN_nombre.txt`, con secciones legibles: `[datos]` (nombre, módulo, paleta, textos de Vigi, pistas), `[suelo]` (letra
de material por celda), `[altura]` (un carácter 0-9a-z por celda), `[objetos]` (una línea por objeto con id, tipo, x, z, giro y propiedades),
`[tejon]` (puestos y patrón), `[camaras]`. `herramientas/gen_niveles.py` los convierte en `src/generado/nivel_NN.c` y **falla con un
mensaje claro** ante datos incoherentes (filas de distinto largo, objeto dentro de un muro, id repetido, enlace a un id inexistente).

**Materiales** (color, cómo suena al pisar, si es sólido): concreto, pasto, grava (ruidosa), lámina metálica (muy ruidosa), madera, agua
(hundirse = volver al punto de control), foso, muro, estante, reja (no se cruza, deja ver), cinta (con dirección y circuito).
Rampas: cuatro direcciones, suben de la altura de la celda a la de la vecina.

**Malla preparada en el PC:** por sector de 8×8 celdas, lista de vértices (s16 x, y, z; color rgb ya iluminado) y de caras de cuatro
vértices (índices, normal, tipo). Se generan tapas y solo las paredes a la vista entre alturas distintas; se unen celdas iguales y
coplanares hasta 2×2 (no más: caras grandes ordenan mal). El color de cada vértice lleva luz de sol fija, sombra suave junto a las paredes
(oclusión) y una variación leve de tono para que el suelo no sea plano. Borde superior de plataformas en un tono más claro: así se lee
dónde se puede saltar.

**Dibujo** (`nivel.c`): descartar sectores por distancia y por el cono de la cámara; transformar con el GTE los vértices de cada sector una sola
vez (`rtpt`); descartar caras de espaldas; emitir `POLY_G4`/`F4` directamente. Solo las caras que cruzan el plano cercano o el borde pasan por el
recorte existente (`video_cara`). Bruma hacia el color del cielo con `dpct`/`dpcs` del GTE (color lejano), no hacia negro. Cielo: degradado de
fondo más una franja de siluetas lejanas (edificios, lomas) que se desplaza con el giro. Los suelos van a la tabla con un pequeño retraso
de profundidad y los personajes con un pequeño adelanto, para que no se corten entre sí.

Alcance de vista 20–24 m. Texturas solo en carteles, puertas, pantallas y tapas de cajones.

**Meta de tiempo:** `g_tiempo_cuadro` ≤ 420 líneas de 526 en el peor caso con `--estricto`, y `g_tiempo_gpu` por debajo también. Medirlo
desde la primera prueba.

## 3. Colisión y física (`fisica.c`)

- `suelo_en(x, z, y)` devuelve altura, material e identidad del objeto que sostiene (celda, rampa, cajón, plataforma, cinta).
- Suelo: rejilla de alturas más una lista de cajas sólidas (AABB) estáticas y móviles, que permiten puentes por los que se pasa por debajo.
- Cuerpo: cilindro de radio 72, alto 400. Deslizar contra las paredes. Escalón de hasta 0,25 m se sube solo.
- Paso fijo de lógica a 30 por segundo (ya existe en `main.c`, hasta 3 pasos por cuadro).
- Movimiento vertical en fracciones finas (×16) para que el salto sea suave.

**Movimiento de Beto** (`beto.c`): estados quieto, sigilo, camina, corre, salta, cae, aterriza, cuelga, trepa, empuja, carga, lanza, usa aparato,
escondido, atrapado, celebra.

| Dato | Valor inicial (ajustable en una sola tabla) |
|---|---|
| Sigilo / caminar / correr | 1,1 / 2,8 / 4,6 m/s |
| Aceleración y frenado | llega a la velocidad en 5 pasos, frena en 4 |
| Salto | sube 1,25 m; mantener Equis lo completa, soltar lo corta |
| Salto corriendo | cruza 3 m |
| Cargando un mapache | sin correr, sube 0,75 m |
| Margen después de un borde | 4 pasos |
| Salto pedido antes de caer | se recuerda 4 pasos |
| Colgarse | bordes entre 1,25 y 2,25 m sobre el suelo; Equis o adelante trepa, Círculo suelta |
| Caída sin daño | siempre; desde más de 4 m queda sentado 1 s y hace ruido |

El giro es inmediato en apariencia (interpolado en 3 pasos). El control es relativo a la cámara. Sombra redonda proyectada en el suelo real bajo
el personaje: es la guía para saltar.

**Cajones:** se empujan y se arrastran con Cuadrado mantenido, por ejes, con ajuste suave a la rejilla al soltar. Caen por los bordes. No se
encierran: si quedan fuera de alcance (foso, agua) reaparecen en su origen con un efecto.

## 4. Cámara (`camara.c`)

Sigue por detrás a 4,2 m y 2,4 m de alto; L2 y R2 la giran (aceleración suave, 180° en menos de 1,2 s); se acomoda sola detrás al avanzar, sin
pelear con el jugador. No atraviesa paredes: se acerca y sube. Al saltar no sube y baja con cada salto: sigue el último suelo pisado. Con Beto
quieto y junto a un borde alto se levanta un poco para mostrar lo de abajo. Se mide en pruebas que **nunca** queda dentro de un sólido ni
con Beto tapado más de 1 s.

## 5. Personajes (`personajes.c`, `herramientas/gen_personajes.py`)

Mallas propias creadas por programa, como la de Vigi: cada personaje es un conjunto de piezas rígidas (cabeza, torso, brazos, manos, piernas, pies,
cola, orejas) hechas con esferoides y conos facetados suavizados, con vértices de color ya iluminados. Cada pieza rota con su matriz del GTE. Nada de cajas
de zapatos: siluetas redondeadas y exageradas.

- **Contorno:** la misma pieza agrandada ~4 % más un mínimo, solo sus caras de espaldas, en `POLY_F3` negro detrás de la pieza.
- **Caras:** ojos grandes de malla con pupila móvil y párpados; boca por malla intercambiable (neutra, contenta, asustada, enojada).
- **Animación** por poses clave en tablas (ángulos por pieza), con interpolación; estirar y aplastar con escala en la matriz raíz.
- **Beto:** guardia bajito, cabeza grande, gorra azul, chaleco azul `#3d6bff`, bigote, guantes, linterna al cinto. ≤ 300 triángulos.
- **Don Tejón:** tejón enorme (2,4 m), panza, franjas blancas y negras en la cara, tirantes, silla de playa. ≤ 340 triángulos.
- **Mapache:** 0,9 m, antifaz, cola anillada, bolsita. ≤ 200 triángulos.
- **Vigi** sin cambios en la consola; en el nivel aparece en miniatura en el indicador.

Efectos: signos de exclamación y pregunta sobre la cabeza, estrellas al caer, letras «Z», nubecitas de polvo, líneas de velocidad.

## 6. Don Tejón (`tejon.c`)

- **Vista:** cono de 70° y 11 m, con línea libre a tres alturas (pies, pecho, cabeza). A más de 11 m no ve. De cerca (≤ 1,5 m) percibe alrededor
  salvo dormido. La detección se acumula: de cerca llena en 0,3 s, a 11 m en 1,2 s; se vacía al ocultarse. El cono se dibuja en el suelo
  como malla translúcida que se recorta contra las paredes (12 rayos, cálculo repartido en varios cuadros) y sigue las alturas de forma
  aproximada; verde claro, ámbar al sospechar, rojo al perseguir.
- **Oído:** cada ruido tiene radio. Sigilo 0; caminar 3 m; correr 8 m; aterrizar 5 m; mapache que chilla 6 m; despertador 18 m. Grava ×1,6 y
  lámina ×2,2 (el sigilo sobre lámina suena 2 m; sobre grava no). Dormido, los radios son la mitad.
- **Estados:** duerme, vigila (patrón de puestos: mirar a, segundos, caminar a), sospecha (se detiene, «?», mira y luego va al lugar, busca 4 s),
  persigue (5,0 m/s: alcanza a Beto si no se rompe la línea de vista), busca, regresa.
- Perderlo: 2,5 s sin verlo y Beto escondido (arbusto, detrás de algo, dentro de una caja quieta).
- Si ve a Beto en un sitio al que no puede subir durante 3 s, le lanza una sandía con arco; si acierta cuenta como atrapado.
- **Atrapado:** escena de 1,5 s (lo levanta, lo hace girar y lo manda volando), pantalla que se cierra en círculo y Beto en el último punto de
  control. El mapache que llevaba vuelve a su sitio. Los cajones y mecanismos se conservan; el menú de pausa ofrece «Volver al punto de control»,
  que además repone cajones y aparatos.
- Rutas con búsqueda en la rejilla (repartida por cuadros), subiendo escalones de hasta 0,5 m y rampas.

## 7. Mapache (`mapache.c`)

Estados: come en su sitio, curioso, sigue comida, come galleta (4 s), asustado (huye de correr o del despertador hasta su sitio), en brazos,
aturdido (lanzado o caído), dentro de un cajón, entregado.
Huele galletas a 5 m; con viento, a lo largo de la corriente hasta 14 m. Va por la rejilla, sube rampas y escalones, no salta fosos.
**Al agarrarlo chilla (6 m)** salvo que esté comiendo una galleta: por eso conviene atraerlo antes. En brazos patalea y mira a cámara.
Pesa: activa placas. Soltarlo suave lo deja quieto 3 s; lanzarlo 2,5 m lo aturde 2 s sin hacerle daño.

## 8. Aparatos (`aparatos.c`) de esta etapa

- **Galletas** (paquete de 5, se repone en su casillero): Círculo deja una; con Cuadrado se recoge.
- **Ventilador:** se deja en el suelo mirando hacia el frente de Beto; corriente de 14 m por 1,5 m que corta una pared; lleva el olor, empuja mapaches
  livianos despacio y mueve molinetes. Se ve con rayas que avanzan. Cuadrado lo recoge.
- **Caja con patas:** Círculo la pone o la saca. Quieto es invisible; si se mueve dentro del cono, detecta normal. No se puede con un mapache en brazos.

Máximo tres distintos. Se elige con Círculo mantenido más izquierda o derecha (también una pulsación corta de Círculo usa el actual). Icono y cantidad abajo
a la derecha.

## 9. Mecanismos (`mecanismos.c`)

Con `id` y `enlace`: placa (peso), palanca, puerta corrediza, molinete (gira con viento), cinta (encendida, dirección, cambia con enlace), plataforma móvil,
casillero de aparatos, arbusto, cajón abierto (recibe un mapache y va por la cinta), punto de control (baliza que pasa a azul), credencial, patrulla (meta).

## 10. Consola OmniGuard en el nivel (Triángulo)

Congela la acción. Vista a pantalla completa de una cámara fija del nivel (2 a 4), con marco, nombre y hora como en la consola; izquierda y derecha
cambian de cámara; plano chico con Beto, mapache, Don Tejón y su cono. Si la cámara tiene un mecanismo a la vista marcado como remoto, Equis lo
acciona (se reanuda la acción mostrando el efecto 1 s). Triángulo o Círculo vuelve.

## 11. Pantallas y progreso

- Título «OmniGuard: Operación Mapache».
- Consola: pestañas Video, Acceso, Alarmas y Mapas (L1/R1), cada una con sus tres niveles, más el Patio de práctica. Vista previa 3D del nivel, Vigi que lo
  presenta, tres insignias por nivel (resuelto, sin ser visto, credencial). Las zonas 2 a 4 aparecen como «En preparación» en esta etapa.
- Instrucciones breves: objetivo y aparatos del nivel; los controles se enseñan jugando y están en la pausa.
- Pausa: Continuar, Volver al punto de control, Reiniciar nivel, Controles, Salir.
- Resultado: insignias, tiempo (informativo), veces atrapado, comentario de Vigi.
- **Partida guardada** `BASLUS-` con otro sufijo que el actual; marca y versión nuevas. Campos para los 15 niveles desde ya: insignias (3 bits), mejor
  tiempo; opciones de sonido; suma. Hacer que quepa para las etapas 2 y 3 sin cambiar el formato.
- Select: pista (3 por nivel, avanza con cada pulsación; se pueden releer).

## 12. Niveles de la etapa 1

Cada zona se entiende de un vistazo: caminos claros, objetos que se usan con contorno negro y color vivo, puntos de control antes de cada reto.
Ningún nivel puede quedar sin salida: todo aparato o cajón perdido reaparece.

**0 · Patio de práctica** (~20×44). Recorrido lineal al aire libre con carteles y Vigi hablando: caminar y girar la vista; escalón y salto; foso de 2 m;
colgarse de un muro de 1,75 m; empujar un cajón para alcanzar uno de 2,5 m; arbustos y un **Don Tejón de cartón** que gira sobre un poste con un cono real
(si lo ve, suena una bocina y se vuelve atrás); casillero con galletas; un mapache de práctica detrás de una cerca con una sola salida: atraerlo, cargarlo y
llevarlo a la patrulla.

**1 · El primero siempre es fácil** (~36×36). Patio de la bodega. El mapache come a 4 m de Don Tejón, que está en su silla: mira al norte 4 s, al este 4 s, al
sur 3 s y cabecea dormido 5 s. Casillero de galletas en la esquina opuesta. Estantes, cajones y arbustos forman dos rutas: una larga y tapada, y una corta por
grava. **Solución prevista:** traer galletas, dejar un rastro que termine detrás de los estantes, cargar al mapache mientras come y volver a la patrulla por tramos
entre miradas. **Alternativa:** agarrarlo a su lado mientras duerme y escapar del chillido. Credencial: sobre los estantes, a la que se llega con un cajón.

**2 · Viento a favor** (~40×32). Un foso ancho corta el patio; el mapache está en la isla de enfrente, unida solo por un tablón angosto que se quiebra
con Beto y no con el mapache. **Paso 1:** el ventilador está en el casillero de entrada; las galletas, tras una puerta que abre un molinete: hay que soplarlo.
**Paso 2:** recuperar el ventilador, ponerlo de modo que la corriente pase por la galleta hacia la isla; el mapache cruza siguiendo el olor. **Paso 3:** llevarlo a la
patrulla cruzando la ronda de Don Tejón, que camina entre tres puestos. Una reja que deja ver y una pared que corta el viento obligan a pensar dónde va
el ventilador (al menos dos posiciones válidas y una tentadora que no sirve). Credencial: en una cornisa a la que se llega por la ruta de cajones.

**3 · Paquete en tránsito** (~44×32). Interior de la bodega con dos cintas. Don Tejón está de guardia junto a un paso obligado y revisa lo que pasa.
**Ida:** ponerse la caja con patas y viajar quieto en la cinta. **Al otro lado:** el mapache, golosinas y un cajón abierto. **Vuelta:** no se puede llevar la caja puesta y al
mapache a la vez: hay que meter al mapache en el cajón abierto sobre la cinta, invertir la dirección desde la consola OmniGuard (cámara 2) y viajar detrás con
la caja. En el muelle de salida, sacarlo antes de que la cinta lo devuelva y llevarlo a la patrulla. Credencial: en una pasarela sobre las cintas, saltando desde un
cajón en movimiento.

## 13. Sonido

Ampliar `gen_sonidos.py`: música de la zona Bodega (pizzicatos, contrabajo caminante, clarinete sintético; 100–110 ppm, bucle de 60 s o más, melodía original)
con capas por canal que se silencian: calma, sospecha, persecución; y las del patio, la consola, victoria, atrapado. Efectos: pasos por material, salto, aterrizaje,
trepar, cajón, galleta, mordisco, chillido y risita de mapache, ronquido, gruñido de sorpresa, silbido de vuelo, golpe, resorte, ventilador (bucle), cinta (bucle), placa,
puerta, palanca, credencial, punto de control. Presupuesto del SPU: 480 KB en total. Comprobar por programa que nada satura y que los bucles cierran.

## 14. Pruebas exigidas

Variables a la vista (`g_*`) con posición y estado de Beto, Don Tejón, mapache, detección, punto de control, nivel, insignias, causa de derrota.
Los robots usan solo el mando y leen memoria.

1. Por nivel: guion que lo resuelve entero con la **solución prevista**; otro que consigue la credencial; otro que se deja atrapar y vuelve al punto de control.
2. En niveles 1 y 2, la alternativa o segunda posición válida; y que la posición tentadora no funciona.
3. Comprobador en Python (`herramientas/revisar_nivel.py`): alcance con las medidas reales de salto y trepa (inicio → aparatos → mapache → patrulla, y credencial).
4. Botones al azar, 2 minutos simulados por nivel con varias semillas: sin cuelgues, sin salir del mapa, sin quedar trabado en geometría, cámara nunca dentro de un
   sólido.
5. Tiempos por cuadro con `--estricto`; polígonos descartados = 0.
6. Tarjeta: nueva, llena, sin formato, ausente, inserción en caliente; guardar, reiniciar y leer.
7. Recorrido completo con `--bios completa`.
8. Capturas de cada zona, cada estado de Don Tejón y cada pantalla, miradas de verdad (no solo generadas).
