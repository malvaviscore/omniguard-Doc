// Video: "Intruso en bodega". El guardia en tercera persona, seis cámaras fijas y portones a distancia.
#include <psxpad.h>
#include "mision.h"
#include "hud.h"
#include "peaton.h"
#include "mundo.h"
#include "modelos.h"
#include "texto.h"
#include "mando.h"
#include "sonido.h"
#include "generado/texturas.h"

#define ANCHO_MAPA 22
#define ALTO_MAPA 16
#define COL(c) CEL(c)
#define FIL(f) CEL(ALTO_MAPA - 1 - (f))
#define CZ(f) (ALTO_MAPA - 1 - (f))

static const char *const plano_bodega[ALTO_MAPA] = {
    "######################",
    "#oooo#...............#",
    "#oooo#.EEE.EEEE.EEE..#",
    "#ooooP...............#",
    "#oooo#.EEE.EEEE.EEE..#",
    "##.###...............#",
    "#......EEE.EEEE.EEE..#",
    "#.,,,,...............#",
    "#.,..,.EEE.EEEE.EEE..#",
    "#.,,,,...............#",
    "####P##########P#.####",
    "#,,,,,,,,#...........#",
    "#,,,,,,,,P...EE..EE..#",
    "G,,,,,,,,#..........SX",
    "#,,,,,,,,#...EE..EE..#",
    "####X#################",
};

static const Lampara lamparas[] = {
    { COL(2), FIL(2), 150, 150, 160, 14 },
    { COL(8), FIL(1), 130, 140, 170, 14 },
    { COL(15), FIL(3), 150, 160, 190, 15 },
    { COL(20), FIL(6), 120, 130, 170, 14 },
    { COL(10), FIL(7), 150, 150, 170, 14 },
    { COL(3), FIL(8), 170, 140, 90, 14 },
    { COL(16), FIL(9), 110, 120, 160, 12 },
    { COL(4), FIL(12), 170, 160, 130, 17 },
    { COL(12), FIL(11), 110, 120, 170, 14 },
    { COL(20), FIL(13), 40, 150, 90, 10 },
};

static const Objeto objetos[] = {
    { OBJ_ESCRITORIO, COL(2), FIL(1) },
    { OBJ_MONITOR, COL(2), FIL(1) + 60 },
    { OBJ_ESCRITORIO, COL(1), FIL(3) },
    { OBJ_CAJAS, COL(10) , FIL(14) - 40 },
    { OBJ_TARIMA, COL(2), FIL(13) },
    { OBJ_TARIMA, COL(6), FIL(14) },
    { OBJ_MONTACARGA, COL(6), FIL(11) },
    { OBJ_CAJON, COL(1) - 100, FIL(11) },
    { OBJ_TAMBOR, COL(20) + 120, FIL(11) - 100 },
    { OBJ_CAJAS, COL(1), FIL(9) },
};

static const Mapa mapa_bodega = {
    ANCHO_MAPA, ALTO_MAPA, plano_bodega, lamparas, 10, objetos, 10, { 34, 40, 62 }, 0,
};

// Cámaras fijas. puertas: índices de portón (en el orden en que mundo los encuentra: de sur a norte).
typedef struct { const char *nombre; int x, z, giro, cabeceo; int8_t porton[2]; } CamaraFija;

#define N_CAMARAS 6
// portones por orden de lectura (z creciente, x creciente): 0 (9,fila12), 1 (4,fila10), 2 (15,fila10), 3 (5,fila3)
static const CamaraFija camaras[N_CAMARAS] = {
    { "CÁM 01 · Oficina",             COL(1) - 120, FIL(4) - 120, 560, 360, { 3, -1 } },
    { "CÁM 02 · Pasillo A",           COL(20) + 100, FIL(1),      3072, 300, { -1, -1 } },
    { "CÁM 03 · Pasillo B",           COL(15),      FIL(4),       2048, 300, { 2, -1 } },
    { "CÁM 04 · Pasillo Este",        COL(20),      FIL(2),       2048, 290, { -1, -1 } },
    { "CÁM 05 · Zona de carga",       COL(2) - 200, FIL(14) - 180, 540, 340, { 1, 0 } },
    { "CÁM 06 · Salida de emergencia", COL(11) - 100, FIL(14) - 150, 900, 320, { -1, -1 } },
};

static const char *const nombre_porton[4] = { "Portón bodega sur", "Portón de carga", "Portón central", "Puerta de oficina" };

// Objetos que busca el intruso: donde se ven y la celda desde la que los toma.
typedef struct { int x, z, alto; uint8_t cx, cz; const char *aviso; } Botin;
static const Botin botines[3] = {
    { COL(2) - 90, FIL(1) - 20, 192, 2, CZ(2), "Falta el portátil. Movimiento en la oficina." },
    { COL(20) + 130, FIL(9) + 100, 0, 20, CZ(9), "Falta un equipo. Movimiento en pasillo Este." },
    { COL(2) + 40, FIL(13), 184, 3, CZ(13), "Falta una caja. Movimiento en zona de carga." },
};

// Lugares a los que huye o donde se esconde.
static const uint8_t refugios[][2] = {
    { 1, CZ(1) }, { 4, CZ(4) }, { 7, CZ(1) }, { 20, CZ(1) }, { 10, CZ(3) }, { 20, CZ(5) }, { 19, CZ(9) }, { 11, CZ(7) },
    { 6, CZ(9) }, { 1, CZ(7) }, { 1, CZ(14) }, { 8, CZ(11) }, { 10, CZ(14) }, { 20, CZ(11) }, { 16, CZ(12) }, { 19, CZ(14) },
};
#define N_REFUGIOS ((int)(sizeof(refugios) / sizeof(refugios[0])))

#define SALIDA_CX 20
#define SALIDA_CZ CZ(13)

enum { I_SIGILO, I_ROBANDO, I_HUIDA, I_ESCONDIDO, I_ESCAPE, I_ATRAPADO, I_FUERA };

typedef struct __attribute__((may_alias)) {
    Peaton g;
    Persona intruso;
    int estado, t_estado, reaccion, t_decidir, cansancio;
    int siguiente;                 // objeto que busca
    int robados;
    int cuadros, total;            // cuadros que quedan y que había
    int fps, dificultad;
    int en_camaras, camara;
    int porton_sel;
    int visto_t, visto_x, visto_z; // última posición conocida (cuadros restantes de la marca)
    int detectado;                 // la cámara actual lo está viendo
    int aciertos, t_sin_acierto;
    int fin, t_fin;                // MIS_*
    int paso_i;
    Aviso aviso;
    int meta_cx, meta_cz, buscando;
    Ruta ruta;
    Busqueda busqueda;
    uint8_t evitar[MAPA_MAX * MAPA_MAX];
    char resumen[3][48];
} Estado;

_Static_assert(sizeof(Estado) <= ARENA_BYTES, "la mision no entra en la arena");

#define E (*(Estado *)g_arena)

// Posiciones y estado a la vista de las pruebas.
int g_guardia_x, g_guardia_z, g_guardia_cx, g_guardia_cz, g_intruso_x, g_intruso_z, g_intruso_cx, g_intruso_cz;
int g_intruso_estado, g_tiempo_restante, g_cam_giro, g_en_camaras, g_camara, g_robados, g_portones, g_resistencia;

static void aviso(const char *s, int segundos) { aviso_poner(&E.aviso, s, segundos * E.fps); }

static void publicar(void)
{
    int i;
    g_guardia_x = E.g.p.x; g_guardia_z = E.g.p.z;
    g_guardia_cx = E.g.p.x / CELDA; g_guardia_cz = E.g.p.z / CELDA;
    g_intruso_x = E.intruso.x; g_intruso_z = E.intruso.z;
    g_intruso_cx = E.intruso.x / CELDA; g_intruso_cz = E.intruso.z / CELDA;
    g_intruso_estado = E.estado;
    g_tiempo_restante = E.cuadros / E.fps;
    g_cam_giro = E.g.cam_giro;
    g_en_camaras = E.en_camaras;
    g_camara = E.camara;
    g_robados = E.robados;
    g_resistencia = E.g.resistencia;
    g_portones = 0;
    for (i = 0; i < n_portones; i++) g_portones |= portones[i].cerrado << i;
}

// Dónde puede aparecer el intruso: lejos del guardia, que entra por el oeste.
static const uint8_t entradas[][2] = {
    { 19, CZ(1) }, { 20, CZ(6) }, { 19, CZ(9) }, { 20, CZ(12) }, { 16, CZ(14) }, { 19, CZ(14) }, { 15, CZ(1) }, { 20, CZ(3) },
};

static void iniciar(int dificultad)
{
    uint32_t *p = g_arena;
    unsigned i;
    int e;
    for (i = 0; i < ARENA_BYTES / 4; i++) p[i] = 0;
    mundo_cargar(&mapa_bodega);
    E.fps = video_es_pal() ? 25 : 30;
    E.dificultad = dificultad;
    E.total = E.cuadros = (dificultad ? 180 : 240) * E.fps;
    peaton_iniciar(&E.g, COL(1), FIL(7), 1024, E.fps);
    e = (int)(azar() % (sizeof(entradas) / sizeof(entradas[0])));
    E.intruso.x = COL(entradas[e][0]); E.intruso.z = CEL(entradas[e][1]);
    E.intruso.giro = 2048; E.intruso.ropa = ROPA_INTRUSO;
    E.estado = I_SIGILO;
    E.siguiente = (int)(azar() % 3);
    E.meta_cx = -1;
    E.camara = 2;
    aviso("Hay alguien en la bodega. Revise las cámaras con el botón Triángulo.", 7);
    publicar();
}

// ------------------------------------------------------------------ intruso

static void ir_a(int cx, int cz, int evitando)
{
    int x, z, gx = E.g.p.x / CELDA, gz = E.g.p.z / CELDA;
    int ix = E.intruso.x / CELDA, iz = E.intruso.z / CELDA;
    E.meta_cx = cx; E.meta_cz = cz;
    for (z = 0; z < ALTO_MAPA; z++)
        for (x = 0; x < ANCHO_MAPA; x++)
            E.evitar[z * ANCHO_MAPA + x] = (uint8_t)(evitando && ABS(x - gx) + ABS(z - gz) <= 2 &&
                                                     !(x == ix && z == iz));
    ruta_pedir(&E.busqueda, ix, iz, cx, cz, evitando ? E.evitar : NULL, 0);
    E.buscando = evitando ? 2 : 1;
    E.ruta.n = E.ruta.i = 0;
}

// Pasos que hay desde la celda (cx,cz) hasta cada celda del mapa.
static void distancias(int cx, int cz, uint8_t *d)
{
    static const int8_t vx[4] = { 1, 0, -1, 0 }, vz[4] = { 0, 1, 0, -1 };
    uint16_t cola[ANCHO_MAPA * ALTO_MAPA];
    int i, k, n = 0, f = 0;
    for (i = 0; i < ANCHO_MAPA * ALTO_MAPA; i++) d[i] = 255;
    d[cz * ANCHO_MAPA + cx] = 0;
    cola[n++] = (uint16_t)(cz * ANCHO_MAPA + cx);
    while (f < n) {
        int c = cola[f++], x = c % ANCHO_MAPA, z = c / ANCHO_MAPA;
        for (k = 0; k < 4; k++) {
            int nx = x + vx[k], nz = z + vz[k], m = nz * ANCHO_MAPA + nx;
            if (nx < 0 || nz < 0 || nx >= ANCHO_MAPA || nz >= ALTO_MAPA || d[m] != 255 || !mundo_libre(nx, nz)) continue;
            d[m] = (uint8_t)(d[c] + 1);
            cola[n++] = (uint16_t)m;
        }
    }
}

// Huye al refugio que más lo aleja del guardia caminando (no en línea recta) y al que puede llegar antes.
static void elegir_refugio(void)
{
    uint8_t dg[ANCHO_MAPA * ALTO_MAPA], di[ANCHO_MAPA * ALTO_MAPA];
    int i, mejor = -1, puntos = -1000000;
    distancias(E.g.p.x / CELDA, E.g.p.z / CELDA, dg);
    distancias(E.intruso.x / CELDA, E.intruso.z / CELDA, di);
    for (i = 0; i < N_REFUGIOS; i++) {
        int c = refugios[i][1] * ANCHO_MAPA + refugios[i][0], v;
        if (di[c] == 255 || di[c] < 3) continue;
        v = dg[c] * 100 - di[c] * 35 + (int)(azar() & 127);
        if (dg[c] < di[c] + 2) v -= 2000;             // el guardia llegaría primero
        if (mundo_linea_libre(E.g.p.x, E.g.p.z, COL(refugios[i][0]), CEL(refugios[i][1]))) v -= 300;
        if (v > puntos) { puntos = v; mejor = i; }
    }
    if (mejor >= 0) ir_a(refugios[mejor][0], refugios[mejor][1], 1);
}

static int caminar_ruta(int velocidad)
{
    int tx, tz, dx, dz, d, meta;
    if (E.ruta.i >= E.ruta.n) return 1;
    if (!mundo_libre(E.ruta.x[E.ruta.i], E.ruta.z[E.ruta.i])) { E.ruta.n = 0; E.meta_cx = -1; return 0; }
    tx = CEL(E.ruta.x[E.ruta.i]); tz = CEL(E.ruta.z[E.ruta.i]);
    dx = tx - E.intruso.x; dz = tz - E.intruso.z;
    d = distancia(dx, dz);
    if (d <= velocidad + 24) { E.ruta.i++; return E.ruta.i >= E.ruta.n; }
    meta = angulo_de(dx, dz);
    E.intruso.giro = (E.intruso.giro + diferencia_angulo(E.intruso.giro, meta) / 2) & 4095;
    mundo_mover(&E.intruso.x, &E.intruso.z, dx * velocidad / d, dz * velocidad / d, 70);
    return 0;
}

static int percibe(int corriendo)
{
    int dx = E.g.p.x - E.intruso.x, dz = E.g.p.z - E.intruso.z, d = distancia(dx, dz);
    if (corriendo && d < CELDA * 7) return 1;                                   // lo oye de lejos
    if (E.g.p.anim == ANIM_CAMINAR && d < CELDA * 5 / 2) return 1;              // y caminando, de cerca
    if (d > CELDA * 10 || !mundo_linea_libre(E.intruso.x, E.intruso.z, E.g.p.x, E.g.p.z)) return 0;
    if (d < CELDA * 3) return 1;
    return ABS(diferencia_angulo(E.intruso.giro, angulo_de(dx, dz))) < (E.dificultad ? 1150 : 1000);
}

static void cambiar(int estado)
{
    E.estado = estado;
    E.t_estado = 0;
    E.meta_cx = -1;
    E.ruta.n = E.ruta.i = 0;
    E.buscando = 0;
}

static void intruso(int corriendo)
{
    int v = 0, anim = ANIM_QUIETO, visto;
    int sigilo = E.dificultad ? 14 : 12, huida = E.dificultad ? 46 : 44;
    int dx = E.g.p.x - E.intruso.x, dz = E.g.p.z - E.intruso.z, dg = distancia(dx, dz);

    if (E.estado == I_ATRAPADO || E.estado == I_FUERA) return;
    E.t_estado++;
    visto = percibe(corriendo);
    if (visto && (E.estado == I_SIGILO || E.estado == I_ROBANDO || E.estado == I_ESCAPE ||
                  (E.estado == I_ESCONDIDO && (dg < CELDA * 5 / 2 || corriendo)))) {
        if (++E.reaccion > (E.dificultad ? 4 : 7)) {
            cambiar(I_HUIDA);
            E.reaccion = 0;
            E.t_decidir = 0;
        }
    } else if (E.reaccion > 0) E.reaccion--;

    if (E.buscando) {                      // la ruta se calcula de a poco
        int r = ruta_paso(&E.busqueda, 120);
        if (r == 1) { ruta_sacar(&E.busqueda, &E.ruta); E.buscando = 0; }
        else if (r == -1) {
            if (E.buscando == 2) {          // sin rodeo posible: intentar sin evitar al guardia
                ruta_pedir(&E.busqueda, E.intruso.x / CELDA, E.intruso.z / CELDA, E.meta_cx, E.meta_cz, NULL, 0);
                E.buscando = 1;
            } else {                        // encerrado
                E.buscando = 0;
                if (E.estado == I_ESCAPE || E.estado == I_SIGILO) cambiar(I_ESCONDIDO);
                E.meta_cx = -1;
            }
        }
    }

    switch (E.estado) {
    case I_SIGILO:
        if (E.meta_cx < 0) ir_a(botines[E.siguiente].cx, botines[E.siguiente].cz, 0);
        v = sigilo;
        anim = ANIM_CAMINAR;
        if (!E.buscando && caminar_ruta(v) && E.meta_cx >= 0 &&
            E.intruso.x / CELDA == botines[E.siguiente].cx && E.intruso.z / CELDA == botines[E.siguiente].cz)
            cambiar(I_ROBANDO);
        break;
    case I_ROBANDO: {
        const Botin *b = &botines[E.siguiente];
        anim = ANIM_AGACHADO;
        E.intruso.giro = angulo_de(b->x - E.intruso.x, b->z - E.intruso.z);
        if (E.t_estado > (E.dificultad ? 4 : 5) * E.fps) {
            E.robados |= 1 << E.siguiente;
            sonido_efecto(SFX_OBJETO, 100, 0);
            aviso(b->aviso, 6);
            E.visto_x = E.intruso.x; E.visto_z = E.intruso.z; E.visto_t = 5 * E.fps;
            if ((E.robados & 7) == 7) { cambiar(I_ESCAPE); break; }
            do E.siguiente = (E.siguiente + 1) % 3; while (E.robados & (1 << E.siguiente));
            cambiar(I_SIGILO);
        }
        break;
    }
    case I_HUIDA:
        if (++E.t_decidir > E.fps * 3 || E.meta_cx < 0 || (dg < CELDA * 2 && E.t_decidir > E.fps)) {
            E.t_decidir = 0;
            if ((E.robados & 7) == 7 && dg > CELDA * 3) ir_a(SALIDA_CX, SALIDA_CZ, 1);
            else elegir_refugio();
        }
        // corre, pero se cansa: así se le puede dar alcance
        if (E.cansancio < (E.dificultad ? 24 : 21) * E.fps) { E.cansancio++; v = huida; }
        else v = huida * 3 / 4;
        anim = ANIM_CORRER;
        if (!E.buscando && caminar_ruta(v)) {
            if (E.meta_cx >= 0 && dg > CELDA * 3) cambiar(I_ESCONDIDO);
            else E.meta_cx = -1;
            v = 0;
        }
        if (!visto && dg > CELDA * 5 && E.t_estado > 3 * E.fps) cambiar(I_ESCONDIDO);
        break;
    case I_ESCONDIDO:
        anim = ANIM_AGACHADO;
        if (E.cansancio > 0) E.cansancio--;
        if (E.cansancio > 0) E.cansancio--;
        if (E.t_estado > (E.dificultad ? 4 : 6) * E.fps) cambiar((E.robados & 7) == 7 ? I_ESCAPE : I_SIGILO);
        break;
    case I_ESCAPE:
        if (E.meta_cx < 0) {
            ir_a(SALIDA_CX, SALIDA_CZ, 0);
            aviso("Se dirige a la salida de emergencia. Córtele el paso.", 6);
        }
        v = sigilo + 7;
        anim = ANIM_CAMINAR;
        if (!E.buscando) caminar_ruta(v);
        break;
    }
    if (E.estado != I_HUIDA && E.cansancio > 0) E.cansancio--;
    if (E.ruta.i >= E.ruta.n && (E.estado == I_SIGILO || E.estado == I_HUIDA || E.estado == I_ESCAPE)) anim = ANIM_QUIETO;
    E.intruso.anim = anim;
    E.intruso.fase += anim == ANIM_CORRER ? 330 : anim == ANIM_CAMINAR ? 190 : 50;

    // pasos: se oyen según la distancia y desde qué lado
    if ((anim == ANIM_CAMINAR || anim == ANIM_CORRER) && ++E.paso_i >= (anim == ANIM_CORRER ? 8 : 15)) {
        E.paso_i = 0;
        if (dg < CELDA * 8 && !E.en_camaras) {
            int vol = (anim == ANIM_CORRER ? 100 : 62) * (CELDA * 8 - dg) / (CELDA * 8);
            int rel = diferencia_angulo(E.g.cam_giro, angulo_de(-dx, -dz));
            sonido_efecto(SFX_PASO, vol, seno(rel) * 110 >> 12);
        }
    }
    if (E.intruso.x / CELDA == SALIDA_CX && E.intruso.z / CELDA == SALIDA_CZ) {
        E.estado = I_FUERA;
        E.fin = MIS_PERDIDA;
        E.t_fin = 0;
        E.en_camaras = 0;
        sonido_efecto(SFX_ERROR, 120, 0);
        aviso("El intruso salió por la salida de emergencia.", 5);
    }
}

// ------------------------------------------------------------------ guardia y portones

static int cerrados(void)
{
    int i, n = 0;
    for (i = 0; i < n_portones; i++) n += portones[i].cerrado;
    return n;
}

static void accionar_porton(int i)
{
    Porton *p = &portones[i];
    if (p->cerrado) {
        p->cerrado = 0;
        sonido_efecto(SFX_PORTON, 100, 0);
    } else {
        // no se cierra encima de una persona
        const Persona *g[2] = { &E.g.p, &E.intruso };
        int k;
        for (k = 0; k < 2; k++)
            if (distancia(g[k]->x - CEL(p->cx), g[k]->z - CEL(p->cz)) < CELDA / 2 + 90) {
                sonido_efecto(SFX_ERROR, 90, 0);
                aviso("Hay alguien bajo el portón.", 3);
                return;
            }
        if (cerrados() >= 2) {
            sonido_efecto(SFX_ERROR, 90, 0);
            aviso("Solo puede haber dos portones cerrados.", 3);
            return;
        }
        p->cerrado = 1;
        sonido_efecto(SFX_PORTON, 100, 0);
        sonido_efecto(SFX_CERRADURA, 90, 0);
    }
    if (E.estado == I_SIGILO || E.estado == I_ESCAPE || E.estado == I_HUIDA) E.meta_cx = -1;   // recalcula
}

static int porton_cercano(void)
{
    int i;
    for (i = 0; i < n_portones; i++) {
        int dx = CEL(portones[i].cx) - E.g.p.x, dz = CEL(portones[i].cz) - E.g.p.z;
        if (distancia(dx, dz) < CELDA * 3 / 2 && ABS(diferencia_angulo(E.g.p.giro, angulo_de(dx, dz))) < 900) return i;
    }
    return -1;
}

static void atrapar(void)
{
    E.estado = I_ATRAPADO;
    E.intruso.anim = ANIM_ATRAPADO;
    E.fin = MIS_GANADA;
    E.t_fin = 0;
    E.en_camaras = 0;
    E.aviso.t = 0;
    E.g.p.giro = angulo_de(E.intruso.x - E.g.p.x, E.intruso.z - E.g.p.z);
    E.intruso.giro = (E.g.p.giro + 2048) & 4095;
    E.g.p.anim = ANIM_QUIETO;
    sonido_efecto(SFX_ATRAPADO, 127, 0);
    sonido_callar();
}

static void guardia(int *corriendo)
{
    int dx, dz, d;
    *corriendo = peaton_mover(&E.g, PEATON_CORRE);
    dx = E.intruso.x - E.g.p.x; dz = E.intruso.z - E.g.p.z;
    d = distancia(dx, dz);
    if (mando.nuevo & PAD_CROSS) {
        int p = porton_cercano();
        if (d < 390 && ABS(diferencia_angulo(E.g.p.giro, angulo_de(dx, dz))) < 1100 &&
            mundo_linea_libre(E.g.p.x, E.g.p.z, E.intruso.x, E.intruso.z)) {
            E.g.p.giro = angulo_de(dx, dz);
            atrapar();
            return;
        }
        if (p >= 0) accionar_porton(p);
        else E.g.impulso = 5;
    }
    if (d < 230 && ABS(diferencia_angulo(E.g.p.giro, angulo_de(dx, dz))) < 1200 &&
        mundo_linea_libre(E.g.p.x, E.g.p.z, E.intruso.x, E.intruso.z))
        atrapar();
}

// ¿La cámara k ve ese punto?
static int ve_camara(int k, int x, int z)
{
    const CamaraFija *c = &camaras[k];
    int dx = x - c->x, dz = z - c->z, s = seno(c->giro), co = coseno(c->giro);
    int adelante = (s * dx + co * dz) >> 12, lado = (co * dx - s * dz) >> 12;
    if (E.dificultad && k == 3) return 0;
    if (adelante < 250 || adelante > CELDA * 12 || ABS(lado) > adelante * 3 / 4) return 0;
    return mundo_linea_libre(c->x, c->z, x, z);
}

static void camaras_control(void)
{
    const CamaraFija *c;
    int n = 0;
    if (mando.repetido & PAD_LEFT) { E.camara = (E.camara + N_CAMARAS - 1) % N_CAMARAS; E.porton_sel = 0; sonido_efecto(SFX_SELECCION, 80, 0); }
    if (mando.repetido & PAD_RIGHT) { E.camara = (E.camara + 1) % N_CAMARAS; E.porton_sel = 0; sonido_efecto(SFX_SELECCION, 80, 0); }
    c = &camaras[E.camara];
    while (n < 2 && c->porton[n] >= 0) n++;
    if (n > 1 && (mando.nuevo & (PAD_UP | PAD_DOWN))) { E.porton_sel ^= 1; sonido_efecto(SFX_SELECCION, 80, 0); }
    if (mando.nuevo & PAD_CROSS) {
        if (n && !(E.dificultad && E.camara == 3)) accionar_porton(c->porton[E.porton_sel % n]);
        else sonido_efecto(SFX_ERROR, 70, 0);
    }
}

static int actualizar(void)
{
    int corriendo = 0;
    if (E.fin != MIS_SIGUE) {
        E.t_fin++;
        E.g.p.anim = ANIM_QUIETO;
        E.g.p.fase += 30;
        if (E.fin == MIS_GANADA) E.g.cam_giro = (E.g.cam_giro + 9) & 4095;
        peaton_camara(&E.g, 0);
        mundo_actualizar();
        publicar();
        return E.t_fin > 3 * E.fps ? E.fin : MIS_SIGUE;
    }
    if (mando.nuevo & PAD_TRIANGLE) {
        E.en_camaras ^= 1;
        E.porton_sel = 0;
        mando.nuevo &= (uint16_t)~PAD_CROSS;
        sonido_efecto(SFX_CERRADURA, 70, 0);
    }
    if (E.en_camaras) {
        if (mando.nuevo & PAD_CIRCLE) { E.en_camaras = 0; sonido_efecto(SFX_CERRADURA, 60, 0); }
        else camaras_control();
        peaton_quieto(&E.g);
    } else guardia(&corriendo);

    if (E.fin == MIS_SIGUE) intruso(corriendo);
    mundo_actualizar();
    peaton_camara(&E.g, 0);

    E.detectado = E.en_camaras && ve_camara(E.camara, E.intruso.x, E.intruso.z);
    if (E.t_sin_acierto > 0) E.t_sin_acierto--;
    if (E.detectado) {
        if (E.visto_t < 5 * E.fps && !E.t_sin_acierto) { E.aciertos++; sonido_efecto(SFX_ALERTA, 75, 0); }
        E.t_sin_acierto = 8 * E.fps;
        E.visto_x = E.intruso.x; E.visto_z = E.intruso.z;
        E.visto_t = 6 * E.fps;
    } else {
        // el guardia lo ve con sus propios ojos
        int dx = E.intruso.x - E.g.p.x, dz = E.intruso.z - E.g.p.z;
        if (distancia(dx, dz) < CELDA * 6 && ABS(diferencia_angulo(E.g.cam_giro, angulo_de(dx, dz))) < 600 &&
            mundo_linea_libre(E.g.p.x, E.g.p.z, E.intruso.x, E.intruso.z)) {
            E.visto_x = E.intruso.x; E.visto_z = E.intruso.z;
            E.visto_t = 3 * E.fps;
        }
        if (E.visto_t > 0) E.visto_t--;
    }
    aviso_paso(&E.aviso);
    if (E.fin == MIS_SIGUE) {
        if (E.cuadros > 0) E.cuadros--;
        if (E.cuadros == 30 * E.fps) { sonido_efecto(SFX_ALERTA, 100, 0); aviso("Quedan treinta segundos.", 4); }
        if (!E.cuadros) {
            E.fin = MIS_PERDIDA;
            E.t_fin = 0;
            E.en_camaras = 0;
            sonido_efecto(SFX_ERROR, 120, 0);
            aviso("Se acabó el tiempo.", 5);
        }
    }
    {   // música según lo que pasa
        int m = (E.estado == I_HUIDA) ? TEMA_PERSECUCION : TEMA_TENSION;
        if (E.fin != MIS_SIGUE) m = -1;
        if (m != g_musica) sonido_musica(m);
    }
    publicar();
    return MIS_SIGUE;
}

// ------------------------------------------------------------------ dibujo

static void dibujar_botines(const Camara *cam, int t)
{
    int i;
    for (i = 0; i < 3; i++) {
        const Botin *b = &botines[i];
        Caja k;
        Vert v;
        if (E.robados & (1 << i)) continue;
        k.x0 = (int16_t)(b->x - 44); k.x1 = (int16_t)(b->x + 44);
        k.z0 = (int16_t)(b->z - 34); k.z1 = (int16_t)(b->z + 34);
        k.base = (int16_t)b->alto; k.alto = 46;
        k.textura = TEX_PANTALLAS; k.tapa = TEX_METAL;
        mundo_caja(cam, &k);
        video_vertice(&v, b->x, -(b->alto + 110 + (seno(t * 90) >> 9)), b->z);
        if (video_visible(&v) && v.z < CELDA * 9) {
            video_tri(v.sx - 4, v.sy - 5, v.sx + 4, v.sy - 5, v.sx, v.sy + 1, 255, 186, 48, video_capa_z(v.z) - 40);
        }
    }
}

static void marca_salida(void)
{
    mundo_cuadro_suelo(SALIDA_CX * CELDA + 40, SALIDA_CZ * CELDA + 40, (SALIDA_CX + 1) * CELDA - 40, (SALIDA_CZ + 1) * CELDA - 40,
                       10, 70, 34, CAPA_CALCAS, 2);
}

static void escena(const Camara *cam, int radio, int t)
{
    int r, g, b;
    video_camara(cam);
    mundo_dibujar(cam, radio);
    dibujar_botines(cam, t);
    marca_salida();
    mundo_luz_en(E.g.p.x, E.g.p.z, &r, &g, &b);
    modelos_persona(&E.g.p, r, g, b);
    if (E.estado != I_FUERA) {
        mundo_luz_en(E.intruso.x, E.intruso.z, &r, &g, &b);
        modelos_persona(&E.intruso, r, g, b);
    }
}

static void plano_chico(int x0, int y0, int e)
{
    int x, z, i;
    video_marco(x0 - 2, y0 - 2, ANCHO_MAPA * e + 4, ALTO_MAPA * e + 4, 60, 84, 160, CAPA_PANEL - 1);
    for (z = 0; z < ALTO_MAPA; z++) {
        int fila = y0 + (ALTO_MAPA - 1 - z) * e, ini = -1, clase = 0;
        for (x = 0; x <= ANCHO_MAPA; x++) {          // tramos seguidos para gastar menos
            char c = x < ANCHO_MAPA ? mundo_celda(x, z) : 0;
            int cl = (c == '#' || c == 'G' || c == 'X') ? 2 : c == 'E' ? 1 : 0;
            if (cl != clase) {
                if (clase) video_rect(x0 + ini * e, fila, (x - ini) * e, e, clase == 2 ? 92 : 58, clase == 2 ? 104 : 68,
                                      clase == 2 ? 150 : 100, CAPA_PANEL - 1);
                clase = cl;
                ini = x;
            }
        }
    }
    for (i = 0; i < n_portones; i++) {
        const Porton *p = &portones[i];
        int px = x0 + p->cx * e, py = y0 + (ALTO_MAPA - 1 - p->cz) * e;
        if (p->cerrado) video_rect(px, py, e, e, 255, 76, 70, CAPA_ADORNO);
        else video_rect(px + e / 2 - (p->eje_x ? e / 2 : 0), py + e / 2 - (p->eje_x ? 0 : e / 2),
                        p->eje_x ? e : 1, p->eje_x ? 1 : e, 230, 170, 40, CAPA_ADORNO);
    }
    video_rect(x0 + SALIDA_CX * e, y0 + (ALTO_MAPA - 1 - SALIDA_CZ) * e, e, e, 40, 190, 110, CAPA_ADORNO);
    {   // guardia: punto y dirección
        int px = x0 + E.g.p.x * e / CELDA, py = y0 + (ALTO_MAPA * CELDA - E.g.p.z) * e / CELDA;
        video_rect(px - 1, py - 1, 3, 3, 120, 180, 255, CAPA_TEXTO);
        video_linea(px, py, px + (seno(E.g.p.giro) * 7 >> 12), py - (coseno(E.g.p.giro) * 7 >> 12), 190, 220, 255, CAPA_TEXTO);
    }
    if (E.visto_t > 0 && ((E.visto_t & 8) || E.visto_t > 2 * E.fps)) {
        int px = x0 + E.visto_x * e / CELDA, py = y0 + (ALTO_MAPA * CELDA - E.visto_z) * e / CELDA;
        video_rect(px - 2, py - 2, 4, 4, 255, 186, 48, CAPA_TEXTO);
    }
    video_rect_semi(x0 - 1, y0 - 1, ANCHO_MAPA * e + 2, ALTO_MAPA * e + 2, 4, 6, 12, CAPA_PANEL, 0);
}

static void estatica(int t)
{
    int i;
    for (i = 0; i < 180; i++) {
        uint32_t r = azar();
        int v = 30 + (r & 63);
        video_rect(r % 316, (r >> 9) % 236, 2 + ((r >> 20) & 15), 2, v, v, v, CAPA_PANEL);
    }
    video_rect(0, (t * 3) % 260 - 20, 320, 14, 24, 26, 34, CAPA_PANEL + 1);
}

static void dibujar_camaras(int t)
{
    const CamaraFija *f = &camaras[E.camara];
    Camara cam = { f->x, -820, f->z, f->giro, f->cabeceo + 30 };
    int fuera = E.dificultad && E.camara == 3, i, n = 0;
    int reciente = aviso_reciente(&E.aviso, 4 * E.fps);     // el aviso se recoge una vez leído
    char hora[24];

    // la imagen va entre la franja del nombre y la franja del plano; no se dibuja lo que quedaría tapado
    video_ventana(0, 42, 320, 118, 200);
    video_margen(24, 16);
    if (!fuera) {
        video_niebla(2000, 4600, 36);
        escena(&cam, 7, t);
    } else estatica(t);

    video_rayas(0, 43, 320, 116, 3, 16, 16, 12, CAPA_MODELO, 2);
    video_rect_semi(0, 42 + (t * 2) % 100, 320, 16, 8, 10, 18, CAPA_MODELO, 1);

    video_rect(0, 0, 320, 42, 6, 8, 16, CAPA_PANEL);
    video_rect(0, 41, 320, 1, 60, 84, 160, CAPA_ADORNO);
    video_rect(0, 160, 320, 80, 6, 8, 16, CAPA_PANEL);
    video_rect(0, 160, 320, 1, 60, 84, 160, CAPA_ADORNO);

    texto(16, 13, f->nombre, C_BLANCO, T_NORMAL);
    if ((t / 16) & 1) video_rect(266, 14, 6, 7, 255, 60, 60, CAPA_ADORNO);
    texto(276, 13, "REC", C_BLANCO, T_NORMAL);
    {
        int s = 2 * 3600 + 14 * 60 + (E.total - E.cuadros) / E.fps;
        int k = texto_numero(hora, s / 3600, 2);
        hora[k++] = ':'; k += texto_numero(hora + k, s / 60 % 60, 2);
        hora[k++] = ':'; texto_numero(hora + k, s % 60, 2);
    }
    texto(16, 27, hora, C_GRIS, T_NORMAL);
    reloj(hora, E.cuadros / E.fps);
    texto_derecha(304, 27, hora, E.cuadros < 30 * E.fps ? C_ROJO : C_AMBAR, T_NORMAL);
    if (fuera) {
        texto_centrado(160, 86, "SIN SEÑAL", C_AMBAR, T_TITULO);
        texto_centrado(160, 110, "Cámara fuera de servicio", C_GRIS, T_NORMAL);
    }

    if (E.detectado && E.estado != I_FUERA) {      // recuadro de detección, siempre dentro de la imagen
        Vert cabeza, pies;
        video_vertice(&cabeza, E.intruso.x, -480, E.intruso.z);
        video_vertice(&pies, E.intruso.x, 0, E.intruso.z);
        if (cabeza.z > 100 && pies.z > 100) {
            int h = MAXIMO(pies.sy - cabeza.sy + 8, 18), w = MAXIMO(h * 2 / 3, 14);
            int x = (cabeza.sx + pies.sx) / 2 - w / 2, y = cabeza.sy - 4;
            int x0 = ACOTAR(x, 4, 296), x1 = ACOTAR(x + w, x0 + 12, 316), y0 = ACOTAR(y, 45, 140), y1 = ACOTAR(y + h, y0 + 14, 157);
            video_marco(x0, y0, x1 - x0, y1 - y0, 255, 186, 48, CAPA_ADORNO);
            video_marco(x0 + 1, y0 + 1, x1 - x0 - 2, y1 - y0 - 2, 255, 186, 48, CAPA_ADORNO);
            texto_sombra(ACOTAR(x0, 16, 250), y0 >= 58 ? y0 - 12 : y1 + 3, "Persona", C_AMBAR, T_NORMAL);
        }
    }

    while (n < 2 && f->porton[n] >= 0) n++;
    for (i = 0; i < n && !fuera; i++) {
        const Porton *p = &portones[f->porton[i]];
        int elegido = i == E.porton_sel % n;
        Vert v;
        video_vertice(&v, CEL(p->cx), -520, CEL(p->cz));
        if (v.z > 100 && ABS(v.sx - 160) < 150 && v.sy > 54 && v.sy < 148) {
            int c = p->cerrado;
            video_marco(v.sx - 7, v.sy - 7, 14, 14, c ? 255 : 90, c ? 78 : 140, c ? 78 : 255, CAPA_ADORNO);
            if (elegido) video_marco(v.sx - 10, v.sy - 10, 20, 20, 235, 240, 250, CAPA_ADORNO);
        }
    }

    plano_chico(16, 163, 4);
    if (reciente) texto_parrafo(114, 165, 192, E.aviso.texto, C_BLANCO, E.aviso.letras);
    else {
        if (n && !fuera) {
            const Porton *p = &portones[f->porton[E.porton_sel % n]];
            texto(114, 164, nombre_porton[f->porton[E.porton_sel % n]], C_BLANCO, T_NORMAL);
            texto(114, 177, p->cerrado ? "Cerrado" : "Abierto", p->cerrado ? C_ROJO : C_VERDE, T_NORMAL);
            texto(170, 177, p->cerrado ? "Equis: abrir" : "Equis: cerrar", C_CELESTE, T_NORMAL);
            if (n > 1) texto(114, 190, "Arriba / abajo: otro portón", C_GRIS, T_NORMAL);
        } else texto(114, 164, "Sin portones a la vista", C_GRIS, T_NORMAL);
        hora[0] = 0;
        texto_copiar(texto_copiar(hora, "Portones cerrados "), cerrados() == 2 ? "2/2" : cerrados() ? "1/2" : "0/2");
        texto(114, 203, hora, C_GRIS, T_NORMAL);
    }
    texto(114, 216, "Triángulo: volver", C_GRIS, T_NORMAL);
    texto_centrado(160, 27, "Izq./der.: otra cámara", C_GRIS, T_NORMAL);
}

static void dibujar(void)
{
    static int t;
    char num[24];
    int i, salvo = 3;
    t++;
    video_fondo(3, 4, 10);
    video_pantalla_completa();
    if (E.en_camaras) { dibujar_camaras(t); return; }
    video_niebla(1500, 3600, 16);
    escena(&E.g.cam, 7, t);

    // tiempo
    reloj(num, E.cuadros / E.fps);
    texto_centrado(160, 16, num, E.cuadros < 30 * E.fps ? C_ROJO : C_BLANCO, T_TITULO);
    video_rect_semi(132, 12, 56, 22, 8, 10, 22, CAPA_PANEL, 0);
    // objetos a salvo
    for (i = 0; i < 3; i++) if (E.robados & (1 << i)) salvo--;
    texto(20, 17, "Objetos", C_GRIS, T_NORMAL);
    for (i = 0; i < 3; i++) {
        int x = 70 + i * 11;
        if (i < salvo) video_rect(x, 17, 8, 9, 66, 226, 128, CAPA_ADORNO);
        else video_marco(x, 17, 8, 9, 255, 78, 78, CAPA_ADORNO);
    }
    video_rect_semi(15, 13, 88, 18, 8, 10, 22, CAPA_PANEL, 0);
    if (E.fin == MIS_SIGUE) plano_chico(238, 15, 3);
    // resistencia
    texto_sombra(18, 209, "Aliento", C_GRIS, T_NORMAL);
    video_rect(18, 221, E.g.resistencia * 70 / 1000, 4, E.g.agotado ? 255 : 90, E.g.agotado ? 110 : 150, E.g.agotado ? 70 : 255, CAPA_ADORNO);
    video_rect(17, 220, 72, 6, 24, 30, 52, CAPA_PANEL);
    if (E.fin == MIS_SIGUE) {
        int p = porton_cercano();
        int dx = E.intruso.x - E.g.p.x, dz = E.intruso.z - E.g.p.z;
        if (distancia(dx, dz) < 390 && mundo_linea_libre(E.g.p.x, E.g.p.z, E.intruso.x, E.intruso.z))
            texto_sombra(304 - texto_ancho("Equis: atrapar", T_NORMAL), 214, "Equis: atrapar", C_AMBAR, T_NORMAL);
        else if (p >= 0) { const char *o = portones[p].cerrado ? "Equis: abrir portón" : "Equis: cerrar portón";
                           texto_sombra(304 - texto_ancho(o, T_NORMAL), 214, o, C_CELESTE, T_NORMAL); }
        else texto_sombra(304 - texto_ancho("Triángulo: cámaras", T_NORMAL), 214, "Triángulo: cámaras", C_GRIS, T_NORMAL);
    }
    if (E.fin == MIS_GANADA) {
        texto_centrado(160, 50, "Intruso retenido", C_VERDE, T_TITULO);
        video_rect_semi(60, 42, 200, 30, 6, 14, 14, CAPA_PANEL, 0);
    } else if (E.fin == MIS_PERDIDA) {
        texto_centrado(160, 50, E.estado == I_FUERA ? "El intruso escapó" : "Tiempo agotado", C_ROJO, T_TITULO);
        video_rect_semi(60, 42, 200, 30, 18, 6, 10, CAPA_PANEL, 0);
    }
    aviso_dibujar(&E.aviso, E.fin ? 180 : 170);
}

static void terminar(Resultado *res)
{
    int i, salvo = 3, usados = (E.total - E.cuadros) / E.fps, quedan = E.cuadros / E.fps;
    char *p;
    for (i = 0; i < 3; i++) if (E.robados & (1 << i)) salvo--;
    res->tiempo = usados;
    res->puntaje = 0;
    res->calificacion = 0;
    if (E.fin == MIS_GANADA) {
        res->puntaje = 1000 + quedan * 10 + salvo * 600 + MINIMO(E.aciertos, 5) * 150 + (E.dificultad ? 500 : 0);
        res->calificacion = res->puntaje >= 5000 ? 4 : res->puntaje >= 4100 ? 3 : res->puntaje >= 3100 ? 2 : 1;
    }
    p = texto_copiar(E.resumen[0], "Objetos a salvo: ");
    p += texto_numero(p, salvo, 1);
    texto_copiar(p, " de 3");
    p = texto_copiar(E.resumen[1], "Aciertos con las cámaras: ");
    texto_numero(p, E.aciertos, 1);
    res->detalle[0] = E.resumen[0];
    res->detalle[1] = E.resumen[1];
    res->n_detalle = 2;
    if (E.fin == MIS_GANADA)
        res->comentario = salvo == 3 ? "Excelente. Lo retuvo antes de que se llevara algo." : "Buen trabajo. El intruso quedó retenido.";
    else
        res->comentario = "Mire las cámaras y cierre un portón para cortarle el paso.";
}

// ------------------------------------------------------------------ vista para la consola

static void vista_previa(const Rect *r, int t)
{
    const CamaraFija *f = &camaras[3];
    Camara cam = { CEL(15), -700, FIL(3), 2048, 300 };
    Persona p;
    int lr, lg, lb, ciclo = (t * 9) % 4400;
    (void)f;
    if (mundo_mapa() != &mapa_bodega) mundo_cargar(&mapa_bodega);
    video_ventana(r->x, r->y, r->w, r->h, r->w * 5 / 8);
    video_niebla(2400, 5600, 56);
    video_camara(&cam);
    mundo_detalle(1);
    mundo_dibujar(&cam, 6);
    mundo_detalle(4);
    p.ropa = ROPA_INTRUSO;
    p.anim = ANIM_CAMINAR;
    p.x = CEL(15);
    p.z = FIL(5) - (ciclo < 2200 ? ciclo : 4400 - ciclo);
    p.giro = ciclo < 2200 ? 2048 : 0;
    p.fase = t * 190;
    mundo_luz_en(p.x, p.z, &lr, &lg, &lb);
    modelos_persona(&p, lr, lg, lb);
    video_pantalla_completa();
}

static const char *const lineas[] = {
    "La cámara de la bodega detectó movimiento fuera de horario.",
    "Hay un intruso entre las estanterías. Las salidas están vigiladas, salvo la de emergencia.",
};

static const char *const controles[] = {
    "Cruceta / palanca", "Mover al guardia",
    "Cuadrado", "Correr",
    "Triángulo", "Cámaras",
    "Equis", "Atrapar o usar portón",
    "L1 / R1", "Girar la vista",
    "Start", "Pausa",
};

const Mision mision_intruso = {
    "intruso", "Video", MOD_VIDEO, 1, "Intruso en bodega", "Bodega principal",
    lineas, 2,
    "Atrape al intruso antes de que escape o se acabe el tiempo.",
    { "4 minutos", "3 minutos" },
    controles, 6,
    iniciar, actualizar, dibujar, vista_previa, terminar,
};
