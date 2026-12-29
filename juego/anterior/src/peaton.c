#include <psxpad.h>
#include "peaton.h"
#include "mundo.h"
#include "mando.h"
#include "sonido.h"

void peaton_iniciar(Peaton *g, int x, int z, int giro, int fps)
{
    g->p.x = x; g->p.z = z; g->p.giro = giro; g->p.ropa = ROPA_GUARDIA;
    g->p.anim = ANIM_QUIETO; g->p.fase = 0;
    g->cam_giro = giro; g->cam_dist = 800;
    g->resistencia = 1000; g->agotado = 0; g->impulso = 0; g->paso = 0; g->fps = fps;
    peaton_camara(g, 1);
}

void peaton_quieto(Peaton *g)
{
    g->p.anim = ANIM_QUIETO;
    g->p.fase += 40;
    g->resistencia = MINIMO(1000, g->resistencia + 1000 / (4 * g->fps));
}

int peaton_mover(Peaton *g, int modo)
{
    int ex = mando.ejex, ey = mando.ejey, mag, v, meta, adelante, dx, dz, corriendo = 0;
    int agachado = modo == PEATON_AGACHA && (mando.puesto & PAD_SQUARE);
    if (mando.puesto & PAD_L1) g->cam_giro = (g->cam_giro - 56) & 4095;
    if (mando.puesto & PAD_R1) g->cam_giro = (g->cam_giro + 56) & 4095;

    mag = MINIMO(raiz((uint32_t)(ex * ex + ey * ey)), 127);
    if (g->impulso > 0) {
        g->impulso--;
        mundo_mover(&g->p.x, &g->p.z, seno(g->p.giro) * 48 >> 12, coseno(g->p.giro) * 48 >> 12, 72);
        g->p.anim = ANIM_CORRER;
        g->p.fase += 300;
    } else if (mag > 20) {
        int corre = modo == PEATON_CORRE && (mando.puesto & PAD_SQUARE) && !g->agotado && g->resistencia > 0;
        meta = (g->cam_giro + angulo_de(ex, -ey)) & 4095;
        g->p.giro = (g->p.giro + diferencia_angulo(g->p.giro, meta) * 5 / 8) & 4095;
        v = (corre ? 40 : agachado ? 13 : modo == PEATON_AGACHA ? 27 : 21) * mag / 127;
        dx = seno(meta) * v >> 12; dz = coseno(meta) * v >> 12;
        mundo_mover(&g->p.x, &g->p.z, dx, dz, 72);
        g->p.anim = corre ? ANIM_CORRER : agachado ? ANIM_AGACHADO : ANIM_CAMINAR;
        g->p.fase += corre ? 330 : 210 * mag / 127;
        corriendo = corre;
        if (++g->paso >= (corre ? 8 : 13)) { g->paso = 0; sonido_efecto(SFX_PASO, corre ? 78 : 40, 0); }
        // la cámara se acomoda sola cuando se avanza
        adelante = coseno(diferencia_angulo(g->cam_giro, meta));
        if (adelante > 800 && !(mando.puesto & (PAD_L1 | PAD_R1)))
            g->cam_giro = (g->cam_giro + diferencia_angulo(g->cam_giro, meta) * (adelante >> 4) / 6000) & 4095;
    } else {
        g->p.anim = agachado ? ANIM_AGACHADO : ANIM_QUIETO;
        g->p.fase += 40;
    }
    if (corriendo) {
        g->resistencia -= 1000 / (6 * g->fps);
        if (g->resistencia <= 0) { g->resistencia = 0; g->agotado = 1; }
    } else {
        g->resistencia = MINIMO(1000, g->resistencia + 1000 / (4 * g->fps));
        if (g->resistencia > 300) g->agotado = 0;
    }
    return corriendo;
}

void peaton_camara(Peaton *g, int brusco)
{
    int s = seno(g->cam_giro), c = coseno(g->cam_giro);
    int D = 790, libre, dist, alto, x = g->p.x, z = g->p.z;
    libre = mundo_camara_libre(x, z, x - (s * D >> 12), z - (c * D >> 12));
    dist = D * libre >> 8;
    if (brusco || dist < g->cam_dist) g->cam_dist = dist;
    else g->cam_dist += (dist - g->cam_dist + 7) / 8;
    alto = 620 + (D - g->cam_dist) / 6;
    g->cam.x = x - (s * g->cam_dist >> 12);
    g->cam.z = z - (c * g->cam_dist >> 12);
    g->cam.y = -alto;
    g->cam.giro = g->cam_giro;
    g->cam.cabeceo = MINIMO(angulo_de(alto - 340, MAXIMO(g->cam_dist + 40, 60)), 760);
}
