#include <psxapi.h>
#include <psxetc.h>
#include <psxgpu.h>
#include "video.h"
#include "guardado.h"

#define ARCHIVO "bu00:BASLUS-OMNIMAPA"
#define MARCA 0x504d474f          // "OGMP"
#define VERSION 1
#define LARGO 512                 // cabecera (128) + ícono (128) + datos (256)

_Static_assert(sizeof(Progreso) <= LARGO - 256, "el progreso no cabe en el archivo");

Progreso progreso;
int g_tarjeta = TARJETA_NO;

static int ev[4];
static uint8_t prueba[128] __attribute__((aligned(4)));
static uint32_t bloque[LARGO / 4];

void guardado_iniciar(void (*arrancar_mando)(void))
{
    static const uint16_t tipo[4] = { 0x0004, 0x8000, 0x0100, 0x2000 };   // listo, error, sin respuesta, nueva
    int i;
    EnterCriticalSection();
    for (i = 0; i < 4; i++) {
        ev[i] = OpenEvent(0xf4000001, tipo[i], 0x2000, 0);
    }
    ExitCriticalSection();
    // Orden comprobado: InitPAD, InitCARD, StartPAD, StartCARD. Con otro, la tarjeta no responde.
    InitCARD(1);
    arrancar_mando();
    StartCARD();
    ChangeClearPAD(0);
    _bu_init();
    for (i = 0; i < 4; i++) { EnableEvent(ev[i]); }
    guardado_vacio();
}

static void limpiar(const int *e)
{
    int i;
    for (i = 0; i < 4; i++) TestEvent(e[i]);
}

static int esperar(const int *e)
{
    uint32_t t0 = video_vsyncs();
    int i;
    while (video_vsyncs() - t0 < 90) {
        for (i = 0; i < 4; i++)
            if (TestEvent(e[i])) return i;
    }
    return 2;
}

static void pausa(int cuadros)
{
    uint32_t t0 = video_vsyncs();
    while (video_vsyncs() - t0 < (uint32_t)cuadros) { }
}

// Una consulta completa. La tarjeta avisa «nueva» tras encender o insertarla, y lo repite hasta que se le quita
// esa marca escribiendo el sector de prueba 63, reservado para esto: no toca archivos ni el directorio.
static int consultar(void)
{
    int r;
    pausa(4);
    limpiar(ev);
    if (!_card_info(0)) return TARJETA_ERROR;
    r = esperar(ev);
    if (r == 1 || r == 2) return TARJETA_NO;
    if (r == 3) {
        // no se usa _card_clear: con algunas BIOS deja la consola detenida
        uint32_t t0 = video_vsyncs();
        _new_card();
        if (_card_write(0, 63, prueba)) {
            while (_card_status(0) != 1 && video_vsyncs() - t0 < 60) { }
        }
        pausa(2);
        _new_card();
    }
    limpiar(ev);
    if (!_card_load(0)) return TARJETA_ERROR;
    r = esperar(ev);
    if (r == 0) return TARJETA_OK;
    if (r == 3) return TARJETA_SIN_FORMATO;
    return r == 2 ? TARJETA_NO : TARJETA_ERROR;
}

static int estado(void)
{
    int r = TARJETA_NO, intento;
    for (intento = 0; intento < 4; intento++) {
        r = consultar();
        if (r == TARJETA_OK) break;
        if (r == TARJETA_NO && intento >= 2) break;
    }
    return r;
}

static uint32_t suma(const Progreso *p)
{
    const uint8_t *b = (const uint8_t *)p;
    uint32_t s = 0x811c9dc5u;
    unsigned i;
    for (i = 0; i < offsetof(Progreso, suma); i++) s = (s ^ b[i]) * 16777619u;
    return s;
}

void guardado_vacio(void)
{
    uint8_t *b = (uint8_t *)&progreso;
    unsigned i;
    for (i = 0; i < sizeof(progreso); i++) b[i] = 0;
    progreso.marca = MARCA;
    progreso.version = VERSION;
}

static int cargar(void);
static int guardar(void);

// Mientras se habla con la tarjeta, la interrupción de cuadro tiene que ser mínima: si dura, el aviso del
// puerto de la tarjeta llega dentro de ella, se pierde y la tarjeta parece no estar.
int guardado_cargar(void)
{
    int r;
    video_esperar_listo();
    video_vsync_suspender(1);
    r = cargar();
    video_vsync_suspender(0);
    return g_tarjeta = r;
}

int guardado_guardar(void)
{
    int r;
    video_esperar_listo();
    video_vsync_suspender(1);
    r = guardar();
    video_vsync_suspender(0);
    return g_tarjeta = r;
}

static int cargar(void)
{
    int fd, leido, r;
    Progreso *p;
    r = estado();
    if (r != TARJETA_OK) return r;
    fd = open(ARCHIVO, 0x0001);
    if (fd < 0) return TARJETA_OK;       // primera vez
    leido = read(fd, bloque, LARGO);
    close(fd);
    p = (Progreso *)((uint8_t *)bloque + 256);
    if (leido == LARGO && p->marca == MARCA && p->version == VERSION && p->suma == suma(p) && p->sonido < 3
        && p->invertir < 2 && p->ayuda < 2)
        progreso = *p;
    return TARJETA_OK;
}

static void armar_bloque(void)
{
    // Título en Shift-JIS de ancho completo, como lo muestra el gestor de tarjetas de la consola.
    static const char titulo[] = "OmniGuard Mapache";
    static const uint16_t paleta[16] = { 0x0000, 0x1400, 0x7d67, 0x7fff, 0x6a8c, 0x2c80, 0x0421, 0x7ac6,
                                         0, 0, 0, 0, 0, 0, 0, 0 };
    static const char *const icono[16] = {
        "................", "..222222222222..", ".27777777777772.", ".22222333322222.", ".22223333332222.",
        ".22233311333222.", ".22233111133222.", ".22233111133222.", ".22233311333222.", "..222333333222..",
        "..222233332222..", "...2222222222...", "....22222222....", ".....222222.....", "......2222......",
        ".......22.......",
    };
    uint8_t *b = (uint8_t *)bloque;
    Progreso *p;
    int i, x, y, j = 4;
    for (i = 0; i < LARGO / 4; i++) bloque[i] = 0;
    b[0] = 'S'; b[1] = 'C'; b[2] = 0x11; b[3] = 1;
    for (i = 0; titulo[i] && j < 4 + 62; i++) {
        int c = titulo[i], s;
        if (c >= 'A' && c <= 'Z') s = 0x8260 + c - 'A';
        else if (c >= 'a' && c <= 'z') s = 0x8281 + c - 'a';
        else s = 0x8140;
        b[j++] = (uint8_t)(s >> 8);
        b[j++] = (uint8_t)s;
    }
    for (i = 0; i < 16; i++) {
        b[0x60 + i * 2] = (uint8_t)paleta[i];
        b[0x61 + i * 2] = (uint8_t)(paleta[i] >> 8);
    }
    for (y = 0; y < 16; y++)
        for (x = 0; x < 16; x++) {
            int c = icono[y][x] == '.' ? 0 : icono[y][x] - '0';
            b[0x80 + y * 8 + x / 2] |= (uint8_t)(c << ((x & 1) * 4));
        }
    p = (Progreso *)(b + 256);
    *p = progreso;
    p->suma = suma(p);
}

static int guardar(void)
{
    int fd, n, r;
    r = estado();
    if (r != TARJETA_OK) return r;
    armar_bloque();
    fd = open(ARCHIVO, 0x0002);
    if (fd < 0) {
        fd = open(ARCHIVO, 0x0200 | (1 << 16));      // crea un bloque; falla si la tarjeta está llena
        if (fd < 0) return TARJETA_LLENA;
        close(fd);
        fd = open(ARCHIVO, 0x0002);
        if (fd < 0) return TARJETA_ERROR;
    }
    n = write(fd, bloque, LARGO);
    close(fd);
    return (n == LARGO) ? TARJETA_OK : TARJETA_ERROR;
}
