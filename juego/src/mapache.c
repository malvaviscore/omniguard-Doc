#include <psxpad.h>
#include "mapache.h"
#include "juego.h"
#include "beto.h"
#include "tejon.h"
#include "aparatos.h"
#include "mecanismos.h"
#include "mando.h"
#include "sonido.h"

#define RADIO 56
#define VEL_SIGUE 14            // 1,6 m/s
#define VEL_SUSTO 30
#define CHILLIDO 1536           // 6 m

Mapache mapaches[MAPACHES_MAX];
int n_mapaches;
int g_mapache_x, g_mapache_z, g_mapache_estado, g_entregados;

static void estado(Mapache *m, int e)
{
    m->estado = e; m->t = 0; m->atascado = 0;
    ruta_cancelar(&m->ruta);
}

void mapache_soltar_en_casa(Mapache *m)
{
    m->x = m->casa_x; m->z = m->casa_z;
    m->y = nivel_piso(m->x, m->z);
    m->giro = m->casa_giro;
    m->galleta = -1;
    estado(m, M_COME);
}

void mapaches_iniciar(void)
{
    int i;
    n_mapaches = 0;
    g_entregados = 0;
    for (i = 0; i < g_niv->n_objetos && n_mapaches < MAPACHES_MAX; i++) {
        const Objeto *o = &g_niv->objetos[i];
        Mapache *m;
        if (o->tipo != OBJ_MAPACHE) continue;
        m = &mapaches[n_mapaches++];
        figura_iniciar(&m->fig, MODELO_MAPACHE);
        m->casa_x = o->x; m->casa_z = o->z; m->casa_giro = o->giro;
        mapache_soltar_en_casa(m);
    }
}

int mapache_en_brazos(void)
{
    int i;
    for (i = 0; i < n_mapaches; i++) if (mapaches[i].estado == M_BRAZOS) return i;
    return -1;
}

int mapache_a_mano(void)
{
    int i, mejor = -1, md = 230;
    for (i = 0; i < n_mapaches; i++) {
        const Mapache *m = &mapaches[i];
        int d;
        if (m->estado == M_ENTREGADO || m->estado == M_BRAZOS || m->estado == M_VUELA) continue;
        d = distancia(m->x - beto.x, m->z - beto.z);
        if (d < md && ABS(m->y - beto.y) < 150
            && (d < 110 || ABS(diferencia_angulo(beto.giro, angulo_de(m->x - beto.x, m->z - beto.z))) < 1100)) { md = d; mejor = i; }
    }
    return mejor;
}

void mapache_beto_atrapado(void)
{
    int i = mapache_en_brazos();
    if (i >= 0) mapache_soltar_en_casa(&mapaches[i]);
    beto.cargando = 0;
}

static int se_puede_manejar(void)
{
    return beto.estado == B_QUIETO || beto.estado == B_SIGILO || beto.estado == B_CAMINA || beto.estado == B_CORRE
           || beto.estado == B_CARGA || beto.estado == B_ESCONDIDO || beto.estado == B_ATERRIZA;
}

void mapaches_controles(void)
{
    int i = mapache_en_brazos();
    if (!se_puede_manejar() || !beto.en_suelo) return;
    if (i >= 0) {
        Mapache *m = &mapaches[i];
        int dx = seno(beto.giro), dz = coseno(beto.giro);
        if (mando.nuevo & PAD_SQUARE) {                 // soltarlo con suavidad
            int x = beto.x + (dx * 130 >> 12), z = beto.z + (dz * 130 >> 12);
            if (nivel_piso(x, z) > beto.y + 80) { x = beto.x; z = beto.z; }
            estado(m, M_QUIETO);
            m->x = x; m->z = z; m->y = suelo_en(x, z, beto.y + 64, 30, NULL);
            beto.cargando = 0;
            juego_efecto_en(SFX_OBJETO, x, z, 60);
            mecanismos_mapache_soltado(m);
            mando.nuevo &= ~PAD_SQUARE; mando.puesto &= ~PAD_SQUARE;
        } else if (mando.nuevo & PAD_CIRCLE) {          // lanzarlo: 2,5 m
            estado(m, M_VUELA);
            m->x = beto.x; m->z = beto.z; m->y = beto.y + 200;
            m->vx = dx * 36 >> 12; m->vz = dz * 36 >> 12; m->vy = 34;
            beto.cargando = 0;
            beto_accion(B_LANZA);
            juego_efecto_en(SFX_SILBIDO_VUELO, m->x, m->z, 80);
            mando.nuevo &= ~PAD_CIRCLE;
        }
        return;
    }
    if (mando.nuevo & PAD_SQUARE) {
        i = mapache_a_mano();
        if (i < 0) return;
        {
            Mapache *m = &mapaches[i];
            int comia = m->estado == M_GALLETA || m->estado == M_ATURDIDO;
            if (aparatos_con_caja()) { juego_aviso("Con la caja puesta no puede cargar a nadie.", 90); return; }
            if (m->estado == M_GALLETA) galletas_quitar(m->galleta);
            estado(m, M_BRAZOS);
            beto.cargando = 1;
            beto.vx = beto.vz = 0;
            if (!comia) {                               // chilla si no está entretenido
                juego_chillido(m->x, m->y, m->z, CHILLIDO);
                juego_efecto_en(SFX_CHILLIDO, m->x, m->z, 110);
                juego_nube(m->x, m->y + 160, m->z, 5, 8, MOTA_CHISPA);
            } else juego_efecto_en(SFX_OBJETO, m->x, m->z, 70);
            mando.nuevo &= ~PAD_SQUARE; mando.puesto &= ~PAD_SQUARE;
        }
    }
}

// Camina hacia (x, z); devuelve 1 cuando llega o ya no puede acercarse más.
static int ir(Mapache *m, int x, int z, int vel)
{
    int tx, tz, r, nx, nz, ox = m->x, oz = m->z, a, piso;
    Apoyo ap;
    if (distancia(x - m->x, z - m->z) < 56) return 1;
    if (!m->ruta.pendiente && (distancia(x - m->ruta.dx, z - m->ruta.dz) > 96 || m->atascado > 14)) {
        if (m->atascado > 60) return 1;
        ruta_pedir(&m->ruta, m->x, m->z, x, z);
    }
    r = ruta_siguiente(&m->ruta, m->x, m->z, &tx, &tz);
    if (r < 0) return 0;
    if (!r) return 1;
    a = angulo_de(tx - m->x, tz - m->z);
    m->giro = (m->giro + ACOTAR(diferencia_angulo(m->giro, a), -400, 400)) & 4095;
    vel = MINIMO(vel, distancia(tx - m->x, tz - m->z) + 1);
    nx = m->x + (seno(a) * vel >> 12);
    nz = m->z + (coseno(a) * vel >> 12);
    fisica_apartar(&nx, &nz, m->y + 64, RADIO, 200, -1);
    piso = suelo_en(nx, nz, m->y + 64, 20, &ap);
    // no salta fosos ni se tira de alturas
    if (piso >= m->y - 140 && ((nivel_material(nx, nz) != MAT_AGUA && nivel_material(nx, nz) != MAT_FOSO)
                               || piso > nivel_piso(nx, nz) + 8)) {          // por un tablón sí
        m->x = nx; m->z = nz; m->y = piso;
    }
    if (distancia(m->x - ox, m->z - oz) < vel / 3) m->atascado++;
    else m->atascado = 0;
    return 0;
}

static int oler(Mapache *m)
{
    int g = galletas_olor(m->x, m->y, m->z);
    if (g < 0) return 0;
    estado(m, M_SIGUE);
    m->galleta = g;
    juego_efecto_en(SFX_RISITA, m->x, m->z, 80);
    return 1;
}

static void espantar(Mapache *m)
{
    estado(m, M_SUSTO);
    juego_efecto_en(SFX_CHILLIDO, m->x, m->z, 80);
    juego_nube(m->x, m->y, m->z, 5, 8, MOTA_POLVO);
}

static void paso(Mapache *m, int i)
{
    int anim = ANIM_QUIETO, d = distancia(beto.x - m->x, beto.z - m->z), expr = EXPR_NEUTRA, ex, ez;
    m->t++;
    if ((m->estado == M_COME || m->estado == M_SIGUE || m->estado == M_VUELVE || m->estado == M_QUIETO)
        && beto.estado == B_CORRE && d < 768 && ABS(beto.y - m->y) < 200) espantar(m);
    switch (m->estado) {
    case M_COME:
        if (!oler(m)) {
            if (distancia(m->casa_x - m->x, m->casa_z - m->z) > 120) estado(m, M_VUELVE);
            anim = ANIM_USAR;
            if (!(m->t % 40)) juego_nube(m->x + (seno(m->giro) * 70 >> 12), m->y + 40, m->z + (coseno(m->giro) * 70 >> 12), 2, 3, MOTA_MIGA);
        }
        break;
    case M_SIGUE:
        if (!galletas_hay(m->galleta, &ex, &ez)) { estado(m, M_VUELVE); break; }
        expr = EXPR_CONTENTA;
        if (distancia(ex - m->x, ez - m->z) < 90) { estado(m, M_GALLETA); break; }
        if (ir(m, ex, ez, VEL_SIGUE)) { if (m->atascado > 60) estado(m, M_VUELVE); else if (distancia(ex - m->x, ez - m->z) < 160) estado(m, M_GALLETA); }
        anim = ANIM_CAMINAR;
        break;
    case M_GALLETA:
        anim = ANIM_USAR;
        expr = EXPR_CONTENTA;
        if (!(m->t % 14)) {
            juego_nube(m->x, m->y + 60, m->z, 3, 4, MOTA_MIGA);
            juego_efecto_en(SFX_MORDISCO, m->x, m->z, 60);
        }
        if (!galletas_hay(m->galleta, &ex, &ez)) estado(m, M_VUELVE);
        else if (m->t > 180) { galletas_quitar(m->galleta); if (!oler(m)) estado(m, M_VUELVE); }
        break;
    case M_SUSTO:
        expr = EXPR_ASUSTADA;
        anim = ANIM_CAMINAR;
        ex = m->casa_x; ez = m->casa_z;
        if (m->t < 20 && d < 512) {                     // primero se aleja de Beto
            int a = angulo_de(m->x - beto.x, m->z - beto.z);
            ex = m->x + (seno(a) * 500 >> 12); ez = m->z + (coseno(a) * 500 >> 12);
        }
        if ((ir(m, ex, ez, VEL_SUSTO) && m->t > 20) || m->t > 240) estado(m, M_COME);
        break;
    case M_VUELVE:
        if (oler(m)) break;
        anim = ANIM_CAMINAR;
        if (ir(m, m->casa_x, m->casa_z, VEL_SIGUE)) {
            if (m->atascado > 60) mapache_soltar_en_casa(m);    // sin camino: reaparece en su sitio
            else { estado(m, M_COME); m->giro = m->casa_giro; }
        }
        break;
    case M_QUIETO:
        anim = ANIM_QUIETO;
        if (m->t > 90 && !oler(m)) estado(m, M_VUELVE);
        break;
    case M_BRAZOS:
        anim = ANIM_ATRAPADO;
        m->x = beto.x + (seno(beto.giro_visto) * 92 >> 12);
        m->z = beto.z + (coseno(beto.giro_visto) * 92 >> 12);
        m->y = beto.y + 160;
        m->giro = (beto.giro_visto + 2048) & 4095;
        expr = EXPR_ENOJADA;
        break;
    case M_VUELA: {
        int nx = m->x + m->vx, nz = m->z + m->vz, piso;
        anim = ANIM_ATRAPADO;
        expr = EXPR_ASUSTADA;
        fisica_apartar(&nx, &nz, m->y, RADIO, 200, -1);
        m->x = nx; m->z = nz;
        m->vy = (int16_t)MAXIMO(m->vy - 5, -36);       // sin tope, desde alto atravesaba el piso
        m->y += m->vy;
        piso = suelo_en(m->x, m->z, m->y + 40, 20, NULL);
        if (m->vy < 0 && m->y <= piso) {
            int mat = nivel_material(m->x, m->z);
            m->y = piso;
            if ((mat == MAT_AGUA || mat == MAT_FOSO) && piso == nivel_piso(m->x, m->z)) {
                juego_nube(m->x, m->y, m->z, 8, 9, MOTA_AGUA);
                mapache_soltar_en_casa(m);
                break;
            }
            estado(m, M_ATURDIDO);
            juego_ruido(m->x, m->y, m->z, 768);
            juego_nube(m->x, m->y, m->z, 6, 8, MOTA_POLVO);
            mecanismos_mapache_soltado(m);
        }
        break;
    }
    case M_ATURDIDO:
        anim = ANIM_ESCONDIDO;
        if (m->t > 60) estado(m, M_VUELVE);
        break;
    case M_CAJON:
        anim = ANIM_QUIETO;
        break;
    case M_ENTREGADO:
        anim = ANIM_ESCONDIDO;
        break;
    }
    // lo que está suelto en el suelo se deja llevar por las cintas y, despacio, por el ventilador
    if (m->estado != M_BRAZOS && m->estado != M_VUELA && m->estado != M_CAJON && m->estado != M_ENTREGADO) {
        int c = nivel_cinta(m->x, m->z), px = 0, pz = 0;
        if (c && m->y == nivel_piso(m->x, m->z)) { px = c == DIR_E ? 8 : c == DIR_O ? -8 : 0; pz = c == DIR_N ? 8 : c == DIR_S ? -8 : 0; }
        if (m->estado == M_QUIETO || m->estado == M_ATURDIDO) ventilador_empuje(m->x, m->z, &px, &pz);
        if (px || pz) {
            int nx = m->x + px, nz = m->z + pz;
            fisica_apartar(&nx, &nz, m->y + 64, RADIO, 200, -1);
            m->x = nx; m->z = nz;
        }
    }
    // entregado en la patrulla
    if ((m->estado == M_BRAZOS || m->estado == M_QUIETO || m->estado == M_ATURDIDO || m->estado == M_GALLETA)
        && mecanismos_en_patrulla(m->x, m->y, m->z)) {
        if (m->estado == M_BRAZOS) beto.cargando = 0;
        estado(m, M_ENTREGADO);
        mecanismos_guardar_en_patrulla(m, g_entregados);
        g_entregados++;
        sonido_efecto(SFX_ACEPTAR, 127, 0);
        juego_nube(m->x, m->y + 100, m->z, 10, 10, MOTA_CHISPA);
        if (g_entregados >= n_mapaches) juego_resuelto();
    }
    figura_anim(&m->fig, anim);
    m->fig.expr = (uint8_t)expr;
    // los que están lejos animan a medias: ahorra cuentas con la banda entera
    if (d < 2600 || ((m->t ^ i) & 1)) figura_paso(&m->fig, m->estado == M_SUSTO ? 420 : 256);
}

void mapaches_paso(void)
{
    int i;
    for (i = 0; i < n_mapaches; i++) paso(&mapaches[i], i);
    if (n_mapaches) { g_mapache_x = mapaches[0].x; g_mapache_z = mapaches[0].z; g_mapache_estado = mapaches[0].estado; }
}

void mapaches_dibujar(void)
{
    int i;
    for (i = 0; i < n_mapaches; i++) {
        Mapache *m = &mapaches[i];
        if (m->estado != M_BRAZOS && m->estado != M_VUELA && m->estado != M_ENTREGADO) sombra_dibujar(m->x, m->y, m->z, 66);
        if (m->estado == M_VUELA) sombra_dibujar(m->x, suelo_en(m->x, m->z, m->y, 0, NULL), m->z, 66);
        figura_dibujar(&m->fig, m->x, m->y, m->z, m->giro);
    }
}
