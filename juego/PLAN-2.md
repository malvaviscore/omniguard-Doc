# OmniGuard: Operación Mapache — plan del rediseño para PS1

Estado: **aprobado el 2026-12-26; los 15 niveles están construidos (2026-12-27) y probados en emulador de principio a fin; falta la prueba del usuario en su consola**. El usuario pidió además el juego completo de una vez, sin esperar su prueba
entre etapas. Reemplaza las cuatro misiones de «Turno de noche» (`PLAN.md`).
Motivo: el usuario encontró el juego muy simple y pidió el estilo de *Sheep Raider*, con más niveles y mejor jugabilidad.

De *Sheep Raider* se toma el género: caricatura, sigilo y rompecabezas con aparatos. No se copian personajes, niveles, música,
textos ni aparatos con su aspecto. Tampoco se usan nombres, planos o cámaras reales.

## Idea

Una banda de mapaches se metió en el Parque Industrial Ejemplo. Son pequeños, tercos y solo piensan en comer. Los cuida
**Don Tejón**, enorme, medio dormido y con muy buen oído. Usted es **Beto**, el guardia de turno. Vigi asigna cada alerta desde
la consola de OmniGuard y envía los aparatos.

**En cada nivel:** encontrar al mapache, ingeniárselas para atraerlo o cargarlo y llevarlo hasta la patrulla sin que Don Tejón
lo impida. Sigue siendo «atrapar al intruso», pero ahora hay que pensar cómo.

## Por qué se sentía simple y qué cambia

| Hoy | Rediseño |
|---|---|
| Cuatro misiones, cada una con una sola idea | 15 niveles; cada uno suma una idea y la combina con las anteriores |
| Piso plano; solo caminar y correr | Alturas, rampas, saltos, trepar, empujar, cargar y lanzar |
| El rival huye o espera | Don Tejón ve, oye, sospecha, investiga y persigue; los mapaches tienen hambre, miedo y curiosidad |
| Una forma de resolver | Aparatos que se combinan; varios niveles admiten más de una solución |
| El reloj es la dificultad | Sin reloj ni vidas: la dificultad es entender el nivel. Al fallar se vuelve al último punto de control |
| Escenas oscuras y realistas | Caricatura: colores planos y vivos, contorno negro, gestos exagerados |

## Mecánicas

**Beto:** caminar, ir en sigilo, correr, saltar, colgarse de bordes, empujar cajas, cargar, lanzar y esconderse en arbustos o
detrás de objetos. Con un mapache en brazos no corre y salta menos.

**Don Tejón**
- **Vista:** su cono se dibuja en el suelo. Mira siguiendo un patrón que se puede aprender, y las paredes y objetos lo tapan.
- **Oído:** el sigilo no se oye, caminar se oye cerca y correr se oye lejos. La grava, las láminas y el agua suenan más.
- **Estados:** dormido, vigilando, sospecha (va a mirar), persecución y regreso a su puesto.
- **Al descubrirlo** hay un instante para esconderse. Si lo alcanza, un remate de caricatura lo lanza al último punto de control
  y el mapache vuelve a su sitio.

**Mapaches:** siguen la comida, huyen del ruido, se distraen con lo que brilla y a veces se ponen a dormir. Pesan, por lo que
también sirven para placas y balanzas.

**Consola OmniGuard en el nivel (Triángulo):** detiene la acción y muestra las cámaras y el plano. Sirve para estudiar el patrón
de Don Tejón y, en algunos niveles, para accionar portones, luces o cintas a distancia.

**Indicador:** Vigi en una esquina; su antena pasa de verde (nadie lo nota) a ámbar (sospecha) y rojo (lo vieron).

### Aparatos

| Aparato | Uso | Se combina con |
|---|---|---|
| Galletas | Atraen al mapache en línea recta | Ventilador, placas |
| Ventilador | Lleva el olor lejos y empuja lo liviano | Galletas, globos, sombrilla |
| Despertador | Suena a los pocos segundos y mueve a Don Tejón | Cinta transportadora, lanzamiento |
| Disfraz de mapache | Don Tejón no lo reconoce si camina despacio | Llevar a otro mapache |
| Caja con patas | Cobertura móvil: quieto es solo una caja | Cintas transportadoras |
| Resorte | Salto alto; también lanza cajas y mapaches | Sombrilla |
| Sombrilla | Planear y subir con el vapor | Resorte, vapor, ventilador |
| Globos | Hacen flotar una carga | Ventilador |
| Imán | Atrae o arrastra objetos de metal | Grúa, puentes |
| Patines cohete | Cruzar muy rápido y con mucho ruido | Rampas |

Se encuentran en los casilleros del nivel o los entrega Vigi. Se lleva un máximo de tres a la vez.

## Niveles

Se eligen en la consola de OmniGuard, agrupados por módulo. Cada módulo es una zona con su propio color, música y objetos.
Al resolver dos de tres niveles de una zona se abre la siguiente, para que nadie quede trabado.

| N.º | Zona | Nivel | Idea nueva |
|---|---|---|---|
| 0 | — | Patio de práctica | Moverse, esconderse, cargar; Vigi enseña |
| 1 | Video · Bodega | El primero siempre es fácil | Vista, oído y galletas |
| 2 | Video · Bodega | Viento a favor | Ventilador y olor: el mapache está al otro lado de un foso |
| 3 | Video · Bodega | Paquete en tránsito | Cintas transportadoras y caja con patas |
| 4 | Acceso · Oficinas | Puerta para dos | Placas de peso, cajas y dos mapaches |
| 5 | Acceso · Oficinas | Uno más de la banda | Disfraz: cruzar la fiesta de los mapaches |
| 6 | Acceso · Oficinas | Ascensor sin servicio | Contrapesos y pisos a distinta altura |
| 7 | Alarmas · Planta | Ni un ruido | Suelos que suenan y despertador |
| 8 | Alarmas · Planta | Todo sube | Resorte, sombrilla y chorros de vapor |
| 9 | Alarmas · Planta | Se fue la luz | Apagar circuitos: a oscuras nadie ve y se avanza mirando las cámaras |
| 10 | Mapas · Perímetro | Pesca mayor | Imán, grúa y balsa |
| 11 | Mapas · Perímetro | Entrega urgente | Vehículo de ronda y patines cohete, con persecución |
| 12 | Mapas · Perímetro | Carga aérea | Globos y viento cambiante |
| 13 | Final | Don Tejón | Capturarlo a él en tres pasos con todo lo aprendido |
| 14 | Secreto | Turno al revés | Se juega como mapache; se abre con todas las insignias |

**Insignias por nivel:** resolverlo, resolverlo sin que lo vean y encontrar la credencial perdida.

**Ayuda:** Select pide una pista a Vigi. Hay tres por nivel, de la más vaga a la más directa, y no quitan insignias.

## Controles

| Botón | Acción |
|---|---|
| Cruceta o palanca izquierda | Mover |
| Equis | Saltar / aceptar |
| Cuadrado | Agarrar, soltar, empujar, accionar |
| Círculo | Usar el aparato / volver |
| Triángulo | Consola OmniGuard: cámaras y plano |
| L1 (mantener) | Sigilo |
| R1 (mantener) | Correr |
| L2 y R2 | Girar la vista |
| Cruceta con Círculo mantenido | Elegir aparato |
| Select | Pista |
| Start | Pausa |

Todo se puede jugar con el mando digital.

## Aspecto y sonido

- **Escenarios** de día y al atardecer, con colores lisos y degradados. Las texturas quedan para carteles, puertas y caras. Los
  colores lisos no se deforman de cerca y cuestan menos a la consola que los de hoy.
- **Contorno negro** en Beto, los mapaches, Don Tejón y los objetos que se usan: así se distingue lo que importa.
- **Personajes** nuevos: cabeza y manos grandes, caras con varias expresiones, estirar y aplastar al saltar y caer.
- **Escenas cortas** con el propio motor al empezar y terminar cada nivel, que se pueden saltar.
- **Consola de OmniGuard y menús** conservan la marca: fondo `#050505` y azul `#3d6bff`.
- **Música** nueva por zona, con capas: tranquila, sospecha y persecución. Efectos de caricatura propios. Sin voces grabadas; los
  personajes hablan con sonidos y texto.

## Técnica

**Se conserva:** compilación y disco, pantalla, letras, mando, sonido, tarjeta de memoria, consola, Vigi y las herramientas de
prueba.

**Se rehace**
- **Mundo con alturas** (`nivel.c`): celdas con altura, rampas, bordes, agua y pisos especiales. La malla de cada nivel la prepara
  una herramienta en el PC, que une caras iguales y descarta las ocultas; la consola solo dibuja los sectores visibles.
- **Movimiento** (`beto.c`): gravedad, salto con margen de tolerancia, bordes, empujar y cargar.
- **Cámara** (`camara.c`): sigue por detrás, evita paredes y se puede girar siempre.
- **Rivales** (`tejon.c`, `mapache.c`), **aparatos** (`aparatos.c`) y **mecanismos** (`mecanismos.c`: placas, puertas, cintas,
  balanzas, vapor, viento).
- **Niveles como datos** (`niveles/*.txt`): plano, alturas, objetos, patrones y pistas. Agregar un nivel no exige tocar el motor.
- **Partida guardada** nueva, con otro nombre. La de «Turno de noche» no se toca ni se convierte.

Todo sigue dentro del ejecutable, sin leer el disco después de arrancar. El juego actual usa 727 KB de 2.048 KB.

**Disco nuevo:** `disco/OmniGuard-Operacion-Mapache.bin` y `.cue`. El disco actual se conserva junto con una copia de su código
en `anterior/`.

## Orden de construcción

Se entrega el juego completo, con los 15 niveles. Se construye por partes y cada una se revisa antes de seguir:

1. Motor nuevo, Beto, cámara y personajes.
2. Don Tejón, mapaches, Patio de práctica y nivel 1.
3. Zonas Bodega, Oficinas, Planta y Perímetro, con sus aparatos.
4. Nivel final y nivel secreto.
5. Menús, música, escenas, guardado, equilibrio y disco definitivo.

El detalle técnico está en `ESPECIFICACION-2.md` (motor y niveles 0 a 3) y `ESPECIFICACION-3.md` (niveles 4 a 14).

## Pruebas

- Un guion por nivel que lo resuelve de principio a fin usando solo el mando, y otro que se deja atrapar y vuelve al punto de
  control.
- Una comprobación automática por nivel: el mapache, los aparatos y la credencial se pueden alcanzar, y no quedan situaciones sin
  salida. Si algo cae donde no se recupera, vuelve a su sitio.
- Botones al azar en cada nivel, buscando bloqueos o salidas del mapa.
- 30 cuadros por segundo con margen: como meta, menos del 80 % del tiempo de cada cuadro en el modo estricto del emulador.
- Tarjeta de memoria: nueva, llena, sin formato, ausente y con partidas de otros juegos.
- Revisión de capturas de todos los niveles.

## Riesgos

- **Rendimiento:** las alturas y los contornos dibujan más. Se compensa con colores lisos, mallas preparadas y niveles por
  sectores. Si no alcanza, el contorno queda solo en los personajes.
- **Diversión y dificultad:** los guiones prueban que un nivel se puede resolver, no que entretenga. Eso se ajusta
  después con lo que cuente el usuario: las medidas de movimiento y de los rivales están en tablas únicas.
- **Consola real:** el emulador no garantiza el resultado en el lector ni el sonido.
