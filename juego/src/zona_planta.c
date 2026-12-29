// Zona Alarmas · Planta (niveles 7 a 9): vapor, caldera, pulsador, tableros de luz, faroles y decorado;
// despertadores, resorte y sombrilla; y lo propio de cada nivel.
#include <stddef.h>
#include <psxpad.h>
#include "consola.h"
#include "zonas.h"
#include "juego.h"
#include "beto.h"
#include "tejon.h"
#include "mapache.h"
#include "aparatos.h"
#include "mecanismos.h"
#include "personajes.h"
#include "mando.h"
#include "sonido.h"
#include "texto.h"
#include "camara.h"
#include "escena.h"

#define AROS 5
#define SUBE_VAPOR 480          // dieciseisavos por paso (25 unidades netas: 3 m/s)
#define PLANEO 68               // con la gravedad de un paso queda en 1,2 m/s
#define IMPULSO 1515            // resorte: 3,5 m
#define IMPULSO_GRANDE 1810     // cayendo desde más de 2 m: 5 m
#define TIMBRE_DESDE 120        // el despertador suena a los 4 s...
#define TIMBRE_HASTA 270        // ...durante 5 s
#define TIMBRE_RADIO 4608       // 18 m

int g_reintentos, g_destrabados, g_m2_x, g_m2_z, g_m2_estado;
int g_silbato;                  // la caldera está silbando: tapa todos los ruidos
int g_circuitos;                // bit por circuito encendido
int g_resorte_puesto, g_resorte_x, g_resorte_y, g_resorte_z, g_saltos, g_saltos_grandes, g_planea;
int g_reloj_estado, g_reloj_x, g_reloj_z, g_relojes;           // el primer despertador y los que quedan en la mano
int g_caidas, g_ruidos, g_aro_radio, g_zona_punto_y;

static int paso_nivel;                  // pasos desde que empezó el nivel
static int16_t cuenta[OBJETOS_MAX];     // vapor: su reloj; pulsador: lo que le falta

static int cerca_de(const Objeto *o, int radio)
{
    return distancia(o->x - beto.x, o->z - beto.z) < radio && ABS(o->y - beto.y) < 220;
}

// Punto del mundo (y arriba) a la pantalla; 0 si no se ve.
static int en_pantalla(Vert *v, int x, int y, int z)
{
    video_vertice(v, x, -y, z);
    return v->z > 240 && v->sx > -40 && v->sx < 360 && v->sy > -40 && v->sy < 280;
}

// Cuadrilátero que suma luz. xy en el orden de la GPU. Un solo polígono y su modo de mezcla: barato.
static void suma(const int16_t *xy, int r, int g, int b, int capa)
{
    POLY_F4 *f = video_reservar(sizeof(POLY_F4));
    DR_TPAGE *modo;
    if (!f) return;
    setPolyF4(f);
    setSemiTrans(f, 1);
    setRGB0(f, r, g, b);
    setXY4(f, xy[0], xy[1], xy[2], xy[3], xy[4], xy[5], xy[6], xy[7]);
    video_agregar(capa, f);
    modo = video_reservar(sizeof(DR_TPAGE));
    if (!modo) return;
    setDrawTPage(modo, 0, 1, getTPage(0, 1, 640, 0));
    video_agregar(capa, modo);
}

// Nubecita redonda (vapor, humo del silbato, resplandores).
static void bocanada(int x, int y, int z, int radio, int r, int g, int b)
{
    Vert c;
    int rr, a, m;
    int16_t p[8];
    if (!en_pantalla(&c, x, y, z) || c.z > 3600) return;
    rr = radio * 200 / c.z + 1; a = rr / 2; m = rr * 7 / 8;
    p[0] = (int16_t)(c.sx - a); p[1] = (int16_t)(c.sy - m); p[2] = (int16_t)(c.sx + a); p[3] = (int16_t)(c.sy - m);
    p[4] = (int16_t)(c.sx - rr); p[5] = c.sy; p[6] = (int16_t)(c.sx + rr); p[7] = c.sy;
    suma(p, r, g, b, video_capa_z(c.z - 60));
    p[0] = p[4]; p[1] = p[5]; p[2] = p[6]; p[3] = p[7];
    p[4] = (int16_t)(c.sx - a); p[5] = (int16_t)(c.sy + m); p[6] = (int16_t)(c.sx + a); p[7] = p[5];
    suma(p, r, g, b, video_capa_z(c.z - 60));
}

// Rótulo chico sobre un objeto, cuando Beto está al lado.
static void rotulo(int x, int y, int z, const char *s)
{
    Vert v;
    int w;
    if (g_pantalla != P_JUEGO || !en_pantalla(&v, x, y, z)) return;
    w = texto_ancho(s, T_NORMAL);
    texto_centrado(ACOTAR(v.sx, w / 2 + 6, 314 - w / 2), ACOTAR(v.sy, 34, 180), s, C_BLANCO, T_NORMAL);
    video_rect_semi(ACOTAR(v.sx, w / 2 + 6, 314 - w / 2) - w / 2 - 4, ACOTAR(v.sy, 34, 180) - 4, w + 8, 17, 10, 14, 30, CAPA_PANEL, 0);
}

// ================================================================ vapor

// Con dura=0 no tiene ritmo: es un atajo que abre una palanca.
static int vapor_abierto(int i, const Objeto *o)
{
    int k;
    if (o->p[2]) return (cuenta[i] + o->p[3]) % MAXIMO(o->p[1], 1) < o->p[2];
    for (k = 0; k < g_niv->n_objetos; k++)
        if (g_niv->objetos[k].tipo == OBJ_PALANCA && g_niv->objetos[k].p[0] == i && mecanismos_activo(k)) return 1;
    return 0;
}

static void vapor_iniciar(int i, const Objeto *o) { (void)o; cuenta[i] = 0; }

static void vapor_paso(int i, const Objeto *o)
{
    int tope = o->p[4] * PASO_ALTURA, abre = vapor_abierto(i, o), antes;
    antes = abre;
    cuenta[i] = (int16_t)((cuenta[i] + 1) % MAXIMO(o->p[1], 1));
    abre = vapor_abierto(i, o);
    if (abre && !antes) juego_efecto_en(SFX_VAPOR, o->x, o->z, 90);
    if (!abre || beto.estado == B_ATRAPADO || beto.estado == B_HUNDE || beto.estado == B_CUELGA || beto.estado == B_TREPA) return;
    if (distancia(o->x - beto.x, o->z - beto.z) > 150 || beto.y < o->y - 40 || beto.y > tope + 100) return;
    if (aparatos_tiene(AP_SOMBRILLA)) {
        if (!(mando.puesto & PAD_CROSS)) return;
        beto.vy = beto.y < tope - 24 ? SUBE_VAPOR : 80;          // arriba se queda flotando
        if (beto.en_suelo) { beto.en_suelo = 0; beto.margen = 0; beto.estado = B_SALTA; beto.t = 0; }
        beto.saltando = 0; beto.cima = beto.y;
        g_planea = 2;
    } else if (beto.en_suelo && beto.y < o->y + 80) {            // sin sombrilla, quema los pies
        int dx = beto.x - o->x, dz = beto.z - o->z, d = MAXIMO(distancia(dx, dz), 1);
        if (!dx && !dz) { dz = -1; d = 1; }
        beto.en_suelo = 0; beto.margen = 0; beto.saltando = 0; beto.estado = B_SALTA; beto.t = 0;
        beto.vy = 560; beto.vx = dx * 420 / d; beto.vz = dz * 420 / d; beto.cima = beto.y;
        sonido_efecto(SFX_SALTO, 90, 0);
        juego_aviso("¡Quema! Espere a que el chorro pare.", 60);
    }
}

static void vapor_dibujar(int i, const Objeto *o)
{
    int k, tope = o->p[4] * PASO_ALTURA, alto = MAXIMO(tope - o->y, 256), t = cuenta[i];
    if (vapor_abierto(i, o)) {
        int n = ACOTAR(alto / 340, 3, 7);
        for (k = 0; k < n; k++) {
            int h = (t * 36 + k * alto / n) % alto;
            bocanada(o->x + (seno(k * 900 + t * 120) * 50 >> 12), o->y + h, o->z + (coseno(k * 700 + t * 90) * 50 >> 12),
                     80 + h * 50 / alto, 54, 70, 78);
        }
    } else {
        int falta = MAXIMO(o->p[1], 1) - (t + o->p[3]) % MAXIMO(o->p[1], 1);
        if (o->p[2] && falta < 24)                               // avisa antes de abrir
            for (k = 0; k < 3; k++)
                bocanada(o->x + (k - 1) * 60, o->y + 40 + ((t * 9 + k * 40) % 90), o->z, 44, 50, 62, 68);
    }
    // una rayita marca hasta dónde sube
    if (aparatos_tiene(AP_SOMBRILLA) && distancia(o->x - beto.x, o->z - beto.z) < 900) {
        Vert a, b;
        if (en_pantalla(&a, o->x - 90, tope, o->z) && en_pantalla(&b, o->x + 90, tope, o->z))
            video_linea_3d(&a, &b, CAPA_MUNDO, 150, 230, 240, 0);
    }
}

static const char *vapor_ayuda(int i, const Objeto *o)
{
    (void)i;
    if (!cerca_de(o, 250)) return NULL;
    return aparatos_tiene(AP_SOMBRILLA) ? "Mantenga Equis sobre el chorro para subir" : "Chorro de vapor: quema cuando sale";
}

// ================================================================ caldera que silba

#define SILBA_CADA 600          // 20 s
#define SILBA_DESDE 450         // los últimos 5 s de cada vuelta

static void caldera_iniciar(int i, const Objeto *o) { (void)i; (void)o; g_silbato = 0; }

static void caldera_paso(int i, const Objeto *o)
{
    int t = paso_nivel % SILBA_CADA;
    (void)i;
    g_silbato = t >= SILBA_DESDE;
    if (g_silbato && !((t - SILBA_DESDE) % 24)) sonido_efecto(SFX_SILBATO, ACOTAR(120 - distancia(o->x - beto.x, o->z - beto.z) / 90, 55, 120), 0);
}

static void caldera_dibujar(int i, const Objeto *o)
{
    int t = paso_nivel % SILBA_CADA, k, tiembla = t >= SILBA_DESDE - 60 ? ((t & 2) ? 9 : -9) : 0;
    (void)i;
    modelo_dibujar(MODELO_CALDERA, o->x + tiembla, o->y, o->z, o->giro, 0, 256);
    if (t >= SILBA_DESDE)
        for (k = 0; k < 7; k++) {
            int h = (t * 22 + k * 80) % 560;
            bocanada(o->x + 90 + (seno(k * 600 + t * 80) * (40 + h / 4) >> 12), o->y + 540 + h, o->z, 60 + h / 5, 90, 96, 100);
        }
    if (g_silbato && !hay_panel()) {
        const char *s = "¡La caldera silba! No se oye nada.";
        int w = texto_ancho(s, T_NORMAL) + 12;
        texto_centrado(160, 36, s, (paso_nivel & 8) ? C_BLANCO : C_AMBAR, T_NORMAL);
        video_rect_semi(160 - w / 2, 32, w, 17, 10, 14, 30, CAPA_PANEL, 0);
    }
}

// ================================================================ pulsador con tiempo (abre lo que tenga enlazado)

static void pulsador_iniciar(int i, const Objeto *o) { (void)o; cuenta[i] = 0; }

static void pulsador_paso(int i, const Objeto *o)
{
    if (cuenta[i] > 0) {
        cuenta[i]--;
        if (!(cuenta[i] % 8)) juego_efecto_en(SFX_CERRADURA, o->x, o->z, 80);
    }
    mecanismos_poner(i, cuenta[i] > 0);
}

static void pulsador_dibujar(int i, const Objeto *o)
{
    modelo_dibujar(MODELO_PULSADOR, o->x, o->y, o->z, o->giro, cuenta[i] > 0 ? EXPR_CONTENTA : EXPR_NEUTRA, 256);
}

static const char *pulsador_ayuda(int i, const Objeto *o)
{
    (void)i;
    return cerca_de(o, 230) ? "Cuadrado: pulsar (dura poco y oye el ruido)" : NULL;
}

static int pulsador_usar(int i, const Objeto *o)
{
    if (!cerca_de(o, 230)) return 0;
    cuenta[i] = o->p[1];
    beto_accion(B_APARATO);
    sonido_efecto(SFX_PALANCA, 100, 0);
    return 1;
}

// ================================================================ luces

#define ZONAS_LUZ 8
static const Objeto *zonas_luz[ZONAS_LUZ];
static int n_zonas_luz;
// La luz va por sectores de 4x4 m: el circuito de un punto es el de su sector.
static int circuito_en(int x, int z)
{
    int i;
    for (i = 0; i < n_zonas_luz; i++) {
        const Objeto *o = zonas_luz[i];
        int x0 = o->x - 128, z0 = o->z - 128;
        int cx = (x & ~1023) + 512, cz = (z & ~1023) + 512;
        if (cx >= x0 && cx < x0 + o->p[2] * 256 && cz >= z0 && cz < z0 + o->p[3] * 256) return o->p[1];
    }
    return -1;
}

static int encendido(int c) { return c < 0 || (g_circuitos >> c & 1); }
static int oscuro(int x, int z) { return !encendido(circuito_en(x, z)); }

static int noche;                // las cámaras: todo en verde, lo encendido más claro

static void poner_luces(int r, int g, int b)
{
    int sx, sz, nsx = (g_niv->ancho + 3) / 4, nsz = (g_niv->alto + 3) / 4;
    for (sz = 0; sz < nsz; sz++)
        for (sx = 0; sx < nsx; sx++) {
            int s = sz * nsx + sx, on = !oscuro(sx * 1024 + 512, sz * 1024 + 512) && !noche;
            if (s >= SECTORES_MAX) return;
            int claro = noche && !oscuro(sx * 1024 + 512, sz * 1024 + 512) ? 56 : 0;
            g_luz_sector[s][0] = (uint8_t)(on ? 128 : r + claro / 2);
            g_luz_sector[s][1] = (uint8_t)(on ? 128 : g + claro);
            g_luz_sector[s][2] = (uint8_t)(on ? 128 : b + claro / 2);
        }
}

static void luces(void) { poner_luces(44, 56, 96); }        // azul de noche: se distinguen pisos y muros

static void alternar(const Objeto *o)
{
    g_circuitos ^= 1 << o->p[1];
    sonido_efecto(SFX_APAGON, 110, 0);
    luces();
}

static void luzona_iniciar(int i, const Objeto *o)
{
    (void)i;
    if (n_zonas_luz < ZONAS_LUZ) zonas_luz[n_zonas_luz++] = o;
}

static void tablero_dibujar(int i, const Objeto *o)
{
    (void)i;
    modelo_dibujar(MODELO_TABLERO, o->x, o->y, o->z, o->giro, encendido(o->p[1]) ? EXPR_CONTENTA : EXPR_NEUTRA, 256);
    // su lucecita se ve también a oscuras
    bocanada(o->x + (seno(o->giro) * 70 >> 12), o->y + 124, o->z + (coseno(o->giro) * 70 >> 12), 40,
             encendido(o->p[1]) ? 30 : 110, encendido(o->p[1]) ? 120 : 30, 30);
}

static const char *tablero_ayuda(int i, const Objeto *o)
{
    static const char *const si[4] = { "Cuadrado: apagar la oficina", "Cuadrado: apagar las calderas", "Cuadrado: apagar el depósito", "Cuadrado: apagar el cuarto" };
    static const char *const no[4] = { "Cuadrado: encender la oficina", "Cuadrado: encender las calderas", "Cuadrado: encender el depósito", "Cuadrado: encender el cuarto" };
    (void)i;
    return cerca_de(o, 300) ? (encendido(o->p[1]) ? si : no)[o->p[1] & 3] : NULL;
}

static int tablero_usar(int i, const Objeto *o)
{
    (void)i;
    if (!cerca_de(o, 300)) return 0;
    alternar(o);
    beto_accion(B_APARATO);
    return 1;
}

static void tablero_accionar(int i, const Objeto *o) { (void)i; alternar(o); }

static void foco_dibujar(int i, const Objeto *o)
{
    int on = encendido(o->p[1]);
    (void)i;
    modelo_dibujar(MODELO_FOCO, o->x, o->y, o->z, 0, on ? EXPR_CONTENTA : EXPR_NEUTRA, 256);
    if (on) {
        bocanada(o->x, o->y + 310, o->z, 150, 70, 62, 20);
        bocanada(o->x, o->y + 8, o->z, 300, 24, 22, 8);
    }
}

// ================================================================ decorado (solo hasta 13 m)

static void deco_dibujar(int i, const Objeto *o)
{
    (void)i;
    if (figura_profundidad(o->x, o->y, o->z) > 2700) return;
    sombra_dibujar(o->x, o->y, o->z, o->tipo == OBJ_TANQUE ? 150 : 0);
    modelo_dibujar(o->tipo == OBJ_TANQUE ? MODELO_TANQUE : o->tipo == OBJ_MAQUINA ? MODELO_MAQUINA
                   : o->tipo == OBJ_BANCO ? MODELO_BANCO : o->tipo == OBJ_TUBERIA ? MODELO_TUBERIA : MODELO_TUBOS,
                   o->x, o->y, o->z, o->giro, 0, 256);
}

// ================================================================ luz giratoria de alarma

static void giro_dibujar(int i, const Objeto *o)
{
    int a = paso_nivel * 130 + i * 900, k;
    Vert v[3];
    if (figura_profundidad(o->x, o->y, o->z) > 2700) return;
    modelo_dibujar(MODELO_BALIZA_GIRO, o->x, o->y, o->z, a & 4095, 0, 256);
    for (k = -1; k <= 1; k += 2) {
        int d = a + (k > 0 ? 2048 : 0), ok;
        ok = en_pantalla(&v[0], o->x, o->y + 272, o->z);
        ok &= en_pantalla(&v[1], o->x + (seno(d - 160) * 420 >> 12), o->y + 230, o->z + (coseno(d - 160) * 420 >> 12));
        ok &= en_pantalla(&v[2], o->x + (seno(d + 160) * 420 >> 12), o->y + 230, o->z + (coseno(d + 160) * 420 >> 12));
        if (!ok) continue;
        v[0].r = 110; v[0].g = 56; v[0].b = 10;
        v[1].r = v[2].r = 8; v[1].g = v[2].g = 4; v[1].b = v[2].b = 0;
        video_cara_semi(v, 3, video_capa_z((v[0].z + v[1].z + v[2].z) / 3 - 60), 1);
    }
}

// ================================================================ despertadores

enum { R_MANO, R_AIRE, R_SUELO };
static struct { int estado, x, y, z, vx, vy, vz, t, apaga; } reloj[2];

static int suena(int k) { return reloj[k].estado != R_MANO && reloj[k].t >= TIMBRE_DESDE && reloj[k].t < TIMBRE_HASTA; }

static int en_mano(void) { return (reloj[0].estado == R_MANO) + (reloj[1].estado == R_MANO); }

static void relojes_a_la_mano(void) { reloj[0].estado = reloj[1].estado = R_MANO; reloj[0].t = reloj[1].t = 0; }

static void reloj_usar(void)
{
    int k, moviendo = distancia(beto.vx, beto.vz) > 150, sx = seno(beto.giro), cz = coseno(beto.giro);
    for (k = 0; k < 2 && reloj[k].estado != R_MANO; k++) {}
    if (k == 2) {                       // ninguno en la mano: Vigi trae los que ya callaron
        int n = 0;
        for (k = 0; k < 2; k++)
            if (!suena(k) && reloj[k].t >= TIMBRE_HASTA) { reloj[k].estado = R_MANO; n++; }
        juego_aviso(n ? "Vigi le alcanza los despertadores." : "Espere a que terminen de sonar.", 60);
        return;
    }
    reloj[k].t = reloj[k].apaga = 0;
    reloj[k].x = beto.x; reloj[k].z = beto.z; reloj[k].y = beto.y;
    reloj[k].vx = reloj[k].vy = reloj[k].vz = 0;
    if (moviendo) {                     // corriendo o caminando: se lanza, unos 6 m
        reloj[k].estado = R_AIRE;
        reloj[k].y += 200;
        reloj[k].vx = sx * 74 >> 12; reloj[k].vz = cz * 74 >> 12; reloj[k].vy = 42;
        beto_accion(B_LANZA);
        juego_efecto_en(SFX_SILBIDO_VUELO, beto.x, beto.z, 70);
    } else {
        int x = beto.x + (sx * 120 >> 12), z = beto.z + (cz * 120 >> 12);
        if (nivel_piso(x, z) > beto.y + 70 || fisica_en_caja(x, beto.y + 60, z, 20)
            || nivel_material(x, z) == MAT_AGUA || nivel_material(x, z) == MAT_FOSO) { x = beto.x; z = beto.z; }
        reloj[k].x = x; reloj[k].z = z; reloj[k].y = suelo_en(x, z, beto.y + 64, 20, NULL);
        reloj[k].estado = R_SUELO;
        beto_accion(B_APARATO);
        juego_efecto_en(SFX_OBJETO, x, z, 80);
    }
}

static void espantar(int x, int z)
{
    int i;
    for (i = 0; i < n_mapaches; i++) {
        Mapache *m = &mapaches[i];
        if ((m->estado != M_COME && m->estado != M_SIGUE && m->estado != M_VUELVE && m->estado != M_QUIETO)
            || distancia(m->x - x, m->z - z) > 768) continue;
        m->estado = M_SUSTO; m->t = 0; m->atascado = 0;
        ruta_cancelar(&m->ruta);
        juego_efecto_en(SFX_CHILLIDO, m->x, m->z, 80);
    }
}

static void reloj_paso(void)
{
    int k;
    for (k = 0; k < 2; k++) {
        if (reloj[k].estado == R_MANO) continue;
        if (reloj[k].t < 30000) reloj[k].t++;
        if (reloj[k].estado == R_AIRE) {
            int nx = reloj[k].x + reloj[k].vx, nz = reloj[k].z + reloj[k].vz, piso;
            if (nivel_piso(nx, nz) > reloj[k].y + 32 || fisica_en_caja(nx, reloj[k].y + 30, nz, 30)) reloj[k].vx = reloj[k].vz = 0;
            else { reloj[k].x = nx; reloj[k].z = nz; }
            reloj[k].vy = MAXIMO(reloj[k].vy - 5, -64);
            reloj[k].y += reloj[k].vy;
            piso = suelo_en(reloj[k].x, reloj[k].z, reloj[k].y + 40 - reloj[k].vy, 0, NULL);
            if (reloj[k].vy <= 0 && reloj[k].y <= piso) {
                int m = nivel_material(reloj[k].x, reloj[k].z);
                if ((m == MAT_AGUA || m == MAT_FOSO) && piso == nivel_piso(reloj[k].x, reloj[k].z)) {
                    reloj[k].estado = R_MANO;
                    juego_aviso("El despertador se hundió. Vigi manda otro.", 80);
                    continue;
                }
                reloj[k].y = piso; reloj[k].estado = R_SUELO;
                juego_efecto_en(SFX_PLACA, reloj[k].x, reloj[k].z, 90);
            }
        } else {
            int c = nivel_cinta(reloj[k].x, reloj[k].z);
            if (c && reloj[k].y == nivel_piso(reloj[k].x, reloj[k].z)) {
                int nx = reloj[k].x + (c == DIR_E ? 8 : c == DIR_O ? -8 : 0), nz = reloj[k].z + (c == DIR_N ? 8 : c == DIR_S ? -8 : 0);
                if (!fisica_en_caja(nx, reloj[k].y + 30, nz, 30) && nivel_piso(nx, nz) <= reloj[k].y) { reloj[k].x = nx; reloj[k].z = nz; }
            }
        }
        if (suena(k)) {
            int t = reloj[k].t - TIMBRE_DESDE;
            if (!(t % 30)) juego_efecto_en(SFX_DESPERTADOR, reloj[k].x, reloj[k].z, 127);
            if (!(t % 60)) juego_ruido(reloj[k].x, reloj[k].y, reloj[k].z, TIMBRE_RADIO);
            if (!t) espantar(reloj[k].x, reloj[k].z);
            // Don Tejón, si lo encuentra, lo apaga de un manotazo
            if (distancia(tejon.x - reloj[k].x, tejon.z - reloj[k].z) < 230 && ABS(tejon.y - reloj[k].y) < 200) {
                if (++reloj[k].apaga > 45) {
                    reloj[k].t = TIMBRE_HASTA;
                    juego_efecto_en(SFX_GOLPE, reloj[k].x, reloj[k].z, 100);
                    juego_nube(reloj[k].x, reloj[k].y + 60, reloj[k].z, 6, 8, MOTA_CHISPA);
                }
            }
        }
        if ((mando.nuevo & PAD_SQUARE) && beto.en_suelo && !beto.cargando && mapache_a_mano() < 0 && reloj[k].estado == R_SUELO
            && distancia(reloj[k].x - beto.x, reloj[k].z - beto.z) < 180 && ABS(reloj[k].y - beto.y) < 120) {
            reloj[k].estado = R_MANO; reloj[k].t = 0;
            sonido_efecto(SFX_OBJETO, 90, 0);
            mando.nuevo &= ~PAD_SQUARE;
        }
    }
    g_reloj_estado = reloj[0].estado == R_MANO ? 0 : suena(0) ? 2 : reloj[0].t >= TIMBRE_HASTA ? 3 : 1;
    g_reloj_x = reloj[0].x; g_reloj_z = reloj[0].z; g_relojes = en_mano();
}

static void reloj_dibujar(void)
{
    int k;
    for (k = 0; k < 2; k++) {
        int salta;
        if (reloj[k].estado == R_MANO) continue;
        salta = suena(k) ? ((reloj[k].t & 3) < 2 ? 30 : 0) : 0;
        sombra_dibujar(reloj[k].x, reloj[k].y, reloj[k].z, 64);
        modelo_dibujar(MODELO_DESPERTADOR, reloj[k].x, reloj[k].y + salta, reloj[k].z,
                       reloj[k].estado == R_AIRE ? reloj[k].t * 300 : (camara.giro + 2048) & 4095, 0, 256);
        if (suena(k)) rotulo(reloj[k].x + ((reloj[k].t & 4) ? 60 : -60), reloj[k].y + 260, reloj[k].z, "¡RIIING!");
        else if (reloj[k].estado == R_SUELO && distancia(reloj[k].x - beto.x, reloj[k].z - beto.z) < 180) {
            char s[24] = "Suena en 0 s";
            if (reloj[k].t < TIMBRE_DESDE) { s[9] = (char)('1' + (TIMBRE_DESDE - 1 - reloj[k].t) / 30); rotulo(reloj[k].x, reloj[k].y + 260, reloj[k].z, s); }
            else rotulo(reloj[k].x, reloj[k].y + 260, reloj[k].z, "Cuadrado: recoger");
        }
    }
}

static void reloj_icono(int x, int y)
{
    char n[8];
    video_rect(x + 9, y + 11, 16, 16, 240, 240, 232, CAPA_ADORNO - 1);
    video_rect(x + 7, y + 9, 20, 20, 226, 70, 58, CAPA_ADORNO);
    video_rect(x + 16, y + 13, 2, 7, 40, 34, 48, CAPA_TEXTO);
    video_rect(x + 16, y + 19, 6, 2, 40, 34, 48, CAPA_TEXTO);
    video_rect(x + 7, y + 4, 6, 5, 250, 204, 56, CAPA_ADORNO);
    video_rect(x + 21, y + 4, 6, 5, 250, 204, 56, CAPA_ADORNO);
    texto_numero(n, en_mano(), 1);
    texto(x + 27, y + 22, n, en_mano() ? C_BLANCO : C_ROJO, T_NORMAL);
}

// ================================================================ resorte

static struct { int puesto, x, y, z, baja; } res;
static int antes_en_suelo, alto_salto;          // lo más alto desde que Beto dejó el suelo

// salto grande: se recuerda desde dónde se saltó para repetirlo en el sitio si sale mal
static struct { int x, y, z; } huella[8], salida;
static int sig_huella, saltando_grande, volando;      // volando: en el aire por el resorte; ahí no se lo atrae

static void volver_a_la_salida(void)
{
    beto.x = salida.x; beto.y = salida.y; beto.z = salida.z;
    beto.fx = beto.x << 4; beto.fy = beto.y << 4; beto.fz = beto.z << 4;
    beto.vx = beto.vy = beto.vz = 0;
    beto.en_suelo = 1; beto.cima = beto.suelo_y = beto.y; beto.estado = B_QUIETO; beto.t = 0;
    saltando_grande = 0; alto_salto = beto.y; g_reintentos++;
    juego_aviso("Casi. Otra vez desde aquí.", 60);
}

static void resorte_iniciar(void) { res.puesto = res.baja = 0; antes_en_suelo = 1; alto_salto = 0; g_saltos = g_saltos_grandes = 0; }
static void resorte_reponer(void) { res.puesto = 0; antes_en_suelo = 1; }

static void resorte_usar(void)
{
    int x, z;
    if (res.puesto) {
        res.puesto = 0;
        sonido_efecto(SFX_OBJETO, 90, 0);
        juego_aviso("El resorte vuelve a su mochila.", 60);
        return;
    }
    x = beto.x + (seno(beto.giro) * 170 >> 12);
    z = beto.z + (coseno(beto.giro) * 170 >> 12);
    if (nivel_piso(x, z) > beto.y + 70 || fisica_en_caja(x, beto.y + 60, z, 40)
        || nivel_material(x, z) == MAT_AGUA || nivel_material(x, z) == MAT_FOSO) { x = beto.x; z = beto.z; }
    res.x = x; res.z = z; res.y = suelo_en(x, z, beto.y + 64, 20, NULL);
    res.puesto = 1; res.baja = 0;
    beto_accion(B_APARATO);
    juego_efecto_en(SFX_CERRADURA, x, z, 90);
}

static void lanzar_beto(int grande)
{
    beto.en_suelo = 0; beto.margen = 0; beto.saltando = 0; beto.pedido = 0;
    beto.estado = B_SALTA; beto.t = 0;
    beto.vy = grande ? IMPULSO_GRANDE : IMPULSO;
    beto.y = res.y + 40; beto.fy = beto.y << 4; beto.cima = beto.y;
    beto.fig.aplaste = 60;
    res.baja = 10;
    g_saltos++;
    if (grande) { g_saltos_grandes++; juego_aviso("¡Salto grande!", 40); }
    juego_efecto_en(SFX_RESORTE, res.x, res.z, 127);
    juego_nube(res.x, res.y + 60, res.z, grande ? 10 : 6, 10, MOTA_POLVO);
}

static void resorte_paso(void)
{
    int i, listo = beto.estado != B_ATRAPADO && beto.estado != B_HUNDE && beto.estado != B_CUELGA && beto.estado != B_TREPA;
    static int lanzado_cajon = -1, cajon_t, cajon_dx, cajon_dz;
    if (res.baja) res.baja--;
    if (beto.en_suelo) volando = 0;
    // cayendo desde arriba, el resorte "atrae": no hace falta puntería (salvo si viene de rebotar en él)
    if (res.puesto && listo && !volando && !beto.en_suelo && beto.vy < 0 && alto_salto - res.y >= 512 && beto.y > res.y
        && distancia(beto.x - res.x, beto.z - res.z) < 480) {
        beto.x += (res.x - beto.x) / 6; beto.z += (res.z - beto.z) / 6;
        beto.fx = beto.x << 4; beto.fz = beto.z << 4;
    }
    if (listo && beto.en_suelo && antes_en_suelo) {
        huella[sig_huella].x = beto.x; huella[sig_huella].y = beto.y; huella[sig_huella].z = beto.z;
        sig_huella = (sig_huella + 1) & 7;
    }
    if (!beto.en_suelo && antes_en_suelo) {                 // dejó el piso: de dónde salió (un poco antes del borde)
        int h = (sig_huella + 2) & 7;
        if (!saltando_grande && huella[h].y - res.y >= 512) { salida.x = huella[h].x; salida.y = huella[h].y; salida.z = huella[h].z; }
    }
    if (res.puesto && listo && beto.en_suelo && !antes_en_suelo) {
        if (ABS(beto.y - res.y) < 90 && distancia(beto.x - res.x, beto.z - res.z) < 320) {
            int grande = alto_salto - res.y >= 512;
            lanzar_beto(grande);
            saltando_grande = grande; volando = 1;
        } else if (salida.y - res.y >= 512 && distancia(salida.x - res.x, salida.z - res.z) < 1500
                   && beto.y < salida.y - 384 && (saltando_grande ? beto.y <= res.y + 64 : 1)) {
            volver_a_la_salida();
        } else saltando_grande = 0;
        if (!saltando_grande && beto.y >= salida.y) salida.y = -30000;
    }
    alto_salto = beto.en_suelo ? beto.y : MAXIMO(alto_salto, beto.y);
    antes_en_suelo = beto.en_suelo;
    if (res.puesto) {
        for (i = 0; i < n_mapaches; i++) {          // los mapaches salen disparados hacia donde apunta
            Mapache *m = &mapaches[i];
            if ((m->estado != M_SIGUE && m->estado != M_VUELVE && m->estado != M_QUIETO && m->estado != M_ATURDIDO)
                || distancia(m->x - res.x, m->z - res.z) > 110 || ABS(m->y - res.y) > 60) continue;
            m->estado = M_VUELA; m->t = 0; m->y = res.y + 80;
            m->vx = beto.x > res.x + 90 ? -24 : beto.x < res.x - 90 ? 24 : 0;
            m->vz = m->vx ? 0 : beto.z > res.z ? -24 : 24;
            m->vy = 80;
            ruta_cancelar(&m->ruta);
            res.baja = 10;
            juego_efecto_en(SFX_RESORTE, res.x, res.z, 110);
        }
        for (i = 0; i < n_moviles; i++) {           // y los cajones que se le arriman
            Movil *c = &moviles[i];
            if (c->tipo != MOV_CAJON || c->estado != CAJ_QUIETO || distancia(c->x - res.x, c->z - res.z) > 120 || ABS(c->y - res.y) > 60) continue;
            lanzado_cajon = i; cajon_t = 20;
            cajon_dx = ABS(c->x - beto.x) >= ABS(c->z - beto.z) ? (c->x > beto.x ? 48 : -48) : 0;
            cajon_dz = cajon_dx ? 0 : (c->z > beto.z ? 48 : -48);
            c->estado = CAJ_CAE; c->vy = 70; c->y += 48; c->sostenido = 0;
            res.puesto = 0;                         // el resorte vuelve solo: no queda debajo del cajón
            juego_efecto_en(SFX_RESORTE, res.x, res.z, 127);
        }
    }
    if (lanzado_cajon >= 0 && lanzado_cajon < n_moviles) {
        Movil *c = &moviles[lanzado_cajon];
        if (cajon_t-- > 0 && c->estado == CAJ_CAE && fisica_libre(c->x + cajon_dx, c->z + cajon_dz, c->medio - 8, c->y, c->alto, lanzado_cajon)) {
            c->x += cajon_dx; c->z += cajon_dz;
        } else lanzado_cajon = -1;
    }
    if (res.puesto && (mando.nuevo & PAD_SQUARE) && beto.en_suelo && !beto.cargando && mapache_a_mano() < 0
        && distancia(res.x - beto.x, res.z - beto.z) < 200 && ABS(res.y - beto.y) < 100) {
        res.puesto = 0;
        sonido_efecto(SFX_OBJETO, 90, 0);
        mando.nuevo &= ~PAD_SQUARE;
    }
    g_resorte_puesto = res.puesto; g_resorte_x = res.x; g_resorte_y = res.y; g_resorte_z = res.z;
}

static void resorte_dibujar(void)
{
    if (!res.puesto) return;
    sombra_dibujar(res.x, res.y, res.z, 100);
    modelo_dibujar(MODELO_RESORTE, res.x, res.y + (res.baja > 6 ? 50 : 0), res.z, 0, 0, 256);
    {   // flecha que sube y baja sobre el resorte; desde arriba se ve dónde caer
        int sube = (seno(paso_nivel * 220) * 60 >> 12), alto = beto.y - res.y >= 512;
        if (alto || distancia(res.x - beto.x, res.z - beto.z) < 500) {
            bocanada(res.x, res.y + 330 + sube, res.z, 60, 120, 110, 20);
            bocanada(res.x, res.y + 250 + sube, res.z, 36, 120, 110, 20);
        }
        if (alto && beto.en_suelo && distancia(res.x - beto.x, res.z - beto.z) < 1600) {
            int k, dx = res.x - beto.x, dz = res.z - beto.z;
            for (k = 1; k <= 3; k++)
                bocanada(beto.x + dx * k / 6, beto.y + 12, beto.z + dz * k / 6, 30 + k * 8, 110, 100, 20);
            bocanada(res.x, res.y + 20, res.z, 190, 50, 46, 8);
        }
    }
}

static void resorte_icono(int x, int y)
{
    int k;
    video_rect(x + 8, y + 6, 18, 5, 226, 70, 58, CAPA_ADORNO);
    for (k = 0; k < 3; k++) video_rect(x + 11, y + 13 + k * 5, 12, 3, 178, 186, 200, CAPA_ADORNO);
    video_rect(x + 7, y + 28, 20, 3, 90, 90, 110, CAPA_ADORNO);
    if (res.puesto) texto_derecha(310, y + 22, "puesto", C_BLANCO, T_NORMAL);
}

// ================================================================ sombrilla

static void sombrilla_iniciar(void) { g_planea = 0; }

static void sombrilla_usar(void) { juego_aviso("Sombrilla: en el aire, mantenga Equis para planear.", 90); }

static void sombrilla_paso(void)
{
    if (g_planea) g_planea--;
    if (!aparatos_tiene(AP_SOMBRILLA) || beto.en_suelo || !(mando.puesto & PAD_CROSS)
        || (beto.estado != B_SALTA && beto.estado != B_CAE) || beto.vy > 0) return;
    if (beto.vy < -PLANEO) beto.vy = -PLANEO;
    beto.cima = beto.y;                                     // planeando no hay golpe al llegar
    g_planea = 2;
}

static void sombrilla_dibujar(void)
{
    if (g_planea) modelo_dibujar(MODELO_SOMBRILLA, beto.x, beto.y + 520, beto.z, beto.giro_visto, 0, 256);
}

static void sombrilla_icono(int x, int y)
{
    video_tri(x + 3, y + 17, x + 17, y + 3, x + 17, y + 17, 240, 144, 54, CAPA_ADORNO);
    video_tri(x + 31, y + 17, x + 17, y + 3, x + 17, y + 17, 60, 160, 160, CAPA_ADORNO);
    video_rect(x + 16, y + 17, 2, 12, 200, 180, 150, CAPA_ADORNO);
    video_rect(x + 12, y + 27, 6, 2, 200, 180, 150, CAPA_ADORNO);
}

// ================================================================ aros de ruido (nivel 7)

static struct { int16_t x, y, z, r; uint8_t t; } aros[AROS];
static int sig_aro;

static void aro(int x, int y, int z, int r)
{
    int i;
    for (i = 0; i < AROS; i++)          // un ruido repetido en el mismo sitio reusa su aro
        if (aros[i].t && distancia(aros[i].x - x, aros[i].z - z) < 90 && aros[i].r == r) break;
    if (i == AROS) { i = sig_aro; sig_aro = (sig_aro + 1) % AROS; }
    aros[i].x = (int16_t)x; aros[i].y = (int16_t)y; aros[i].z = (int16_t)z; aros[i].r = (int16_t)r; aros[i].t = 30;
    g_ruidos++; g_aro_radio = r;
}

static void aros_dibujar(void)
{
    int i, k;
    for (i = 0; i < AROS; i++) {
        int edad, r, oye, cr, cg, cb, grueso;
        if (!aros[i].t) continue;
        edad = 30 - aros[i].t;
        r = aros[i].r * MINIMO(edad + 3, 12) / 12;
        oye = distancia(aros[i].x - tejon.x, aros[i].z - tejon.z) < aros[i].r;
        cr = oye ? 200 : 120; cg = oye ? 90 : 150; cb = oye ? 30 : 160;
        cr = cr * MINIMO(aros[i].t, 16) / 16; cg = cg * MINIMO(aros[i].t, 16) / 16; cb = cb * MINIMO(aros[i].t, 16) / 16;
        grueso = 34 + aros[i].r / 90;
        for (k = 0; k < 12; k++) {
            int a = k * 4096 / 12, b = (k + 1) * 4096 / 12, j;
            int16_t p[8];
            Vert v[4];
            video_vertice(&v[0], aros[i].x + (seno(a) * r >> 12), -(aros[i].y + 10), aros[i].z + (coseno(a) * r >> 12));
            video_vertice(&v[1], aros[i].x + (seno(b) * r >> 12), -(aros[i].y + 10), aros[i].z + (coseno(b) * r >> 12));
            video_vertice(&v[2], aros[i].x + (seno(b) * (r - grueso) >> 12), -(aros[i].y + 10), aros[i].z + (coseno(b) * (r - grueso) >> 12));
            video_vertice(&v[3], aros[i].x + (seno(a) * (r - grueso) >> 12), -(aros[i].y + 10), aros[i].z + (coseno(a) * (r - grueso) >> 12));
            if (v[0].z < 260 || v[1].z < 260) continue;
            if (v[2].z < 260 || v[3].z < 260 || (v[0].fuera & v[1].fuera)) continue;
            for (j = 0; j < 4; j++) {               // en el orden de la GPU: 0 1 3 2
                const Vert *q = &v[j == 2 ? 3 : j == 3 ? 2 : j];
                p[j * 2] = (int16_t)ACOTAR(q->sx, -500, 800); p[j * 2 + 1] = (int16_t)ACOTAR(q->sy, -200, 440);
            }
            suma(p, cr, cg, cb, video_capa_z(MINIMO(v[0].z, v[1].z) - 120));
        }
    }
}

// ================================================================ 7 · Ni un ruido

static void n7_iniciar(void)
{
    nivel_alcance = 4096;
    int i;
    paso_nivel = 0; g_silbato = 0; g_ruidos = g_aro_radio = 0;
    for (i = 0; i < AROS; i++) aros[i].t = 0;
    relojes_a_la_mano();
    g_tejon_ciego = 1;
    figura_iniciar(&tejon.fig, MODELO_TEJON_ANTIFAZ);
}

// El radio real de cada ruido: la goma (el piso oscuro) apaga las pisadas y el silbato lo tapa todo.
static int n7_ruido(int x, int y, int z, int radio)
{
    if (g_silbato) return 0;
    if (radio != 1536 && radio < TIMBRE_RADIO && beto.material == MAT_CONCRETO && distancia(x - beto.x, z - beto.z) < 200)
        radio = radio >= 2048 ? radio / 4 : 0;
    // la puerta del sensor se cierra si Beto hace ruido fuerte junto a ella
    if (radio >= 2048 && radio < TIMBRE_RADIO && distancia(x - beto.x, z - beto.z) < 200) {
        int i;
        for (i = 0; i < g_niv->n_objetos; i++)
            if (g_niv->objetos[i].tipo == OBJ_PULSADOR && cuenta[i] > 1) {
                cuenta[i] = 1;
                juego_aviso("El sensor de ruido cierra la puerta.", 60);
            }
    }
    if (radio > 0) aro(x, nivel_piso(x, z) > y ? y : nivel_piso(x, z), z, radio);
    return radio;
}

static void n7_paso(void)
{
    int i;
    paso_nivel++;
    for (i = 0; i < AROS; i++) if (aros[i].t) aros[i].t--;
    // con el mapache en brazos, correr lo hace chillar
    if (beto.cargando && !g_resuelto && (mando.puesto & PAD_R1) && distancia(beto.vx, beto.vz) > 300 && !(paso_nivel % 30)) {
        juego_chillido(beto.x, beto.y, beto.z, 2560);
        juego_aviso("¡No corra, que el mapache chilla!", 45);
    }
    // de lejos el antifaz no se distingue: se usa Don Tejón común, que tiene malla simple
    tejon.fig.quien = figura_profundidad(tejon.x, tejon.y, tejon.z) > 2500 && !g_resuelto ? MODELO_TEJON : MODELO_TEJON_ANTIFAZ;
    if (g_resuelto) {                   // remate: todos los timbres a la vez
        if (g_t_resuelto == 25) {
            juego_aviso("Don Tejón: —¡Ya voy, ya voy! ¿Quién puso tres?", 100);
            sonido_efecto(SFX_DESPERTADOR, 127, 0);
        }
        if (g_t_resuelto > 25) {
            if (!(g_t_resuelto % 18)) sonido_efecto(SFX_DESPERTADOR, 127, 0);
            figura_anim(&tejon.fig, (g_t_resuelto & 32) ? ANIM_CELEBRAR : ANIM_ATRAPADO);
        }
    }
}

static void n7_dibujar(void)
{
    int i, k;
    if (!g_resuelto) { aros_dibujar(); return; }
    for (i = 0; i < g_niv->n_objetos; i++) {            // tres despertadores saltan sobre la camioneta
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo != OBJ_PATRULLA || g_t_resuelto < 20) continue;
        for (k = 0; k < 3; k++)
            modelo_dibujar(MODELO_DESPERTADOR, o->x + (k - 1) * 170, o->y + 330 + ((g_t_resuelto * 9 + k * 37) % 90), o->z,
                           (camara.giro + 2048) & 4095, 0, 300);
    }
}

static int n7_remate(int t) { return t < 130; }

// ================================================================ 8 · Todo sube

static int punto_visto;
static int caido_t;

static void n8_iniciar(void)
{
    nivel_alcance = 3584; salida.y = -30000; saltando_grande = volando = 0;
    paso_nivel = 0; g_silbato = 0; punto_visto = 0; caido_t = 0; g_caidas = 0;
    g_zona_punto_y = beto.y;
}

// Ninguna caída hace perder más que el último punto de control: si Beto queda más abajo, Vigi lo sube.
static void n8_paso(void)
{
    int bajo, borde = 300, maxx = g_niv->ancho * 256 - borde, maxz = g_niv->alto * 256 - borde;
    paso_nivel++;
    if (g_punto != punto_visto) { punto_visto = g_punto; g_zona_punto_y = beto.y; }
    // la bajada final, planeando con el mapache: Don Tejón solo mira (después le pone nota). En el aire no hay cómo esquivar.
    g_tejon_alcance = g_planea && beto.cargando ? 400 : 0;
    if (beto.x < borde || beto.x > maxx || beto.z < borde || beto.z > maxz) {      // no se sale del galpón volando
        beto.x = ACOTAR(beto.x, borde, maxx); beto.z = ACOTAR(beto.z, borde, maxz);
        beto.fx = beto.x << 4; beto.fz = beto.z << 4; beto.vx = beto.vz = 0;
    }
    bajo = beto.y < g_zona_punto_y - 320 && beto.en_suelo && !beto.cargando && !g_resuelto && beto.estado != B_HUNDE;
    // la tarima del resorte (oeste, a 2,5 m por debajo del segundo punto) es parte del camino
    if (bajo && g_punto_x < 5200 && beto.x < 1900 && beto.z > 5300 && beto.y >= g_zona_punto_y - 660
        && g_zona_punto_y >= 32 * PASO_ALTURA && g_zona_punto_y < 36 * PASO_ALTURA) bajo = 0;
    if (!bajo) { caido_t = 0; return; }
    if (++caido_t == 6) juego_aviso("Vigi: lo subo al último punto de control.", 75);
    if (caido_t > 24) {
        caido_t = 0; g_caidas++;
        juego_reaparecer(CAUSA_AGUA);
    }
}

static void n8_dibujar(void)
{
    if (g_resuelto && g_t_resuelto > 20)
        modelo_dibujar(MODELO_CARTEL_DIEZ, tejon.x + 40, tejon.y + 690 + ((g_t_resuelto & 16) ? 40 : 0), tejon.z - 40,
                       (camara.giro + 2048) & 4095, 0, 300);
}

static int n8_remate(int t)
{
    if (t == 20) juego_aviso("Don Tejón baja a puntuar: ¡un diez!", 100);
    if (t >= 2) {                       // se planta junto a la camioneta
        tejon.x = beto.x + 420; tejon.z = beto.z + 120; tejon.y = nivel_piso(tejon.x, tejon.z);
        tejon.giro = (camara.giro + 2048) & 4095;
        figura_anim(&tejon.fig, ANIM_CELEBRAR);
        if (t == 2) juego_nube(tejon.x, tejon.y + 200, tejon.z, 12, 14, MOTA_POLVO);
    }
    return t < 130;
}

// ================================================================ 9 · Se fue la luz

static void n9_iniciar(void)
{
    nivel_alcance = 3584;
    int i;
    paso_nivel = 0; g_silbato = 0;
    n_zonas_luz = 0;
    g_circuitos = 15;
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo == OBJ_LUZONA) luzona_iniciar(i, o);
        if (o->tipo == OBJ_TABLERO && o->p[2]) g_circuitos &= ~(1 << o->p[1]);
    }
    g_luz_figuras = 1;
    luces();
}

// Los mapaches temen la oscuridad: van al farol encendido más cercano y se quedan bajo él.
static void atraer(void)
{
    int i, k;
    for (i = 0; i < n_mapaches; i++) {
        Mapache *m = &mapaches[i];
        int c, md = 1 << 30, fx = m->x, fz = m->z, hay = 0;
        if (m->estado == M_BRAZOS || m->estado == M_ENTREGADO || m->estado == M_VUELA) continue;
        c = circuito_en(m->x, m->z);
        for (k = 0; k < g_niv->n_objetos; k++) {
            const Objeto *o = &g_niv->objetos[k];
            int d;
            if (o->tipo != OBJ_FOCO || o->p[1] == 3 || !encendido(o->p[1])) continue;   // el farolito del cuarto no llama
            if (c >= 0 && encendido(c) && o->p[1] != c) continue;     // con luz no se muda
            d = distancia(o->x - m->x, o->z - m->z);
            if (d < md) { md = d; fx = o->x; fz = o->z - 160; hay = 1; }
        }
        if (hay && (fx != m->casa_x || fz != m->casa_z)) {
            m->casa_x = fx; m->casa_z = fz; m->casa_giro = 2048;
            m->atascado = 0;
            if (md > 400) juego_efecto_en(SFX_RISITA, m->x, m->z, 100);
        } else if (!hay) { m->casa_x = m->x; m->casa_z = m->z; }
    }
}

static void n9_paso(void)
{
    paso_nivel++;
    // a oscuras Don Tejón solo tiene la linterna: 6 m y un haz angosto
    if (oscuro(tejon.x, tejon.z) || oscuro(beto.x, beto.z)) { g_tejon_alcance = 1536; g_tejon_medio = 210; }
    else g_tejon_alcance = g_tejon_medio = 0;
    {   // un mapache trabado rehace su camino: nunca llega a reaparecer de golpe a la vista
        int i;
        for (i = 0; i < n_mapaches; i++)
            if (mapaches[i].atascado > 30 && mapaches[i].estado == M_VUELVE) {
                mapaches[i].atascado = 0;
                ruta_cancelar(&mapaches[i].ruta);
                g_destrabados++;
            }
        if (n_mapaches > 1) { g_m2_x = mapaches[1].x; g_m2_z = mapaches[1].z; g_m2_estado = mapaches[1].estado; }
    }
    if (!(paso_nivel % 6)) atraer();
    if (g_resuelto) {                   // remate: la banda deja las luces como de fiesta
        if (g_t_resuelto > 10 && !(g_t_resuelto % 9)) {
            g_circuitos = (g_t_resuelto / 9) % 3 == 0 ? 1 : (g_t_resuelto / 9) % 3 == 1 ? 2 : 4;
            if (g_t_resuelto > 100) g_circuitos = 15;
            sonido_efecto(SFX_APAGON, 60, 0);
            luces();
        }
        if (g_t_resuelto == 30) juego_aviso("Los mapaches: ¡fiesta! Don Tejón: ¡mis ojos!", 100);
        if (g_t_resuelto > 30) figura_anim(&tejon.fig, ANIM_ESCONDIDO);
    }
}

static void n9_dibujar(void)
{
    if (oscuro(tejon.x, tejon.z) && !g_resuelto)        // la linterna
        bocanada(tejon.x + (seno(tejon.giro) * 150 >> 12), tejon.y + 260, tejon.z + (coseno(tejon.giro) * 150 >> 12), 110, 110, 96, 40);
}

static int n9_remate(int t) { return t < 130; }

// Las cámaras miran desde lo alto: necesitan ver más lejos que Beto, y les sobra tiempo.
static void camara_larga(int antes)
{
    static int alcance;
    if (antes) { alcance = nivel_alcance; nivel_alcance = g_niv->num == 8 ? 7168 : g_niv->num == 7 ? 5632 : 4096; }
    else nivel_alcance = alcance;
}

// Las cámaras de la consola ven en la oscuridad, todo en verde.
static void n9_camara(int antes)
{
    camara_larga(antes);
    if (antes) {
        noche = 1;
        poner_luces(48, 160, 62);
        noche = 0;
    } else {
        const char *s = "VISIÓN NOCTURNA";
        texto(12, 30, s, C_BLANCO, T_NORMAL);
        video_rect_semi(0, 0, 320, 240, 0, 26, 4, CAPA_PANEL + 1, 1);
        luces();
    }
}

// ================================================================ tablas

static void atrapado_relojes(void) { relojes_a_la_mano(); }

static const TipoObjeto tipos[] = {
    { OBJ_VAPOR, 0, MODELO_REJILLA_VAPOR, 0, vapor_iniciar, NULL, vapor_paso, vapor_dibujar, vapor_ayuda, NULL, NULL },
    { OBJ_CALDERA, 0, -1, 300, caldera_iniciar, NULL, caldera_paso, caldera_dibujar, NULL, NULL, NULL },
    { OBJ_PULSADOR, 1, -1, 60, pulsador_iniciar, pulsador_iniciar, pulsador_paso, pulsador_dibujar, pulsador_ayuda, pulsador_usar, NULL },
    { OBJ_TABLERO, 0, -1, 90, NULL, NULL, NULL, tablero_dibujar, tablero_ayuda, tablero_usar, tablero_accionar },
    { OBJ_LUZONA, 0, -1, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_FOCO, 0, -1, 70, NULL, NULL, NULL, foco_dibujar, NULL, NULL, NULL },
    { OBJ_TANQUE, 0, -1, 0, NULL, NULL, NULL, deco_dibujar, NULL, NULL, NULL },
    { OBJ_TUBOS, 0, -1, 0, NULL, NULL, NULL, deco_dibujar, NULL, NULL, NULL },
    { OBJ_BALIZA_GIRO, 0, -1, 60, NULL, NULL, NULL, giro_dibujar, NULL, NULL, NULL },
    { OBJ_MAQUINA, 0, -1, 0, NULL, NULL, NULL, deco_dibujar, NULL, NULL, NULL },
    { OBJ_BANCO, 0, -1, 0, NULL, NULL, NULL, deco_dibujar, NULL, NULL, NULL },
    { OBJ_TUBERIA, 0, -1, 0, NULL, NULL, NULL, deco_dibujar, NULL, NULL, NULL },
};

static const AparatoZona aparatos[] = {
    { AP_DESPERTADOR, "Dos despertadores. Círculo: dejar; en marcha, lanzar.",
      relojes_a_la_mano, relojes_a_la_mano, reloj_usar, reloj_paso, reloj_dibujar, reloj_icono },
    { AP_RESORTE, "Resorte. Círculo lo pone y lo recoge; salte encima.",
      resorte_iniciar, resorte_reponer, resorte_usar, resorte_paso, resorte_dibujar, resorte_icono },
    { AP_SOMBRILLA, "Sombrilla: en el aire, mantenga Equis para planear.",
      sombrilla_iniciar, NULL, sombrilla_usar, sombrilla_paso, sombrilla_dibujar, sombrilla_icono },
};

static const GanchosNivel ganchos[] = {
    { 7, n7_iniciar, n7_paso, n7_dibujar, atrapado_relojes, n7_remate, &escena_planta, n7_ruido, camara_larga },
    { 8, n8_iniciar, n8_paso, n8_dibujar, NULL, n8_remate, NULL, NULL, camara_larga },
    { 9, n9_iniciar, n9_paso, n9_dibujar, NULL, n9_remate, NULL, NULL, n9_camara },
};

const Zona zona_planta = { tipos, sizeof(tipos) / sizeof(tipos[0]), aparatos, sizeof(aparatos) / sizeof(aparatos[0]),
                           ganchos, sizeof(ganchos) / sizeof(ganchos[0]) };
