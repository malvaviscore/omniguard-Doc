// Mapas: «Alerta en el perímetro». Ronda nocturna en vehículo por el parque industrial: los puntos aparecen de a
// uno en el plano y hay que llegar y detenerse; dos veces es un sospechoso que huye y hay que cerrarle el paso.
#include <psxpad.h>
#include "mision.h"
#include "hud.h"
#include "mundo.h"
#include "modelos.h"
#include "mando.h"
#include "sonido.h"
#include "generado/parque.h"

#define N PARQUE_N
#define LIMITE (N * CELDA)

static const Mapa mapa = { N, N, parque_filas, parque_lamparas, 18, parque_objetos, 64, { 42, 50, 84 }, 1 };

// Dónde pueden aparecer las alertas (columna, fila), sobre calles y playas.
static const uint8_t sitios[][2] = {
    { 4, 4 }, { 19, 4 }, { 34, 4 }, { 4, 19 }, { 19, 19 }, { 34, 19 }, { 4, 34 }, { 19, 34 }, { 34, 34 },
    { 12, 15 }, { 27, 14 }, { 8, 23 }, { 31, 24 }, { 11, 4 }, { 27, 34 }, { 4, 27 }, { 34, 11 }, { 19, 27 },
    { 14, 31 }, { 24, 8 },
};
#define N_SITIOS ((int)(sizeof(sitios) / sizeof(sitios[0])))
#define SX(i) CEL(sitios[i][0])
#define SZ(i) CEL(N - 1 - sitios[i][1])

#define POLVO 14
#define MARCAS 40

typedef struct __attribute__((may_alias)) {
    int fps, dificultad, cuadros, usados_cuadros;
    int x, z, giro, vx, vz;               // posición en 1/16; velocidad en 1/16 por paso
    int dano, choque_t, atascado;
    Camara cam;
    int cam_giro;
    int punto, puntos, sitio, visitados;
    int es_sospechoso, detenido, sosp_cuadros, sosp_x, sosp_z, sosp_cansado;
    Persona sosp;
    int sosp_meta_x, sosp_meta_z;
    struct { int16_t x, z, vida; } polvo[POLVO];
    struct { int16_t x, z, x1, z1; } marca[MARCAS];
    int n_marca, n_polvo, marca_x[2], marca_z[2], marcando;
    int fin, t_fin, plano_grande, choques;
    Aviso aviso;
    char resumen[3][48];
} Estado;

_Static_assert(sizeof(Estado) <= ARENA_BYTES, "la mision no entra en la arena");
#define E (*(Estado *)g_arena)

// A la vista de las pruebas.
int g_veh_x, g_veh_z, g_veh_giro, g_veh_vel, g_obj_x, g_obj_z, g_obj_sosp, g_punto, g_dano, g_tiempo_ronda;

static void aviso(const char *s, int segundos) { aviso_poner(&E.aviso, s, segundos * E.fps); }

static int rapidez(void) { return distancia(E.vx, E.vz) >> 4; }      // unidades por paso

static void publicar(void)
{
    g_veh_x = E.x >> 4; g_veh_z = E.z >> 4; g_veh_giro = E.giro; g_veh_vel = rapidez();
    g_obj_x = E.es_sospechoso ? E.sosp.x : SX(E.sitio);
    g_obj_z = E.es_sospechoso ? E.sosp.z : SZ(E.sitio);
    g_obj_sosp = E.es_sospechoso;
    g_punto = E.punto;
    g_dano = E.dano;
    g_tiempo_ronda = E.cuadros / E.fps;
}

static int lejos_de(int i, int x, int z) { return distancia(SX(i) - x, SZ(i) - z); }

static void nuevo_punto(void)
{
    int i, k, x = E.x >> 4, z = E.z >> 4;
    for (k = 0; k < 40; k++) {
        i = (int)(azar() % N_SITIOS);
        if (i != E.sitio && lejos_de(i, x, z) > CELDA * 11 && lejos_de(i, x, z) < CELDA * 24) break;
    }
    E.sitio = i;
    E.detenido = 0;
    E.es_sospechoso = E.punto == 2 || E.punto == E.puntos - 1;
    if (E.es_sospechoso) {
        E.sosp.x = SX(i); E.sosp.z = SZ(i);
        E.sosp.ropa = ROPA_INTRUSO; E.sosp.anim = ANIM_QUIETO; E.sosp.giro = 0;
        E.sosp_cuadros = 0; E.sosp_cansado = 0;
        E.sosp_meta_x = E.sosp.x; E.sosp_meta_z = E.sosp.z;
        aviso("Sospechoso en el plano. Alcáncelo y deténgase cerca.", 5);
    } else aviso("Nueva alerta. Llegue hasta la luz y deténgase.", 4);
}

static void iniciar(int dificultad)
{
    uint32_t *p = g_arena;
    unsigned i;
    for (i = 0; i < ARENA_BYTES / 4; i++) p[i] = 0;
    mundo_cargar(&mapa);
    E.fps = video_es_pal() ? 25 : 30;
    E.dificultad = dificultad;
    E.puntos = dificultad ? 8 : 6;
    E.cuadros = (dificultad ? 30 : 36) * E.fps;
    E.x = CEL(19) << 4; E.z = CEL(N - 1 - 34) << 4;
    E.giro = 0; E.cam_giro = 0;
    E.sitio = -1;
    E.n_marca = 0;
    for (i = 0; i < MARCAS; i++) E.marca[i].x = -1;
    nuevo_punto();
    aviso("Siga la flecha. Deténgase dentro del círculo de cada alerta.", 6);
    publicar();
}

// ------------------------------------------------------------------ conducción

static void polvo_en(int x, int z)
{
    int k = E.n_polvo++ % POLVO;
    E.polvo[k].x = (int16_t)x; E.polvo[k].z = (int16_t)z; E.polvo[k].vida = 14;
}

static void conducir(void)
{
    int s = seno(E.giro), c = coseno(E.giro);
    int vf = (E.vx * s + E.vz * c) >> 12;          // hacia delante
    int vl = (E.vx * c - E.vz * s) >> 12;          // de costado
    int freno_mano = mando.puesto & PAD_CIRCLE;
    int x = E.x >> 4, z = E.z >> 4, pasto = mundo_celda(x / CELDA, z / CELDA) == ':';
    int tope = (pasto ? 52 : 92) * 16, giro, ax, az, dx, dz, mx, mz, falta, i;

    if (mando.puesto & PAD_CROSS) vf += vf < 0 ? 90 : 40;
    else if (mando.puesto & PAD_SQUARE) vf -= vf > 0 ? 70 : 24;
    else vf -= vf / 40 + (vf > 0 ? 3 : vf < 0 ? -3 : 0);
    if (pasto) vf -= vf / 26;
    if (freno_mano) vf -= vf / 34;
    vf = ACOTAR(vf, -34 * 16, tope);
    vl = vl * (freno_mano ? 236 : 148) >> 8;
    if (ABS(vf) < 6 && !(mando.puesto & (PAD_CROSS | PAD_SQUARE))) vf = 0;

    giro = MINIMO(ABS(vf), 42 * 16) * (freno_mano ? 68 : 46) / (42 * 16);
    if (ABS(vf) > 60 * 16) giro = giro * 3 / 4;
    if (vf < 0) giro = -giro;
    if (mando.ejex < -30) E.giro -= giro * MINIMO(-mando.ejex, 127) / 127;
    if (mando.ejex > 30) E.giro += giro * MINIMO(mando.ejex, 127) / 127;
    E.giro &= 4095;

    s = seno(E.giro); c = coseno(E.giro);
    // al derrapar el vehículo gira pero la inercia sigue: por eso solo en parte se vuelve a proyectar
    if (freno_mano) {
        E.vx = (E.vx * 7 + ((s * vf + c * vl) >> 12)) >> 3;
        E.vz = (E.vz * 7 + ((c * vf - s * vl) >> 12)) >> 3;
    } else {
        E.vx = (s * vf + c * vl) >> 12;
        E.vz = (c * vf - s * vl) >> 12;
    }

    dx = E.vx >> 4; dz = E.vz >> 4;
    ax = x; az = z;
    mundo_mover(&x, &z, dx, dz, 150);
    mx = x - ax; mz = z - az;
    E.x += E.vx + ((mx - dx) << 4);
    E.z += E.vz + ((mz - dz) << 4);
    falta = distancia(mx - dx, mz - dz);
    if (E.choque_t > 0) E.choque_t--;
    if (falta > 10) {                   // chocó: rebota y se daña según con qué fuerza
        int fuerza = falta;
        if (fuerza > 30 && !E.choque_t) {
            E.dano = MINIMO(100, E.dano + (fuerza - 24) / 4);
            E.choques++;
            E.choque_t = E.fps / 2;
            sonido_efecto(SFX_PORTON, MINIMO(127, 40 + fuerza), 0);
            for (i = 0; i < 3; i++) polvo_en(x + (int)(azar() % 200) - 100, z + (int)(azar() % 200) - 100);
        }
        E.vx = -E.vx / 3; E.vz = -E.vz / 3;
    }
    // si queda apretado contra algo, se lo despega: nunca queda trabado
    if ((mando.puesto & (PAD_CROSS | PAD_SQUARE)) && ABS(mx) + ABS(mz) < 3) E.atascado++;
    else E.atascado = 0;
    if (E.atascado > E.fps * 2) {
        int cx = x / CELDA, cz = z / CELDA, k;
        static const int8_t vecino[5][2] = { { 0, 0 }, { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } };
        for (k = 0; k < 5; k++)
            if (mundo_libre(cx + vecino[k][0], cz + vecino[k][1])) break;
        if (k < 5) {
            E.x = CEL(cx + vecino[k][0]) << 4; E.z = CEL(cz + vecino[k][1]) << 4;
        }
        E.atascado = 0;
        E.vx = E.vz = 0;
    }
    E.x = ACOTAR(E.x, (CELDA + 100) << 4, (LIMITE - CELDA - 100) << 4);
    E.z = ACOTAR(E.z, (CELDA + 100) << 4, (LIMITE - CELDA - 100) << 4);

    // polvo, charcos y marcas de neumáticos
    x = E.x >> 4; z = E.z >> 4;
    s = seno(E.giro); c = coseno(E.giro);
    if (rapidez() > 34 && (pasto || ABS(vl) > 220) && (E.usados_cuadros & 1))
        polvo_en(x - (s * 220 >> 12) + (int)(azar() % 120) - 60, z - (c * 220 >> 12) + (int)(azar() % 120) - 60);
    for (i = 0; i < PARQUE_CHARCOS; i++)
        if (rapidez() > 30 && (E.usados_cuadros & 1) && distancia(x - parque_charcos[i][0], z - parque_charcos[i][1]) < 280)
            polvo_en(x - (s * 180 >> 12) + (int)(azar() % 200) - 100, z - (c * 180 >> 12) + (int)(azar() % 200) - 100);
    {
        int derrapa = ABS(vl) > 190 || ((mando.puesto & PAD_SQUARE) && vf > 25 * 16);
        for (i = 0; i < 2; i++) {
            int lado = i ? 100 : -100;
            int rx = x + ((c * lado - s * 130) >> 12), rz = z + ((-s * lado - c * 130) >> 12);
            if (derrapa && E.marcando && !(E.usados_cuadros & 1)) {
                int k = E.n_marca++ % MARCAS;
                E.marca[k].x = (int16_t)E.marca_x[i]; E.marca[k].z = (int16_t)E.marca_z[i];
                E.marca[k].x1 = (int16_t)rx; E.marca[k].z1 = (int16_t)rz;
            }
            if (!(E.usados_cuadros & 1) || !E.marcando) { E.marca_x[i] = rx; E.marca_z[i] = rz; }
        }
        E.marcando = derrapa;
    }
    for (i = 0; i < POLVO; i++) if (E.polvo[i].vida > 0) E.polvo[i].vida--;
    sonido_bucle(BUCLE_MOTOR, SFX_MOTOR, 34 + rapidez() / 3, 0, 70 + rapidez() * 110 / 92);
}

// El sospechoso corre entre celdas libres alejándose del vehículo; se cansa y nunca se deja atropellar.
static void sospechoso(void)
{
    int vx = E.x >> 4, vz = E.z >> 4;
    int dx = E.sosp.x - vx, dz = E.sosp.z - vz, d = distancia(dx, dz), v;
    if (d < 260) {                                  // se aparta
        int lado = (dx * coseno(E.giro) - dz * seno(E.giro)) >= 0 ? 1 : -1;
        mundo_mover(&E.sosp.x, &E.sosp.z, lado * coseno(E.giro) * 34 >> 12, -lado * seno(E.giro) * 34 >> 12, 70);
    }
    if (d < 620 && rapidez() < 14) {                // le cerraron el paso
        E.sosp.anim = ANIM_ATRAPADO;
        E.sosp.giro = angulo_de(-dx, -dz);
        E.detenido++;
        return;
    }
    E.detenido = 0;
    if (d > CELDA * 9 || E.sosp_cansado > 0) {
        E.sosp.anim = d > CELDA * 9 ? ANIM_QUIETO : ANIM_AGACHADO;
        E.sosp.fase += 40;
        if (E.sosp_cansado > 0) E.sosp_cansado--;
        return;
    }
    if (++E.sosp_cuadros > (E.dificultad ? 11 : 8) * E.fps) { E.sosp_cuadros = 0; E.sosp_cansado = 3 * E.fps; }
    if (distancia(E.sosp_meta_x - E.sosp.x, E.sosp_meta_z - E.sosp.z) < 60) {
        static const int8_t paso[8][2] = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 }, { 1, 1 }, { -1, 1 }, { 1, -1 }, { -1, -1 } };
        int cx = E.sosp.x / CELDA, cz = E.sosp.z / CELDA, k, mejor = -1000000, mx = cx, mz = cz;
        for (k = 0; k < 8; k++) {
            int nx = cx + paso[k][0], nz = cz + paso[k][1], libres = 0, j, valor;
            if (!mundo_libre(nx, nz) || !mundo_libre(nx, cz) || !mundo_libre(cx, nz)) continue;
            for (j = 0; j < 4; j++) libres += mundo_libre(nx + paso[j][0], nz + paso[j][1]);
            // lejos del vehículo, sin meterse en rincones
            valor = distancia(CEL(nx) - vx, CEL(nz) - vz) + libres * 130 + (int)(azar() & 127);
            if (valor > mejor) { mejor = valor; mx = nx; mz = nz; }
        }
        E.sosp_meta_x = CEL(mx); E.sosp_meta_z = CEL(mz);
    }
    dx = E.sosp_meta_x - E.sosp.x; dz = E.sosp_meta_z - E.sosp.z;
    d = distancia(dx, dz);
    v = E.dificultad ? 36 : 31;
    if (d > 0) mundo_mover(&E.sosp.x, &E.sosp.z, dx * MINIMO(v, d) / d, dz * MINIMO(v, d) / d, 60);
    if (d > 8) E.sosp.giro = angulo_de(dx, dz);
    E.sosp.anim = ANIM_CORRER;
    E.sosp.fase += 330;
}

static void camara(int brusco)
{
    int x = E.x >> 4, z = E.z >> 4, s, c, libre, dist;
    if (brusco) E.cam_giro = E.giro;
    E.cam_giro = (E.cam_giro + diferencia_angulo(E.cam_giro, E.giro) / 7) & 4095;
    s = seno(E.cam_giro); c = coseno(E.cam_giro);
    libre = mundo_camara_libre(x, z, x - (s * 880 >> 12), z - (c * 880 >> 12));
    dist = MAXIMO(880 * libre >> 8, 260);
    E.cam.x = x - (s * dist >> 12);
    E.cam.z = z - (c * dist >> 12);
    E.cam.y = -690;
    E.cam.giro = E.cam_giro;
    E.cam.cabeceo = angulo_de(690 - 150, dist + 120);
}

static void terminar_ronda(int como, const char *s)
{
    E.fin = como;
    E.t_fin = 0;
    E.plano_grande = 0;
    sonido_callar();
    sonido_efecto(como == MIS_GANADA ? SFX_ATRAPADO : SFX_ERROR, 120, 0);
    aviso(s, 4);
}

static int actualizar(void)
{
    aviso_paso(&E.aviso);
    if (E.fin != MIS_SIGUE) {
        E.t_fin++;
        E.vx = E.vx * 7 / 8; E.vz = E.vz * 7 / 8;
        camara(0);
        publicar();
        return E.t_fin > 2 * E.fps + E.fps / 2 ? E.fin : MIS_SIGUE;
    }
    E.usados_cuadros++;
    if (mando.nuevo & PAD_TRIANGLE) { E.plano_grande ^= 1; sonido_efecto(SFX_SELECCION, 80, 0); }
    conducir();
    camara(0);
    if (E.es_sospechoso) sospechoso();
    else {
        int d = distancia((E.x >> 4) - SX(E.sitio), (E.z >> 4) - SZ(E.sitio));
        if (d < 430 && rapidez() < 12) E.detenido++;
        else E.detenido = 0;
    }
    if (E.detenido > E.fps * 2 / 3) {
        E.visitados++;
        E.punto++;
        sonido_efecto(SFX_ALERTA, 110, 0);
        if (E.punto >= E.puntos) terminar_ronda(MIS_GANADA, "Ronda completa. Perímetro asegurado.");
        else {
            E.cuadros += (E.dificultad ? 12 : 13) * E.fps;
            if (E.es_sospechoso) sonido_efecto(SFX_ATRAPADO, 110, 0);
            nuevo_punto();
        }
    }
    if (E.fin == MIS_SIGUE) {
        if (E.dano >= 100) terminar_ronda(MIS_PERDIDA, "El vehículo quedó inutilizado.");
        else if (E.cuadros > 0 && !--E.cuadros) terminar_ronda(MIS_PERDIDA, "Se acabó el tiempo de la ronda.");
        if (E.cuadros == 10 * E.fps) sonido_efecto(SFX_ALERTA, 100, 0);
    }
    publicar();
    return MIS_SIGUE;
}

// ------------------------------------------------------------------ dibujo

static void arboles_y_postes(const Camara *cam)
{
    int i, s = seno(cam->giro), co = coseno(cam->giro);
    for (i = 0; i < 64; i++) {
        const Objeto *o = &parque_objetos[i];
        int dx, dz, adelante, lado, capa;
        Vert a, b, c, d;
        if (o->tipo != OBJ_ARBOL && o->tipo != OBJ_POSTE) continue;
        dx = o->x - cam->x; dz = o->z - cam->z;
        adelante = (s * dx + co * dz) >> 12; lado = (co * dx - s * dz) >> 12;
        if (adelante < 150 || adelante > 4600 || ABS(lado) > adelante + 500) continue;
        video_vertice(&a, o->x, 0, o->z);
        if (o->tipo == OBJ_ARBOL) {          // tronco y copa siempre de frente
            int rx = co * 260 >> 12, rz = -s * 260 >> 12, k;
            video_vertice(&b, o->x, -260, o->z);
            capa = video_capa_z(a.z) - 4;
            for (k = 0; k < 2; k++) {
                int y = k ? -420 : -250, alto = k ? 280 : 300, ancho = k ? 3 : 4, col = k ? 58 : 44;
                video_vertice(&c, o->x - rx * ancho / 4, y, o->z - rz * ancho / 4);
                video_vertice(&d, o->x + rx * ancho / 4, y, o->z + rz * ancho / 4);
                video_vertice(&b, o->x, y - alto, o->z);
                c.r = 10; c.g = (uint8_t)(col / 2); c.b = 26;
                d.r = 14; d.g = (uint8_t)(col / 2 + 8); d.b = 34;
                b.r = 30; b.g = (uint8_t)(col + 30); b.b = 64;
                {
                    Vert t[3];
                    t[0] = b; t[1] = d; t[2] = c;
                    video_cara(t, 3, -1, capa - k);
                }
            }
            video_vertice(&b, o->x, -260, o->z);
            if (!(a.fuera | b.fuera)) video_rect(a.sx - 2, b.sy, 4, a.sy - b.sy, 40, 30, 24, capa + 1);
        } else {
            video_vertice(&b, o->x, -720, o->z);
            if (!((a.fuera | b.fuera) & 1) && ABS(a.sx) < 500 && ABS(b.sx) < 500) {
                capa = video_capa_z(a.z);
                video_linea(a.sx, a.sy, b.sx, b.sy, 70, 80, 110, capa);
                video_linea(a.sx + 1, a.sy, b.sx + 1, b.sy, 46, 52, 76, capa);
                if (!b.fuera) video_halo(b.sx, b.sy, ACOTAR(5200 / MAXIMO(b.z, 200), 4, 22), 150, 140, 100, capa - 1);
            }
        }
    }
}

static void suelo_luz(int x, int z, int ancho, int largo, int giro, int r, int g, int b)
{
    Vert t[3];
    int s = seno(giro), c = coseno(giro), i;
    int x0 = x + (s * 220 >> 12), z0 = z + (c * 220 >> 12);
    int x1 = x + (s * (220 + largo) >> 12), z1 = z + (c * (220 + largo) >> 12);
    video_vertice(&t[0], x0, -4, z0);
    video_vertice(&t[1], x1 + (c * ancho >> 12), -4, z1 - (s * ancho >> 12));
    video_vertice(&t[2], x1 - (c * ancho >> 12), -4, z1 + (s * ancho >> 12));
    for (i = 0; i < 3; i++) t[i].r = t[i].g = t[i].b = 0;
    t[0].r = (uint8_t)r; t[0].g = (uint8_t)g; t[0].b = (uint8_t)b;
    video_cara_semi(t, 3, CAPA_CALCAS, 1);
}

static void marcador(int x, int z, int t, int sosp)
{
    Vert q[4];
    int i, r = sosp ? 180 : 40, g = sosp ? 70 : 140, b = sosp ? 10 : 220, ancho = 46 + (seno(t * 200) * 12 >> 12);
    int lado_x = coseno(E.cam_giro) * ancho >> 12, lado_z = -seno(E.cam_giro) * ancho >> 12;
    if (distancia(x - E.cam.x, z - E.cam.z) > 9000) return;
    video_vertice(&q[0], x - lado_x, -1500, z - lado_z);
    video_vertice(&q[1], x + lado_x, -1500, z + lado_z);
    video_vertice(&q[2], x + lado_x, 0, z + lado_z);
    video_vertice(&q[3], x - lado_x, 0, z - lado_z);
    for (i = 0; i < 4; i++) { q[i].r = (uint8_t)(i < 2 ? 0 : r); q[i].g = (uint8_t)(i < 2 ? 0 : g); q[i].b = (uint8_t)(i < 2 ? 0 : b); }
    video_cara_semi(q, 4, video_capa_z((q[2].z + q[3].z) >> 1) - 6, 1);
    if (!sosp) {                              // el círculo en el que hay que detenerse
        Vert a[8];
        for (i = 0; i < 8; i++) {
            video_vertice(&a[i], x + (seno(i * 512) * 420 >> 12), -5, z + (coseno(i * 512) * 420 >> 12));
        }
        for (i = 0; i < 8; i++) video_linea_3d(&a[i], &a[(i + 1) & 7], CAPA_CALCAS, 90, 190, 255, 0);
    }
}

static void escena(const Camara *cam, int radio, int t, int vx, int vz, int giro)
{
    int i, r, g, b;
    video_camara(cam);
    mundo_dibujar(cam, radio);
    arboles_y_postes(cam);
    for (i = 0; i < PARQUE_CHARCOS; i++) {
        int x = parque_charcos[i][0], z = parque_charcos[i][1];
        if (distancia(x - cam->x, z - cam->z) < 4200) mundo_cuadro_suelo(x - 210, z - 150, x + 210, z + 150, 18, 36, 80, CAPA_CALCAS, 2);
    }
    suelo_luz(vx - (coseno(giro) * 60 >> 12), vz + (seno(giro) * 60 >> 12), 190, 700, giro, 78, 74, 52);
    suelo_luz(vx + (coseno(giro) * 60 >> 12), vz - (seno(giro) * 60 >> 12), 190, 700, giro, 78, 74, 52);
    modelos_vehiculo(vx, vz, giro, t);
    (void)r; (void)g; (void)b;
}

static void plano_parque(int x0, int y0, int e, int capa)
{
    int x, z, i;
    for (z = 0; z < N; z++) {
        int fila = y0 + (N - 1 - z) * e, ini = 0, clase = -1;
        for (x = 0; x <= N; x++) {
            char c = x < N ? mundo_celda(x, z) : 0;
            int cl = (c == 'M' || c == 'B' || c == 'V') ? 2 : c == ';' ? 1 : 0;
            if (cl != clase || x == N) {
                if (clase == 2) video_rect(x0 + ini * e, fila, (x - ini) * e, e, 104, 116, 170, capa - 1);
                else if (clase == 1) video_rect(x0 + ini * e, fila, (x - ini) * e, e, 44, 52, 80, capa - 1);
                clase = cl;
                ini = x;
            }
        }
    }
    video_marco(x0 - 2, y0 - 2, N * e + 4, N * e + 4, 60, 84, 160, capa);
    video_rect(x0 - 1, y0 - 1, N * e + 2, N * e + 2, 8, 20, 18, capa);
    i = E.es_sospechoso ? E.sosp.x : SX(E.sitio);
    z = E.es_sospechoso ? E.sosp.z : SZ(E.sitio);
    if ((E.usados_cuadros / 6) & 1 || E.plano_grande == 0)
        video_rect(x0 + i * e / CELDA - 2, y0 + (LIMITE - z) * e / CELDA - 2, 5, 5,
                   E.es_sospechoso ? 255 : 80, E.es_sospechoso ? 176 : 200, E.es_sospechoso ? 40 : 255, capa - 2);
    {
        int px = x0 + (E.x >> 4) * e / CELDA, py = y0 + (LIMITE - (E.z >> 4)) * e / CELDA;
        video_rect(px - 1, py - 1, 3, 3, 255, 255, 255, capa - 2);
        video_linea(px, py, px + (seno(E.giro) * 6 >> 12), py - (coseno(E.giro) * 6 >> 12), 255, 255, 255, capa - 2);
    }
}

static void flecha(void)
{
    int x = E.es_sospechoso ? E.sosp.x : SX(E.sitio), z = E.es_sospechoso ? E.sosp.z : SZ(E.sitio);
    int dx = x - (E.x >> 4), dz = z - (E.z >> 4);
    int a = diferencia_angulo(E.cam_giro, angulo_de(dx, dz));
    int s = seno(a), c = coseno(a);
    int cx = 160, cy = 48;
    char m[12];
    int n;
#define PX(u, v) (cx + (((u) * c + (v) * s) >> 12))
#define PY(u, v) (cy + (((u) * s - (v) * c) >> 12))
    video_tri(PX(0, 16), PY(0, 16), PX(-12, -8), PY(-12, -8), PX(0, -2), PY(0, -2),
              E.es_sospechoso ? 255 : 90, E.es_sospechoso ? 186 : 210, E.es_sospechoso ? 48 : 255, CAPA_ADORNO);
    video_tri(PX(0, 16), PY(0, 16), PX(0, -2), PY(0, -2), PX(12, -8), PY(12, -8),
              E.es_sospechoso ? 200 : 60, E.es_sospechoso ? 130 : 140, E.es_sospechoso ? 20 : 220, CAPA_ADORNO);
#undef PX
#undef PY
    n = texto_numero(m, distancia(dx, dz) / METRO, 1);
    texto_copiar(m + n, " m");
    texto_centrado(160, 63, m, C_BLANCO, T_NORMAL);
}

static void dibujar(void)
{
    static int t;
    char num[32];
    int i;
    t++;
    video_fondo(4, 6, 14);
    video_pantalla_completa();
    video_niebla(2000, 4600, 30);
    if (E.es_sospechoso) {
        int r, g, b;
        video_camara(&E.cam);
        mundo_luz_en(E.sosp.x, E.sosp.z, &r, &g, &b);
        modelos_persona(&E.sosp, r + 60, g + 50, b + 50);
    }
    escena(&E.cam, 7, t, E.x >> 4, E.z >> 4, E.giro);
    marcador(E.es_sospechoso ? E.sosp.x : SX(E.sitio), E.es_sospechoso ? E.sosp.z : SZ(E.sitio), t, E.es_sospechoso);
    for (i = 0; i < MARCAS; i++) {
        Vert a, b;
        if (E.marca[i].x < 0 || distancia(E.marca[i].x - E.cam.x, E.marca[i].z - E.cam.z) > 2600) continue;
        video_vertice(&a, E.marca[i].x, -3, E.marca[i].z);
        video_vertice(&b, E.marca[i].x1, -3, E.marca[i].z1);
        video_linea_3d(&a, &b, CAPA_CALCAS, 6, 6, 10, 0);
    }
    for (i = 0; i < POLVO; i++) {
        Vert v;
        int lado, k = E.polvo[i].vida;
        if (k <= 0) continue;
        video_vertice(&v, E.polvo[i].x, -60 - (14 - k) * 8, E.polvo[i].z);
        if (v.fuera) continue;
        lado = ACOTAR((14 - k + 6) * 260 / MAXIMO(v.z, 100), 2, 30);
        video_rect_semi(v.sx - lado, v.sy - lado / 2, lado * 2, lado, k * 3, k * 3, k * 4, video_capa_z(v.z), 1);
    }

    reloj(num, E.cuadros / E.fps);
    texto_centrado(160, 16, num, E.cuadros < 10 * E.fps ? C_ROJO : C_BLANCO, T_TITULO);
    video_rect_semi(132, 12, 56, 22, 8, 10, 22, CAPA_PANEL, 0);
    fraccion_texto(num, "Punto ", MINIMO(E.punto + 1, E.puntos), E.puntos);
    texto(20, 17, num, C_CELESTE, T_NORMAL);
    video_rect_semi(15, 13, 82, 18, 8, 10, 22, CAPA_PANEL, 0);
    texto_sombra(18, 209, "Vehículo", C_GRIS, T_NORMAL);
    barra(18, 221, 70, 100 - E.dano, 100, E.dano > 66 ? 255 : E.dano > 33 ? 255 : 66, E.dano > 66 ? 70 : E.dano > 33 ? 186 : 226,
          E.dano > 33 ? 60 : 128);
    if (E.fin == MIS_SIGUE) {
        flecha();
        if (E.detenido > 0) {
            barra(120, 90, 80, E.detenido, E.fps * 2 / 3, 90, 210, 255);
        }
        if (E.plano_grande) {
            plano_parque(80, 44, 4, CAPA_PANEL - 2);
            texto_centrado(160, 210, "Triángulo: cerrar el plano", C_GRIS, T_NORMAL);
        } else {
            plano_parque(224, 14, 2, CAPA_PANEL);
            texto_sombra(304 - texto_ancho("Triángulo: plano", T_NORMAL), 214, "Triángulo: plano", C_GRIS, T_NORMAL);
        }
    } else {
        cartel(E.fin == MIS_GANADA ? "Perímetro asegurado" : E.dano >= 100 ? "Vehículo averiado" : "Tiempo agotado",
               E.fin == MIS_GANADA ? C_VERDE : C_ROJO, 46);
    }
    if (!E.plano_grande) aviso_dibujar(&E.aviso, 170);
}

static void terminar(Resultado *res)
{
    int quedan = E.cuadros / E.fps;
    char *p;
    res->tiempo = E.usados_cuadros / E.fps;
    res->puntaje = 0;
    res->calificacion = 0;
    if (E.fin == MIS_GANADA) {
        res->puntaje = 1000 + quedan * 60 + (100 - E.dano) * 15 + (E.dificultad ? 1000 : 0);
        res->calificacion = quedan >= 28 && E.dano <= 10 ? 4 : quedan >= 16 && E.dano <= 35 ? 3 : quedan >= 7 ? 2 : 1;
    }
    fraccion_texto(E.resumen[0], "Puntos atendidos: ", E.visitados, E.puntos);
    p = texto_copiar(E.resumen[1], "Estado del vehículo: ");
    p += texto_numero(p, 100 - E.dano, 1);
    texto_copiar(p, " %");
    p = texto_copiar(E.resumen[2], "Tiempo de sobra: ");
    p += texto_numero(p, quedan, 1);
    texto_copiar(p, " s");
    res->detalle[0] = E.resumen[0];
    res->detalle[1] = E.resumen[1];
    res->detalle[2] = E.resumen[2];
    res->n_detalle = 3;
    res->comentario = E.fin == MIS_GANADA ? "Ronda completa y el perímetro en calma. Buen manejo."
                    : E.dano >= 100 ? "Cuide el vehículo: frene antes de doblar." : "Frene antes de las esquinas y siga la flecha.";
}

static void vista_previa(const Rect *r, int t)
{
    Camara cam = { CEL(19) + 330, -520, CEL(N - 1 - 35) - 60, 3760, 280 };
    Persona p;
    int lr, lg, lb, c = (t * 11) % 2400;
    if (mundo_mapa() != &mapa) mundo_cargar(&mapa);
    video_ventana(r->x, r->y, r->w, r->h, r->w * 5 / 8);
    video_niebla(2600, 5200, 90);
    mundo_detalle(1);
    video_camara(&cam);
    mundo_dibujar(&cam, 6);
    mundo_detalle(4);
    modelos_vehiculo(CEL(19), CEL(N - 1 - 34), 60, t);
    p.ropa = ROPA_INTRUSO;
    p.anim = ANIM_CORRER;
    p.x = CEL(17) + (c < 1200 ? c : 2400 - c);
    p.z = CEL(N - 1 - 32);
    p.giro = c < 1200 ? 1024 : 3072;
    p.fase = t * 320;
    mundo_luz_en(p.x, p.z, &lr, &lg, &lb);
    modelos_persona(&p, lr + 40, lg + 40, lb + 40);
    video_pantalla_completa();
}

static const char *const lineas[] = {
    "Un sensor del cierre perimetral marcó movimiento.",
    "Salga con el vehículo de ronda y revise cada punto del plano.",
};

static const char *const controles[] = {
    "Equis", "Acelerar",
    "Cuadrado", "Frenar y retroceder",
    "Círculo", "Freno de mano",
    "Cruceta / palanca", "Doblar",
    "Triángulo", "Plano del parque",
    "Start", "Pausa",
};

const Mision mision_perimetro = {
    "perimetro", "Mapas", MOD_MAPAS, 2, "Alerta en el perímetro", "Exterior",
    lineas, 2,
    "Llegue a cada alerta y deténgase a tiempo.",
    { "36 s, +13 c/u", "30 s, +12 c/u" },
    controles, 6,
    iniciar, actualizar, dibujar, vista_previa, terminar,
};
