#pragma GCC optimize ("O3")
#include <inline_c.h>
#include "modelos.h"
#include "generado/vigi_malla.h"

// ------------------------------------------------------------------ Vigi

void modelos_vigi(const Vigi *v)
{
    static int16_t xy[VIGI_VERTICES][2];
    static int32_t prof[VIGI_VERTICES];
    static uint8_t usado[VIGI_VERTICES];
    MATRIX m;
    int i, t = v->t;
    int dist = 2048 * 200 / MAXIMO(v->ancho, 20);     // ancho del modelo ~2,05 unidades = 2100
    int giro = (seno(t * 23) * 150 >> 12) + (v->mira_x >> 2);
    int cabeceo = v->cara == CARA_PREOCUPADA ? 110 : -(v->mira_y >> 3);
    int flota = seno(t * 52) * 48 >> 12;
    int parpadeo = (t % 110) < 8 ? 256 - ABS((t % 110) - 4) * 60 : 0;     // 0 abierto .. 256 cerrado
    int sg = seno(giro), cg = coseno(giro), sc = seno(cabeceo), cc = coseno(cabeceo);
    int tiembla = v->cara == CARA_PREOCUPADA ? (seno(t * 900) * 14 >> 12) : 0;
    int brazo_ang, sb, cb, mirax, miray;

    dist = dist < 1400 ? 1400 : dist;
    // giro en Y y cabeceo en X (en pantalla: y hacia abajo, z hacia el fondo; el frente del modelo es +z)
    m.m[0][0] = cg;              m.m[0][1] = 0;    m.m[0][2] = sg;
    m.m[1][0] = sc * sg >> 12;   m.m[1][1] = cc;   m.m[1][2] = -(sc * cg >> 12);
    m.m[2][0] = cc * sg >> 12;   m.m[2][1] = -sc;  m.m[2][2] = -(cc * cg >> 12);
    m.t[0] = 0; m.t[1] = 0; m.t[2] = dist;
    EN_MEMORIA(&m);
    gte_SetRotMatrix(&m);
    gte_SetTransMatrix(&m);
    gte_SetGeomScreen(200);
    gte_SetGeomOffset(v->x, v->y);

    brazo_ang = v->saludo ? 420 + (seno(t * 260) * 330 >> 12) : -550 + (seno(t * 52 + 900) * 60 >> 12);
    if (v->cara == CARA_PREOCUPADA) brazo_ang = -760;
    sb = seno(brazo_ang); cb = coseno(brazo_ang);
    mirax = ACOTAR(v->mira_x, -256, 256) * 300 >> 8;
    miray = ACOTAR(v->mira_y, -256, 256) * 250 >> 8;

    for (i = 0; i < VIGI_VERTICES; i++) usado[i] = 0;
    for (i = 0; i < VIGI_TRIANGULOS; i++) {
        int g = vigi_triangulos[i][3], k;
        for (k = 0; k < 3; k++) usado[vigi_triangulos[i][k]] = (uint8_t)(g + 1);
    }
    for (i = 0; i < VIGI_VERTICES; i++) {
        SVECTOR p = vigi_vertices[i];
        int g = usado[i] - 1;
        long otz;
        if (g < 0) continue;
        if (g == VIGI_BRAZO_DER) {
            int x = p.vx, y = -p.vy;
            p.vx = (int16_t)(717 + ((x * cb - y * sb) >> 12));
            p.vy = (int16_t)(-20 - ((x * sb + y * cb) >> 12));
            p.vz = (int16_t)(p.vz + (x * 160 / 471));
        } else if (g == VIGI_IRIS || g == VIGI_OJO || g == VIGI_BRILLO) {
            if (g == VIGI_IRIS) {       // gira alrededor del centro del ojo (0, 0.2, 0.2)
                int x = p.vx, y = p.vy + 205, z = p.vz - 205;
                p.vx = (int16_t)(x + ((z * seno(mirax)) >> 12));
                p.vy = (int16_t)(-205 + y - ((z * seno(miray)) >> 12));
                if (v->cara == CARA_PREOCUPADA) {
                    p.vx = (int16_t)((p.vx * 200) >> 8);
                    p.vy = (int16_t)(-205 + (((p.vy + 205) * 200) >> 8));
                }
            }
            p.vy = (int16_t)(-205 + (((p.vy + 205) * (256 - parpadeo * 15 / 16)) >> 8));
        }
        p.vy = (int16_t)(p.vy - flota);
        p.vx = (int16_t)(p.vx + tiembla);
        EN_MEMORIA(&p);
        gte_ldv0(&p);
        gte_rtps();
        gte_stsxy(&xy[i][0]);
        gte_stsz(&otz);
        prof[i] = otz;
    }
    for (i = 0; i < VIGI_TRIANGULOS; i++) {
        const uint16_t *tr = vigi_triangulos[i];
        int g = tr[3], a = tr[0], b = tr[1], c = tr[2], z, capa, sesgo = 0, k;
        long cruz;
        POLY_G3 *p;
        uint32_t col[3];
        if (g == VIGI_ARCO && v->cara != CARA_FELIZ) continue;
        if ((g == VIGI_OJO || g == VIGI_IRIS || g == VIGI_BRILLO) && v->cara == CARA_FELIZ) continue;
        if (g == VIGI_PARPADO && v->cara != CARA_PREOCUPADA) continue;
        cruz = (long)(xy[b][0] - xy[a][0]) * (xy[c][1] - xy[a][1]) - (long)(xy[b][1] - xy[a][1]) * (xy[c][0] - xy[a][0]);
        // la orientación de las caras no es uniforme: se descartan solo las del dorso del cuerpo
        z = (prof[a] + prof[b] + prof[c]) / 3;
        if (g == VIGI_CUERPO && z > dist + 40) continue;
        if (!cruz) continue;
        switch (g) {
        case VIGI_OJO: sesgo = -90; break;
        case VIGI_IRIS: sesgo = -170; break;
        case VIGI_BRILLO: sesgo = -230; break;
        case VIGI_ARO: sesgo = -110; break;
        case VIGI_ARCO: sesgo = -200; break;
        case VIGI_PARPADO: sesgo = -260; break;
        case VIGI_BRAZO_IZQ: case VIGI_BRAZO_DER: sesgo = 40; break;
        case VIGI_ANTENA: sesgo = 120; break;
        }
        capa = CAPA_MODELO + 34 + ((z + sesgo - dist) >> 5);
        capa = ACOTAR(capa, CAPA_MODELO, CAPA_MODELO_FIN);
        for (k = 0; k < 3; k++) {
            uint32_t q = vigi_colores[tr[k]];
            if (g == VIGI_BOLA) {
                int l = (q & 255) + 30;
                col[k] = RGB(MINIMO(v->antena_r * l >> 8, 255), MINIMO(v->antena_g * l >> 8, 255), MINIMO(v->antena_b * l >> 8, 255));
            } else col[k] = q;
        }
        p = video_reservar(sizeof(POLY_G3));
        if (!p) break;
        setPolyG3(p);
        setRGB0(p, col[0], col[0] >> 8, col[0] >> 16);
        setRGB1(p, col[1], col[1] >> 8, col[1] >> 16);
        setRGB2(p, col[2], col[2] >> 8, col[2] >> 16);
        setXY3(p, xy[a][0], xy[a][1], xy[b][0], xy[b][1], xy[c][0], xy[c][1]);
        video_agregar(capa, p);
    }
    {   // resplandor de la antena
        SVECTOR p = { 0, -1106, 0, 0 };
        int16_t s[2];
        p.vy = (int16_t)(p.vy - flota);
        p.vx = (int16_t)tiembla;
        EN_MEMORIA(&p);
        gte_ldv0(&p);
        gte_rtps();
        gte_stsxy(s);
        video_halo(s[0], s[1], MAXIMO(v->ancho / 9, 5), v->antena_r * 2 / 5, v->antena_g * 2 / 5, v->antena_b * 2 / 5, CAPA_MODELO);
    }
}
