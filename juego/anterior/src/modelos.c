#pragma GCC optimize ("O3")
#include <inline_c.h>
#include "modelos.h"
#include "generado/vigi_malla.h"

// ------------------------------------------------------------------ personas
// Coordenadas locales: x a la derecha, y hacia arriba, z al frente (256 = 1 m).

static Ropa ropas[ROPAS] = {
    { {66, 78, 118}, {61, 107, 255}, {34, 40, 66}, {214, 160, 128}, {30, 56, 140}, {20, 20, 26} },     // guardia
    { {58, 52, 66}, {120, 36, 40}, {48, 46, 54}, {196, 146, 116}, {34, 30, 40}, {150, 150, 160} },     // intruso
    { {200, 130, 36}, {232, 190, 40}, {50, 60, 90}, {200, 150, 120}, {232, 200, 50}, {60, 40, 30} },   // operario
    { {200, 206, 220}, {200, 206, 220}, {60, 62, 76}, {224, 172, 140}, {70, 46, 30}, {30, 26, 26} },   // oficina
    { {60, 130, 100}, {60, 130, 100}, {96, 84, 70}, {176, 122, 94}, {24, 20, 20}, {40, 30, 30} },      // visita
};

void modelos_vestir(int i, const Ropa *r) { if (i >= ROPA_PROPIA && i < ROPAS) ropas[i] = *r; }

static struct {
    int x, z, s, c;        // posición y giro del personaje
    int luz[3];
} per;

// Caja que cuelga o sube desde un eje: centro (cx, cy, cz) del extremo, largo hacia -y, girada "ang" sobre el eje X.
static void parte(int cx, int cy, int cz, int mx, int mz, int largo, int ang, int encoge, const uint8_t *color, int capa_extra)
{
    static const uint8_t caras[6][4] = { {0, 1, 5, 4}, {1, 2, 6, 5}, {2, 3, 7, 6}, {3, 0, 4, 7}, {3, 2, 1, 0}, {4, 5, 6, 7} };
    static const uint8_t brillo[6] = { 255, 190, 150, 200, 245, 110 };
    Vert v[8];
    int i, sa = seno(ang), ca = coseno(ang);
    for (i = 0; i < 8; i++) {
        int lx = ((i & 3) == 1 || (i & 3) == 2) ? mx : -mx;
        int lz = ((i & 3) <= 1) ? mz : -mz;
        int ly = 0, px, py, pz;
        if (i & 4) { ly = -largo; lx = lx * encoge >> 8; lz = lz * encoge >> 8; }
        py = cy + ((ly * ca + lz * sa) >> 12);
        pz = cz + ((lz * ca - ly * sa) >> 12);
        px = cx + lx;
        video_vertice(&v[i], per.x + ((per.c * px + per.s * pz) >> 12), -py, per.z + ((per.c * pz - per.s * px) >> 12));
    }
    {
        int cr = color[0] * per.luz[0], cg = color[1] * per.luz[1], cb = color[2] * per.luz[2];
        for (i = 0; i < 6; i++) {
            const Vert *a = &v[caras[i][0]], *b = &v[caras[i][1]], *c = &v[caras[i][2]], *d = &v[caras[i][3]];
            int k = brillo[i];
            Vert t;
            // solo las caras que miran a la cámara
            if ((b->sx - a->sx) * (d->sy - a->sy) - (b->sy - a->sy) * (d->sx - a->sx) <= 0) continue;
            t.z = (a->z + c->z) >> 1;
            video_color(&t, cr * k >> 15, cg * k >> 15, cb * k >> 15);
            video_liso4(a, b, c, d, RGB(t.r, t.g, t.b), video_capa_z(t.z) - 10 - capa_extra);
        }
    }
}

void modelos_sombra(int x, int z, int radio)
{
    int i;
    for (i = 0; i < 8; i++) {
        Vert t[3];
        int a = i * 512, b = a + 512, k;
        video_vertice(&t[0], x, -3, z);
        video_vertice(&t[1], x + (seno(a) * radio >> 12), -3, z + (coseno(a) * radio >> 12));
        video_vertice(&t[2], x + (seno(b) * radio >> 12), -3, z + (coseno(b) * radio >> 12));
        for (k = 0; k < 3; k++) t[k].r = t[k].g = t[k].b = 0;
        t[0].r = t[0].g = t[0].b = 90;
        video_cara_semi(t, 3, CAPA_CALCAS, 2);    // resta: oscurece el suelo
    }
}

void modelos_persona(const Persona *p, int r, int g, int b)
{
    const Ropa *k = &ropas[p->ropa];
    int cadera = 214, hombro, muslo[2] = {0, 0}, rodilla[2] = {0, 0}, brazo[2], codo[2], inclina = 0;
    int f = p->fase, s = seno(f), i, bote = 0, tz, hy;
    uint8_t oscuro[3];
    per.x = p->x; per.z = p->z;
    per.s = seno(p->giro); per.c = coseno(p->giro);
    // un mínimo de luz propia para que la figura se distinga en las zonas oscuras
    per.luz[0] = MAXIMO(r, 66) + 14; per.luz[1] = MAXIMO(g, 70) + 14; per.luz[2] = MAXIMO(b, 86) + 14;
    brazo[0] = brazo[1] = 0;
    codo[0] = codo[1] = 120;
    switch (p->anim) {
    case ANIM_CAMINAR:
        muslo[0] = s * 360 >> 12; muslo[1] = -muslo[0];
        rodilla[0] = MAXIMO(0, coseno(f)) * 420 >> 12; rodilla[1] = MAXIMO(0, -coseno(f)) * 420 >> 12;
        brazo[0] = -muslo[0] * 3 / 4; brazo[1] = -brazo[0];
        bote = ABS(coseno(f)) * 7 >> 12;
        break;
    case ANIM_CORRER:
        muslo[0] = s * 620 >> 12; muslo[1] = -muslo[0];
        rodilla[0] = 180 + (MAXIMO(0, coseno(f)) * 900 >> 12); rodilla[1] = 180 + (MAXIMO(0, -coseno(f)) * 900 >> 12);
        brazo[0] = -muslo[0]; brazo[1] = muslo[0];
        codo[0] = codo[1] = 800;
        inclina = 200;
        bote = ABS(coseno(f)) * 16 >> 12;
        break;
    case ANIM_AGACHADO:
        cadera = 130;
        muslo[0] = 700; muslo[1] = 520;
        rodilla[0] = 1350; rodilla[1] = 1150;
        brazo[0] = brazo[1] = 450; codo[0] = codo[1] = 500;
        inclina = 420;
        break;
    case ANIM_ATRAPADO:
        cadera = 140;
        muslo[0] = muslo[1] = 150; rodilla[0] = rodilla[1] = 1500;
        brazo[0] = brazo[1] = 1750; codo[0] = codo[1] = 700;
        inclina = 60;
        break;
    default:
        bote = seno(f) * 3 >> 12;
        brazo[0] = 40; brazo[1] = -20;
        break;
    }
    cadera += bote;
    modelos_sombra(p->x, p->z, 80);
    for (i = 0; i < 3; i++) oscuro[i] = (uint8_t)(k->piernas[i] * 3 / 4);
    for (i = 0; i < 2; i++) {
        int lado = i ? 26 : -26;
        int ry = cadera - (104 * coseno(muslo[i]) >> 12), rz = 104 * seno(muslo[i]) >> 12;
        int a2 = muslo[i] - rodilla[i];
        int py = ry - (100 * coseno(a2) >> 12), pz = rz + (100 * seno(a2) >> 12);
        parte(lado, cadera, 0, 22, 24, 106, muslo[i], 200, k->piernas, 0);
        parte(lado, ry, rz, 18, 20, 102, a2, 200, oscuro, 0);
        parte(lado, py + 16, pz + 10, 19, 36, 18, 0, 256, k->zapatos, 1);
    }
    // torso: sube desde la cadera, inclinado hacia delante
    tz = 150 * seno(inclina) >> 12;
    hombro = cadera + (146 * coseno(inclina) >> 12);
    parte(0, hombro, tz, 52, 30, 148, -inclina, 190, k->torso, 0);
    parte(0, hombro - 8, tz + 2, 49, 34, 92, -inclina, 215, k->chaleco, 2);
    if (p->ropa == ROPA_INTRUSO) parte(0, hombro - 12, tz - 46, 34, 20, 96, -inclina, 230, k->chaleco, 3);   // mochila
    for (i = 0; i < 2; i++) {
        int lado = i ? 66 : -66;
        int sy = hombro - 12;
        int cy = sy - (72 * coseno(brazo[i]) >> 12), cz = tz + (72 * seno(brazo[i]) >> 12);
        parte(lado, sy, tz, 14, 16, 74, brazo[i], 215, k->torso, 1);
        parte(lado, cy, cz, 11, 12, 70, brazo[i] + codo[i], 220, k->piel, 1);
    }
    hy = hombro + 70;
    tz += inclina >> 4;
    parte(0, hy, tz, 27, 27, 62, 0, 230, k->piel, 4);
    if (p->ropa == ROPA_GUARDIA) {
        parte(0, hy + 14, tz, 31, 30, 22, 0, 270, k->cabeza, 5);
        parte(0, hy - 6, tz + 36, 26, 16, 7, 0, 256, k->cabeza, 6);      // visera
    } else if (p->ropa == ROPA_INTRUSO) {
        parte(0, hy + 12, tz - 6, 34, 32, 26, 0, 270, k->cabeza, 5);     // capucha
        parte(0, hy - 8, tz - 24, 33, 14, 62, 0, 230, k->cabeza, 3);
    } else if (k->pelo != PELO_CALVO) {
        parte(0, hy + 10, tz - 4, 30, 30, 18, 0, 270, k->cabeza, 5);
        if (k->pelo == PELO_LARGO) parte(0, hy + 2, tz - 24, 33, 10, 74, 0, 230, k->cabeza, 3);
        if (k->pelo == PELO_GORRA) parte(0, hy - 2, tz + 36, 26, 16, 7, 0, 256, k->cabeza, 6);
    }
    if (k->gafas && p->ropa >= ROPA_PROPIA) {
        static const uint8_t marco[3] = { 24, 26, 34 };
        parte(0, hy - 20, tz + 29, 26, 3, 10, 0, 256, marco, 7);
    }
}

// ------------------------------------------------------------------ vehículo de ronda

void modelos_vehiculo(int x, int z, int giro, int t)
{
    static const uint8_t blanco[3] = { 205, 212, 230 }, azul[3] = { 61, 107, 255 }, goma[3] = { 26, 26, 32 },
                         vidrio[3] = { 46, 70, 120 }, faro[3] = { 255, 244, 190 }, piloto[3] = { 230, 40, 40 };
    int i;
    Vert v;
    per.x = x; per.z = z;
    per.s = seno(giro); per.c = coseno(giro);
    per.luz[0] = 116; per.luz[1] = 122; per.luz[2] = 146;
    modelos_sombra(x, z, 190);
    for (i = 0; i < 4; i++) parte((i & 1) ? 104 : -104, 92, (i & 2) ? 132 : -132, 22, 46, 92, 0, 256, goma, 0);
    parte(0, 152, 0, 106, 214, 100, 0, 256, blanco, 1);          // carrocería
    parte(0, 118, 0, 109, 216, 22, 0, 256, azul, 2);             // franja
    parte(0, 238, -34, 100, 118, 90, 0, 256, vidrio, 3);         // cabina
    parte(0, 250, -40, 88, 96, 14, 0, 256, blanco, 4);           // techo
    for (i = 0; i < 2; i++) {
        per.luz[0] = per.luz[1] = per.luz[2] = 160;
        parte(i ? 68 : -68, 128, 216, 24, 6, 26, 0, 256, faro, 5);
        parte(i ? 70 : -70, 132, -216, 26, 6, 22, 0, 256, piloto, 5);
    }
    parte((t / 7) & 1 ? 30 : -30, 272, -40, 26, 16, 22, 0, 256, azul, 6);    // baliza
    video_vertice(&v, x - (per.s * 40 >> 12), -286, z - (per.c * 40 >> 12));
    if (!v.fuera && ((t / 7) & 1)) video_halo(v.sx, v.sy, 22, 30, 70, 200, video_capa_z(v.z) - 20);
}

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
