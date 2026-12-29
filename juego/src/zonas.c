#include <stddef.h>
#include "zonas.h"

static const Zona *const zonas[] = { &zona_bodega, &zona_oficinas, &zona_planta, &zona_perimetro, &zona_final };
#define N_ZONAS ((int)(sizeof(zonas) / sizeof(zonas[0])))

const TipoObjeto *zona_tipo(int tipo)
{
    int i, k;
    for (i = 0; i < N_ZONAS; i++)
        for (k = 0; k < zonas[i]->n_tipos; k++)
            if (zonas[i]->tipos[k].tipo == tipo) return &zonas[i]->tipos[k];
    return NULL;
}

const AparatoZona *zona_aparato(int id)
{
    int i, k;
    for (i = 0; i < N_ZONAS; i++)
        for (k = 0; k < zonas[i]->n_aparatos; k++)
            if (zonas[i]->aparatos[k].id == id) return &zonas[i]->aparatos[k];
    return NULL;
}

const GanchosNivel *zona_nivel(int num)
{
    static const GanchosNivel nada;
    int i, k;
    for (i = 0; i < N_ZONAS; i++)
        for (k = 0; k < zonas[i]->n_niveles; k++)
            if (zonas[i]->niveles[k].num == num) return &zonas[i]->niveles[k];
    return &nada;
}
