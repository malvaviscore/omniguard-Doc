# OmniGuard: Turno de noche — plan del juego para PS1

Estado: **construido**; falta probarlo en la consola real. Aprobado por el usuario el 2026-12-26, con un cambio posterior: no va en el navegador, sino en una PlayStation 1 real.
Entrega: imagen de disco `.bin` + `.cue`. Consola del usuario: América (NTSC) con lector por tarjeta SD (ODE).
Pieza independiente: no forma parte del producto ni se publica.

Todo es original y ficticio: sitio «Parque Industrial Ejemplo», personas y empresas inventadas. Sin logotipos, sonidos ni datos de
licencia de Sony.

## Recorrido

Título → consola de OmniGuard → alerta → instrucciones de Vigi → misión → resultado → consola.

- **Consola:** barra superior, lista de alertas con prioridad, recuadro con la cámara de la alerta en 3D y Vigi en 3D, que presenta
  cada alerta y comenta el resultado. Su antena va en ámbar con alertas pendientes y en verde al cerrarlas.
- Las cuatro alertas están disponibles desde el inicio. Cada una guarda calificación (S, A, B, C) y mejor puntaje.
- Al resolver las cuatro se habilita el **Turno nocturno**: las mismas alertas, más difíciles.

## Misiones

| Módulo | Alerta | Qué se hace | Victoria | Derrota |
|---|---|---|---|---|
| Video | Intruso en bodega | Buscar al intruso con el guardia en tercera persona y con las cámaras; cerrar portones a distancia para cortarle el paso | Atraparlo | Se acaba el tiempo o escapa |
| Control de acceso | Tarjeta no válida | Torniquete en hora punta: comparar cada tarjeta con la ficha (estado, vigencia, zona, empresa) y autorizar o denegar; bloquear la puerta si alguien la fuerza | Terminar la fila | Tres errores |
| Alarmas | Humo en sala eléctrica | Seguir un protocolo con decisiones: comprobar, cortar energía, abrir salidas, evacuar. El camino correcto depende de lo que se observa | Cerrar la incidencia | El humo llena el edificio |
| Mapas | Alerta en el perímetro | Conducir el vehículo de ronda hasta los puntos que aparecen en el plano, esquivando obstáculos | Atender todos los puntos | Se acaba el tiempo o el vehículo queda inutilizado |

El intercomunicador queda para una segunda etapa.

## Controles

| Acción | Mando |
|---|---|
| Mover o conducir | Cruceta o palanca izquierda |
| Acción / aceptar | Equis |
| Correr / acelerar a fondo | Cuadrado |
| Cancelar / volver | Círculo |
| Cámaras (intruso) / plano (mapas) | Triángulo |
| Girar la vista | L1 y R1 |
| Pausa | Start |

Funciona con el mando digital original y con el que tiene palancas.

## Técnica

- C con PSn00bSDK 0.24 (GCC para MIPS), sin CMake: `herramientas/construir.py` compila, enlaza y arma el disco.
- 320×240, 30 cuadros por segundo estables, tabla de ordenamiento, GTE, tramado de la GPU. Solo enteros y punto fijo.
- **Todo va dentro del ejecutable** (texturas, letras, sonidos): el juego no lee el disco después de arrancar, así no depende del
  comportamiento de cada lector.
- Mundo de celdas de 2 m con mapas escritos como texto, compartido por las misiones; luz precalculada por vértice, niebla,
  subdivisión de los polígonos cercanos a la cámara y descarte por distancia.
- Vigi: malla de pocos polígonos generada por un programa con las medidas del modelo 3D existente (`sitio/publico/js/vigi.js`).
- Letras: Rajdhani convertida a textura de 4 bits con tildes, eñe y signos de apertura.
- Sonido: muestras sintetizadas por programa, pasadas a ADPCM; música propia con un secuenciador sobre el SPU.
- Progreso en tarjeta de memoria. **Nunca se formatea ni se borra nada**: solo se crea o actualiza el archivo propio del juego. Sin
  tarjeta, con la tarjeta llena o sin formato, se juega igual sin guardar.

## Archivos (`omnicontrol/juego/`)

- `src/`: código en C. `src/generado/`: datos creados por las herramientas.
- `herramientas/`: `construir.py`, `probar.py` (juega el disco en el emulador, sin ventana) y los generadores de datos.
- `pruebas/`: guiones que juegan cada misión.
- `disco/`: `OmniGuard-Turno-de-noche.bin` y `.cue`.
- `LEEME.md`.

Herramientas externas, fuera de OneDrive: `C:\Users\fabia\tools\ps1\` (PSn00bSDK y PCSX-Redux con su BIOS libre).

## Pruebas

- Cada misión ganada y perdida jugando con entradas de mando, regreso a la consola y progreso conservado al reiniciar.
- Modo estricto del emulador y arranque completo desde el disco. NTSC; PAL solo se comprueba que no falle.
- Tiempo por cuadro y memoria medidos dentro del juego.
- La consola real solo puede probarla el usuario: hasta entonces no se da por comprobada.
