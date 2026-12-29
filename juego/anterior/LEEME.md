# OmniGuard: Turno de noche

Juego casero para PlayStation 1. Vigi conduce la consola de OmniGuard: cada alerta es una misión.
Pieza independiente: no forma parte del producto. Lugares, personas y empresas son ficticios.

## Cómo jugarlo

**En la PS1 con lector por tarjeta SD (ODE):** copie juntos, en una carpeta de la tarjeta, los dos archivos de `disco/`:

- `OmniGuard-Turno-de-noche.bin`
- `OmniGuard-Turno-de-noche.cue`

No les cambie el nombre: el `.cue` busca al `.bin` por su nombre. Es para consola americana (NTSC).

**En el PC:** abra el `.cue` con PCSX-Redux y su BIOS libre `openbios.bin`.

El disco no lleva datos de licencia de Sony. Con un lector ODE en consola americana normalmente no hacen falta.

## Controles

| | Intruso en bodega | Tarjeta no válida | Humo en sala eléctrica | Alerta en el perímetro |
|---|---|---|---|---|
| Cruceta o palanca | Moverse | – | Moverse, elegir respuesta | Doblar |
| Equis | Atrapar, portones | Autorizar | Actuar, responder | Acelerar |
| Cuadrado | Correr | Mantener: trabar la puerta | Agacharse | Frenar, retroceder |
| Círculo | – | Denegar | – | Freno de mano |
| Triángulo | Cámaras | – | – | Plano grande |
| L1 / R1 | Girar la vista | – | Girar la vista | – |

START pausa. En la consola, SELECT abre las opciones (sonido y borrar progreso).
Al resolver las cuatro alertas se habilita el Turno nocturno: L1 o R1 en la consola.

## Progreso

Se guarda en la tarjeta de memoria de la ranura 1 y ocupa un bloque. El juego no formatea tarjetas ni toca partidas de otros
juegos. Sin tarjeta, o con la tarjeta llena, se juega igual sin guardar.

## Para modificarlo

Herramientas en `C:\Users\fabia\tools\ps1\` (PSn00bSDK 0.24 y PCSX-Redux). Desde `herramientas/`:

- `python construir.py` compila y arma el disco; con `--datos` regenera texturas, letras, Vigi y sonidos.
- `python probar.py ../disco/OmniGuard-Turno-de-noche.cue ../pruebas/gana.lua <salida> --elf C:/Users/fabia/tools/ps1/obra/juego.elf --estricto --arg humo`
  juega una misión en el emulador, sin ventana ni sonido, y guarda capturas.

Dos cuidados con la consola real: durante las operaciones de tarjeta la interrupción de video debe ser mínima, y no debe usarse
`_card_clear` de la BIOS porque puede detener la consola (ver `src/guardado.c`).
