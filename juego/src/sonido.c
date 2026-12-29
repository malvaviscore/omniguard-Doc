// Voces: 0..11 música, 12..13 eco de la melodía, 14..19 efectos, 20..23 bucles.
// La música va en capas: cada nota lleva la máscara de las tensiones en que suena. Al cambiar la tensión las capas
// entran y salen en dos pasos de música, sin mover el compás; en persecución el tema puede acelerarse.
#include <psxspu.h>
#include <psxapi.h>
#include <hwregs_c.h>
#include "comun.h"
#include "video.h"
#include "sonido.h"
#include "nivel.h"

#define BASE_SPU 0x1010
#define V_MUSICA 12         // voces de música
#define V_ECO 12
#define ECOS_VOCES 2
#define V_EFECTOS 14
#define EFECTOS_VOCES 6
#define V_BUCLES 20
#define VOCES 24
#define DIVISOR_MUSICA 150  // el mismo que usa gen_sonidos.py al mezclar
#define ADSR1_DIRECTO 0x000f
#define ADSR2_DIRECTO 0x1fc8

typedef struct { uint16_t addr, paso, adsr1, adsr2; int16_t vl, vr; } Pedido;
typedef struct { uint16_t paso; uint8_t voz, instrumento, nota, volumen; } Eco;

static volatile Pedido pedidos[VOCES];
static volatile uint32_t por_encender, por_apagar;
static volatile int modo;
static int sig_efecto;
int g_musica = -1, g_tension;
static volatile int tension, pausa;

static volatile int tema_pedido = -2;
static int tema = -1, paso_actual, indice;
static int fraccion;                  // en cuadros * 256
static int quedan[V_ECO + ECOS_VOCES];  // pasos que le quedan a cada voz de música y de eco
static uint8_t capa_voz[V_MUSICA];      // máscara de la nota que suena en cada voz
static int ganancia[8];                 // volumen de cada máscara, 0..256
static int tension_puesta, sig_eco;
static Eco ecos[8];
static volatile struct { int id, vol, pan, tono, cambio; } bucles[BUCLES_TOTAL];

void sonido_tick(void);

// El programa principal y la interrupción comparten las máscaras de voces y los pedidos de los bucles: el
// programa los cambia con las interrupciones cortadas un instante. La interrupción nunca pasa por aquí.
#define CORTAR  int estaba = EnterCriticalSection()
#define SEGUIR  if (estaba) ExitCriticalSection()

_Static_assert(SONIDO_BYTES % 64 == 0, "el SPU se carga por bloques de 64 bytes");

void sonido_iniciar(void)
{
    int i;
    SpuInit();
    SpuSetTransferMode(SPU_TRANSFER_BY_DMA);
    SpuSetTransferStartAddr(BASE_SPU);
    SpuWrite(sonido_datos, SONIDO_BYTES);
    SpuIsTransferCompleted(SPU_TRANSFER_WAIT);
    for (i = 0; i < 24; i++) {
        SPU_CH_VOL_L(i) = 0; SPU_CH_VOL_R(i) = 0;
    }
    SPU_MASTER_VOL_L = 0x3fff;
    SPU_MASTER_VOL_R = 0x3fff;
    for (i = 0; i < BUCLES_TOTAL; i++) bucles[i].id = -1;
    video_al_vsync(sonido_tick);
}

static uint16_t direccion(int id) { return (uint16_t)getSPUAddr(BASE_SPU + muestras[id].desplazamiento); }

static void pedir(int voz, uint16_t addr, int paso, int adsr1, int adsr2, int vl, int vr)
{
    volatile Pedido *p = &pedidos[voz];
    p->addr = addr;
    p->paso = (uint16_t)ACOTAR(paso, 1, 0x3fff);
    p->adsr1 = (uint16_t)adsr1;
    p->adsr2 = (uint16_t)adsr2;
    p->vl = (int16_t)vl;
    p->vr = (int16_t)vr;
    por_encender |= 1u << voz;
}

static void volumenes(int volumen, int paneo, int *l, int *r)
{
    int v = ACOTAR(volumen, 0, 127) * 0x3fff / 127;
    *l = paneo > 0 ? v * (127 - paneo) / 127 : v;
    *r = paneo < 0 ? v * (127 + paneo) / 127 : v;
}

void sonido_efecto(int id, int volumen, int paneo)
{
    int l, r, v;
    if (modo == SON_NADA || volumen <= 0) return;
    v = V_EFECTOS + sig_efecto;
    sig_efecto = (sig_efecto + 1) % EFECTOS_VOCES;
    volumenes(volumen, ACOTAR(paneo, -127, 127), &l, &r);
    {
        CORTAR;
        pedir(v, direccion(id), muestras[id].paso_spu, ADSR1_DIRECTO, ADSR2_DIRECTO, l, r);
        SEGUIR;
    }
}

void sonido_bucle(int canal, int id, int volumen, int paneo, int tono)
{
    if (modo == SON_NADA) volumen = 0;
    CORTAR;
    bucles[canal].vol = volumen;
    bucles[canal].pan = ACOTAR(paneo, -127, 127);
    bucles[canal].tono = tono;
    bucles[canal].cambio = 1;
    if (volumen <= 0) bucles[canal].id = -1;
    else if (bucles[canal].id != id) { bucles[canal].id = id; bucles[canal].cambio = 2; }
    SEGUIR;
}

void sonido_callar(void)
{
    int i;
    for (i = 0; i < BUCLES_TOTAL; i++) sonido_bucle(i, -1, 0, 0, 100);
}

void sonido_musica(int t)
{
    g_musica = t;
    tema_pedido = (modo == SON_TODO) ? t : -1;
}

void sonido_modo(int m)
{
    modo = m;
    tema_pedido = (m == SON_TODO) ? g_musica : -1;
    if (m == SON_NADA) {
        sonido_callar();
        {
            CORTAR;
            por_apagar |= 0xffffff;
            SEGUIR;
        }
    }
}

void sonido_tension(int nivel)
{
    g_tension = tension = ACOTAR(nivel, TENSION_CALMA, TENSION_CAZA);
}

void sonido_pausa(int si)
{
    CORTAR;
    pausa = si;
    if (si) por_apagar |= (1u << V_EFECTOS) - 1;
    SEGUIR;
}

int sonido_de_paso(int material)
{
    switch (material) {
    case MAT_PASTO: return SFX_PASO_PASTO;
    case MAT_GRAVA: return SFX_PASO_GRAVA;
    case MAT_LAMINA: return SFX_PASO_LAMINA;
    case MAT_MADERA: return SFX_PASO_MADERA;
    }
    return SFX_PASO;
}

static void tocar_nota(int voz, int ins, int nota, int volumen)
{
    const Instrumento *i = &instrumentos[ins];
    int paso = (int)((uint32_t)paso_nota[nota] * (i->paso_por_hz >> 4) >> 16);
    int v = volumen * 0x3fff / DIVISOR_MUSICA;
    pedir(voz, direccion(INS_PRIMERO + ins), paso, i->adsr1, i->adsr2, v, v);
}

// Una voz libre; si no hay, la que esté más cerca de terminar.
static int voz_libre(void)
{
    int i, mejor = 0;
    for (i = 0; i < V_MUSICA; i++) {
        if (!quedan[i]) return i;
        if (quedan[i] < quedan[mejor]) mejor = i;
    }
    return mejor;
}

static void capas(int de_golpe)
{
    int m, i, t = tension;
    for (m = 0; m < 8; m++) {
        int obj = (m >> t & 1) ? 256 : 0;
        ganancia[m] = de_golpe ? obj : ganancia[m] + ACOTAR(obj - ganancia[m], -64, 64);
    }
    if (t == tension_puesta) return;
    tension_puesta = t;
    for (i = 0; i < V_MUSICA; i++)          // lo que ya no va se suelta (colchones y notas largas)
        if (quedan[i] && !(capa_voz[i] >> t & 1)) { por_apagar |= 1u << i; quedan[i] = 0; }
}

static void paso_de_musica(void)
{
    const Tema *t = &temas[tema];
    int i;
    for (i = 0; i < V_ECO + ECOS_VOCES; i++)
        if (quedan[i] > 0 && --quedan[i] == 0) por_apagar |= 1u << i;
    for (i = 0; i < 4; i++)
        if (ecos[i].paso && --ecos[i].paso == 0) {
            tocar_nota(ecos[i].voz, ecos[i].instrumento, ecos[i].nota, ecos[i].volumen);
            quedan[ecos[i].voz] = 3;
        }
    if (paso_actual >= t->pasos) {
        if (!t->bucle) { tema = -1; return; }
        paso_actual = 0;
        indice = 0;
    }
    capas(0);
    while (indice < t->cantidad && t->notas[indice].paso <= paso_actual) {
        const Nota *n = &t->notas[indice++];
        int ins = n->timbre & 31, capa = n->timbre >> 5, vol = n->volumen * ganancia[capa] >> 8, v;
        if (vol <= 0) continue;
        v = voz_libre();
        tocar_nota(v, ins, n->nota, vol);
        quedan[v] = n->duracion + 1;
        capa_voz[v] = (uint8_t)capa;
        if (instrumentos[ins].eco) {
            Eco *e = &ecos[sig_eco];
            e->paso = 3;
            e->voz = (uint8_t)(V_ECO + (sig_eco % ECOS_VOCES));
            e->instrumento = (uint8_t)ins;
            e->nota = n->nota;
            e->volumen = (uint8_t)(vol * 9 >> 5);
            sig_eco = (sig_eco + 1) & 3;
        }
    }
    paso_actual++;
}

void sonido_tick(void)
{
    uint32_t on, off;
    int i;
    if (tema_pedido != -2) {
        int t = tema_pedido;
        tema_pedido = -2;
        if (t != tema) {
            tema = t;
            paso_actual = indice = fraccion = 0;
            for (i = 0; i < V_ECO + ECOS_VOCES; i++) quedan[i] = 0;
            for (i = 0; i < 4; i++) ecos[i].paso = 0;
            por_apagar |= (1u << V_EFECTOS) - 1;
            tension_puesta = tension;
            capas(1);
        }
    }
    if (tema >= 0 && !pausa) {
        int largo = temas[tema].cuadros_x256;
        if (tension == TENSION_CAZA) largo = largo * temas[tema].acelera_x256 >> 8;
        fraccion += video_es_pal() ? 307 : 256;
        while (tema >= 0 && fraccion >= largo) {
            fraccion -= largo;
            paso_de_musica();
        }
    }
    for (i = 0; i < BUCLES_TOTAL; i++) {
        int voz = V_BUCLES + i, l, r;
        if (!bucles[i].cambio) continue;
        if (bucles[i].id < 0) por_apagar |= 1u << voz;
        else {
            int paso = muestras[bucles[i].id].paso_spu * bucles[i].tono / 100;
            volumenes(bucles[i].vol, bucles[i].pan, &l, &r);
            if (bucles[i].cambio == 2) pedir(voz, direccion(bucles[i].id), paso, ADSR1_DIRECTO, ADSR2_DIRECTO, l, r);
            else { SPU_CH_VOL_L(voz) = l; SPU_CH_VOL_R(voz) = r; SPU_CH_FREQ(voz) = paso; }
        }
        bucles[i].cambio = 0;
    }
    on = por_encender;
    off = por_apagar & ~on;
    por_encender = 0;
    por_apagar = 0;
    for (i = 0; i < VOCES; i++) {
        volatile Pedido *p = &pedidos[i];
        if (!(on & (1u << i))) continue;
        SPU_CH_VOL_L(i) = p->vl;
        SPU_CH_VOL_R(i) = p->vr;
        SPU_CH_FREQ(i) = p->paso;
        SPU_CH_ADDR(i) = p->addr;
        SPU_CH_ADSR1(i) = p->adsr1;
        SPU_CH_ADSR2(i) = p->adsr2;
    }
    if (off) SpuSetKey(0, off);
    if (on) SpuSetKey(1, on);
}
