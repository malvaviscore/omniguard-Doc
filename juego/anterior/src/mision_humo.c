// Alarmas: «Humo en sala eléctrica». Hay que comprobar qué pasa, clasificarlo y seguir el protocolo en orden.
// El humo avanza por celdas; respirarlo gasta el aire. El caso se sortea en cada partida.
#include <psxpad.h>
#include "mision.h"
#include "hud.h"
#include "mundo.h"
#include "modelos.h"
#include "peaton.h"
#include "mando.h"
#include "sonido.h"

#define W 20
#define H 12
#define FIL(f) CEL(H - 1 - (f))       // fila del texto -> z

static const char *const plano[H] = {
    "####################",
    "#HH....#ooooo#ooooo#",
    "#......#ooooo#ooooo#",
    "#......#ooooo#ooooo#",
    "#......#ooooo#ooooo#",
    "###.##H###.#####.###",
    "SP................PS",
    "##................##",
    "####.#######.#######",
    "#ooooooo#..........#",
    "#ooooooo#..........#",
    "####################",
};
static const Lampara lamparas[] = {
    { CEL(3), FIL(3), 130, 140, 170, 16 }, { CEL(10), FIL(3), 150, 140, 110, 14 }, { CEL(16), FIL(3), 120, 140, 180, 14 },
    { CEL(5), FIL(6), 150, 140, 120, 14 }, { CEL(14), FIL(6), 150, 140, 120, 14 }, { CEL(4), FIL(10), 120, 130, 170, 14 },
    { CEL(14), FIL(10), 150, 140, 110, 16 },
};
static const Lampara lamparas_noche[] = {       // luces cortadas: solo las de emergencia
    { CEL(3), FIL(2), 150, 60, 40, 12 }, { CEL(2), FIL(6), 40, 150, 80, 12 }, { CEL(17), FIL(6), 40, 150, 80, 12 },
    { CEL(10), FIL(6), 130, 60, 40, 10 }, { CEL(14), FIL(10), 90, 100, 150, 12 },
};
static const Objeto objetos[] = {
    { OBJ_ESCRITORIO, CEL(16), FIL(10) }, { OBJ_MONITOR, CEL(16), FIL(10) },
    { OBJ_ESCRITORIO, CEL(8), FIL(1) },   { OBJ_ESCRITORIO, CEL(18), FIL(1) },
    { OBJ_MONITOR, CEL(18), FIL(1) },     { OBJ_CAJAS, CEL(1), FIL(10) },
    { OBJ_TAMBOR, CEL(1), FIL(4) },
};
static const Mapa mapa = { W, H, plano, lamparas, 7, objetos, 7, { 52, 58, 76 }, 0 };
static const Mapa mapa_noche = { W, H, plano, lamparas_noche, 5, objetos, 7, { 30, 34, 52 }, 0 };

enum { CASO_LLAMAS, CASO_HUMO, CASO_VAPOR };
enum { P_COMPROBAR, P_CLASIFICAR, P_CORTAR, P_EXTINTOR, P_VENTILAR, P_ALARMA, P_SALIDAS, P_EVACUAR, P_VALVULA, P_INFORMAR, P_FIN };
enum { E_TABLERO, E_EXTINTOR, E_FUEGO, E_VENTILA, E_ALARMA, E_SALIDA_O, E_SALIDA_E, E_VALVULA, E_PUESTO, ESTACIONES };

static const uint8_t estacion[ESTACIONES][2] = {       // columna y fila donde se actúa
    { 6, 6 }, { 2, 7 }, { 3, 2 }, { 9, 7 }, { 14, 7 }, { 2, 6 }, { 17, 6 }, { 5, 2 }, { 16, 9 },
};
static const char *const accion[ESTACIONES] = {
    "cortar la energía", "tomar el extintor de CO2", "usar el extintor (mantener)", "encender la ventilación",
    "activar la alarma", "abrir la salida oeste", "abrir la salida este", "cerrar la válvula", "informar y cerrar",
};

static const uint8_t pasos[3][9] = {
    { P_COMPROBAR, P_CLASIFICAR, P_CORTAR, P_EXTINTOR, P_ALARMA, P_SALIDAS, P_EVACUAR, P_INFORMAR, P_FIN },
    { P_COMPROBAR, P_CLASIFICAR, P_CORTAR, P_VENTILAR, P_ALARMA, P_SALIDAS, P_EVACUAR, P_INFORMAR, P_FIN },
    { P_COMPROBAR, P_CLASIFICAR, P_VALVULA, P_VENTILAR, P_INFORMAR, P_FIN, P_FIN, P_FIN, P_FIN },
};
static const char *const nombre_paso[P_FIN] = {
    "Comprobar sala", "¿Qué ocurre?", "Cortar energía", "Extintor CO2", "Ventilar", "Alarma manual",
    "Abrir salidas", "Evacuar a 3", "Cerrar válvula", "Informar",
};

#define TRABAJADORES 3
typedef struct { Persona p; int siguiendo, a_salvo, espera, meta_x, meta_z; } Obrero;

typedef struct __attribute__((may_alias)) {
    int fps, dificultad, caso, paso, cuadros, restan, t;
    Peaton g;
    uint8_t humo[H][W], campo[3][H * W];      // campo: distancia al guardia y a cada salida
    int fuego, cortado, ventilando, valvula, alarma, salida[2], extintor, carga;
    int aire, errores, sel, pregunta, mal_t;
    Obrero obrero[TRABAJADORES];
    int evacuados, fin, t_fin, cubierto;
    Aviso aviso;
    char resumen[3][48];
} Estado;

_Static_assert(sizeof(Estado) <= ARENA_BYTES, "la mision no entra en la arena");
#define E (*(Estado *)g_arena)

// A la vista de las pruebas.
int g_hum_caso, g_hum_paso, g_hum_x, g_hum_z, g_hum_aire, g_hum_cubierto, g_hum_pregunta, g_hum_sel, g_hum_errores;

static void aviso(const char *s, int segundos) { aviso_poner(&E.aviso, s, segundos * E.fps); }

static int paso_actual(void) { return pasos[E.caso][E.paso]; }

// Distancias en celdas desde (cx, cz) a todas las transitables.
static void distancias(uint8_t *campo, int cx, int cz)
{
    static uint8_t cola_x[W * H], cola_z[W * H];
    static const int8_t v[4][2] = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } };
    int i, a = 0, b = 0;
    for (i = 0; i < W * H; i++) campo[i] = 255;
    if (cx < 0 || cz < 0 || cx >= W || cz >= H) return;
    campo[cz * W + cx] = 0;
    cola_x[0] = (uint8_t)cx; cola_z[0] = (uint8_t)cz; b = 1;
    while (a < b) {
        int x = cola_x[a], z = cola_z[a], k;
        a++;
        for (k = 0; k < 4; k++) {
            int nx = x + v[k][0], nz = z + v[k][1];
            if (nx < 0 || nz < 0 || nx >= W || nz >= H || campo[nz * W + nx] != 255 || !mundo_libre(nx, nz)) continue;
            campo[nz * W + nx] = (uint8_t)(campo[z * W + x] + 1);
            cola_x[b] = (uint8_t)nx; cola_z[b] = (uint8_t)nz; b++;
        }
    }
}

static void poner_porton(int cx, int fila, int cerrado)
{
    int i = mundo_porton_en(cx, H - 1 - fila);
    if (i >= 0) {
        portones[i].cerrado = (uint8_t)cerrado;
        if (cerrado) portones[i].anim = 256;
    }
}

static void objetivo(int *x, int *z)
{
    int est = -1, i, mejor = 1000000;
    switch (paso_actual()) {
    case P_COMPROBAR: case P_CLASIFICAR: *x = CEL(3); *z = FIL(3); return;
    case P_CORTAR: est = E_TABLERO; break;
    case P_EXTINTOR: est = E.extintor ? E_FUEGO : E_EXTINTOR; break;
    case P_VENTILAR: est = E_VENTILA; break;
    case P_ALARMA: est = E_ALARMA; break;
    case P_SALIDAS: est = E.salida[0] ? E_SALIDA_E : E_SALIDA_O; break;
    case P_VALVULA: est = E_VALVULA; break;
    case P_INFORMAR: case P_FIN: est = E_PUESTO; break;
    case P_EVACUAR:
        for (i = 0; i < TRABAJADORES; i++) {
            const Obrero *o = &E.obrero[i];
            int d;
            if (o->a_salvo || o->siguiendo) continue;
            d = distancia(o->p.x - E.g.p.x, o->p.z - E.g.p.z);
            if (d < mejor) { mejor = d; *x = o->p.x; *z = o->p.z; }
        }
        if (mejor == 1000000) {             // todos lo siguen: a la salida más cercana
            int oeste = E.g.p.x < CEL(10);
            *x = CEL(oeste ? 1 : 18); *z = FIL(6);
        }
        return;
    }
    *x = CEL(estacion[est][0]); *z = FIL(estacion[est][1]);
}

extern int g_guardia_x, g_guardia_z, g_cam_giro;

static void publicar(void)
{
    g_guardia_x = E.g.p.x;
    g_guardia_z = E.g.p.z;
    g_cam_giro = E.g.cam_giro;
    g_hum_caso = E.caso;
    g_hum_paso = paso_actual();
    objetivo(&g_hum_x, &g_hum_z);
    g_hum_aire = E.aire;
    g_hum_cubierto = E.cubierto;
    g_hum_pregunta = E.pregunta;
    g_hum_sel = E.sel;
    g_hum_errores = E.errores;
}

static void iniciar(int dificultad)
{
    uint32_t *p = g_arena;
    unsigned i;
    for (i = 0; i < ARENA_BYTES / 4; i++) p[i] = 0;
    mundo_cargar(dificultad ? &mapa_noche : &mapa);
    E.fps = video_es_pal() ? 25 : 30;
    E.dificultad = dificultad;
    E.caso = (int)(azar() % 3);
    E.restan = (dificultad ? 225 : 300) * E.fps;
    E.aire = 1000;
    E.fuego = E.caso == CASO_LLAMAS;
    poner_porton(1, 6, 1);
    poner_porton(18, 6, 1);
    peaton_iniciar(&E.g, CEL(12), FIL(10), 0, E.fps);
    for (i = 0; i < TRABAJADORES; i++) {
        static const uint8_t donde[TRABAJADORES][2] = { { 10, 2 }, { 16, 2 }, { 3, 10 } };
        static const uint8_t ropa[TRABAJADORES] = { ROPA_OPERARIO, ROPA_OFICINA, ROPA_VISITA };
        Obrero *o = &E.obrero[i];
        o->p.x = o->meta_x = CEL(donde[i][0]); o->p.z = o->meta_z = FIL(donde[i][1]);
        o->p.ropa = ropa[i]; o->p.giro = 2048; o->p.anim = ANIM_QUIETO;
    }
    aviso("Vaya a la sala eléctrica y mire qué ocurre. Cuadrado: agacharse.", 7);
    publicar();
}

static void avanzar(const char *s)
{
    E.paso++;
    E.carga = 0;
    sonido_efecto(SFX_ACEPTAR, 110, 0);
    if (s) aviso(s, 5);
}

static void error(const char *s)
{
    E.errores++;
    E.mal_t = 20 * E.fps;           // el humo corre más por un rato
    sonido_efecto(SFX_ERROR, 120, 0);
    aviso(s, 6);
}

// Estación a mano, o -1.
static int cerca(void)
{
    int i, mejor = 420, cual = -1;
    for (i = 0; i < ESTACIONES; i++) {
        int d = distancia(E.g.p.x - CEL(estacion[i][0]), E.g.p.z - FIL(estacion[i][1]));
        if (i == E_FUEGO && (!E.fuego || !E.extintor)) continue;
        if (i == E_EXTINTOR && E.extintor) continue;
        if (i == E_SALIDA_O && E.salida[0]) continue;
        if (i == E_SALIDA_E && E.salida[1]) continue;
        if (i == E_TABLERO && E.cortado) continue;
        if (i == E_ALARMA && E.alarma) continue;
        if (i == E_VALVULA && (E.valvula || E.caso != CASO_VAPOR)) continue;
        if (i == E_VENTILA && E.ventilando) continue;
        if (d < mejor) { mejor = d; cual = i; }
    }
    return cual;
}

static const char *antes_de_tiempo(void)
{
    switch (paso_actual()) {
    case P_COMPROBAR: case P_CLASIFICAR: return "Primero compruebe la sala: hay que saber qué pasa.";
    case P_CORTAR: return "Antes corte la energía: con tensión hay riesgo eléctrico.";
    case P_EXTINTOR: return "Primero apague el fuego con el extintor de CO2.";
    case P_VENTILAR: return "Antes hay que ventilar para despejar el ambiente.";
    case P_ALARMA: return "Active la alarma antes: la gente debe saber que sale.";
    case P_SALIDAS: return "Abra las dos salidas antes de seguir.";
    case P_EVACUAR: return "Todavía queda gente dentro. Acompáñela a una salida.";
    case P_VALVULA: return "Antes cierre la válvula: el vapor sigue saliendo.";
    default: return "Ya solo falta informar en el puesto.";
    }
}

static void actuar(int est)
{
    int paso = paso_actual();
    switch (est) {
    case E_TABLERO:
        if (paso != P_CORTAR) { error(antes_de_tiempo()); return; }
        E.cortado = 1;
        sonido_efecto(SFX_CERRADURA, 127, 0);
        avanzar(E.caso == CASO_LLAMAS ? "Sin tensión. Tome el extintor de CO2 y apague el fuego." : "Sin tensión. Encienda la ventilación.");
        return;
    case E_EXTINTOR:
        if (paso != P_EXTINTOR) { error(E.caso == CASO_VAPOR ? "No hay fuego: el extintor no hace falta." : antes_de_tiempo()); return; }
        E.extintor = 1;
        sonido_efecto(SFX_OBJETO, 110, 0);
        aviso("Extintor en mano. Vuelva a la sala y apague el fuego.", 4);
        return;
    case E_VENTILA:
        if (paso != P_VENTILAR) {
            error(E.fuego ? "No ventile con llamas: el aire las aviva." : antes_de_tiempo());
            return;
        }
        E.ventilando = 1;
        sonido_efecto(SFX_PORTON, 100, 0);
        avanzar(E.caso == CASO_VAPOR ? "Ventilando. Ya puede informar en el puesto." : "Ventilando. Active la alarma manual.");
        return;
    case E_ALARMA:
        if (E.caso == CASO_VAPOR) { error("Era vapor: la alarma habría evacuado sin motivo."); return; }
        if (paso != P_ALARMA) { error(antes_de_tiempo()); return; }
        E.alarma = 1;
        sonido_bucle(BUCLE_SIRENA, SFX_SIRENA, 55, 0, 100);
        avanzar("Evacuación activada. Abra las dos salidas.");
        return;
    case E_SALIDA_O: case E_SALIDA_E: {
        int k = est - E_SALIDA_O;
        if (paso != P_SALIDAS) { error(E.caso == CASO_VAPOR ? "No hace falta evacuar: es solo vapor." : antes_de_tiempo()); return; }
        E.salida[k] = 1;
        poner_porton(k ? 18 : 1, 6, 0);
        sonido_efecto(SFX_PORTON, 120, 0);
        if (E.salida[0] && E.salida[1]) avanzar("Salidas abiertas. Busque a los 3 trabajadores.");
        else aviso("Una salida abierta. Falta la otra.", 4);
        return;
    }
    case E_VALVULA:
        if (paso != P_VALVULA) { error(antes_de_tiempo()); return; }
        E.valvula = 1;
        sonido_efecto(SFX_CERRADURA, 127, 0);
        avanzar("Vapor cortado. Encienda la ventilación.");
        return;
    case E_PUESTO:
        if (paso != P_INFORMAR) { error(antes_de_tiempo()); return; }
        E.paso++;
        E.fin = MIS_GANADA;
        sonido_callar();
        sonido_efecto(SFX_ATRAPADO, 120, 0);
        aviso("Incidencia cerrada. Todos a salvo.", 5);
        return;
    }
}

static void responder(void)
{
    if (mando.nuevo & (PAD_UP | PAD_DOWN)) {
        E.sel = (E.sel + (mando.nuevo & PAD_DOWN ? 1 : 2)) % 3;
        sonido_efecto(SFX_SELECCION, 90, 0);
    }
    if (!(mando.nuevo & PAD_CROSS)) return;
    E.pregunta = 0;
    mando.nuevo &= (uint16_t)~PAD_CROSS;
    if (E.sel == E.caso)
        avanzar(E.caso == CASO_LLAMAS ? "Fuego confirmado. Corte la energía en el tablero del pasillo."
              : E.caso == CASO_HUMO ? "Solo humo. Corte la energía en el tablero del pasillo."
              : "Falso aviso: es vapor. Cierre la válvula de la sala.");
    else error("Mire de nuevo: las llamas se ven, el humo es oscuro y el vapor es blanco.");
}

// El humo pasa de cada celda a sus vecinas; las fuentes lo generan y la ventilación lo saca.
static void humo_paso(void)
{
    static const int8_t v[4][2] = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } };
    static uint8_t nuevo[H][W];
    int x, z, k, sale, fuente = 0, libres = 0, llenas = 0;
    if (E.caso == CASO_VAPOR) fuente = E.valvula ? 0 : 26;
    else if (E.caso == CASO_HUMO) fuente = E.cortado ? 0 : 34;
    else fuente = E.fuego ? (E.cortado ? 26 : 46) : 0;
    if (E.dificultad) fuente += fuente / 3;
    if (E.mal_t > 0 && fuente) fuente += 40;
    sale = E.ventilando ? 7 : 0;
    for (z = 0; z < H; z++)
        for (x = 0; x < W; x++) {
            int h = E.humo[z][x], mayor = h;
            if (!mundo_libre(x, z)) { nuevo[z][x] = (uint8_t)h; continue; }
            for (k = 0; k < 4; k++) {
                int nx = x + v[k][0], nz = z + v[k][1];
                if (nx >= 0 && nz >= 0 && nx < W && nz < H && E.humo[nz][nx] > mayor) mayor = E.humo[nz][nx];
            }
            if (mayor > h + 26) h += (mayor - h - 18) / (E.mal_t > 0 ? 7 : 12) + 1;
            nuevo[z][x] = (uint8_t)ACOTAR(h - sale, 0, 255);
        }
    for (z = 0; z < H; z++)
        for (x = 0; x < W; x++) {
            E.humo[z][x] = nuevo[z][x];
            if (mundo_libre(x, z)) { libres++; llenas += E.humo[z][x] > 120; }
        }
    if (fuente) {
        int fx = 2, fz = H - 1 - 2;
        if (E.caso == CASO_VAPOR) fx = 5, fz = H - 1 - 1;
        E.humo[fz][fx] = (uint8_t)MINIMO(255, E.humo[fz][fx] + fuente);
    }
    E.cubierto = libres ? llenas * 100 / libres : 0;
}

static void obreros(void)
{
    static const int8_t v[4][2] = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } };
    int i, k;
    // un campo por vez, repartidos para no juntar el trabajo en un cuadro
    if (E.t % 12 == 1) distancias(E.campo[0], E.g.p.x / CELDA, E.g.p.z / CELDA);
    else if (E.t % 12 == 5 || E.t == 2) distancias(E.campo[1], E.salida[0] ? 0 : -1, H - 1 - 6);
    else if (E.t % 12 == 9 || E.t == 3) distancias(E.campo[2], E.salida[1] ? W - 1 : -1, H - 1 - 6);
    if (E.t < 12) return;
    for (i = 0; i < TRABAJADORES; i++) {
        Obrero *o = &E.obrero[i];
        const uint8_t *campo = 0;
        int cx = o->p.x / CELDA, cz = o->p.z / CELDA, dg, dx, dz, d, vel;
        if (o->a_salvo) continue;
        dg = distancia(E.g.p.x - o->p.x, E.g.p.z - o->p.z);
        if (cx <= 0 || cx >= W - 1) {               // cruzó una salida
            o->a_salvo = 1;
            E.evacuados++;
            sonido_efecto(SFX_OBJETO, 110, 0);
            if (E.evacuados == TRABAJADORES && paso_actual() == P_EVACUAR)
                avanzar("Los 3 están fuera. Informe en el puesto para cerrar.");
            else aviso("Una persona a salvo.", 3);
            continue;
        }
        if (E.alarma && !o->siguiendo && dg < 520 && mundo_linea_libre(o->p.x, o->p.z, E.g.p.x, E.g.p.z)) {
            o->siguiendo = 1;
            sonido_efecto(SFX_SELECCION, 100, 0);
        }
        if (E.alarma && (E.salida[0] || E.salida[1])) o->espera++;
        // con la salida a la vista, o si nadie viene, se van solos
        {
            int c = cz * W + cx, o1 = E.campo[1][c], o2 = E.campo[2][c], menor = MINIMO(o1, o2);
            if (menor != 255 && (menor <= 4 && o->siguiendo)) campo = E.campo[o1 <= o2 ? 1 : 2];
            else if (menor != 255 && !o->siguiendo && o->espera > 45 * E.fps) campo = E.campo[o1 <= o2 ? 1 : 2];
            else if (o->siguiendo && dg > 340) campo = E.campo[0];
        }
        vel = campo && campo != E.campo[0] ? 20 : 24;
        if (!campo) {
            o->p.anim = E.alarma ? ANIM_AGACHADO : ANIM_QUIETO;
            o->p.fase += 40;
            if (dg < 700) o->p.giro = angulo_de(E.g.p.x - o->p.x, E.g.p.z - o->p.z);
            continue;
        }
        if (distancia(o->meta_x - o->p.x, o->meta_z - o->p.z) < 40 || distancia(o->meta_x - o->p.x, o->meta_z - o->p.z) > CELDA * 3 / 2) {
            int mejor = campo[cz * W + cx], mx = cx, mz = cz;
            for (k = 0; k < 4; k++) {
                int nx = cx + v[k][0], nz = cz + v[k][1];
                if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
                if (campo[nz * W + nx] < mejor) { mejor = campo[nz * W + nx]; mx = nx; mz = nz; }
            }
            o->meta_x = CEL(mx); o->meta_z = CEL(mz);
        }
        dx = o->meta_x - o->p.x; dz = o->meta_z - o->p.z;
        d = distancia(dx, dz);
        if (d > 4) {
            mundo_mover(&o->p.x, &o->p.z, dx * MINIMO(vel, d) / d, dz * MINIMO(vel, d) / d, 60);
            o->p.giro = angulo_de(dx, dz);
        }
        o->p.anim = ANIM_CAMINAR;
        o->p.fase += 220;
    }
}

static void terminar_mal(const char *s)
{
    E.fin = MIS_PERDIDA;
    E.pregunta = 0;
    sonido_callar();
    sonido_efecto(SFX_ERROR, 127, 0);
    aviso(s, 5);
}

static int actualizar(void)
{
    int humo, est, agachado;
    E.t++;
    aviso_paso(&E.aviso);
    if (E.fin != MIS_SIGUE) {
        E.t_fin++;
        peaton_quieto(&E.g);
        publicar();
        return E.t_fin > 3 * E.fps ? E.fin : MIS_SIGUE;
    }
    E.cuadros++;
    if (E.mal_t > 0) E.mal_t--;
    mundo_actualizar();
    if (E.pregunta) {       // la cámara mira hacia el origen mientras se responde
        int meta = angulo_de(CEL(E.caso == CASO_VAPOR ? 5 : 2) - E.g.p.x, FIL(1) - E.g.p.z);
        E.g.cam_giro = (E.g.cam_giro + diferencia_angulo(E.g.cam_giro, meta) / 5) & 4095;
        E.g.p.giro = meta;
        responder();
        peaton_quieto(&E.g);
    }
    else peaton_mover(&E.g, PEATON_AGACHA);
    peaton_camara(&E.g, 0);
    agachado = !E.pregunta && (mando.puesto & PAD_SQUARE);

    if (E.t % 6 == 0) humo_paso();
    obreros();

    humo = E.humo[E.g.p.z / CELDA][E.g.p.x / CELDA];
    if (E.caso == CASO_VAPOR) humo /= 3;            // el vapor molesta mucho menos
    if (humo > 30) {
        if (E.t % (agachado ? 6 : 2) == 0) E.aire -= 1 + humo / 90;
    } else if (E.t % 3 == 0) E.aire = MINIMO(1000, E.aire + 2);

    if (paso_actual() == P_COMPROBAR && E.g.p.x < CEL(6) + 200 && E.g.p.z > FIL(4) - 100) {
        E.paso++;
        E.pregunta = 1;
        E.sel = 0;
        sonido_efecto(SFX_ALERTA, 100, 0);
    } else if (paso_actual() == P_CLASIFICAR && !E.pregunta && E.t % (3 * E.fps) == 0 && E.g.p.x < CEL(6) + 200
               && E.g.p.z > FIL(4) - 100) {
        E.pregunta = 1;                         // respondió mal: se vuelve a preguntar
    }

    est = E.pregunta ? -1 : cerca();
    if (est == E_FUEGO) {
        if (paso_actual() != P_EXTINTOR) E.carga = 0;
        else if (mando.puesto & PAD_CROSS) {
            E.carga++;
            if (E.carga % 6 == 1) sonido_efecto(SFX_PASO, 100, 0);
            if (E.carga > 2 * E.fps) {
                E.fuego = 0;
                E.extintor = 0;
                sonido_bucle(BUCLE_FUEGO, SFX_FUEGO, 0, 0, 100);
                avanzar("Fuego apagado. Active la alarma manual.");
            }
        } else E.carga = 0;
    } else {
        E.carga = 0;
        if (est >= 0 && (mando.nuevo & PAD_CROSS)) actuar(est);
    }
    if (E.fuego && E.fin == MIS_SIGUE) {
        int d = distancia(E.g.p.x - CEL(2), E.g.p.z - FIL(1));
        sonido_bucle(BUCLE_FUEGO, SFX_FUEGO, ACOTAR(100 - d / 30, 0, 90), 0, 100);
    }

    if (E.fin == MIS_SIGUE) {
        if (E.aire <= 0) { E.aire = 0; terminar_mal("Se quedó sin aire. Con humo, avance agachado."); }
        else if (E.cubierto > 55) terminar_mal("El humo llenó el edificio.");
        else if (!--E.restan) terminar_mal("Se acabó el tiempo para controlar la incidencia.");
    }
    publicar();
    return MIS_SIGUE;
}

// ------------------------------------------------------------------ dibujo

// Placa de pared (o flotante) siempre de frente a la cámara.
static void placa(int x, int y, int z, int giro, int medio, int alto, int r, int g, int b)
{
    Vert q[4];
    int rx = coseno(giro) * medio >> 12, rz = -seno(giro) * medio >> 12, i;
    video_vertice(&q[0], x - rx, y - alto, z - rz);
    video_vertice(&q[1], x + rx, y - alto, z + rz);
    video_vertice(&q[2], x + rx, y + alto, z + rz);
    video_vertice(&q[3], x - rx, y + alto, z - rz);
    for (i = 0; i < 4; i++) {
        int k = i < 2 ? 256 : 170;
        q[i].r = (uint8_t)(r * k >> 8); q[i].g = (uint8_t)(g * k >> 8); q[i].b = (uint8_t)(b * k >> 8);
    }
    video_cara(q, 4, -1, video_capa_z((q[0].z + q[1].z) >> 1) - 3);
}

static void estaciones(const Camara *cam)
{
    // en la pared que corresponde a cada punto
    placa(CEL(6), -300, FIL(5) - 250, 0, 90, 130, E.cortado ? 90 : 255, E.cortado ? 100 : 190, E.cortado ? 120 : 40);
    if (!E.extintor && E.caso != CASO_VAPOR) placa(CEL(2), -230, FIL(7) - 230, cam->giro, 40, 100, 220, 40, 40);
    placa(CEL(9), -330, FIL(7) - 240, 0, 80, 70, E.ventilando ? 60 : 140, E.ventilando ? 230 : 150, E.ventilando ? 250 : 170);
    placa(CEL(14), -340, FIL(7) - 240, 0, 55, 55, 240, 50, 40);
    placa(CEL(5), -330, FIL(1) + 240, 0, 70, 70, E.valvula ? 90 : 230, E.valvula ? 100 : 170, E.valvula ? 110 : 40);
    placa(CEL(1), -640, FIL(6), 1024, 110, 40, 60, 230, 120);
    placa(CEL(18), -640, FIL(6), 1024, 110, 40, 60, 230, 120);
}

static void llamas(const Camara *cam)
{
    int i, k;
    if (!E.fuego) return;
    for (i = 0; i < 6; i++) {
        int x = CEL(2) - 260 + i * 105, alto = 340 + (seno(E.t * 330 + i * 1500) * 130 >> 12), z = FIL(1) - 40 + (i & 1) * 120;
        Vert t[3];
        video_vertice(&t[0], x, -alto - (i & 1) * 90, z);
        video_vertice(&t[1], x + 90, -20, z);
        video_vertice(&t[2], x - 90, -20, z);
        for (k = 0; k < 3; k++) { t[k].r = 255; t[k].g = (uint8_t)(k ? 90 : 230); t[k].b = 20; }
        video_cara_semi(t, 3, video_capa_z(t[1].z) - 70, 1);
    }
    (void)cam;
}

// Nube de bordes suaves: seis triángulos que van del color del centro a nada. El humo primero oscurece lo
// que tiene detrás y después suma su gris; el vapor solo suma, y por eso se ve blanco.
static void bocanada(int x, int y, int z, int radio, int gris, int giro, int capa_extra)
{
    static const int8_t borde[7][2] = { { 0, -8 }, { 7, -4 }, { 7, 4 }, { 0, 8 }, { -7, 4 }, { -7, -4 }, { 0, -8 } };
    Vert c, q[7], t[3];
    int rx, rz, k, i, capa, vapor = gris > 170;
    radio = radio * 4 / 3;
    rx = coseno(giro) * radio >> 12;
    rz = -seno(giro) * radio >> 12;
    video_vertice(&c, x, y, z);
    if (c.fuera & 1) return;
    capa = video_capa_z(c.z) - capa_extra;
    for (k = 0; k < 7; k++) {
        if (k == 6) q[6] = q[0];
        else video_vertice(&q[k], x + rx * borde[k][0] / 8, y + radio * borde[k][1] / 8, z + rz * borde[k][0] / 8);
        if (q[k].fuera & 1) return;
        q[k].r = q[k].g = q[k].b = 0;
    }
    // en una misma capa, lo último que se agrega se dibuja primero
    for (i = 0; i < (vapor ? 1 : 2); i++) {
        int n = i ? gris / 3 : vapor ? gris / 2 : gris * 3 / 4;
        c.r = (uint8_t)n;
        c.g = (uint8_t)(i || vapor ? n : n - 5);
        c.b = (uint8_t)(i ? n : vapor ? n + 12 : n - 9);
        for (k = 0; k < 6; k++) {
            t[0] = c; t[1] = q[k]; t[2] = q[k + 1];
            video_cara_semi(t, 3, capa, i ? 2 : 1);
        }
    }
}

static void humareda(const Camara *cam)
{
    int x, z, n = 0, s = seno(cam->giro), c = coseno(cam->giro);
    int cx = cam->x / CELDA, cz = cam->z / CELDA;
    int gris = E.caso == CASO_VAPOR ? 210 : E.dificultad ? 92 : 112;
    for (z = MAXIMO(cz - 4, 0); z <= MINIMO(cz + 4, H - 1); z++)
        for (x = MAXIMO(cx - 4, 0); x <= MINIMO(cx + 4, W - 1); x++) {
            int h = E.humo[z][x], px, pz, adelante, lado, fase = E.t * 14 + x * 900 + z * 500;
            if (h < 45 || n > 9 || ((x ^ z) & 1 && h < 200)) continue;
            px = CEL(x) + (seno(fase) * 110 >> 12); pz = CEL(z) + (coseno(fase) * 90 >> 12);
            adelante = (s * (px - cam->x) + c * (pz - cam->z)) >> 12;
            lado = (c * (px - cam->x) - s * (pz - cam->z)) >> 12;
            // lo que queda encima de la cámara taparía todo
            if (adelante < 900 || ABS(lado) > adelante + 300) continue;
            n++;
            bocanada(px, -430 + (seno(fase * 2) * 60 >> 12) - h / 3, pz, 170 + h * 2 / 3, gris, cam->giro, 30);
        }
    if (E.caso == CASO_VAPOR && !E.valvula) {       // chorro de la válvula
        int i;
        for (i = 0; i < 5; i++) {
            int edad = (E.t * 16 + i * 128) % 640;
            bocanada(CEL(5) - edad / 4, -330 - edad / 2, FIL(1) + 170 - edad / 2, 50 + edad / 4, 230, cam->giro, 40);
        }
    }
}

static void lista_protocolo(void)
{
    int i, y = 22, n = 0, hasta;
    while (pasos[E.caso][n] != P_FIN && n < 8) n++;
    hasta = E.paso < 2 ? 3 : n;                 // lo que sigue depende de lo que se vea
    video_rect_semi(204, 6, 112, 20 + (hasta < n ? 3 : hasta) * 11, 8, 10, 22, CAPA_PANEL, 0);
    texto(210, 9, "Protocolo", C_CELESTE, T_NORMAL);
    for (i = 0; i < hasta; i++, y += 11) {
        const char *s = i == 2 && E.paso < 2 ? "Según lo visto" : nombre_paso[pasos[E.caso][i]];
        if (i == E.paso) video_rect(207, y, 3, 9, 255, 186, 48, CAPA_ADORNO);
        texto(214, y, s, i < E.paso ? C_VERDE : i == E.paso ? C_AMBAR : C_GRIS, T_NORMAL);
    }
}

static void plano_chico(void)
{
    int x, z, ox, oz, x0 = 244, y0 = 190, e = 3;
    for (z = 0; z < H; z++) {
        int fila = y0 + (H - 1 - z) * e;
        for (x = 0; x < W; x++) {
            int h = E.humo[z][x];
            if (mundo_solida(x, z) || !h) continue;
            if (h > 30) video_rect(x0 + x * e, fila, e, e, 130, 130, 140, CAPA_ADORNO);
        }
    }
    for (z = 0; z < H; z++) {
        int fila = y0 + (H - 1 - z) * e, ini = -1;
        for (x = 0; x <= W; x++) {
            int muro = x < W && mundo_solida(x, z);
            if (muro && ini < 0) ini = x;
            if (!muro && ini >= 0) { video_rect(x0 + ini * e, fila, (x - ini) * e, e, 84, 100, 160, CAPA_ADORNO + 1); ini = -1; }
        }
    }
    video_rect(x0 - 2, y0 - 2, W * e + 4, H * e + 4, 8, 12, 24, CAPA_PANEL);
    objetivo(&ox, &oz);
    if ((E.t / 8) & 1) video_rect(x0 + ox * e / CELDA - 2, y0 + (H * CELDA - oz) * e / CELDA - 2, 5, 5, 255, 186, 48, CAPA_TEXTO);
    video_rect(x0 + E.g.p.x * e / CELDA - 1, y0 + (H * CELDA - E.g.p.z) * e / CELDA - 1, 3, 3, 255, 255, 255, CAPA_TEXTO);
}

static void dibujar(void)
{
    const Camara *cam = &E.g.cam;
    Camara ojos;
    int i, r, g, b, ox, oz, est, humo = E.humo[E.g.p.z / CELDA][E.g.p.x / CELDA];
    char num[32];
    video_fondo(4, 5, 10);
    video_pantalla_completa();
    video_niebla(1800 - humo * 4, 4800 - humo * 9, 24);
    if (E.pregunta) {       // en primera persona: así ninguna pared tapa lo que hay que mirar
        ojos.x = E.g.p.x; ojos.y = -430; ojos.z = E.g.p.z;
        ojos.giro = E.g.cam_giro; ojos.cabeceo = 24;
        cam = &ojos;
    }
    video_camara(cam);
    mundo_detalle(2);
    mundo_dibujar(cam, 6);
    mundo_detalle(4);
    estaciones(cam);
    llamas(cam);
    mundo_luz_en(E.g.p.x, E.g.p.z, &r, &g, &b);
    if (!E.pregunta) modelos_persona(&E.g.p, r + 50, g + 50, b + 55);
    for (i = 0; i < TRABAJADORES; i++) {
        const Persona *p = &E.obrero[i].p;
        if (E.obrero[i].a_salvo || distancia(p->x - cam->x, p->z - cam->z) > 4200) continue;
        mundo_luz_en(p->x, p->z, &r, &g, &b);
        modelos_persona(p, r + 40, g + 40, b + 40);
    }
    objetivo(&ox, &oz);
    if (E.fin == MIS_SIGUE && !E.pregunta && distancia(ox - E.g.p.x, oz - E.g.p.z) > 330) {
        Vert v;                                  // señal ámbar sobre el objetivo
        video_vertice(&v, ox, -720 + (seno(E.t * 200) * 40 >> 12), oz);
        if (!v.fuera) video_tri(v.sx - 7, v.sy - 9, v.sx + 7, v.sy - 9, v.sx, v.sy + 3, 255, 186, 48, CAPA_ADORNO + 2);
    }
    humareda(cam);

    reloj(num, E.restan / E.fps);
    texto_sombra(152, 8, num, E.restan < 30 * E.fps ? C_ROJO : C_BLANCO, T_TITULO);
    lista_protocolo();
    texto_sombra(14, 208, "Aire", E.aire < 300 ? C_ROJO : C_CELESTE, T_NORMAL);
    barra(14, 220, 80, E.aire, 1000, E.aire < 300 ? 255 : 90, E.aire < 300 ? 90 : 210, E.aire < 300 ? 70 : 255);
    plano_chico();

    est = E.pregunta || E.fin != MIS_SIGUE ? -1 : cerca();
    if (est >= 0) {
        char *p = texto_copiar(num, "Equis: ");
        texto_copiar(p, accion[est]);
        texto_centrado(160, 152, num, C_VERDE, T_NORMAL);
        video_rect_semi(160 - texto_ancho(num, T_NORMAL) / 2 - 5, 150, texto_ancho(num, T_NORMAL) + 10, 14, 8, 10, 22, CAPA_PANEL, 0);
        if (est == E_FUEGO && E.carga > 0) barra(120, 140, 80, E.carga, 2 * E.fps, 255, 255, 255);
    }
    if (E.pregunta) {
        static const char *const opcion[3] = { "Hay llamas", "Solo humo, sin llamas", "Falso aviso: es vapor" };
        texto_centrado(160, 164, "¿Qué hay en la sala?", C_AMBAR, T_NORMAL);
        for (i = 0; i < 3; i++) {
            texto_centrado(160, 180 + i * 12, opcion[i], i == E.sel ? C_BLANCO : C_GRIS, T_NORMAL);
            if (i == E.sel) video_rect(84, 179 + i * 12, 152, 12, 40, 60, 140, CAPA_PANEL - 1);
        }
        video_rect(72, 158, 176, 62, 10, 12, 26, CAPA_PANEL);
        video_marco(72, 158, 176, 62, 255, 186, 48, CAPA_ADORNO);
    } else if (E.fin == MIS_SIGUE) aviso_dibujar(&E.aviso, 166);
    else {
        cartel(E.fin == MIS_GANADA ? "Incidencia cerrada" : "Incidencia sin control", E.fin == MIS_GANADA ? C_VERDE : C_ROJO, 70);
        aviso_dibujar(&E.aviso, 166);
    }
}

static void terminar(Resultado *res)
{
    int usado = E.cuadros / E.fps, quedan = E.restan / E.fps;
    char *p;
    res->tiempo = usado;
    res->puntaje = 0;
    res->calificacion = 0;
    if (E.fin == MIS_GANADA) {
        res->puntaje = MAXIMO(100, 1000 + quedan * 15 + E.aire - E.errores * 400 + (E.dificultad ? 1000 : 0));
        res->calificacion = E.errores == 0 && usado <= 100 && E.aire >= 500 ? 4 : E.errores <= 1 && usado <= 160 ? 3 : E.errores <= 3 ? 2 : 1;
    }
    p = texto_copiar(E.resumen[0], "Caso: ");
    texto_copiar(p, E.caso == CASO_LLAMAS ? "fuego eléctrico" : E.caso == CASO_HUMO ? "humo sin llamas" : "vapor, falso aviso");
    p = texto_copiar(E.resumen[1], "Pasos equivocados: ");
    texto_numero(p, E.errores, 1);
    p = texto_copiar(E.resumen[2], "Aire restante: ");
    p += texto_numero(p, E.aire / 10, 1);
    texto_copiar(p, " %");
    res->detalle[0] = E.resumen[0];
    res->detalle[1] = E.resumen[1];
    res->detalle[2] = E.resumen[2];
    res->n_detalle = 3;
    res->comentario = E.fin != MIS_GANADA ? "Siga la lista de la derecha y avance agachado donde haya humo."
                    : E.errores == 0 ? "Protocolo completo y en orden. Así se trabaja." : "Controlado. Repase el orden del protocolo.";
}

static void vista_previa(const Rect *r, int t)
{
    Camara cam = { CEL(4) + 160, -640, FIL(3) - 200, 3540, 320 };
    int i;
    if (mundo_mapa() != &mapa) mundo_cargar(&mapa);
    video_ventana(r->x, r->y, r->w, r->h, r->w * 5 / 8);
    video_niebla(2400, 5600, 100);
    mundo_detalle(1);
    video_camara(&cam);
    mundo_dibujar(&cam, 6);
    mundo_detalle(4);
    for (i = 0; i < 7; i++) {        // humo que sube desde los equipos
        int edad = (t * 5 + i * 97) % 640;
        bocanada(CEL(2) + (seno(i * 640 + edad * 3) * (edad / 4) >> 12), -160 - edad / 2, FIL(1) - 40, 140 + edad / 3, 180 - edad / 8, cam.giro, 30);
    }
    video_pantalla_completa();
}

static const char *const lineas[] = {
    "El detector de la sala eléctrica marca humo.",
    "Antes de actuar hay que comprobar qué está pasando.",
};

static const char *const controles[] = {
    "Cruceta / palanca", "Caminar",
    "Cuadrado", "Mantener: agacharse",
    "Equis", "Actuar y responder",
    "L1 / R1", "Girar la cámara",
    "Start", "Pausa",
};

const Mision mision_humo = {
    "humo", "Alarmas", MOD_ALARMAS, 1, "Humo en sala eléctrica", "Sala eléctrica",
    lineas, 2,
    "Siga el protocolo en orden y que nadie quede dentro.",
    { "5 minutos", "3:45 y sin luces" },
    controles, 5,
    iniciar, actualizar, dibujar, vista_previa, terminar,
};
