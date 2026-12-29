#include <psxapi.h>
#include "mando.h"

static uint8_t crudo[2][34];
static uint16_t anterior, tragados;
static volatile uint16_t vistos;      // apretados en algún VSync desde la última lectura
static int espera, sin_datos = 100;
Mando mando;

void mando_iniciar(void)
{
    int i;
    for (i = 0; i < 34; i++) crudo[0][i] = crudo[1][i] = 0xff;
    InitPAD(crudo[0], 34, crudo[1], 34);
}

void mando_arrancar(void)
{
    StartPAD();
    ChangeClearPAD(0);
}

// En cada VSync: una pulsación corta durante un cuadro largo (la carga de una vista) no se pierde.
void mando_vsync(void)
{
    const volatile PADTYPE *p = (const volatile PADTYPE *)crudo[0];
    int tipo = p->type;
    if (p->stat == 0 && (tipo == PAD_ID_DIGITAL || tipo == PAD_ID_ANALOG || tipo == PAD_ID_ANALOG_STICK))
        vistos |= (uint16_t)~p->btn;
}

static int eje(int v)
{
    v -= 128;
    if (v > -32 && v < 32) return 0;
    v = (v > 0 ? v - 32 : v + 32) * 127 / 95;
    return ACOTAR(v, -127, 127);
}

void mando_leer(void)
{
    const volatile PADTYPE *p = (const volatile PADTYPE *)crudo[0];
    uint16_t ahora = 0, dirs, cortos;
    int tipo = p->type, ax = 0, ay = 0;
    int bien = p->stat == 0 && (tipo == PAD_ID_DIGITAL || tipo == PAD_ID_ANALOG || tipo == PAD_ID_ANALOG_STICK);

    if (bien) {
        ahora = (uint16_t)~p->btn;
        if (tipo != PAD_ID_DIGITAL) { ax = eje(p->ls_x); ay = eje(p->ls_y); }
        sin_datos = 0;
    } else if (sin_datos < 1000) sin_datos++;
    mando.conectado = sin_datos < 20;       // unos dos tercios de segundo antes de darlo por desconectado

    EnterCriticalSection();
    cortos = vistos;
    vistos = 0;
    ExitCriticalSection();
    if (bien) ahora |= cortos;

    // la palanca también mueve los menús
    if (ax < -64) ahora |= PAD_LEFT;
    if (ax > 64) ahora |= PAD_RIGHT;
    if (ay < -64) ahora |= PAD_UP;
    if (ay > 64) ahora |= PAD_DOWN;

    tragados &= ahora;
    ahora &= (uint16_t)~tragados;
    mando.nuevo = ahora & (uint16_t)~anterior;
    mando.puesto = ahora;
    anterior = ahora;

    mando.repetido = mando.nuevo;
    dirs = ahora & (PAD_UP | PAD_DOWN | PAD_LEFT | PAD_RIGHT);
    if (!dirs || mando.nuevo) espera = 0;
    else if (++espera >= 12) { mando.repetido |= dirs; espera = 8; }

    if (!ax && !ay) {
        if (ahora & PAD_LEFT) ax = -127;
        if (ahora & PAD_RIGHT) ax = 127;
        if (ahora & PAD_UP) ay = -127;
        if (ahora & PAD_DOWN) ay = 127;
    }
    mando.ejex = ax;
    mando.ejey = ay;
}

void mando_tragar(void)
{
    tragados = 0xffff;
    mando.nuevo = mando.repetido = 0;
}
