# OmniGuard: Operación Mapache

Juego casero para PlayStation 1, de sigilo e ingenio. Una banda de mapaches se metió en el parque industrial y Don Tejón los
cuida. Usted es Beto, el guardia de noche: distráigalo, engañe a los mapaches y llévelos a la patrulla. Vigi avisa por radio.

Pieza independiente: no forma parte del producto. Lugares, personas y empresas son ficticios.

## Cómo jugarlo

**En la PS1 con lector por tarjeta SD (ODE):** copie juntos, en una misma carpeta de la tarjeta, los dos archivos de `disco/`:

- `OmniGuard-Operacion-Mapache.bin`
- `OmniGuard-Operacion-Mapache.cue`

No les cambie el nombre: el `.cue` busca al `.bin` por su nombre. Es para consola americana (NTSC).

**En el PC:** abra el `.cue` con PCSX-Redux y su BIOS libre `openbios.bin`.

El disco no lleva datos de licencia de Sony. Con un lector ODE en consola americana normalmente no hacen falta.

## Controles

| Botón | Qué hace |
|---|---|
| Cruceta o palanca | Moverse |
| Equis | Saltar, trepar, aceptar |
| Cuadrado | Agarrar, soltar, empujar cajones, abrir casilleros |
| Círculo | Usar el aparato elegido |
| Círculo + cruceta | Elegir otro aparato |
| Triángulo | Consola: cámaras y plano del nivel |
| L1 (mantener) | Sigilo: sin ruido, y escondido dentro de un arbusto |
| R1 (mantener) | Correr: rápido, pero lo oyen |
| L2 y R2 | Girar la vista |
| Start | Pausa: volver al punto de control, reiniciar, controles, salir |
| Select | En el nivel, pide una pista a Vigi; en la consola, abre las opciones |

La luz de Don Tejón muestra hasta dónde ve. Si lo atrapa, usted vuelve al último punto de control.
En Opciones, la ayuda lo hace más lento y le acorta la vista.

## Los niveles

Son 15: el patio de práctica, cuatro zonas de tres niveles, el final y uno secreto.

| Zona | Niveles |
|---|---|
| Práctica | 0 Patio de práctica |
| Bodega | 1 El primero siempre es fácil · 2 Viento a favor · 3 Paquete en tránsito |
| Oficinas | 4 Puerta para dos · 5 Uno más de la banda · 6 Ascensor sin servicio |
| Planta | 7 Ni un ruido · 8 Todo sube · 9 Se fue la luz |
| Perímetro | 10 Pesca mayor · 11 Entrega urgente · 12 Carga aérea |
| Final | 13 Don Tejón |
| Secreto | 14 Turno al revés |

- Cada zona se abre al resolver dos niveles de la anterior. El final pide dos de cada zona.
- Cada nivel da tres insignias: resolverlo, que no lo vean y encontrar la credencial escondida.
- Con las 42 insignias de los niveles 0 a 13 aparece el nivel secreto.

**Atajo para probar:** en la consola, mantenga L2 y R2 y pulse Select. Abre todos los niveles hasta que apague la consola.

## Progreso

Se guarda al terminar cada nivel, en la tarjeta de memoria de la ranura 1, y ocupa un bloque. El juego no formatea tarjetas ni
toca partidas de otros juegos. Sin tarjeta, o con la tarjeta llena, se juega igual sin guardar.

## Para modificarlo

`CODIGO.md` explica el programa y `ESPECIFICACION-2.md` y `ESPECIFICACION-3.md`, el diseño. El primer juego, «Turno de noche»,
quedó en `anterior/`. Las herramientas están en `C:\Users\fabia\tools\ps1\` (PSn00bSDK 0.24 y PCSX-Redux).

- `python herramientas/construir.py` compila y arma el disco.
- `python herramientas/probar.py disco/OmniGuard-Operacion-Mapache.cue pruebas/nivel1.lua <salida> --elf C:/Users/fabia/tools/ps1/obra/juego.elf --estricto`
  juega un nivel en el emulador, sin ventana ni sonido, y guarda capturas.
- `python pruebas/campana.py <salida> C:/Users/fabia/tools/ps1/obra/juego.elf "0 1 2 3"` juega varios niveles seguidos, sin
  atajos y guardando. Si se repite con la misma carpeta, sigue la misma partida.
- `python pruebas/tarjeta.py <salida> C:/Users/fabia/tools/ps1/obra/juego.elf` prueba la tarjeta de memoria.
- Portada: está en `portada/`. Se rehace con `python portada/exportar.py`, `bash portada/dibujar.sh <salida.png>` y
  `python portada/tamanos.py <salida.png>`. El `.bmp` de 80×84 es para lectores que muestran carátulas de ese tamaño. Los detalles de época (franja, sello, clasificación, íconos) están en `portada/detalles.js`; las insignias son propias y la franja dice «PlayStation» en letra común, a pedido del usuario (solo uso personal).
