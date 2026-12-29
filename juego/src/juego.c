#include <psxpad.h>
#include <hwregs_c.h>
#include "juego.h"
#include "nivel.h"
#include "fisica.h"
#include "beto.h"
#include "camara.h"
#include "mando.h"
#include "texto.h"
#include "hud.h"
#include "sonido.h"
#include "ruta.h"
#include "tejon.h"
#include "mapache.h"
#include "aparatos.h"
#include "mecanismos.h"
#include "zonas.h"

#define ESTATUAS_MAX 8
#define MOTAS_MAX 24

// Tiempo por partes, en líneas, a la vista de las pruebas.
int g_t_logica, g_t_cielo, g_t_nivel, g_t_objetos, g_t_figuras, g_t_2d;
static uint16_t marca;
static int tramo(void) { uint16_t a = (uint16_t)TIMER_VALUE(1); int d = (uint16_t)(a - marca); marca = a; return d; }

int g_nivel, g_punto, g_punto_x, g_punto_z, g_reapariciones, g_dentro_solido, g_fuera_mapa;
int g_cajon_x, g_cajon_y, g_cajon_z, g_movil_x, g_movil_z;     // primer cajón y primera plataforma, para las pruebas

typedef struct { Figura fig; int x, y, z, giro, ax, az, bx, bz, anda, ida; } Estatua;
typedef struct { int16_t x, y, z, vx, vy, vz; uint8_t t, dur, clase; } Mota;

static Estatua estatuas[ESTATUAS_MAX];
static int n_estatuas;
static Mota motas[MOTAS_MAX];
static int sig_mota;
static int punto_y, punto_giro, punto_objeto;
static int fundido, t_nivel;
static Aviso aviso;
static int pista, paso_sigilo;

int g_atrapado, g_visto, g_causa, g_resuelto, g_credencial, g_tiempo_nivel, g_t_resuelto, g_remate_sigue;
int g_insignias[16];

static void mota(int x, int y, int z, int vx, int vy, int vz, int dur, int clase)
{
    Mota *m = &motas[sig_mota];
    sig_mota = (sig_mota + 1) % MOTAS_MAX;
    m->x = (int16_t)x; m->y = (int16_t)y; m->z = (int16_t)z;
    m->vx = (int16_t)vx; m->vy = (int16_t)vy; m->vz = (int16_t)vz;
    m->t = m->dur = (uint8_t)dur;
    m->clase = (uint8_t)clase;
}

static void nube(int x, int y, int z, int cuantas, int fuerza, int clase)
{
    int i;
    for (i = 0; i < cuantas; i++) {
        int a = i * 4096 / cuantas + (int)(azar() & 255);
        mota(x + (seno(a) * 50 >> 12), y + 10, z + (coseno(a) * 50 >> 12), seno(a) * fuerza >> 12,
             clase == MOTA_AGUA ? 24 + (int)(azar() & 15) : 3 + (int)(azar() & 3), coseno(a) * fuerza >> 12,
             clase == MOTA_AGUA ? 18 : 12, clase);
    }
}

void juego_nube(int x, int y, int z, int cuantas, int fuerza, int clase) { nube(x, y, z, cuantas, fuerza, clase); }

void juego_aviso(const char *t, int cuadros) { aviso_poner(&aviso, t, cuadros); }

void juego_efecto_en(int sfx, int x, int z, int volumen)
{
    int d = distancia(x - beto.x, z - beto.z), pan;
    if (d > 4096) return;
    volumen = volumen * (4608 - d) / 4608;
    pan = ((x - beto.x) * coseno(camara.giro) - (z - beto.z) * seno(camara.giro)) >> 12;
    sonido_efecto(sfx, volumen, ACOTAR(pan / 16, -110, 110));
}

// El nivel puede tapar o achicar un ruido (una caldera que silba, una alfombra) y dibujarlo.
static int filtrar_ruido(int x, int y, int z, int radio)
{
    const GanchosNivel *gn = zona_nivel(g_niv->num);
    return gn->ruido ? gn->ruido(x, y, z, radio) : radio;
}

void juego_ruido(int x, int y, int z, int radio)
{
    radio = filtrar_ruido(x, y, z, radio);
    if (radio > 0) tejon_oir(x, y, z, radio);
}

void juego_chillido(int x, int y, int z, int radio)
{
    radio = filtrar_ruido(x, y, z, radio);
    if (radio > 0) tejon_oir(x, y, z, tejon.estado == T_DUERME ? radio * 2 : radio);
}

// El ruido de Beto según el piso: la grava suena 1,6 veces más y la lámina 2,2.
static void pisada(int radio)
{
    if (aparatos_oculto()) return;          // disfrazado, sus pasos pasan por los de la banda
    if (beto.material == MAT_GRAVA) radio = radio * 8 / 5;
    else if (beto.material == MAT_LAMINA) radio = radio * 11 / 5;
    if (radio) juego_ruido(beto.x, beto.y, beto.z, radio);
}

void juego_reaparecer(int causa)
{
    mapache_beto_atrapado();
    g_causa = causa;
    g_reapariciones++;
    beto_colocar(g_punto_x, punto_y, g_punto_z, punto_giro);
    camara_iniciar(beto.x, beto.y, beto.z, punto_giro);
    fundido = 16;
}

void juego_resuelto(void)
{
    int i = g_niv->num & 15;
    if (g_resuelto) return;
    g_resuelto = 1;
    g_t_resuelto = 0;
    g_insignias[i] |= 1 | (g_visto ? 0 : 2) | (g_credencial ? 4 : 0);
    sonido_musica(TEMA_VICTORIA);
    juego_aviso("¡Intruso asegurado! Buen trabajo.", 120);
}

void juego_iniciar(int indice)
{
    int i;
    g_nivel = indice;
    nivel_cargar(indice);
    beto_gancho = NULL;
    juego_vista = NULL;
    beto_personaje(MODELO_BETO, RADIO_CUERPO, ALTO_CUERPO);
    nivel_alcance = 5120;
    g_cosas_lejos = 4000; g_cosas_contorno = 1792;
    fisica_iniciar();
    ruta_iniciar();
    mecanismos_iniciar();
    mapaches_iniciar();
    aparatos_iniciar();
    beto_iniciar(g_niv->ini_x, g_niv->ini_z, g_niv->ini_giro);
    camara_iniciar(beto.x, beto.y, beto.z, beto.giro);
    punto_objeto = -1; g_punto = 0;
    g_punto_x = beto.x; punto_y = beto.y; g_punto_z = beto.z; punto_giro = beto.giro;
    g_reapariciones = g_dentro_solido = g_fuera_mapa = 0;
    fundido = 0; t_nivel = 0; aviso.t = 0; pista = paso_sigilo = 0;
    g_atrapado = g_visto = g_causa = g_resuelto = g_credencial = g_tiempo_nivel = g_t_resuelto = g_remate_sigue = 0;
    tejon_iniciar();
    if (zona_nivel(g_niv->num)->iniciar) zona_nivel(g_niv->num)->iniciar();
    for (i = 0; i < MOTAS_MAX; i++) motas[i].t = 0;
    n_estatuas = 0;
    for (i = 0; i < g_niv->n_objetos && n_estatuas < ESTATUAS_MAX; i++) {
        const Objeto *o = &g_niv->objetos[i];
        Estatua *e = &estatuas[n_estatuas];
        if (o->tipo != OBJ_ESTATUA) continue;
        figura_iniciar(&e->fig, o->p[0]);
        e->x = e->ax = o->x; e->y = o->y; e->z = e->az = o->z;
        e->giro = o->giro; e->anda = o->p[1]; e->bx = o->p[2]; e->bz = o->p[3]; e->ida = 1;
        n_estatuas++;
    }
}

void (*juego_vista)(Camara *c);

void juego_punto(int x, int y, int z, int giro)
{
    punto_objeto = -1; g_punto++;
    g_punto_x = x; punto_y = y; g_punto_z = z; punto_giro = giro;
    sonido_efecto(SFX_PUNTO, 90, 0);
}

void juego_volver_punto(void)
{
    int i;
    fisica_reponer();
    aparatos_reponer();
    mecanismos_reponer();
    tejon_reiniciar();
    for (i = 0; i < n_mapaches; i++)
        if (mapaches[i].estado != M_ENTREGADO) mapache_soltar_en_casa(&mapaches[i]);
    beto.cargando = 0;
    beto_colocar(g_punto_x, punto_y, g_punto_z, punto_giro);
    camara_iniciar(beto.x, beto.y, beto.z, punto_giro);
    fundido = 16;
}

static void paso_estatua(Estatua *e)
{
    int ritmo = 256;
    if (e->anda) {
        int tx = e->ida ? e->bx : e->ax, tz = e->ida ? e->bz : e->az;
        int vel = e->fig.quien == MODELO_TEJON ? 9 : 14;
        int dx = tx - e->x, dz = tz - e->z;
        if (!dx && !dz) e->ida ^= 1;
        else {
            int d = diferencia_angulo(e->giro, angulo_de(dx, dz));
            e->giro = (e->giro + ACOTAR(d, -200, 200)) & 4095;
            e->x += ACOTAR(dx, -vel, vel);
            e->z += ACOTAR(dz, -vel, vel);
        }
        figura_anim(&e->fig, ANIM_CAMINAR);
    } else figura_anim(&e->fig, ANIM_QUIETO);
    figura_paso(&e->fig, ritmo);
}

void juego_paso(void)
{
    int i, ev, quieto, andando, atrapando = tejon.estado == T_ATRAPA;
    tramo();
    t_nivel++;
    if (!g_resuelto) g_tiempo_nivel++;
    else {                              // la escena final del nivel retiene la pantalla de resultado
        const GanchosNivel *gn = zona_nivel(g_niv->num);
        g_t_resuelto++;
        g_remate_sigue = gn->remate && gn->remate(g_t_resuelto) && g_t_resuelto < 1800;      // nunca más de un minuto
    }
    if (fundido > 0) fundido--;
    aviso_paso(&aviso);
    ruta_paso();
    fisica_paso();
    if (!atrapando && !g_resuelto) {
        mapaches_controles();
        mecanismos_controles();
        aparatos_controles();
    }
    if (g_resuelto && beto.en_suelo && beto.estado != B_CELEBRA && g_t_resuelto > 8) beto_accion(B_CELEBRA);
    ev = beto_paso(camara_mando());

    if (ev & EV_PASO) {
        int vol = beto.material == MAT_LAMINA ? 100 : beto.material == MAT_GRAVA ? 84 : beto.estado == B_CORRE ? 60 : 38;
        sonido_efecto(sonido_de_paso(beto.material), vol, 0);
        pisada(beto.estado == B_CORRE ? 2048 : 768);
        if (beto.estado == B_CORRE) nube(beto.x - (seno(beto.giro) * 50 >> 12), beto.y, beto.z - (coseno(beto.giro) * 50 >> 12), 2, 5, MOTA_POLVO);
    }
    // en sigilo no se oye, salvo sobre lámina
    if (beto.estado == B_SIGILO && beto.material == MAT_LAMINA && distancia(beto.vx, beto.vz) > 40 && !(++paso_sigilo % 14)) {
        sonido_efecto(sonido_de_paso(beto.material), 40, 0);
        juego_ruido(beto.x, beto.y, beto.z, 512);
    }
    if (ev & EV_SALTO) sonido_efecto(SFX_SALTO, 60, 0);
    if (ev & (EV_ATERRIZA | EV_GOLPE)) {
        sonido_efecto((ev & EV_GOLPE) ? SFX_GOLPE : SFX_ATERRIZA, (ev & EV_GOLPE) ? 127 : 90, 0);
        nube(beto.x, beto.y, beto.z, (ev & EV_GOLPE) ? 10 : 6, 9, MOTA_POLVO);
        pisada((ev & EV_GOLPE) ? 2048 : 1280);
        if (ev & EV_GOLPE) mapache_beto_atrapado();
    }
    if (ev & (EV_TREPA | EV_CUELGA)) sonido_efecto(SFX_TREPA, 70, 0);
    if (ev & EV_HUNDE) {
        sonido_efecto(SFX_AGUA, 100, 0);
        nube(beto.x, beto.y, beto.z, 10, 10, beto.material == MAT_AGUA ? MOTA_AGUA : MOTA_POLVO);
        mapache_beto_atrapado();
    }
    if (ev & EV_REAPARECE) juego_reaparecer(CAUSA_AGUA);

    // puntos de control, pistas y consola
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo == OBJ_PUNTO && i != punto_objeto && beto.en_suelo && ABS(o->y - beto.y) < 100
            && distancia(o->x - beto.x, o->z - beto.z) < 220) {
            punto_objeto = i; g_punto++;
            g_punto_x = o->x; punto_y = o->y; g_punto_z = o->z; punto_giro = beto.giro;
            sonido_efecto(SFX_PUNTO, 90, 0);
            juego_aviso("Punto de control.", 45);
        }
    }
    if ((mando.nuevo & PAD_SELECT) && g_niv->pistas[0][0]) {
        if (!g_niv->pistas[pista][0]) pista = 0;
        juego_aviso(g_niv->pistas[pista], 210);
        sonido_efecto(SFX_SELECCION, 90, 0);
        pista = (pista + 1) % 3;
    }

    mecanismos_paso();
    mapaches_paso();
    aparatos_paso();
    tejon_paso();
    if (zona_nivel(g_niv->num)->paso) zona_nivel(g_niv->num)->paso();

    for (i = 0; i < n_estatuas; i++) paso_estatua(&estatuas[i]);
    for (i = 0; i < MOTAS_MAX; i++) {
        Mota *m = &motas[i];
        if (!m->t) continue;
        m->t--;
        m->x += m->vx; m->y += m->vy; m->z += m->vz;
        if (m->clase == MOTA_AGUA) m->vy -= 5;
    }

    andando = (beto.estado == B_CAMINA || beto.estado == B_CORRE || beto.estado == B_SIGILO || beto.estado == B_CARGA)
              && distancia(beto.vx, beto.vz) > 60;
    quieto = beto.estado == B_QUIETO || beto.estado == B_SIGILO;
    // en la escena de atrapado la cámara se queda donde estaba
    if (tejon.estado != T_ATRAPA) camara_paso(beto.x, beto.y, beto.z, beto.suelo_y, beto.giro, andando, quieto);

    // vigilancia para las pruebas
    if (tejon.estado != T_ATRAPA && beto.estado != B_CUELGA && beto.estado != B_TREPA && beto.estado != B_HUNDE
        && fisica_solido(beto.x, beto.y + 100, beto.z, 0)) g_dentro_solido++;
    if (tejon.estado != T_ATRAPA
        && (beto.x < 0 || beto.z < 0 || beto.x >= g_niv->ancho * 256 || beto.z >= g_niv->alto * 256)) g_fuera_mapa++;
    for (i = 0; i < n_moviles; i++)
        if (moviles[i].tipo == MOV_CAJON) { g_cajon_x = moviles[i].x; g_cajon_y = moviles[i].y; g_cajon_z = moviles[i].z; break; }
    for (i = 0; i < n_moviles; i++)
        if (moviles[i].tipo == MOV_PLATAFORMA) { g_movil_x = moviles[i].x; g_movil_z = moviles[i].z; break; }
    g_t_logica = tramo();
}

// ---------------------------------------------------------------- cajas móviles

// Una caja con su panel en cada cara y el contorno negro alrededor. Coordenadas con y hacia arriba.
void juego_caja(int x0, int y0, int z0, int x1, int y1, int z1, uint32_t marco, uint32_t panel, int tabla)
{
    static const uint8_t cara[6][4] = { {7, 6, 2, 3}, {3, 2, 1, 0}, {6, 7, 4, 5}, {2, 6, 5, 1}, {7, 3, 0, 4}, {0, 1, 5, 4} };
    static const uint8_t normal[6] = { N_ARRIBA, N_ZN, N_ZM, N_XM, N_XN, N_ABAJO };
    static const uint8_t luz[6] = { 255, 218, 160, 196, 178, 110 };
    Vert v[8], c[8];
    int i, k, capa_fondo = 0, visible[6];
    int px[8], py[8], pz[8];
    if (g_luz_figuras) {            // con las luces del nivel apagadas, las cajas también se oscurecen
        const uint8_t *l = g_luz_sector[nivel_sector((x0 + x1) / 2, (z0 + z1) / 2)];
        marco = nivel_tenir(marco, l);
        panel = nivel_tenir(panel, l);
    }
    for (i = 0; i < 8; i++) {
        px[i] = ((i & 3) == 1 || (i & 3) == 2) ? x1 : x0;
        py[i] = (i & 2) ? y1 : y0;           // 0,1 abajo al sur; 2,3 arriba al sur
        pz[i] = (i & 4) ? z1 : z0;
    }
    for (i = 0; i < 8; i++) {
        video_vertice(&v[i], px[i], -py[i], pz[i]);
        video_vertice(&c[i], px[i] + (px[i] == x0 ? -9 : 9), -(py[i] + (py[i] == y0 ? -9 : 9)), pz[i] + (pz[i] == z0 ? -9 : 9));
    }
    int detalle = figura_profundidad(x0, y0, z0) < 2800;         // de lejos, sin paneles ni contorno
    visible[0] = camara.y < -y1;
    visible[1] = camara.z < z0;
    visible[2] = camara.z > z1;
    visible[3] = camara.x > x1;
    visible[4] = camara.x < x0;
    visible[5] = camara.y > -y0;
    for (i = 0; i < 6; i++) {
        const uint8_t *q = cara[i];
        int z = (v[q[0]].z + v[q[1]].z + v[q[2]].z + v[q[3]].z) / 4;
        int zm = MAXIMO(MAXIMO(v[q[0]].z, v[q[1]].z), MAXIMO(v[q[2]].z, v[q[3]].z));
        int capa, r, g, b, n;
        Vert p[4];
        uint32_t col;
        if (video_capa_z(zm) > capa_fondo) capa_fondo = video_capa_z(zm);
        if (!visible[i]) continue;
        capa = video_capa_z(normal[i] == N_ARRIBA ? zm + 40 : z + 8);
        capa = nivel_capa_pared(capa, video_capa_z(zm + 24), normal[i],
                                normal[i] == N_ARRIBA ? -y1 : normal[i] == N_ZN ? z0 : normal[i] == N_ZM ? z1 : normal[i] == N_XM ? x1 : x0);
        r = (marco & 255) * luz[i] >> 8; g = (marco >> 8 & 255) * luz[i] >> 8; b = (marco >> 16 & 255) * luz[i] >> 8;
        col = RGB(r, g, b);
        // primero los adornos: en la misma posición se dibujan después que la cara
        r = (panel & 255) * luz[i] >> 8; g = (panel >> 8 & 255) * luz[i] >> 8; b = (panel >> 16 & 255) * luz[i] >> 8;
        n = i == 5 || !detalle ? 0 : 1;
        if (n) {
            int cx = (px[q[0]] + px[q[2]]) / 2, cy = (py[q[0]] + py[q[2]]) / 2, cz = (pz[q[0]] + pz[q[2]]) / 2;
            for (k = 0; k < 4; k++)
                video_vertice(&p[k], cx + (px[q[k]] - cx) * 3 / 4, -(cy + (py[q[k]] - cy) * 3 / 4), cz + (pz[q[k]] - cz) * 3 / 4);
            if (tabla) {        // listón en diagonal
                Vert d[4];
                int j, a = 0, o = 2;
                for (j = 0; j < 4; j++) d[j] = p[j < 2 ? a : o];
                video_vertice(&d[0], cx + (px[q[0]] - cx) * 3 / 4, -(cy + (py[q[0]] - cy) * 3 / 4), cz + (pz[q[0]] - cz) * 3 / 4);
                video_vertice(&d[1], cx + (px[q[0]] - cx) * 3 / 4 + (px[q[1]] - px[q[0]]) / 6,
                              -(cy + (py[q[0]] - cy) * 3 / 4 + (py[q[1]] - py[q[0]]) / 6), cz + (pz[q[0]] - cz) * 3 / 4 + (pz[q[1]] - pz[q[0]]) / 6);
                video_vertice(&d[2], cx + (px[q[2]] - cx) * 3 / 4, -(cy + (py[q[2]] - cy) * 3 / 4), cz + (pz[q[2]] - cz) * 3 / 4);
                video_vertice(&d[3], cx + (px[q[2]] - cx) * 3 / 4 - (px[q[1]] - px[q[0]]) / 6,
                              -(cy + (py[q[2]] - cy) * 3 / 4 - (py[q[1]] - py[q[0]]) / 6), cz + (pz[q[2]] - cz) * 3 / 4 - (pz[q[1]] - pz[q[0]]) / 6);
                video_liso4(&d[0], &d[1], &d[2], &d[3], col, capa);
            }
            video_liso4(&p[0], &p[1], &p[2], &p[3], RGB(r, g, b), capa);
        }
        video_liso4(&v[q[0]], &v[q[1]], &v[q[2]], &v[q[3]], col, capa);
    }
    capa_fondo = video_capa_z((capa_fondo - CAPA_MUNDO) * 8 + 16);
    {   // contorno: las caras de espaldas de la caja agrandada, detrás de todo lo demás de la caja
        int capa = nivel_capa_pared(capa_fondo, capa_fondo + 24, N_ARRIBA, -y1);
        for (i = 0; detalle && i < 6; i++) {
            const uint8_t *q = cara[i];
            if (!visible[i]) video_liso4(&c[q[0]], &c[q[1]], &c[q[2]], &c[q[3]], RGB(10, 6, 14), capa);
        }
    }
}

// ---------------------------------------------------------------- dibujo

static void dibujar_motas(void)
{
    int i;
    for (i = 0; i < MOTAS_MAX; i++) {
        const Mota *m = &motas[i];
        Vert v;
        int r, capa, cr, cg, cb;
        if (!m->t) continue;
        video_vertice(&v, m->x, -m->y, m->z);
        if (v.z < 200 || v.fuera) continue;
        r = (m->clase == MOTA_AGUA ? 16 : 14 + (m->dur - m->t) * 2) * 200 / v.z * m->t / m->dur + 1;
        cr = m->clase == MOTA_AGUA ? 190 : 236; cg = m->clase == MOTA_AGUA ? 232 : 224; cb = m->clase == MOTA_AGUA ? 255 : 196;
        capa = video_capa_z(v.z - 40);
        video_tri(v.sx - r, v.sy, v.sx, v.sy - r, v.sx + r, v.sy, cr, cg, cb, capa);
        video_tri(v.sx - r, v.sy, v.sx, v.sy + r, v.sx + r, v.sy, cr * 4 / 5, cg * 4 / 5, cb * 4 / 5, capa);
    }
}

// Estrellas que dan vueltas al quedar sentado.
static void estrellas(void)
{
    int i;
    for (i = 0; i < 4; i++) {
        int a = t_nivel * 140 + i * 1024, r;
        Vert v;
        video_vertice(&v, beto.x + (seno(a) * 110 >> 12), -(beto.y + 360 + (coseno(a * 2) * 14 >> 12)), beto.z + (coseno(a) * 110 >> 12));
        if (v.z < 200 || v.fuera) continue;
        r = 26 * 200 / v.z + 2;
        video_tri(v.sx - r, v.sy + r / 2, v.sx + r, v.sy + r / 2, v.sx, v.sy - r, 255, 226, 60, video_capa_z(v.z - 60));
        video_tri(v.sx - r, v.sy - r / 2, v.sx + r, v.sy - r / 2, v.sx, v.sy + r, 255, 210, 40, video_capa_z(v.z - 60));
    }
}

static void objetos(void)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = &g_niv->objetos[i];
        switch (o->tipo) {
        case OBJ_ARBUSTO:
            sombra_dibujar(o->x, o->y, o->z, 170);
            modelo_dibujar(MODELO_ARBUSTO, o->x, o->y, o->z, o->giro + i * 700, 0, 256);
            break;
        case OBJ_ARBOL: modelo_dibujar(MODELO_ARBOL, o->x, o->y, o->z, i * 900, 0, 256 + (i & 3) * 24); break;
        case OBJ_CARTEL:
            sombra_dibujar(o->x, o->y, o->z, 90);
            modelo_dibujar(MODELO_CARTEL, o->x, o->y, o->z, o->giro, 0, 256);
            break;
        case OBJ_FLORES: modelo_dibujar(MODELO_FLORES, o->x, o->y, o->z, o->giro + i * 500, 0, 256); break;
        case OBJ_PUNTO:
            sombra_dibujar(o->x, o->y, o->z, 70);
            modelo_dibujar(MODELO_BALIZA, o->x, o->y, o->z, 0, i == punto_objeto ? EXPR_CONTENTA : EXPR_NEUTRA, 256);
            break;
        }
    }
}

static const char *ayuda_zona;
void juego_ayuda(const char *s) { ayuda_zona = s; }

static const char *ayuda_de_ahora(void)
{
    int i, x, z, sx = seno(beto.giro), cz = coseno(beto.giro);
    const char *s;
    if (beto.estado == B_CUELGA) return "Equis o adelante: subir     Círculo: soltarse";
    if (beto.estado == B_EMPUJA) return "Adelante: empujar     Atrás: arrastrar";
    if (beto.estado == B_CARGA) return "Cuadrado: soltarlo     Círculo: lanzarlo";
    if (!beto.en_suelo) return NULL;
    if (mapache_a_mano() >= 0) return "Cuadrado: cargar al mapache";
    s = mecanismos_ayuda();
    if (s) return s;
    for (i = 0; i < GALLETAS_MAX; i++)
        if (galletas_hay(i, &x, &z) && galletas_libre(i) && distancia(x - beto.x, z - beto.z) < 170) return "Cuadrado: recoger la galleta";
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        if (m->tipo == MOV_CAJON && m->estado == CAJ_QUIETO && ABS(m->y - beto.y) < 32
            && distancia(m->x - beto.x - (sx * 90 >> 12), m->z - beto.z - (cz * 90 >> 12)) < 150)
            return "Cuadrado (mantener): empujar";
    }
    return mecanismos_cartel();
}

// Vigi en la esquina: la antena pasa de verde a ámbar (sospecha) y rojo (lo vieron).
static void indicador(void)
{
    int r = 70, g = 235, b = 100, x = 12, y = 14;
    if (tejon.estado == T_AUSENTE) return;
    if (tejon.estado == T_PERSIGUE || tejon.estado == T_LANZA || tejon.estado == T_ATRAPA) { r = 255; g = 60; b = 50; }
    else if (tejon.estado == T_SOSPECHA || tejon.estado == T_BUSCA || tejon.det > 120) { r = 255; g = 180; b = 30; }
    video_rect(x + 7, y + 11, 4, 5, 40, 80, 190, CAPA_ADORNO);
    video_rect(x + 19, y + 11, 4, 5, 40, 80, 190, CAPA_ADORNO);
    video_rect(x + 3, y + 7, 24, 15, 232, 238, 250, CAPA_ADORNO + 1);
    video_rect(x + 14, y + 1, 2, 6, 150, 160, 176, CAPA_ADORNO);
    video_rect(x + 12, y - 4, 6, 6, r, g, b, CAPA_ADORNO);
    barra(x + 2, y + 27, 26, tejon.det, 1000, r, g, b);
    video_rect_semi(x - 4, y - 8, 38, 42, 10, 14, 30, CAPA_PANEL, 0);
}

static void hud(void)
{
    const char *s = aviso.t > 0 ? NULL : ayuda_zona ? ayuda_zona : ayuda_de_ahora();
    ayuda_zona = NULL;
    indicador();
    aparatos_icono();
    if (n_mapaches > 0) {
        char t[24];
        fraccion_texto(t, "Mapaches ", g_entregados, n_mapaches);
        marcador(12, t, C_BLANCO);
        if (g_credencial) marcador(26, "Credencial", C_AMBAR);
    }
    // un solo mensaje a la vez, abajo: primero el título del nivel, después el aviso y, si no hay, la ayuda
    if (t_nivel >= 120 && aviso.t > 0) aviso_dibujar(&aviso, 190);
    else if (t_nivel >= 120 && s) {
        int w = texto_ancho(s, T_NORMAL);
        if (w < 250) {
            texto_centrado(148, 216, s, C_BLANCO, T_NORMAL);
            video_rect_semi(148 - w / 2 - 8, 211, w + 16, 19, 10, 14, 30, CAPA_PANEL, 0);
        } else {                        // carteles largos: varias líneas
            int l = texto_parrafo(20, 194, 250, s, C_BLANCO, 999);
            video_rect_semi(14, 188, 260, l * 12 + 10, 10, 14, 30, CAPA_PANEL, 0);
        }
    }
    if (t_nivel < 120) {
        cartel(g_niv->nombre, C_BLANCO, 44);
        if (g_niv->objetivo[0]) {
            int w = texto_ancho(g_niv->objetivo, T_NORMAL) + 16;
            texto_centrado(160, 80, g_niv->objetivo, C_CELESTE, T_NORMAL);
            video_rect_semi(160 - w / 2, 76, w, 18, 6, 10, 16, CAPA_PANEL, 0);
        }
    }
}

// Cierre en círculo alrededor de Beto al ser atrapado, y apertura al volver.
static void iris(int radio)
{
    int i, cx = 160, cy = 130;
    for (i = 0; i < 16; i++) {
        int a = i * 256, c = a + 256;
        int16_t p[8];
        p[0] = (int16_t)(cx + (seno(a) * radio >> 12)); p[1] = (int16_t)(cy + (coseno(a) * radio >> 12));
        p[2] = (int16_t)(cx + (seno(c) * radio >> 12)); p[3] = (int16_t)(cy + (coseno(c) * radio >> 12));
        p[4] = (int16_t)(cx + (seno(a) * 420 >> 12)); p[5] = (int16_t)(cy + (coseno(a) * 420 >> 12));
        p[6] = (int16_t)(cx + (seno(c) * 420 >> 12)); p[7] = (int16_t)(cy + (coseno(c) * 420 >> 12));
        video_quad(p, 0, 0, CAPA_AVISO, 0);
    }
}

void juego_mundo(const Camara *c, int fx, int fy, int fz)
{
    int i;
    video_camara(c);
    g_tinte = g_luz_figuras;
    g_figuras = g_triangulos_figuras = 0;
    tramo();
    nivel_cielo(c, t_nivel);
    g_t_cielo = tramo();
    nivel_dibujar(c, fx, fy, fz, figura_profundidad(fx, fy + 180, fz), t_nivel);
    g_t_nivel = tramo();
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        int x = m->x, y = m->y, z = m->z, r = m->medio;
        if (m->estado == CAJ_PERDIDO && (m->t & 4)) continue;
        if (figura_profundidad(x, y, z) < -r || figura_profundidad(x, y, z) > 5600) continue;
        if (m->tipo == MOV_ZONA) continue;          // lo dibuja su zona
        if (m->tipo == MOV_CAJON && m->metal) juego_caja(x - r, y, z - r, x + r, y + m->alto, z + r, RGB(78, 96, 126), RGB(160, 184, 208), 1);
        else if (m->tipo == MOV_CAJON) juego_caja(x - r, y, z - r, x + r, y + m->alto, z + r, RGB(150, 92, 44), RGB(232, 172, 88), 1);
        else if (m->metal) continue;                // balsa: también la dibuja su zona
        else juego_caja(x - r, y, z - r, x + r, y + m->alto, z + r, RGB(236, 188, 48), RGB(122, 132, 158), 0);
    }
    objetos();
    mecanismos_dibujar();
    aparatos_dibujar();
    if (zona_nivel(g_niv->num)->dibujar) zona_nivel(g_niv->num)->dibujar();
    tejon_cono();
    g_t_objetos = tramo();
    for (i = 0; i < n_estatuas; i++) {
        Estatua *e = &estatuas[i];
        sombra_dibujar(e->x, e->y, e->z, e->fig.quien == MODELO_TEJON ? 190 : 66);
        figura_dibujar(&e->fig, e->x, e->y, e->z, e->giro);
    }
    tejon_dibujar();
    mapaches_dibujar();
    if (!aparatos_con_caja()) beto_dibujar();
    if (beto.estado == B_SENTADO) estrellas();
    dibujar_motas();
    g_tinte = 0;                    // los menús y las escenas no se tiñen
    g_t_figuras = tramo();
}

void juego_dibujar(int con_ayudas)
{
    video_pantalla_completa();
    {
        Camara c = camara;
        if (juego_vista) juego_vista(&c);
        juego_mundo(&c, beto.x, beto.y, beto.z);
    }
    tejon_senales();
    if (con_ayudas) hud();
    {
        int k = beto.estado == B_HUNDE && beto.t > 14 ? (beto.t - 14) * 18 : 0;
        if (k > 0) video_rect_semi(0, 0, 320, 240, MINIMO(k, 255), MINIMO(k, 255), MINIMO(k, 255), CAPA_FRENTE, 2);
        if (tejon.estado == T_ATRAPA && tejon.t > 30) iris(MAXIMO(0, (46 - tejon.t) * 14));
        else if (fundido > 0) iris((17 - fundido) * 14);
    }
    g_t_2d = tramo();
}
