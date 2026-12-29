#include <psxpad.h>
#include "mecanismos.h"
#include "juego.h"
#include "beto.h"
#include "aparatos.h"
#include "mando.h"
#include "sonido.h"
#include "tejon.h"
#include "zonas.h"

#define RADIO_PATRULLA 430
#define BASE_ZONA 40

static struct { uint8_t activo, palanca, forzado, aplicado; int16_t val; } est[OBJETOS_MAX];
static int8_t puerta_de[OBJETOS_MAX];
static int cajon_i[2], cajon_x[2], cajon_z[2], cajon_de[2], n_cajones;
static int t;

static int n_objetos(void) { return MINIMO(g_niv->n_objetos, OBJETOS_MAX); }

static void puerta_cerrar(int i)
{
    const Objeto *o = &g_niv->objetos[i];
    CajaFija *c = &puertas[puerta_de[i]];
    int largo = o->p[1] * 256, x0 = o->x - 128, z0 = o->z - 128;
    c->x0 = (int16_t)(o->p[2] ? x0 + 64 : x0); c->z0 = (int16_t)(o->p[2] ? z0 : z0 + 64);
    c->x1 = (int16_t)(o->p[2] ? x0 + 192 : x0 + largo); c->z1 = (int16_t)(o->p[2] ? z0 + largo : z0 + 192);
    c->y0 = o->y; c->y1 = (int16_t)(o->y + 512);
    c->material = MAT_MURO;
}

void mecanismos_iniciar(void)
{
    int i;
    t = 0;
    n_puertas = 0;
    n_cajones = 0;
    for (i = 0; i < OBJETOS_MAX; i++) {
        est[i].activo = est[i].palanca = est[i].forzado = est[i].aplicado = 0;
        est[i].val = 0;
        puerta_de[i] = -1;
    }
    for (i = 0; i < n_objetos(); i++) {
        const Objeto *o = &g_niv->objetos[i];
        const TipoObjeto *z = zona_tipo(o->tipo);
        if (z && z->iniciar) z->iniciar(i, o);
        if (o->tipo == OBJ_PUERTA && n_puertas < PUERTAS_MAX) {
            puerta_de[i] = (int8_t)n_puertas++;
            puerta_cerrar(i);
        }
        if (o->tipo == OBJ_CAJONABIERTO && n_cajones < 2) {
            cajon_de[n_cajones] = i; cajon_x[n_cajones] = o->x; cajon_z[n_cajones] = o->z; cajon_i[n_cajones] = -1;
            n_cajones++;
        }
    }
}

void mecanismos_poner(int i, int activo) { est[i].activo = (uint8_t)activo; }

void mecanismos_reponer(void)
{
    int i;
    for (i = 0; i < n_objetos(); i++) {
        const TipoObjeto *z = zona_tipo(g_niv->objetos[i].tipo);
        if (z && z->reponer) z->reponer(i, &g_niv->objetos[i]);
    }
    for (i = 0; i < n_cajones; i++) {
        cajon_x[i] = g_niv->objetos[cajon_de[i]].x; cajon_z[i] = g_niv->objetos[cajon_de[i]].z; cajon_i[i] = -1;
    }
}

int mecanismos_activo(int i) { return est[i].activo; }
int mecanismos_forzado(int i) { return est[i].forzado; }
int mecanismos_remoto(int i) { return i < OBJETOS_MAX && g_niv->objetos[i].p[5]; }

void mecanismos_accionar(int i)
{
    const TipoObjeto *z = zona_tipo(g_niv->objetos[i].tipo);
    if (z && z->accionar) { z->accionar(i, &g_niv->objetos[i]); return; }
    est[i].forzado ^= 1;
    sonido_efecto(SFX_PORTON, 100, 0);
}

static int cerca(const Objeto *o, int radio)
{
    return distancia(o->x - beto.x, o->z - beto.z) < radio && ABS(o->y - beto.y) < 220;
}

const char *mecanismos_ayuda(void)
{
    int i;
    for (i = 0; i < n_objetos(); i++) {
        const Objeto *o = &g_niv->objetos[i];
        const TipoObjeto *z = zona_tipo(o->tipo);
        if (o->tipo == OBJ_CASILLERO && cerca(o, 300)) return "Cuadrado: abrir el casillero";
        if (o->tipo == OBJ_PALANCA && cerca(o, 230)) return "Cuadrado: mover la palanca";
        if (z && z->ayuda) { const char *s = z->ayuda(i, o); if (s) return s; }
    }
    return NULL;
}

// El cartel o Vigi más cercano a menos de 4 m: su globo se lee sin tener que arrimarse.
const char *mecanismos_cartel(void)
{
    int i, md = 1024;
    const char *s = NULL;
    for (i = 0; i < n_objetos(); i++) {
        const Objeto *o = &g_niv->objetos[i];
        int d;
        if (o->tipo != OBJ_VIGI && o->tipo != OBJ_CARTEL) continue;
        d = distancia(o->x - beto.x, o->z - beto.z);
        if (d < md && ABS(o->y - beto.y) < 300) { md = d; s = o->texto; }
    }
    return s;
}

void mecanismos_controles(void)
{
    int i;
    if (!(mando.nuevo & PAD_SQUARE) || !beto.en_suelo || beto.cargando || mapache_a_mano() >= 0) return;
    for (i = 0; i < n_objetos(); i++) {
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo == OBJ_PALANCA && cerca(o, 230)) {
            est[i].palanca ^= 1;
            beto_accion(B_APARATO);
            sonido_efecto(SFX_PALANCA, 100, 0);
        } else if (o->tipo == OBJ_CASILLERO && cerca(o, 300)) {
            beto_accion(B_APARATO);
            if (aparatos_dar(o->p[1], o->p[2])) {
                juego_aviso(aparatos_nombre(o->p[1]), 120);
                sonido_efecto(SFX_OBJETO, 110, 0);
            } else juego_aviso("Ya lleva todo lo de este casillero.", 70);
        } else {
            const TipoObjeto *z = zona_tipo(o->tipo);
            if (!z || !z->usar || !z->usar(i, o)) continue;
        }
        mando.nuevo &= ~PAD_SQUARE; mando.puesto &= ~PAD_SQUARE;
        return;
    }
}

int mecanismos_en_patrulla(int x, int y, int z)
{
    int i;
    for (i = 0; i < n_objetos(); i++) {
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo == OBJ_PATRULLA && distancia(o->x - x, o->z - z) < RADIO_PATRULLA && ABS(o->y - y) < 260) return 1;
    }
    return 0;
}

void mecanismos_guardar_en_patrulla(Mapache *m, int orden)
{
    int i;
    for (i = 0; i < n_objetos(); i++) {
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo == OBJ_PATRULLA) {
            // asoma por el techo de la camioneta
            int s = seno(o->giro), c = coseno(o->giro), l = -40 + (orden % 3 - 1) * 70;
            m->x = o->x + (s * l >> 12); m->z = o->z + (c * l >> 12);
            m->y = o->y + 236;
            m->giro = (o->giro + 1024) & 4095;
            return;
        }
    }
}

void mecanismos_mapache_soltado(Mapache *m)
{
    int k;
    for (k = 0; k < n_cajones; k++)
        if (cajon_i[k] < 0 && distancia(m->x - cajon_x[k], m->z - cajon_z[k]) < 300) {
            cajon_i[k] = (int)(m - mapaches);
            m->estado = M_CAJON; m->t = 0;
        }
}

static int pesa_encima(const Objeto *o)
{
    int i;
    if (beto.en_suelo && ABS(beto.x - o->x) < 130 && ABS(beto.z - o->z) < 130 && ABS(beto.y - o->y) < 90) return 1;
    for (i = 0; i < n_mapaches; i++) {
        const Mapache *m = &mapaches[i];
        if (m->estado != M_BRAZOS && m->estado != M_ENTREGADO && m->estado != M_VUELA
            && ABS(m->x - o->x) < 140 && ABS(m->z - o->z) < 140 && ABS(m->y - o->y) < 90) return 1;
    }
    for (i = 0; i < n_moviles; i++) {
        const Movil *c = &moviles[i];
        if (c->tipo == MOV_CAJON && c->estado == CAJ_QUIETO && ABS(c->x - o->x) < 160 && ABS(c->z - o->z) < 160
            && ABS(c->y - o->y) < 90) return 1;
    }
    return 0;
}

// ¿Todas las placas, palancas y molinetes enlazados al objeto i están activos?
static int mandado(int i)
{
    int k, n = 0;
    for (k = 0; k < n_objetos(); k++) {
        const Objeto *o = &g_niv->objetos[k];
        const TipoObjeto *z = zona_tipo(o->tipo);
        if ((o->tipo == OBJ_PLACA || o->tipo == OBJ_PALANCA || o->tipo == OBJ_MOLINETE || (z && z->fuente)) && o->p[0] == i) {
            if (!est[k].activo) return 0;
            n++;
        }
    }
    return n > 0;
}

static void paso_cajon_abierto(int k)
{
    const Objeto *o = &g_niv->objetos[cajon_de[k]];
    int c = nivel_cinta(cajon_x[k], cajon_z[k]), nx = cajon_x[k], nz = cajon_z[k];
    if (c) {
        nx += c == DIR_E ? 8 : c == DIR_O ? -8 : 0;
        nz += c == DIR_N ? 8 : c == DIR_S ? -8 : 0;
        // se detiene al llegar al final de la cinta
        if (nivel_cinta(nx + (nx - cajon_x[k]) * 12, nz + (nz - cajon_z[k]) * 12)) { cajon_x[k] = nx; cajon_z[k] = nz; }
    }
    if (cajon_i[k] >= 0) {
        Mapache *m = &mapaches[cajon_i[k]];
        if (m->estado != M_CAJON) { cajon_i[k] = -1; return; }
        m->x = cajon_x[k]; m->z = cajon_z[k]; m->y = o->y + 30;
    }
}

void mecanismos_paso(void)
{
    int i;
    t++;
    // primero las fuentes
    for (i = 0; i < n_objetos(); i++) {
        const Objeto *o = &g_niv->objetos[i];
        const TipoObjeto *z = zona_tipo(o->tipo);
        if (z && z->paso) z->paso(i, o);
        if (o->tipo == OBJ_PLACA) {
            int p = pesa_encima(o);
            if (p != est[i].activo) juego_efecto_en(SFX_PLACA, o->x, o->z, p ? 100 : 60);
            est[i].activo = (uint8_t)p;
        } else if (o->tipo == OBJ_PALANCA) est[i].activo = est[i].palanca ^ est[i].forzado;
        else if (o->tipo == OBJ_MOLINETE) {
            if (ventilador_sopla(o->x, o->z)) est[i].val = 45;
            else if (est[i].val) est[i].val--;
            est[i].activo = est[i].val > 0;
        } else if (o->tipo == OBJ_CREDENCIAL && !g_credencial && distancia(o->x - beto.x, o->z - beto.z) < 180
                   && ABS(o->y - beto.y) < 220) {
            g_credencial = 1;
            sonido_efecto(SFX_CREDENCIAL, 127, 0);
            juego_aviso("Credencial recuperada.", 90);
            juego_nube(o->x, o->y + 150, o->z, 10, 8, MOTA_CHISPA);
        }
    }
    // después lo que ellas mandan
    for (i = 0; i < n_objetos(); i++) {
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo == OBJ_PUERTA && puerta_de[i] >= 0) {
            int abrir = mandado(i) ^ est[i].forzado;
            if (abrir != est[i].activo) juego_efecto_en(SFX_PUERTA, o->x, o->z, 110);
            est[i].activo = (uint8_t)abrir;
            if (!abrir && est[i].val > 200) {
                // no se cierra sobre nadie
                int cx = o->x + (o->p[2] ? 0 : o->p[1] * 128 - 128), cz = o->z + (o->p[2] ? o->p[1] * 128 - 128 : 0), k, hay;
                int r = o->p[1] * 128 + 80;
                hay = ABS(beto.x - cx) < (o->p[2] ? 150 : r) && ABS(beto.z - cz) < (o->p[2] ? r : 150);
                for (k = 0; k < n_mapaches; k++)
                    hay |= ABS(mapaches[k].x - cx) < (o->p[2] ? 130 : r) && ABS(mapaches[k].z - cz) < (o->p[2] ? r : 130);
                for (k = 0; k < n_moviles; k++)         // ni sobre un cajón que la traba
                    hay |= moviles[k].tipo == MOV_CAJON && moviles[k].y < o->y + 480
                           && ABS(moviles[k].x - cx) < (o->p[2] ? 170 : r + 40) && ABS(moviles[k].z - cz) < (o->p[2] ? r + 40 : 170);
                if (hay) continue;
            }
            est[i].val = (int16_t)ACOTAR(est[i].val + (abrir ? 16 : -16), 0, 256);
            if (est[i].val > 200) puertas[puerta_de[i]].x0 = puertas[puerta_de[i]].x1 = -10000;
            else puerta_cerrar(i);
        } else if (o->tipo == OBJ_CINTA) {
            int a;
            if (o->p[3] && est[i].forzado) {                // accionada a distancia: vuelve sola
                if (++est[i].val > o->p[3] * 30) { est[i].forzado = 0; est[i].val = 0; sonido_efecto(SFX_PORTON, 90, 0); }
            } else est[i].val = 0;
            a = mandado(i) ^ est[i].forzado;
            est[i].activo = (uint8_t)a;
            if (a != est[i].aplicado) {
                nivel_cinta_invertir(o->x >> 8, o->z >> 8, o->p[1], o->p[2]);
                est[i].aplicado = (uint8_t)a;
            }
        }
    }
    for (i = 0; i < n_cajones; i++) paso_cajon_abierto(i);
}

void mecanismos_dibujar(void)
{
    int i, k;
    for (i = 0; i < n_objetos(); i++) {
        const Objeto *o = &g_niv->objetos[i];
        int x = o->x, y = o->y, z = o->z, d = figura_profundidad(x, y, z);
        if (d < -900 || d > 4400) continue;
        {   // las sombras, solo cerca
            int radio = o->tipo == OBJ_SILLA ? 230 : o->tipo == OBJ_TAMBOR ? 120 : o->tipo == OBJ_MONTACARGAS ? 210
                        : o->tipo == OBJ_PILA ? 160 : o->tipo == OBJ_PATRULLA ? 290 : 0;
            if (radio && d < 2800) sombra_dibujar(x, y, z, radio);
        }
        if (o->tipo >= BASE_ZONA) {
            const TipoObjeto *tz = zona_tipo(o->tipo);
            if (!tz) continue;
            if (tz->sombra && d < 2800) sombra_dibujar(x, y, z, tz->sombra);
            if (tz->modelo >= 0) modelo_dibujar(tz->modelo, x, y, z, o->giro, 0, 256);
            if (tz->dibujar) tz->dibujar(i, o);
            continue;
        }
        switch (o->tipo) {
        case OBJ_SILLA:                 // gira con su dueño
            modelo_dibujar(MODELO_SILLA, x, y, z, distancia(tejon.x - x, tejon.z - z) < 100 ? tejon.giro : o->giro, 0, 256);
            break;
        case OBJ_TAMBOR: modelo_dibujar(MODELO_TAMBOR, x, y, z, o->giro, 0, 256); break;
        case OBJ_TARIMA: modelo_dibujar(MODELO_TARIMA, x, y, z, o->giro, 0, 256); break;
        case OBJ_MONTACARGAS: modelo_dibujar(MODELO_MONTACARGAS, x, y, z, o->giro, 0, 256); break;
        case OBJ_PILA: modelo_dibujar(MODELO_PILA, x, y, z, o->giro, 0, 256); break;
        case OBJ_CONO: sombra_dibujar(x, y, z, 70); modelo_dibujar(MODELO_CONO_VIAL, x, y, z, o->giro, 0, 256); break;
        case OBJ_PATRULLA: modelo_dibujar(MODELO_PATRULLA, x, y, z, o->giro, 0, 256); break;
        case OBJ_CASILLERO: modelo_dibujar(MODELO_CASILLERO, x, y, z, o->giro, 0, 256); break;
        case OBJ_VIGI: sombra_dibujar(x, y, z, 70); modelo_dibujar(MODELO_VIGI_FICHA, x, y, z, o->giro, 0, 256); break;
        case OBJ_PLACA:
            modelo_dibujar(MODELO_PLACA_PESO, x, y, z, 0, est[i].activo ? EXPR_CONTENTA : EXPR_NEUTRA, 256);
            break;
        case OBJ_PALANCA:
            sombra_dibujar(x, y, z, 80);
            modelo_dibujar(MODELO_PALANCA, x, y, z, o->giro, est[i].activo ? EXPR_CONTENTA : EXPR_NEUTRA, 256);
            break;
        case OBJ_MOLINETE:
            modelo_dibujar(MODELO_POSTE, x, y, z, o->giro, 0, 256);
            modelo_rueda(MODELO_HELICE, x, y + 190, z, o->giro, est[i].activo ? t * 420 : 300);
            break;
        case OBJ_CREDENCIAL:
            if (g_credencial) break;
            sombra_dibujar(x, y, z, 60);
            modelo_dibujar(MODELO_CREDENCIAL, x, y + 130 + (seno(t * 90) * 24 >> 12), z, t * 50, 0, 256);
            break;
        case OBJ_PUERTA: {
            int sube = est[i].val * 2, largo = o->p[1] * 256;
            int x0 = x - 128, z0 = z - 128;
            for (k = 0; k < o->p[1] && sube < 500; k++) {        // en tramos de 1 m: se ordenan bien
                int ax = o->p[2] ? x0 + 84 : x0 + k * 256, az = o->p[2] ? z0 + k * 256 : z0 + 84;
                juego_caja(ax, y + sube, az, ax + (o->p[2] ? 88 : 250), y + 480, az + (o->p[2] ? 250 : 88),
                           RGB(96, 108, 140), RGB(240, 190, 52), 0);
            }
            (void)largo;
            break;
        }
        }
    }
    for (k = 0; k < n_cajones; k++) {
        const Objeto *o = &g_niv->objetos[cajon_de[k]];
        int x = cajon_x[k], z = cajon_z[k], y = o->y;
        juego_caja(x - 120, y, z - 120, x + 120, y + 30, z + 120, RGB(150, 92, 44), RGB(232, 172, 88), 0);
        juego_caja(x - 130, y, z - 130, x - 110, y + 150, z + 130, RGB(150, 92, 44), RGB(232, 172, 88), 0);
        juego_caja(x + 110, y, z - 130, x + 130, y + 150, z + 130, RGB(150, 92, 44), RGB(232, 172, 88), 0);
        juego_caja(x - 130, y, z + 110, x + 130, y + 150, z + 130, RGB(150, 92, 44), RGB(232, 172, 88), 0);
    }
}
