// Zona Video · Bodega (niveles 1 a 3): el tablón que se quiebra y el decorado.
#include <stddef.h>
#include "zonas.h"
#include "juego.h"
#include "beto.h"
#include "mecanismos.h"
#include "personajes.h"
#include "sonido.h"

// ------------------------------------------------------------ tablón: aguanta mapaches, no a Beto
static struct { int8_t caja; int16_t t, roto; } tablon[OBJETOS_MAX];

static void tablon_poner(int i, const Objeto *o)
{
    CajaFija *c = &puertas[tablon[i].caja];
    int largo = o->p[1] * 256, x0 = o->x - 128, z0 = o->z - 128;
    c->x0 = (int16_t)(o->p[2] ? x0 + 64 : x0); c->z0 = (int16_t)(o->p[2] ? z0 : z0 + 64);
    c->x1 = (int16_t)(o->p[2] ? x0 + 192 : x0 + largo); c->z1 = (int16_t)(o->p[2] ? z0 + largo : z0 + 192);
    c->y1 = (int16_t)(o->p[3] * PASO_ALTURA); c->y0 = (int16_t)(c->y1 - 24);
    c->material = MAT_MADERA;
    tablon[i].t = tablon[i].roto = 0;
}

static void tablon_iniciar(int i, const Objeto *o)
{
    tablon[i].caja = -1;
    if (n_puertas >= PUERTAS_MAX) return;
    tablon[i].caja = (int8_t)n_puertas++;
    tablon_poner(i, o);
}

static void tablon_reponer(int i, const Objeto *o) { if (tablon[i].caja >= 0) tablon_poner(i, o); }

static void tablon_paso(int i, const Objeto *o)
{
    CajaFija *c;
    if (tablon[i].caja < 0) return;
    c = &puertas[tablon[i].caja];
    if (tablon[i].roto) {                                   // vuelve solo a los 4 s
        if (--tablon[i].roto == 0) tablon_poner(i, o);
        return;
    }
    if (beto.en_suelo && beto.x > c->x0 && beto.x < c->x1 && beto.z > c->z0 && beto.z < c->z1 && ABS(beto.y - c->y1) < 32) {
        if (!tablon[i].t) { juego_efecto_en(SFX_CERRADURA, beto.x, beto.z, 120); juego_aviso("¡El tablón cruje!", 40); }
        if (++tablon[i].t > 8) {
            juego_nube(beto.x, beto.y, beto.z, 10, 10, MOTA_POLVO);
            juego_efecto_en(SFX_PORTON, beto.x, beto.z, 110);
            c->x0 = c->x1 = -10000;
            tablon[i].roto = 120;
        }
    } else tablon[i].t = 0;
}

static void tablon_dibujar(int i, const Objeto *o)
{
    int k, tiembla;
    if (tablon[i].caja < 0 || tablon[i].roto) return;
    tiembla = tablon[i].t ? ((tablon[i].t & 2) ? 10 : -10) : 0;
    for (k = 0; k < o->p[1]; k++)
        modelo_dibujar(MODELO_TABLON, o->x + (o->p[2] ? 0 : k * 256), o->p[3] * PASO_ALTURA + tiembla,
                       o->z + (o->p[2] ? k * 256 : 0), o->p[2] ? 1024 : 0, 0, 256);
}

static const TipoObjeto tipos[] = {
    { OBJ_TABLON, 0, -1, 0, tablon_iniciar, tablon_reponer, tablon_paso, tablon_dibujar, NULL, NULL },
    { OBJ_CAMION, 0, MODELO_CAMION, 340, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_CONTENEDOR, 0, MODELO_CONTENEDOR, 0, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_BARRERA, 0, MODELO_BARRERA, 0, NULL, NULL, NULL, NULL, NULL, NULL },
};

const Zona zona_bodega = { tipos, sizeof(tipos) / sizeof(tipos[0]), NULL, 0, NULL, 0 };
