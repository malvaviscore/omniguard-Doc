// Nivel 13 «Don Tejón», en tres pasos con punto de control entre cada uno:
//   1. La trampilla: el despertador de la guarida entra por la cinta y Don Tejón (el de siempre, tejon.c) camina a
//      apagarlo por encima de la compuerta floja.
//   2. Los pilares: enojado, embiste y lanza sandías. Si choca con un pilar queda mareado y se le ata un racimo.
//   3. El vuelo: tres ventiladores (dos con placa y uno desde la consola) lo llevan flotando hasta la patrulla mientras
//      los mapaches tratan de apagarlos.
// En los pasos 2 y 3 Don Tejón es un actor de este archivo (el de tejon.c queda ausente). Nadie sale lastimado.
#include <psxpad.h>
#include <string.h>
#include "final.h"
#include "juego.h"
#include "beto.h"
#include "tejon.h"
#include "mecanismos.h"
#include "personajes.h"
#include "texto.h"
#include "sonido.h"
#include "mando.h"
#include "camara.h"
#include "hud.h"
#include "consola.h"
#include "guardado.h"

extern int g_camara_nivel;

enum { F_SUENO = 1, F_CAIDA, F_ESPERA, F_PILARES, F_VUELO, F_FIN };
enum { J_ANDA, J_AVISA, J_CARGA, J_MAREADO, J_ATADO, J_LANZA, J_TROPIEZA, J_ATRAPA };
enum { V_SUBE, V_VIENTO, V_BAJA };
enum { R_BASE, R_MANO, R_SUELO };
enum { C_CASA, C_VA, C_APAGA, C_HUYE };

// a la vista de las pruebas
int g_fase13, g_jefe_x, g_jefe_z, g_jefe_est, g_jefe_giro, g_jefe_t, g_racimos, g_tramo13, g_vientos, g_reloj13, g_reloj13_x,
    g_reloj13_z, g_sandia_t, g_sandia_x, g_sandia_z, g_map13_x, g_map13_z, g_map13_est, g_jefe_tension, g_consola13;

#define SUELO 768
#define CEL(c) ((c) * 256 + 128)
#define RADIO_JEFE 120
#define FLOTA 560               // altura sobre el piso mientras vuela
#define VEL_VUELO 14
#define TIMBRE_DESDE 120        // el despertador suena a los 4 s...
#define TIMBRE_HASTA 270        // ...durante 5 s
#define RELOJ_VUELVE 360        // y a los 12 s vuelve solo a su mesita
#define CONSOLA_DURA 450        // el ventilador 3 gira 15 s por pulsación

static struct { Figura fig; int x, y, z, giro, st, t, dx, dz, gracia, ciclo; } jefe;
static struct { int estado, x, y, z, t; } desp;
static struct { Figura fig; int x, y, z, giro, st, t, espera; } banda[3];
static int fase, t_fase, sobre_trampa, racimos, tramo, t_tramo, apagado[3], consola_t, reap_vistas, sandia_t, sandia_espera;
static int sx0, sy0, sz0, sx1, sy1, sz1;
static int obj_trampilla, obj_reloj, obj_patrulla, obj_turbina[3], obj_placa[3];

// por dónde pasa volando: del primer ventilador al techo de la patrulla (celdas)
static const int16_t ruta_vuelo[4][2] = { {10, 34}, {28, 34}, {28, 19}, {38, 19} };
static const int16_t guardias[3][2] = { {8, 39}, {34, 36}, {22, 16} };

// ---------------------------------------------------------------- utilidades

static const Objeto *ob(int i) { return &g_niv->objetos[i]; }

static int buscar(const char *id)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++)
        if (!strcmp(g_niv->objetos[i].id, id)) return i;
    return 0;
}

static void decir(const char *s, int cuadros) { juego_aviso(s, cuadros); }

static void letrero(int x, int y, int z, const char *s, int color, int escala)
{
    Vert v;
    video_vertice(&v, x, -y, z);
    if (hay_panel() || v.z < 200 || v.z > 5000 || v.sx < 24 || v.sx > 296 || v.sy < 16 || v.sy > 210) return;
    texto_grande(v.sx, v.sy - 8, s, color, escala);
}

// Polígono translúcido pegado al piso (avisos de embestida, blanco de la sandía, rayas de viento).
void marca(const int *xz, int y, int r, int g, int b)
{
    Vert p[4];
    int i, z = 0;
    for (i = 0; i < 4; i++) {
        video_vertice(&p[i], xz[i * 2], -(y + 6), xz[i * 2 + 1]);
        if (p[i].z < 200 || p[i].fuera == 0xff) return;
        p[i].r = (uint8_t)r; p[i].g = (uint8_t)g; p[i].b = (uint8_t)b;
        z += p[i].z;
    }
    video_cara_semi(p, 4, video_capa_z(z / 4 - 60), 1);
}

// Franja desde (x, z) con rumbo «giro»: «largo» desde «desde», medio ancho «medio».
static void franja(int x, int z, int giro, int desde, int largo, int medio, int r, int g, int b)
{
    int s = seno(giro), c = coseno(giro), a = desde, e = desde + largo, xz[8];
    xz[0] = x + ((s * a - c * medio) >> 12); xz[1] = z + ((c * a + s * medio) >> 12);
    xz[2] = x + ((s * e - c * medio) >> 12); xz[3] = z + ((c * e + s * medio) >> 12);
    xz[4] = x + ((s * e + c * medio) >> 12); xz[5] = z + ((c * e - s * medio) >> 12);
    xz[6] = x + ((s * a + c * medio) >> 12); xz[7] = z + ((c * a - s * medio) >> 12);
    marca(xz, SUELO, r, g, b);
}

// ---------------------------------------------------------------- el despertador de la guarida

static int suena(void) { return desp.estado == R_SUELO && desp.t >= TIMBRE_DESDE && desp.t < TIMBRE_HASTA; }

static int en_dormitorio(int x, int z) { return x > 8 * 256 && x < 25 * 256 && z > 10 * 256 - 8 && z < 13 * 256; }

static void reloj_a_la_mesita(void)
{
    const Objeto *o = ob(obj_reloj);
    desp.estado = R_BASE; desp.x = o->x; desp.z = o->z; desp.y = o->y + 116; desp.t = 0;
}

static int junto_reloj(void)
{
    return distancia(desp.x - beto.x, desp.z - beto.z) < 330 && ABS(desp.y - beto.y) < 220;
}

const char *relojg_ayuda(int i, const Objeto *o)
{
    (void)i; (void)o;
    if (desp.estado == R_MANO) return nivel_cinta(beto.x, beto.z) || nivel_cinta(beto.x + (seno(beto.giro) * 130 >> 12),
                       beto.z + (coseno(beto.giro) * 130 >> 12)) ? "Cuadrado: dejar el despertador en la cinta" : NULL;
    return junto_reloj() ? "Cuadrado: tomar el despertador" : NULL;
}

int relojg_usar(int i, const Objeto *o)
{
    (void)i; (void)o;
    if (desp.estado == R_MANO) {
        int x = beto.x + (seno(beto.giro) * 130 >> 12), z = beto.z + (coseno(beto.giro) * 130 >> 12);
        if (nivel_piso(x, z) > beto.y + 70 || fisica_en_caja(x, beto.y + 40, z, 30)) { x = beto.x; z = beto.z; }
        desp.estado = R_SUELO; desp.x = x; desp.z = z; desp.y = suelo_en(x, z, beto.y + 64, 20, NULL); desp.t = 0;
        beto_accion(B_APARATO);
        juego_efecto_en(SFX_OBJETO, x, z, 90);
        decir("Suena en 4 segundos.", 60);
        return 1;
    }
    if (!junto_reloj()) return 0;
    desp.estado = R_MANO; desp.t = 0;
    beto_accion(B_APARATO);
    sonido_efecto(SFX_OBJETO, 100, 0);
    decir("Vigi: déjelo con Cuadrado. Suena 4 segundos después.", 120);
    return 1;
}

static void reloj_paso(void)
{
    int c;
    if (desp.estado != R_SUELO) return;
    desp.t++;
    c = nivel_cinta(desp.x, desp.z);
    if (c && desp.y == nivel_piso(desp.x, desp.z)) {
        int nx = desp.x + (c == DIR_E ? 8 : c == DIR_O ? -8 : 0), nz = desp.z + (c == DIR_N ? 8 : c == DIR_S ? -8 : 0);
        if (nivel_piso(nx, nz) <= desp.y) { desp.x = nx; desp.z = nz; }
    }
    if (suena()) {
        if (!(desp.t % 30)) juego_efecto_en(SFX_DESPERTADOR, desp.x, desp.z, 127);
        // las paredes del dormitorio están acolchadas: solo oye lo que suena adentro
        if (fase == F_SUENO && !(desp.t % 30) && en_dormitorio(desp.x, desp.z)) tejon_oir(desp.x, desp.y, desp.z, 6000);
        if (desp.t == TIMBRE_DESDE && fase == F_SUENO && !en_dormitorio(desp.x, desp.z))
            decir("Vigi: afuera no lo oye. El despertador tiene que entrar por la gatera.", 130);
    }
    if (desp.t >= RELOJ_VUELVE) {
        reloj_a_la_mesita();
        if (fase == F_SUENO) decir("Vigi: le dejé el despertador otra vez en la mesita.", 90);
    }
}

void relojg_dibujar(int i, const Objeto *o)
{
    (void)i;
    sombra_dibujar(o->x, o->y, o->z, 110);
    modelo_dibujar(MODELO_MESITA, o->x, o->y, o->z, 0, 0, 256);
    if (desp.estado == R_MANO) return;
    if (desp.estado == R_SUELO) sombra_dibujar(desp.x, desp.y, desp.z, 70);
    modelo_dibujar(MODELO_RELOJG, desp.x, desp.y + (suena() && (desp.t & 3) < 2 ? 30 : 0), desp.z,
                   (camara.giro + 2048) & 4095, 0, 256);
    if (suena()) letrero(desp.x + ((desp.t & 4) ? 60 : -60), desp.y + 320, desp.z, "¡RIIING!", C_AMBAR, 320);
}

// ---------------------------------------------------------------- trampilla y gatera

void gatera_iniciar(int i, const Objeto *o)
{
    CajaFija *c;
    (void)i;
    if (n_puertas >= PUERTAS_MAX) return;
    c = &puertas[n_puertas++];
    c->x0 = (int16_t)(o->x - 128); c->x1 = (int16_t)(o->x + 128);
    c->z0 = (int16_t)(o->z - 64); c->z1 = (int16_t)(o->z + 64);
    c->y0 = (int16_t)(o->y + 140); c->y1 = (int16_t)(o->y + 900);
    c->material = MAT_MURO;
}

void trampilla_dibujar(int i, const Objeto *o)
{
    int k, x0 = o->x - 128, z0 = o->z - 128, tiembla = fase == F_SUENO && sobre_trampa ? ((sobre_trampa & 2) ? 8 : -8) : 0;
    (void)i;
    if (figura_profundidad(o->x + 256, o->y, o->z + 256) > 4200) return;
    if (fase == F_SUENO) {
        for (k = 0; k < 3; k++)                 // tres tablones flojos con franjas de aviso
            juego_caja(x0 + k * 256 + 10, o->y - 20, z0 + 10, x0 + k * 256 + 246, o->y + 10 + (k == 1 ? tiembla : 0), z0 + 758,
                       k == 1 ? RGB(236, 188, 48) : RGB(150, 92, 44), RGB(190, 130, 70), 1);
    } else {                                    // el hueco
        int xz[8] = { x0, z0, x0, z0 + 768, x0 + 768, z0 + 768, x0 + 768, z0 };
        Vert p[4];
        int j;
        for (j = 0; j < 4; j++) video_vertice(&p[j], xz[j * 2], -(o->y + 4), xz[j * 2 + 1]);
        if (p[0].z > 200 && p[1].z > 200 && p[2].z > 200 && p[3].z > 200)
            video_liso4(&p[0], &p[1], &p[3], &p[2], RGB(16, 10, 26), video_capa_z((p[0].z + p[2].z) / 2 + 200));
    }
}

// ---------------------------------------------------------------- ventiladores

static int viento_de(int k)
{
    if (apagado[k]) return 0;
    if (k == 2) return consola_t > 0;
    return mecanismos_activo(obj_placa[k]);
}

void turbina_accionar(int i, const Objeto *o)
{
    (void)i;
    consola_t = CONSOLA_DURA;
    apagado[2] = 0;
    juego_efecto_en(SFX_VENTILADOR, o->x, o->z, 127);
    sonido_efecto(SFX_ACEPTAR, 100, 0);
}

void turbina_dibujar(int i, const Objeto *o)
{
    int k, on, giro = o->giro, s = seno(giro), c = coseno(giro);
    for (k = 0; k < 2 && obj_turbina[k] != i; k++) {}
    on = viento_de(k);
    if (figura_profundidad(o->x, o->y + 250, o->z) < 4200) {
        static int ang[3];
        char t[2] = { (char)('1' + k), 0 };
        if (on) ang[k] += 380;
        modelo_dibujar(MODELO_TURBINA, o->x, o->y, o->z, giro, 0, 256);
        modelo_rueda(MODELO_ASPAS, o->x + (s * 8 >> 12), o->y + 250, o->z + (c * 8 >> 12), giro, ang[k] & 4095);
        letrero(o->x, o->y + 500, o->z, t, on ? C_VERDE : apagado[k] ? C_ROJO : C_GRIS, 420);
    }
    if (on)                                     // rayas de viento que avanzan
        for (k = 0; k < 6; k++)
            franja(o->x, o->z, giro, 200 + k * 620 + (g_tiempo_nivel * 40) % 620, 260, (k & 1) ? 24 : 56, 90, 150, 200);
}

// ---------------------------------------------------------------- el jefe

static void jefe_estado(int e) { jefe.st = e; jefe.t = 0; }

// Al atar junto a un pilar la cámara quedaba en vertical sobre la gorra: Beto retrocede hacia el centro de la arena,
// donde sobra lugar, y la cámara se pone detrás mirando al jefe.
static void apartar_al_atar(void)
{
    int dx = CEL(22) - jefe.x, dz = CEL(25) - jefe.z, d = distancia(dx, dz), paso;
    if (d < 64) { dx = 0; dz = -256; d = 256; }
    for (paso = 640; paso >= 320; paso -= 160) {
        int x = jefe.x + dx * paso / d, z = jefe.z + dz * paso / d, giro = angulo_de(jefe.x - x, jefe.z - z) & 4095;
        if (fisica_solido(x, SUELO + 100, z, 90)) continue;
        beto_colocar(x, SUELO, z, giro);
        camara_iniciar(x, SUELO, z, giro);
        return;
    }
}

static void jefe_a_su_sitio(void)
{
    jefe.x = CEL(21); jefe.z = CEL(22) + 128; jefe.y = SUELO; jefe.giro = 2048; jefe.gracia = 60;
    jefe_estado(J_ANDA);
    sandia_t = 0; sandia_espera = 0;
}

static void girar_a(int x, int z, int tope)
{
    jefe.giro = (jefe.giro + ACOTAR(diferencia_angulo(jefe.giro, angulo_de(x - jefe.x, z - jefe.z)), -tope, tope)) & 4095;
}

static void atrapar(int causa)
{
    g_atrapado++;
    sandia_t = 0;
    beto_accion(B_ATRAPADO);
    sonido_efecto(SFX_ATRAPADO, 120, 0);
    decir(causa == CAUSA_SANDIA ? "¡Sandía en la gorra! Vuelve al punto de control." : "¡Lo alcanzó! Vuelve al punto de control.", 90);
    g_causa = causa;
    jefe_estado(J_ATRAPA);
}

static void lanzar_sandia(void)
{
    sandia_t = 1;
    sx0 = jefe.x; sy0 = jefe.y + 560; sz0 = jefe.z;
    sx1 = beto.x; sz1 = beto.z; sy1 = beto.y;
    juego_efecto_en(SFX_SILBIDO_VUELO, jefe.x, jefe.z, 127);
}

#define SANDIA_AVISO 16         // pasos con el brazo en alto antes de soltarla
#define SANDIA_VUELO 30

static void sandia_paso(void)
{
    if (!sandia_t) return;
    sandia_t++;
    if (sandia_t <= SANDIA_AVISO + SANDIA_VUELO) return;
    sandia_t = 0;
    juego_nube(sx1, sy1, sz1, 10, 12, MOTA_CHISPA);
    juego_efecto_en(SFX_CHOQUE, sx1, sz1, 127);
    if (distancia(beto.x - sx1, beto.z - sz1) < 170 && ABS(beto.y - sy1) < 220 && beto.estado != B_ATRAPADO && !g_resuelto)
        atrapar(CAUSA_SANDIA);
}

// ¿Contra qué dio al embestir? 1 pilar, 2 otra cosa, 0 nada.
static int choque(int x, int z)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = ob(i);
        if (o->tipo == OBJ_PILAR && distancia(o->x - x, o->z - z) < 104 + RADIO_JEFE) return 1;
        if (o->tipo == OBJ_MUNECO && distancia(o->x - x, o->z - z) < 250 + RADIO_JEFE) return 3;
    }
    if (nivel_piso(x, z) > SUELO + 40 || fisica_en_caja(x, SUELO + 128, z, RADIO_JEFE - 20)
        || x < 384 || z < 14 * 256 + 128 || x > 43 * 256 - 128 || z > 43 * 256 - 128) return 2;
    return 0;
}

static void empezar_vuelo(void);

static void paso_pilares(void)
{
    int d = distancia(beto.x - jefe.x, beto.z - jefe.z), anim = ANIM_QUIETO, k = MINIMO(racimos, 2);
    int alto = beto.y > SUELO + 120 && beto.en_suelo, fuera = beto.z < 14 * 256;
    jefe.t++;
    if (jefe.gracia) jefe.gracia--;
    switch (jefe.st) {
    case J_ANDA:
        girar_a(beto.x, beto.z, 130);
        if (d > 700 && !fuera) {
            int nx = jefe.x + (seno(jefe.giro) * (12 + k * 2) >> 12), nz = jefe.z + (coseno(jefe.giro) * (12 + k * 2) >> 12);
            fisica_apartar(&nx, &nz, SUELO + 64, RADIO_JEFE, 560, -1);
            if (nivel_piso(nx, nz) <= SUELO + 32 && nz > 14 * 256 + 128) { jefe.x = nx; jefe.z = nz; }
            anim = ANIM_CAMINAR;
        }
        if (jefe.t > 60 && !jefe.gracia && !fuera && !sandia_t && beto.estado != B_ATRAPADO) {
            jefe.ciclo++;
            if (alto || (racimos && !(jefe.ciclo & 1))) { jefe_estado(J_LANZA); lanzar_sandia(); }
            else {
                jefe_estado(J_AVISA);
                juego_efecto_en(SFX_GRUNIDO, jefe.x, jefe.z, 127);
            }
        }
        break;
    case J_AVISA:                               // escarba; al final ya no corrige el rumbo
        anim = ANIM_ATRAPADO;
        if (jefe.t < 40 - k * 4 - 16) girar_a(beto.x, beto.z, 200);
        else if (jefe.t == 40 - k * 4 - 16) sonido_efecto(SFX_PALANCA, 120, 0);
        if (!(jefe.t % 8)) juego_nube(jefe.x, SUELO, jefe.z, 3, 6, MOTA_POLVO);
        if (jefe.t >= 40 - k * 4) {
            jefe.dx = seno(jefe.giro) * (50 + k * 4) >> 12; jefe.dz = coseno(jefe.giro) * (50 + k * 4) >> 12;
            jefe_estado(J_CARGA);
            juego_efecto_en(SFX_COHETE, jefe.x, jefe.z, 100);
        }
        break;
    case J_CARGA: {
        int nx = jefe.x + jefe.dx, nz = jefe.z + jefe.dz, c = choque(nx, nz);
        anim = ANIM_CORRER;
        if (!(jefe.t % 4)) juego_nube(jefe.x, SUELO, jefe.z, 3, 6, MOTA_POLVO);
        if (c == 1) {
            jefe_estado(J_MAREADO);
            juego_efecto_en(SFX_GOLPE, nx, nz, 127);
            juego_nube(nx, SUELO + 300, nz, 14, 12, MOTA_CHISPA);
            decir("¡Mareado! Acérquese y Cuadrado para atarle un racimo.", 120);
        } else if (c) {
            jefe_estado(J_TROPIEZA);
            juego_efecto_en(SFX_ATERRIZA, nx, nz, 127);
            decir(c == 3 ? "Vigi: el muñeco es blandito, rebota. Los que marean son los pilares."
                         : "Vigi: eso no lo marea. Que embista contra un pilar.", 100);
        } else { jefe.x = nx; jefe.z = nz; }
        if (jefe.st == J_CARGA && jefe.t > 70) jefe_estado(J_TROPIEZA);
        if (distancia(beto.x - jefe.x, beto.z - jefe.z) < RADIO_JEFE + 80 && ABS(beto.y - SUELO) < 200
            && beto.estado != B_ATRAPADO) atrapar(CAUSA_ATRAPADO);
        break;
    }
    case J_MAREADO:
        anim = ANIM_ESCONDIDO;
        if (d < 360 && ABS(beto.y - SUELO) < 200 && (mando.nuevo & PAD_SQUARE)) {
            mando.nuevo &= ~PAD_SQUARE;
            racimos++;
            jefe_estado(J_ATADO);
            apartar_al_atar();
            beto_accion(B_APARATO);
            juego_efecto_en(SFX_GLOBO, jefe.x, jefe.z, 127);
            juego_nube(jefe.x, jefe.y + 500, jefe.z, 12, 10, MOTA_CHISPA);
            decir(racimos == 1 ? "¡Un racimo! Ahora además tira sandías: mire la marca roja del piso."
                  : racimos == 2 ? "¡Dos! Falta uno. Ya empieza a sentirse liviano." : "¡Tres racimos! Despegue confirmado.", 130);
        } else if (jefe.t > 165) {
            jefe_estado(J_ANDA);
            jefe.gracia = 30;
            decir("Vigi: se repuso. Otra vez contra un pilar.", 80);
        }
        break;
    case J_ATADO:
        anim = ANIM_ATRAPADO;
        jefe.y = SUELO + (ABS(seno(jefe.t * 90)) * 120 >> 12);
        if (jefe.t >= 45) {
            jefe.y = SUELO;
            if (racimos >= 3) empezar_vuelo();
            else { jefe_estado(J_ANDA); jefe.gracia = 45; }
        }
        break;
    case J_LANZA:
        girar_a(beto.x, beto.z, 200);
        anim = ANIM_LANZAR;
        if (jefe.t == 1) figura_reiniciar_anim(&jefe.fig, ANIM_LANZAR);
        if (jefe.t > SANDIA_AVISO + SANDIA_VUELO + 6) { jefe_estado(J_ANDA); jefe.gracia = 20; }
        break;
    case J_TROPIEZA:
        anim = ANIM_QUIETO;
        if (jefe.t > 40) jefe_estado(J_ANDA);
        break;
    case J_ATRAPA:
        anim = ANIM_CELEBRAR;
        if (jefe.t == 40) {
            juego_reaparecer(g_causa);
            jefe_a_su_sitio();
        }
        break;
    }
    sandia_paso();
    if (jefe.st != J_LANZA) figura_anim(&jefe.fig, anim);
    jefe.fig.expr = jefe.st == J_MAREADO ? EXPR_ASUSTADA : jefe.st == J_ATRAPA ? EXPR_CONTENTA : EXPR_ENOJADA;
    figura_paso(&jefe.fig, jefe.st == J_CARGA ? 448 : 256);
    g_jefe_tension = jefe.st == J_MAREADO || jefe.st == J_TROPIEZA ? TENSION_SOSPECHA : TENSION_CAZA;
}

// ---------------------------------------------------------------- el vuelo

static void banda_a_casa(int k)
{
    banda[k].x = CEL(guardias[k][0]); banda[k].z = CEL(guardias[k][1]); banda[k].y = SUELO;
    banda[k].st = C_CASA; banda[k].t = 0; banda[k].espera = 90;
}

static void vuelo_reiniciar(void)
{
    int k;
    for (k = 0; k < 3; k++) { banda_a_casa(k); apagado[k] = 0; }
    consola_t = 0; sandia_t = 0; sandia_espera = 0;
}

static void empezar_vuelo(void)
{
    fase = F_VUELO; t_fase = 0; tramo = 0; t_tramo = 0;
    jefe_estado(V_SUBE);
    jefe.dx = jefe.x; jefe.dz = jefe.z;
    g_camara_nivel = 0;                         // la primera cámara es la del ventilador 3
    vuelo_reiniciar();
    juego_punto(CEL(8), SUELO, CEL(27) - 256, 0);
    decir("Vigi: flota. Los ventiladores lo llevan. Primero, pise la placa 1.", 150);
}

static void paso_banda(void)
{
    int k;
    for (k = 0; k < 3; k++) {
        const Objeto *o = ob(obj_turbina[k]);
        int tx = o->x, tz = o->z - 230, vel = 0, d = distancia(beto.x - banda[k].x, beto.z - banda[k].z);
        banda[k].t++;
        if ((banda[k].st == C_VA || banda[k].st == C_APAGA) && d < 640 && ABS(beto.y - banda[k].y) < 200) {
            banda[k].st = C_HUYE; banda[k].t = 0;
            juego_efecto_en(SFX_CHILLIDO, banda[k].x, banda[k].z, 110);
            juego_nube(banda[k].x, banda[k].y + 160, banda[k].z, 5, 8, MOTA_CHISPA);
        }
        switch (banda[k].st) {
        case C_CASA:
            if (banda[k].espera > 0) banda[k].espera--;
            else if (k == tramo && jefe.st == V_VIENTO && viento_de(k)) {
                banda[k].st = C_VA; banda[k].t = 0;
                juego_efecto_en(SFX_RISITA, banda[k].x, banda[k].z, 110);
                decir("Vigi: un mapache va al ventilador. Córralo antes de que lo apague.", 90);
            }
            break;
        case C_VA:
            vel = 10;
            if (distancia(tx - banda[k].x, tz - banda[k].z) < 90 || banda[k].t > 240) { banda[k].st = C_APAGA; banda[k].t = 0; }
            break;
        case C_APAGA:
            if (!(banda[k].t % 20)) juego_efecto_en(SFX_PALANCA, banda[k].x, banda[k].z, 90);
            if (banda[k].t >= 60) {
                apagado[k] = 150;
                if (k == 2) consola_t = 0;
                banda[k].st = C_HUYE; banda[k].t = 0;
                juego_efecto_en(SFX_APAGON, banda[k].x, banda[k].z, 127);
                decir(k == 2 ? "Apagaron el 3. Vuelva a encenderlo desde la consola." : "Lo apagaron. Se enciende solo en unos segundos.", 100);
            }
            break;
        case C_HUYE:
            tx = CEL(guardias[k][0]); tz = CEL(guardias[k][1]); vel = 30;
            if (distancia(tx - banda[k].x, tz - banda[k].z) < 90 || banda[k].t > 120) { banda_a_casa(k); banda[k].espera = 180; }
            break;
        }
        if (vel) {
            int a = angulo_de(tx - banda[k].x, tz - banda[k].z), nx, nz;
            banda[k].giro = a;
            nx = banda[k].x + (seno(a) * vel >> 12); nz = banda[k].z + (coseno(a) * vel >> 12);
            fisica_apartar(&nx, &nz, SUELO + 64, 56, 200, -1);
            banda[k].x = nx; banda[k].z = nz;
        } else if (banda[k].st == C_APAGA) banda[k].giro = 0;
        else banda[k].giro = angulo_de(beto.x - banda[k].x, beto.z - banda[k].z);
        figura_anim(&banda[k].fig, vel ? ANIM_CAMINAR : banda[k].st == C_APAGA ? ANIM_USAR : ANIM_QUIETO);
        if ((t_fase ^ k) & 1) figura_paso(&banda[k].fig, 384);
    }
}

static void paso_vuelo(void)
{
    int k;
    t_fase++;
    jefe.t++;
    for (k = 0; k < 3; k++) if (apagado[k]) apagado[k]--;
    if (consola_t) consola_t--;
    if (jefe.gracia) jefe.gracia--;
    if (jefe.st == V_SUBE) {                    // sube y la corriente del techo lo deja frente al ventilador 1
        int u = MINIMO(jefe.t, 100);
        jefe.x = jefe.dx + (CEL(ruta_vuelo[0][0]) - jefe.dx) * u / 100;
        jefe.z = jefe.dz + (CEL(ruta_vuelo[0][1]) - jefe.dz) * u / 100;
        jefe.y = SUELO + FLOTA * u / 100;
        if (u >= 100) { jefe_estado(V_VIENTO); t_tramo = 0; }
    } else if (jefe.st == V_VIENTO) {
        int tx = CEL(ruta_vuelo[tramo + 1][0]), tz = CEL(ruta_vuelo[tramo + 1][1]);
        t_tramo++;
        if (viento_de(tramo)) {
            jefe.x += ACOTAR(tx - jefe.x, -VEL_VUELO, VEL_VUELO);
            jefe.z += ACOTAR(tz - jefe.z, -VEL_VUELO, VEL_VUELO);
            if (!(t_tramo % 24)) juego_efecto_en(SFX_VENTILADOR, jefe.x, jefe.z, 80);
        }
        jefe.y = SUELO + FLOTA + (seno(t_fase * 60) * 40 >> 12);
        if (jefe.x == tx && jefe.z == tz) {
            tramo++; t_tramo = 0;
            sonido_efecto(SFX_PUNTO, 110, 0);
            if (tramo == 1) {
                juego_punto(CEL(21), SUELO, CEL(26) - 128, 3072);
                decir("Vigi: bien. La placa 2 pide peso: el cajón se la queda pisada.", 150);
            } else if (tramo == 2) {
                juego_punto(CEL(24), SUELO, CEL(17), 3072);
                decir("Vigi: el 3 se enciende desde mi consola. Triángulo y Equis.", 150);
            } else {
                jefe_estado(V_BAJA);
                beto_colocar(CEL(34), SUELO, CEL(19), 1024);        // Beto llega corriendo a verlo aterrizar
                camara_iniciar(beto.x, beto.y, beto.z, 1024);
                jefe.dx = jefe.x; jefe.dz = jefe.z;
                for (k = 0; k < 3; k++) { banda[k].st = C_HUYE; apagado[k] = 0; }
                sandia_t = 0;
            }
        }
        // cada tanto, una sandía desde el aire (nunca mientras mira la consola)
        if (jefe.st == V_VIENTO && beto.estado != B_ATRAPADO && g_pantalla == P_JUEGO && ++sandia_espera > 190) {
            sandia_espera = 0;
            lanzar_sandia();
            figura_reiniciar_anim(&jefe.fig, ANIM_LANZAR);
        }
        jefe.giro = (jefe.giro + ACOTAR(diferencia_angulo(jefe.giro, angulo_de(beto.x - jefe.x, beto.z - jefe.z)), -60, 60)) & 4095;
    }
    if (beto.estado == B_ATRAPADO && jefe.st == V_VIENTO) {
        if (beto.t >= 40) {
            juego_reaparecer(g_causa);
            for (k = 0; k < 3; k++) { banda_a_casa(k); apagado[k] = 0; }
            sandia_espera = 0; sandia_t = 0;
        }
    }
    sandia_paso();
    if (jefe.st == J_ATRAPA && fase == F_VUELO && tramo < 3) jefe.st = V_VIENTO;     // la sandía no lo detiene
    paso_banda();
    if (!sandia_t || sandia_t > SANDIA_AVISO + 8) figura_anim(&jefe.fig, ANIM_ATRAPADO);
    jefe.fig.expr = EXPR_ENOJADA;
    figura_paso(&jefe.fig, 160);
    g_jefe_tension = TENSION_CAZA;
}

// Sobre la patrulla: los globos se sueltan de a uno, baja dormido y la banda se le acomoda encima.
static void paso_bajada(void)
{
    const Objeto *p = ob(obj_patrulla);
    int u = MINIMO(jefe.t, 100), k;
    jefe.t++;
    jefe.x = p->x; jefe.z = p->z;
    jefe.y = SUELO + FLOTA - (FLOTA - 250) * u / 100;
    jefe.giro = p->giro + 1024;
    if (u == 20 || u == 50 || u == 80) {
        racimos--;
        juego_efecto_en(SFX_GLOBO, p->x, p->z, 127);
        juego_nube(p->x, jefe.y + 600, p->z, 10, 12, MOTA_CHISPA);
    }
    figura_anim(&jefe.fig, jefe.t > 60 ? ANIM_ESCONDIDO : ANIM_ATRAPADO);
    jefe.fig.expr = jefe.t > 60 ? EXPR_CONTENTA : EXPR_ASUSTADA;
    figura_paso(&jefe.fig, 128);
    for (k = 0; k < 3; k++) {
        int tx = p->x + (k - 1) * 170, tz = p->z + (k == 1 ? -230 : -90), ty = p->y + (k == 1 ? 236 : 260);
        if (jefe.t > 40) {
            banda[k].x += (tx - banda[k].x) / 8; banda[k].z += (tz - banda[k].z) / 8; banda[k].y += (ty - banda[k].y) / 8;
        }
        banda[k].giro = 2048;
        figura_anim(&banda[k].fig, jefe.t > 100 ? ANIM_ESCONDIDO : ANIM_CAMINAR);
        figura_paso(&banda[k].fig, 256);
    }
    g_jefe_tension = TENSION_CALMA;
    if (jefe.t >= 130 && !g_resuelto) {
        progreso.escenas |= (uint16_t)(1u << BIT_JUEGO_TERMINADO);      // queda con el guardado del resultado
        fase = F_FIN; t_fase = 0;
        juego_resuelto();
        decir("¡Todos a la patrulla! Turno cumplido.", 150);
    }
}

// ---------------------------------------------------------------- el nivel

void n13_iniciar(void)
{
    static const char *const vientos[3] = { "ta", "tb", "tc" }, *const placas[3] = { "pa", "pb", "pa" };
    int k;
    obj_trampilla = buscar("tr"); obj_reloj = buscar("rel"); obj_patrulla = buscar("patrulla");
    for (k = 0; k < 3; k++) { obj_turbina[k] = buscar(vientos[k]); obj_placa[k] = buscar(placas[k]); }
    fase = F_SUENO; t_fase = sobre_trampa = racimos = tramo = reap_vistas = 0;
    nivel_alcance = 3072;
    reloj_a_la_mesita();
    figura_iniciar(&jefe.fig, MODELO_TEJON);
    jefe_a_su_sitio();
    jefe.ciclo = 0;
    for (k = 0; k < 3; k++) figura_iniciar(&banda[k].fig, MODELO_MAPACHE);
    vuelo_reiniciar();
    g_jefe_tension = TENSION_CALMA;
}

// «Volver al punto de control» desde la pausa: se repone el paso en el que está (lo ya logrado queda).
void trampilla_reponer(int i, const Objeto *o)
{
    (void)o;
    if (fase == F_SUENO) { sobre_trampa = 0; reloj_a_la_mesita(); }
    else if (fase == F_PILARES) { jefe_a_su_sitio(); }
    else if (fase == F_VUELO) {
        vuelo_reiniciar();
        if (jefe.st != V_BAJA) { jefe.st = V_VIENTO; jefe.x = CEL(ruta_vuelo[tramo][0]); jefe.z = CEL(ruta_vuelo[tramo][1]); }
        reloj_a_la_mesita();
    }
    if (fase >= F_ESPERA) mecanismos_poner(i, 1);
}

void n13_paso(void)
{
    const Objeto *tr = ob(obj_trampilla);
    if (g_reapariciones != reap_vistas) {       // lo que llevaba en la mano vuelve a su mesita
        reap_vistas = g_reapariciones;
        if (desp.estado == R_MANO && fase == F_SUENO) reloj_a_la_mesita();
        sobre_trampa = 0;
    }
    if (fase >= F_CAIDA) { tejon.estado = T_AUSENTE; mecanismos_poner(obj_trampilla, fase >= F_ESPERA); }
    reloj_paso();
    switch (fase) {
    case F_SUENO:
        if (tejon.estado != T_DUERME && tejon.estado != T_ATRAPA && tejon.x > tr->x - 128 + 90 && tejon.x < tr->x + 640 - 90
            && tejon.z > tr->z - 128 && tejon.z < tr->z + 640) {
            if (!sobre_trampa) { juego_efecto_en(SFX_CERRADURA, tejon.x, tejon.z, 127); decir("¡Las tablas crujen!", 40); }
            if (++sobre_trampa > 8) {
                fase = F_CAIDA; t_fase = 0;
                jefe.x = tejon.x; jefe.z = tejon.z; jefe.y = tejon.y; jefe.giro = tejon.giro;
                tejon.estado = T_AUSENTE;
                figura_iniciar(&jefe.fig, MODELO_TEJON);
                figura_anim(&jefe.fig, ANIM_ATRAPADO);
                jefe.fig.expr = EXPR_ASUSTADA;
                juego_efecto_en(SFX_PORTON, jefe.x, jefe.z, 127);
                juego_efecto_en(SFX_SILBIDO_VUELO, jefe.x, jefe.z, 127);
                juego_nube(jefe.x, jefe.y, jefe.z, 14, 14, MOTA_POLVO);
            }
        } else if (sobre_trampa) sobre_trampa--;
        break;
    case F_CAIDA:
        t_fase++;
        if (t_fase > 6) jefe.y -= (t_fase - 6) * 3;
        jefe.giro = (jefe.giro + 160) & 4095;
        figura_paso(&jefe.fig, 384);
        if (t_fase == 36) { juego_efecto_en(SFX_GOLPE, jefe.x, jefe.z, 127); juego_nube(jefe.x, SUELO + 40, jefe.z, 10, 14, MOTA_CHISPA); }
        if (t_fase >= 50) {
            fase = F_ESPERA; t_fase = 0;
            mecanismos_poner(obj_trampilla, 1);             // abre la puerta de la arena
            juego_punto(CEL(31) + 128, SUELO, CEL(11), 0);
            decir("Cayó sobre los cojines. Vigi: se abrió la puerta, al este.", 150);
        }
        break;
    case F_ESPERA:
        if (beto.z > 16 * 256) {
            fase = F_PILARES; t_fase = 0;
            jefe_a_su_sitio();
            jefe.gracia = 120;
            juego_punto(CEL(31) + 128, SUELO, CEL(15), 0);
            juego_efecto_en(SFX_GRUNIDO, jefe.x, jefe.z, 127);
            juego_nube(jefe.x, SUELO + 100, jefe.z, 14, 14, MOTA_POLVO);
            decir("Vigi: va a embestir. Póngase delante de un pilar y apártese.", 160);
        }
        break;
    case F_PILARES: paso_pilares(); break;
    case F_VUELO:
        if (jefe.st == V_BAJA) paso_bajada(); else paso_vuelo();
        break;
    case F_FIN:
        figura_paso(&jefe.fig, 96);
        { int k; for (k = 0; k < 3; k++) figura_paso(&banda[k].fig, 96); }
        break;
    }
    g_fase13 = fase; g_jefe_x = jefe.x; g_jefe_z = jefe.z; g_jefe_est = jefe.st; g_jefe_giro = jefe.giro; g_jefe_t = jefe.t;
    g_racimos = racimos; g_tramo13 = tramo; g_consola13 = consola_t;
    g_vientos = viento_de(0) | viento_de(1) << 1 | viento_de(2) << 2;
    g_reloj13 = desp.estado; g_reloj13_x = desp.x; g_reloj13_z = desp.z;
    g_sandia_t = sandia_t; g_sandia_x = sx1; g_sandia_z = sz1;
    { int k = MINIMO(tramo, 2); g_map13_x = banda[k].x; g_map13_z = banda[k].z; g_map13_est = banda[k].st; }
}

static void estrellas(int x, int y, int z)
{
    int i;
    for (i = 0; i < 3; i++) {
        int a = g_tiempo_nivel * 150 + i * 1365, r;
        Vert v;
        video_vertice(&v, x + (seno(a) * 130 >> 12), -(y + (coseno(a * 2) * 16 >> 12)), z + (coseno(a) * 130 >> 12));
        if (v.z < 200 || v.fuera) continue;
        r = 40 * 200 / v.z + 2;
        video_tri(v.sx - r, v.sy + r / 2, v.sx + r, v.sy + r / 2, v.sx, v.sy - r, 255, 226, 60, video_capa_z(v.z - 100));
        video_tri(v.sx - r, v.sy - r / 2, v.sx + r, v.sy - r / 2, v.sx, v.sy + r, 255, 210, 40, video_capa_z(v.z - 100));
    }
}

static void globos(void)
{
    int k;
    for (k = 0; k < racimos; k++) {
        int x = jefe.x + (k - 1) * 120, y = jefe.y + 520 + (k == 1 ? 90 : 0);
        if (figura_profundidad(x, y, jefe.z) > 560) modelo_dibujar(MODELO_GLOBOS, x, y, jefe.z, k * 500, 0, 170);
    }
}

// Flecha en el borde hacia algo que quedó fuera de la pantalla.
static void hacia(int x, int z, int r, int g, int b)
{
    int a = angulo_de(x - beto.x, z - beto.z) - camara.giro, cx, cy = 34;
    if (ABS(diferencia_angulo(0, a)) < 420) return;
    cx = diferencia_angulo(0, a) > 0 ? 296 : 60;
    video_tri(cx + (seno(a) * 12 >> 12), cy - (coseno(a) * 12 >> 12), cx + (seno(a + 1500) * 8 >> 12), cy - (coseno(a + 1500) * 8 >> 12),
              cx + (seno(a - 1500) * 8 >> 12), cy - (coseno(a - 1500) * 8 >> 12), r, g, b, CAPA_TEXTO);
}

void n13_dibujar(void)
{
    int k, camara_ojo = g_pantalla != P_JUEGO;
    if (fase == F_CAIDA) {
        if (jefe.y > SUELO - 420) figura_dibujar(&jefe.fig, jefe.x, jefe.y, jefe.z, jefe.giro);
        letrero(jefe.x, SUELO + 500, jefe.z, "¡Uyuyuy!", C_AMBAR, 340);
    }
    if (fase == F_PILARES || fase == F_VUELO || fase == F_FIN) {
        int vuela = fase != F_PILARES;
        sombra_dibujar(jefe.x, vuela && jefe.st == V_BAJA ? SUELO + 250 : SUELO, jefe.z, 190);
        if (figura_profundidad(jefe.x, jefe.y + 300, jefe.z) > 560) {      // pegado a la cámara taparía todo
            figura_dibujar(&jefe.fig, jefe.x, jefe.y, jefe.z, jefe.giro);
            globos();
        }
        if (fase == F_PILARES) {
            if (jefe.st == J_AVISA) {           // el carril: ámbar mientras apunta, rojo cuando ya no corrige
                int fijo = jefe.t >= 40 - MINIMO(racimos, 2) * 4 - 16;
                for (k = 0; k < 6; k++)
                    franja(jefe.x, jefe.z, jefe.giro, 150 + k * 420, 360, 170, fijo ? 190 : 130, fijo ? 40 : 100, 20);
                letrero(jefe.x, jefe.y + 850, jefe.z, fijo ? "¡YA VA!" : "!", fijo ? C_ROJO : C_AMBAR, 480);
            }
            if (jefe.st == J_LANZA && jefe.t < SANDIA_AVISO) letrero(jefe.x, jefe.y + 850, jefe.z, "¡Sandía!", C_ROJO, 340);
            if (jefe.st == J_MAREADO) {
                estrellas(jefe.x, jefe.y + 640, jefe.z);
                if (!camara_ojo && distancia(beto.x - jefe.x, beto.z - jefe.z) < 360) juego_ayuda("Cuadrado: atarle un racimo");
                if (!camara_ojo) barra(130, 44, 60, 165 - jefe.t, 165, 255, 226, 60);
            }
        }
        for (k = 0; fase >= F_VUELO && k < 3; k++) {
            sombra_dibujar(banda[k].x, banda[k].y, banda[k].z, 66);
            figura_dibujar(&banda[k].fig, banda[k].x, banda[k].y, banda[k].z, banda[k].giro);
            if (banda[k].st == C_APAGA) letrero(banda[k].x, banda[k].y + 420, banda[k].z, "¡lo apaga!", C_ROJO, 300);
        }
        if ((fase == F_FIN || (fase == F_VUELO && jefe.st == V_BAJA && jefe.t > 70))) {
            int c = (g_tiempo_nivel + t_fase + jefe.t) % 60;
            letrero(jefe.x + c * 2, jefe.y + 620 + c * 4, jefe.z, "Zzz", C_CELESTE, 260 + c * 3);
        }
    }
    if (sandia_t) {                             // marca donde va a caer y la sandía por el aire
        int r = 150 + ((sandia_t & 4) ? 24 : 0), n = SANDIA_VUELO, u = sandia_t - SANDIA_AVISO;
        for (k = 0; k < 4; k++) franja(sx1, sz1, k * 1024, r - 60, 60, r - 30, 200, 30, 20);
        if (u > 0) {
            int x = sx0 + (sx1 - sx0) * u / n, z = sz0 + (sz1 - sz0) * u / n;
            int y = sy0 + (sy1 - sy0) * u / n + 1000 * u * (n - u) / (n * n);
            modelo_dibujar(MODELO_SANDIA, x, y, z, u * 300, 0, 256);
        }
    }
    if (camara_ojo || g_resuelto) return;
    {   // en qué paso va
        static const char *const pasos[] = { "", "Paso 1/3: trampilla", "Paso 1/3: trampilla", "A la arena", "Paso 2/3: pilares",
                                             "Paso 3/3: al aire", "" };
        marcador(12, pasos[fase], C_BLANCO);
    }
    if (fase == F_PILARES) {
        char t[20];
        fraccion_texto(t, "Racimos ", racimos, 3);
        marcador(26, t, C_AMBAR);
        hacia(jefe.x, jefe.z, 255, 90, 70);
    }
    if (fase == F_VUELO && jefe.st == V_VIENTO) {
        char t[20];
        fraccion_texto(t, "Ventilador ", tramo + 1, 3);
        marcador(26, t, viento_de(tramo) ? C_VERDE : C_AMBAR);
        hacia(jefe.x, jefe.z, 255, 190, 60);
    }
    if (desp.estado == R_MANO) {               // lo lleva en la mano: se ve abajo a la derecha
        video_rect(286, 204, 18, 18, 236, 164, 52, CAPA_ADORNO);
        video_rect(289, 207, 12, 12, 242, 240, 232, CAPA_ADORNO - 1);
        video_rect(294, 208, 2, 6, 34, 28, 44, CAPA_TEXTO);
        video_rect(285, 200, 6, 6, 214, 72, 76, CAPA_ADORNO);
        video_rect(299, 200, 6, 6, 214, 72, 76, CAPA_ADORNO);
        video_rect_semi(278, 196, 34, 34, 10, 14, 30, CAPA_PANEL, 0);
    }
}

// Ya en la patrulla: un par de ronquidos y la banda abrazada antes del resultado. El motor deja «t» clavado en 90
// mientras la escena sigue, así que la duración se cuenta aquí.
int n13_remate(int t)
{
    static int n;
    if (t <= 1) n = 0;
    n++;
    if (n == 20 || n == 80) sonido_efecto(SFX_RONQUIDO, 127, 0);
    if (n == 50) sonido_efecto(SFX_RISITA, 120, 0);
    return n < 120;
}
