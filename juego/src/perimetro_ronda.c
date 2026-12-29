// Nivel 11, «Entrega urgente»: batería, vehículo de ronda, persecución del carrito y patines cohete.
#include "consola.h"
#include "perimetro.h"

#define V_MAX (86 * 16)         // 10 m/s
#define V_ATRAS (-40 * 16)
#define ACELERA 46
#define FRENA 96
#define GIRO_MAX 50
#define RADIO_AUTO 190
#define ASIENTO 96
#define GOLPES 3
#define BARRILES 5
#define PATIN_DUR 180           // 6 s
#define PATIN_VEL (94 * 16)     // 11 m/s

enum { F_PIE, F_PERSIGUE, F_VUELTA };

// El circuito (celdas): la vuelta completa por el camino del perímetro.
static const uint8_t vuelta[][2] = {
    { 8, 25 }, { 8, 36 }, { 9, 47 }, { 13, 53 }, { 21, 55 }, { 31, 55 }, { 42, 54 }, { 51, 52 }, { 55, 46 }, { 56, 36 },
    { 55, 26 }, { 55, 15 }, { 51, 9 }, { 42, 7 }, { 31, 8 }, { 20, 9 }, { 10, 11 }, { 8, 17 },
};
#define N_VUELTA ((int)(sizeof(vuelta) / sizeof(vuelta[0])))
#define CHOQUE_X 53             // donde se estrella el carrito, junto al puente roto
#define CHOQUE_Z 32

// a la vista de las pruebas
int g_fase, g_auto_x, g_auto_z, g_auto_giro, g_auto_vel, g_carro_x, g_carro_z, g_golpes, g_bateria, g_patin, g_trabado,
    g_wp_x, g_wp_z, g_mochila;

static struct { int fx, fz, x, y, z, giro, vx, vz, vf; } av;        // fx, fz, vx, vz en dieciseisavos
static struct { int x, y, z, giro, wp, vel, golpe_t, boost, burla, tiro; } ca;
static struct { int16_t x, y, z; uint16_t vida; } barril[BARRILES];
static int parado_x, parado_z, parado_giro, carro_x0, carro_z0, carro_giro0;
static int bateria_puesta, trabado, fin_t, choque_t, reap_vistas, sig_barril;
static int patin_t, patin_espera, patin_dir, patin_px, patin_pz, patin_py, patin_suelo, patin_sube;
static Figura conductor;
static const uint8_t derrumbes[2] = { 22, 45 };      // filas del camino del este que quedan cortadas

static void derrumbar(void)
{
    int k;
    for (k = 0; k < 2 && n_puertas < PUERTAS_MAX; k++) {
        CajaFija *b = &puertas[n_puertas++];
        b->x0 = 52 * 256; b->x1 = 59 * 256;
        b->z0 = (int16_t)(derrumbes[k] * 256 + 32); b->z1 = (int16_t)(derrumbes[k] * 256 + 224);
        b->y0 = 768; b->y1 = 768 + 512;
        b->material = MAT_MURO;
    }
}

// ---------------------------------------------------------------- batería y vehículo

void bateria_iniciar(int i, const Objeto *o) { (void)i; (void)o; g_bateria = 0; }

void bateria_dibujar(int i, const Objeto *o)
{
    (void)i;
    if (g_bateria) return;
    sombra_dibujar(o->x, o->y, o->z, 80);
    modelo_dibujar(MODELO_BATERIA, o->x, o->y + (seno(g_tiempo_nivel * 90) * 14 >> 12) + 14, o->z, g_tiempo_nivel * 24, 0, 256);
}

static int cerca_de(int x, int y, int z, int r) { return distancia(x - beto.x, z - beto.z) < r && ABS(y - beto.y) < 180; }

const char *bateria_ayuda(int i, const Objeto *o)
{
    (void)i;
    return !g_bateria && cerca_de(o->x, o->y, o->z, 230) ? "Cuadrado: tomar la batería" : NULL;
}

int bateria_usar(int i, const Objeto *o)
{
    (void)i;
    if (g_bateria || !cerca_de(o->x, o->y, o->z, 230)) return 0;
    g_bateria = 1;
    beto_accion(B_APARATO);
    sonido_efecto(SFX_OBJETO, 110, 0);
    juego_aviso("Batería. Ahora al vehículo de ronda.", 110);
    return 1;
}

static void auto_estacionar(void)
{
    av.x = parado_x; av.z = parado_z; av.fx = av.x << 4; av.fz = av.z << 4;
    av.y = nivel_piso(av.x, av.z); av.giro = parado_giro; av.vx = av.vz = av.vf = 0;
}

static void carro_colocar(void)
{
    ca.x = carro_x0; ca.z = carro_z0; ca.y = nivel_piso(ca.x, ca.z); ca.giro = carro_giro0;
    ca.wp = 1; ca.vel = 0; ca.golpe_t = ca.boost = ca.burla = ca.tiro = 0;
}

void rondin_iniciar(int i, const Objeto *o)
{
    (void)i;
    parado_x = o->x; parado_z = o->z; parado_giro = o->giro;
    auto_estacionar();
    bateria_puesta = 0; g_golpes = 0; g_fase = F_PIE;
}

void carrito_iniciar(int i, const Objeto *o)
{
    (void)i;
    carro_x0 = o->x; carro_z0 = o->z; carro_giro0 = o->giro;
    carro_colocar();
}

// «Volver al punto de control» en plena persecución: se vuelve a empezar desde el vehículo.
void rondin_reponer(int i, const Objeto *o)
{
    int k;
    (void)i; (void)o;
    if (g_fase == F_PIE || g_fase == F_PERSIGUE) {
        auto_estacionar(); carro_colocar(); g_golpes = 0; fin_t = 0;
        if (g_fase == F_PERSIGUE) tejon_reiniciar();
        g_fase = F_PIE;
    }
    for (k = 0; k < BARRILES; k++) barril[k].vida = 0;
}

const char *rondin_ayuda(int i, const Objeto *o)
{
    (void)i; (void)o;
    if (g_fase != F_PIE || !cerca_de(av.x, av.y, av.z, 420)) return NULL;
    if (bateria_puesta) return "Cuadrado: subir al vehículo";
    return g_bateria ? "Cuadrado: poner la batería" : "Vehículo de ronda: sin batería";
}

int rondin_usar(int i, const Objeto *o)
{
    (void)i; (void)o;
    if (g_fase != F_PIE || !cerca_de(av.x, av.y, av.z, 420)) return 0;
    if (!bateria_puesta) {
        if (!g_bateria) { juego_aviso("Le falta la batería. Estaba en lo alto del taller.", 110); sonido_efecto(SFX_ERROR, 70, 0); return 1; }
        bateria_puesta = 1;
        sonido_efecto(SFX_PALANCA, 110, 0);
        juego_aviso("Batería puesta. Cuadrado otra vez para subir.", 100);
        return 1;
    }
    g_fase = F_PERSIGUE; reap_vistas = g_reapariciones; choque_t = 30;
    tejon.estado = T_AUSENTE;
    sonido_efecto(SFX_ACEPTAR, 110, 0);
    juego_aviso("Equis acelera, Cuadrado frena. ¡Choque el carrito 3 veces!", 180);
    return 1;
}

// ---------------------------------------------------------------- conducción

// Sobre un charco el vehículo patina: la velocidad tarda mucho más en seguir al rumbo.
static int en_charco(int x, int z)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo == OBJ_BORDE && o->p[1] == 3 && distancia(o->x - x, o->z - z) < 220) return 1;
    }
    return 0;
}

static int wp_cercano(int x, int z)
{
    int i, mejor = 0, md = 1 << 30;
    for (i = 0; i < N_VUELTA; i++) {
        int d = distancia(CEL(vuelta[i][0]) - x, CEL(vuelta[i][1]) - z);
        if (d < md) { md = d; mejor = i; }
    }
    return mejor;
}

static void auto_rescatar(void)
{
    int w = wp_cercano(av.x, av.z), s = (w + 1) % N_VUELTA;
    av.x = CEL(vuelta[w][0]); av.z = CEL(vuelta[w][1]); av.fx = av.x << 4; av.fz = av.z << 4;
    av.y = nivel_piso(av.x, av.z);
    av.giro = angulo_de(CEL(vuelta[s][0]) - av.x, CEL(vuelta[s][1]) - av.z);
    av.vx = av.vz = av.vf = 0;
    camara_iniciar(av.x, av.y, av.z, av.giro);
}

static void conducir(void)
{
    int s, c, ox = av.x, oz = av.z, x, z, piso, giro, gas = mando.puesto & PAD_CROSS, freno = mando.puesto & PAD_SQUARE;
    int lado, agarre = en_charco(av.x, av.z) ? 1 : 5;
    if (gas) av.vf = MINIMO(V_MAX, av.vf + (av.vf < 0 ? FRENA : ACELERA));
    else if (freno) av.vf = MAXIMO(V_ATRAS, av.vf - (av.vf > 0 ? FRENA : ACELERA / 2));
    else av.vf -= av.vf / 24 + (av.vf > 0 ? 3 : av.vf < 0 ? -3 : 0);
    if (ABS(av.vf) < 4 && !gas && !freno) av.vf = 0;
    // la dirección responde según la marcha; con la cruceta apenas andando ya dobla
    giro = MINIMO(ABS(av.vf), 30 * 16) * GIRO_MAX / (30 * 16);
    if (av.vf < 0) giro = -giro;
    lado = ABS(mando.ejex) > 24 ? ACOTAR(mando.ejex, -127, 127) : 0;
    av.giro = (av.giro + giro * lado / 127) & 4095;
    // derrape suave: la velocidad alcanza de a poco al rumbo
    s = seno(av.giro); c = coseno(av.giro);
    av.vx += (((s * av.vf) >> 12) - av.vx) * agarre / 16;
    av.vz += (((c * av.vf) >> 12) - av.vz) * agarre / 16;
    av.fx += av.vx; av.fz += av.vz;
    x = av.fx >> 4; z = av.fz >> 4;
    if (fisica_apartar(&x, &z, av.y, RADIO_AUTO, 300, -1)) {
        // contra una pared se resbala: queda la parte del movimiento que sí pudo hacer
        int rx = x - ox, rz = z - oz, d = distancia(rx, rz), queria = distancia(av.vx, av.vz) >> 4;
        av.fx = x << 4; av.fz = z << 4;
        av.vx = rx << 4; av.vz = rz << 4;
        if (d > 6) {
            int dif = diferencia_angulo(av.giro, angulo_de(rx, rz));
            if (av.vf < 0) dif = diferencia_angulo(av.giro, angulo_de(-rx, -rz));
            if (ABS(dif) < 1500) av.giro = (av.giro + ACOTAR(dif, -70, 70)) & 4095;
        }
        if (queria - d > 30) {
            av.vf = av.vf * 5 / 8;
            if (!choque_t) {
                sonido_efecto(SFX_CHOQUE, 80, 0);
                juego_nube(x + (s * 200 >> 12), av.y + 60, z + (c * 200 >> 12), 5, 8, MOTA_POLVO);
                choque_t = 20;
            }
        }
    }
    av.x = x; av.z = z;
    piso = suelo_en(x, z, av.y + 40, 60, NULL);
    av.y = piso >= av.y - 40 ? piso : av.y - 40;
    if (choque_t) choque_t--;
    // trabado de verdad (contra una esquina de frente): se lo endereza y, si hace falta, vuelve al camino
    if ((gas || freno) && ABS(x - ox) + ABS(z - oz) < 6) trabado++; else trabado = 0;
    if (trabado > 20) {
        int w = (wp_cercano(x, z) + 1) % N_VUELTA;
        int dif = diferencia_angulo(av.giro, angulo_de(CEL(vuelta[w][0]) - x, CEL(vuelta[w][1]) - z));
        av.giro = (av.giro + ACOTAR(dif, -60, 60)) & 4095;
    }
    if (trabado > 75) { auto_rescatar(); trabado = 0; g_trabado++; }
    if ((nivel_material(x, z) == MAT_AGUA || nivel_material(x, z) == MAT_FOSO) && av.y <= nivel_piso(x, z)) {
        sonido_efecto(SFX_AGUA, 110, 0);
        juego_aviso("¡Al agua! De vuelta al camino.", 60);
        auto_rescatar();
    }
    if (ABS(diferencia_angulo(av.giro, angulo_de(av.vx, av.vz))) > 260 && ABS(av.vf) > 40 * 16 && !(g_tiempo_nivel & 3))
        juego_nube(x - (s * 180 >> 12), av.y, z - (c * 180 >> 12), 2, 5, MOTA_POLVO);
}

// ---------------------------------------------------------------- el carrito del mapache

static void carro_paso(void)
{
    int tx = CEL(vuelta[ca.wp][0]), tz = CEL(vuelta[ca.wp][1]), quiere, a;
    int quien_x = g_fase == F_PERSIGUE ? av.x : beto.x, quien_z = g_fase == F_PERSIGUE ? av.z : beto.z;
    int d = distancia(ca.x - quien_x, ca.z - quien_z);
    if (g_fase == F_PIE) quiere = d < 1100 ? 70 : 0;
    else quiere = d > 5200 ? 0 : d > 2600 ? 34 : 62;          // si lo pierden de vista, espera
    if (ca.boost) { ca.boost--; quiere = 100; }
    if (ca.golpe_t) ca.golpe_t--;
    ca.vel += ACOTAR(quiere - ca.vel, -6, 4);
    if (distancia(tx - ca.x, tz - ca.z) < 220) ca.wp = (ca.wp + 1) % N_VUELTA;
    if (ca.vel > 0) {
        a = angulo_de(tx - ca.x, tz - ca.z);
        ca.giro = (ca.giro + ACOTAR(diferencia_angulo(ca.giro, a), -110, 110)) & 4095;
        ca.x += seno(ca.giro) * ca.vel >> 12;
        ca.z += coseno(ca.giro) * ca.vel >> 12;
        ca.y = suelo_en(ca.x, ca.z, ca.y + 64, 40, NULL);
    } else if (g_fase == F_PERSIGUE) {          // quieto, se burla
        ca.giro = (ca.giro + ACOTAR(diferencia_angulo(ca.giro, angulo_de(quien_x - ca.x, quien_z - ca.z)), -60, 60)) & 4095;
        if (++ca.burla > 75) {
            ca.burla = 0;
            juego_efecto_en(SFX_RISA_BANDA, quien_x, quien_z, 90);
            juego_aviso("Mapache: ¡Ñiñiñi! ¿Se le pinchó una rueda?", 60);
        }
    }
    if (g_fase != F_PERSIGUE) return;
    // tira barriles hacia atrás
    if (ca.vel > 30 && d < 3400 && ++ca.tiro > 95) {
        ca.tiro = 0;
        barril[sig_barril].x = (int16_t)(ca.x - (seno(ca.giro) * 260 >> 12) + (int)(azar() % 241) - 120);
        barril[sig_barril].z = (int16_t)(ca.z - (coseno(ca.giro) * 260 >> 12) + (int)(azar() % 241) - 120);
        barril[sig_barril].y = (int16_t)nivel_piso(barril[sig_barril].x, barril[sig_barril].z);
        barril[sig_barril].vida = 420;
        sig_barril = (sig_barril + 1) % BARRILES;
        juego_efecto_en(SFX_SILBIDO_VUELO, ca.x, ca.z, 80);
    }
    if (d < 430 && !ca.golpe_t && ABS(av.vf) > 12 * 16) {
        g_golpes++;
        ca.golpe_t = 75; ca.boost = 36; ca.vel = 100;
        av.vf = av.vf / 2;
        sonido_efecto(SFX_CHOQUE, 127, 0);
        sonido_efecto(SFX_CHILLIDO, 110, 0);
        juego_nube(ca.x, ca.y + 200, ca.z, 10, 12, MOTA_CHISPA);
        if (g_golpes >= GOLPES) { fin_t = 1; juego_aviso("¡Golpe 3! El carrito perdió el control.", 90); }
        else juego_aviso(g_golpes == 1 ? "¡Golpe 1 de 3!" : "¡Golpe 2 de 3!", 70);
    }
}

static void barriles_paso(void)
{
    int k;
    for (k = 0; k < BARRILES; k++) {
        if (!barril[k].vida) continue;
        barril[k].vida--;
        if (g_fase == F_PERSIGUE && distancia(barril[k].x - av.x, barril[k].z - av.z) < 260 && ABS(barril[k].y - av.y) < 150) {
            barril[k].vida = 0;
            av.vf = av.vf / 4; av.vx /= 3; av.vz /= 3;
            av.giro = (av.giro + ((k & 1) ? 280 : -280)) & 4095;
            sonido_efecto(SFX_CHOQUE, 110, 0);
            juego_nube(av.x, av.y + 100, av.z, 8, 10, MOTA_POLVO);
        }
    }
}

// El carrito termina contra el puente roto: cambia la escena.
static void estrellar(void)
{
    Mapache *m = &mapaches[0];
    int x = CEL(CHOQUE_X), z = CEL(CHOQUE_Z), k;
    g_fase = F_VUELTA;
    ca.x = x + 300; ca.z = z + 40; ca.y = nivel_piso(ca.x, ca.z); ca.giro = 700; ca.vel = 0;
    av.x = x; av.z = z + 640; av.fx = av.x << 4; av.fz = av.z << 4; av.y = nivel_piso(av.x, av.z); av.giro = 2048; av.vf = av.vx = av.vz = 0;
    for (k = 0; k < BARRILES; k++) barril[k].vida = 0;
    derrumbar();
    m->casa_x = x - 40; m->casa_z = z - 100; m->casa_giro = 3072;
    mapache_soltar_en_casa(m);
    m->estado = M_ATURDIDO; m->t = 0;
    beto_colocar(x - 120, nivel_piso(x - 120, z + 260), z + 260, 2048);
    camara_iniciar(beto.x, beto.y, beto.z, 2048);
    tejon_reiniciar();
    sonido_efecto(SFX_PORTON, 120, 0);
    juego_aviso("El carrito se estrelló. Guarde al mapache: el camino corto tiene el puente roto.", 240);
}

// ---------------------------------------------------------------- patines

void patines_usar(void)
{
    if (patin_t) { if (patin_t > 8 && beto.en_suelo) { patin_t = 0; patin_espera = 30; juego_aviso("Cohetes apagados.", 35); } return; }
    if (patin_espera) { juego_aviso("Los cohetes todavía están calientes.", 50); return; }
    if (!beto.en_suelo) return;
    patin_t = 1; patin_dir = beto.giro; patin_px = beto.x; patin_pz = beto.z; patin_py = beto.y; patin_suelo = 1; patin_sube = 0;
    sonido_efecto(SFX_COHETE, 127, 0);
    juego_nube(beto.x, beto.y, beto.z, 10, 12, MOTA_CHISPA);
}

static void patinar(int cam_giro)
{
    int ex = mando.ejex, ey = -mando.ejey, v;
    if (!patin_t) return;
    if (beto.estado == B_HUNDE || beto.estado == B_SENTADO || beto.estado == B_CUELGA || beto.estado == B_TREPA
        || beto.estado == B_ATRAPADO || beto.estado == B_CELEBRA || tejon.estado == T_ATRAPA) { patin_t = 0; patin_espera = 30; return; }
    if (++patin_t > PATIN_DUR) { patin_t = 0; patin_espera = 45; juego_aviso("Se apagaron los cohetes.", 45); return; }
    if (ex * ex + ey * ey > 600)                                  // giro limitado
        patin_dir = (patin_dir + ACOTAR(diferencia_angulo(patin_dir, cam_giro + angulo_de(ex, ey)), -44, 44)) & 4095;
    // choque: casi no avanzó
    if (patin_t > 5 && beto.en_suelo && distancia(beto.x - patin_px, beto.z - patin_pz) < 36) {
        patin_t = 0; patin_espera = 45;
        sonido_efecto(SFX_GOLPE, 120, 0);
        juego_nube(beto.x, beto.y + 200, beto.z, 8, 10, MOTA_CHISPA);
        juego_ruido(beto.x, beto.y, beto.z, 4096);
        beto_accion(B_SENTADO);
        return;
    }
    // una rampa los lanza
    if (beto.en_suelo && beto.y > patin_py) patin_sube = 6; else if (patin_sube) patin_sube--;
    if (!beto.en_suelo && patin_suelo && patin_sube && beto.vy <= 0) { beto.vy = 720; beto.saltando = 0; beto.margen = 0; }
    patin_suelo = beto.en_suelo; patin_px = beto.x; patin_pz = beto.z; patin_py = beto.y;
    v = PATIN_VEL * MINIMO(patin_t + 2, 8) / 8;
    beto.forzado = 1;
    beto.giro = patin_dir;
    beto.vx = seno(patin_dir) * v >> 12; beto.vz = coseno(patin_dir) * v >> 12;
    if (!(patin_t % 15)) juego_ruido(beto.x, beto.y, beto.z, 4096);         // 16 m
    if (!(patin_t & 3))
        juego_nube(beto.x - (seno(patin_dir) * 110 >> 12), beto.y, beto.z - (coseno(patin_dir) * 110 >> 12), 2, 4, MOTA_CHISPA);
}

void patines_dibujar(void)
{
    if (aparatos_tiene(AP_PATINES) && g_niv->num == 11 && (patin_t || g_aparato == AP_PATINES) && !beto.sin_dibujo)
        modelo_dibujar(MODELO_PATIN, beto.x, beto.y, beto.z, beto.giro_visto, 0, 256);
}

void patines_icono(int x, int y)
{
    video_rect(x + 7, y + 12, 18, 9, 246, 188, 46, CAPA_ADORNO);
    video_rect(x + 8, y + 22, 5, 5, 60, 60, 80, CAPA_ADORNO);
    video_rect(x + 19, y + 22, 5, 5, 60, 60, 80, CAPA_ADORNO);
    video_tri(x + 7, y + 13, x + 7, y + 20, x + 1, y + 16, 255, 130, 40, CAPA_ADORNO);
    if (patin_t) video_rect(x + 4, y + 2, (PATIN_DUR - patin_t) * 26 / PATIN_DUR, 4, 255, 150, 50, CAPA_ADORNO);
}

// ---------------------------------------------------------------- el nivel

static int ronda_gancho(int cam_giro)
{
    if (g_fase == F_PERSIGUE) {
        if (!fin_t) conducir();
        else av.vf = av.vf * 7 / 8;
        beto.x = av.x; beto.z = av.z; beto.y = av.y; beto.fx = beto.x << 4; beto.fy = beto.y << 4; beto.fz = beto.z << 4;
        beto.vx = beto.vy = beto.vz = 0;
        beto.giro = beto.giro_visto = av.giro;
        beto.en_suelo = 0; beto.estado = B_APARATO; beto.t = 0;
        beto.suelo_y = beto.sombra_y = beto.cima = av.y;
        beto.sin_dibujo = 1;
        camara_vehiculo = 1;
        return 0;
    }
    patinar(cam_giro);
    return -1;
}

void ronda_iniciar_nivel(void)
{
    int k;
    beto_gancho = ronda_gancho;
    nivel_alcance = 2304;
    g_cosas_lejos = 1920; g_cosas_contorno = 640;
    figura_iniciar(&conductor, MODELO_BETO);
    figura_anim(&conductor, ANIM_SENTADO);
    for (k = 0; k < BARRILES; k++) barril[k].vida = 0;
    patin_t = patin_espera = 0; fin_t = 0; trabado = 0; g_trabado = 0; g_mochila = 0; sig_barril = 0; reap_vistas = 0;
}

void ronda_paso(void)
{
    Mapache *m = &mapaches[0];
    if (patin_espera) patin_espera--;
    figura_paso(&conductor, 128);
    if (g_fase != F_VUELTA) carro_paso();
    barriles_paso();
    if (g_fase == F_PERSIGUE) tejon.estado = T_AUSENTE;
    if (fin_t) {
        fin_t++;
        ca.giro = (ca.giro + 260) & 4095;
        if (!(fin_t & 3)) juego_nube(ca.x, ca.y + 100, ca.z, 4, 8, MOTA_POLVO);
        if (fin_t > 45) { fin_t = 0; estrellar(); }
    }
    if (n_mapaches) {
        if (g_fase != F_VUELTA) {                     // va al volante del carrito
            m->estado = M_CAJON;
            m->x = ca.x + (seno(ca.giro) * 20 >> 12); m->z = ca.z + (coseno(ca.giro) * 20 >> 12);
            m->y = ca.y + 170; m->giro = ca.giro;
        } else {
            if (m->estado == M_BRAZOS) {              // a la mochila: quedan las manos libres para los patines
                g_mochila = 1; beto.cargando = 0;
                juego_aviso("A la mochila. Los patines están en el casillero.", 120);
            }
            if (g_mochila && m->estado != M_ENTREGADO) {
                m->estado = M_CAJON;
                m->x = beto.x - (seno(beto.giro_visto) * 80 >> 12); m->z = beto.z - (coseno(beto.giro_visto) * 80 >> 12);
                m->y = beto.y + 190; m->giro = (beto.giro_visto + 2048) & 4095;
                if (mecanismos_en_patrulla(beto.x, beto.y, beto.z) && beto.en_suelo) {
                    m->x = beto.x; m->z = beto.z; m->y = beto.y; m->estado = M_QUIETO; m->t = 0;
                    patin_t = 0;
                } else if (mecanismos_en_patrulla(m->x, m->y, m->z)) m->y = beto.y + 400;
            } else if (!g_mochila && m->estado != M_ENTREGADO && m->estado != M_VUELA) {
                m->estado = M_ATURDIDO; m->t = 0;     // sigue mareado junto al carrito
            }
        }
    }
    sonido_bucle(BUCLE_SIRENA, SFX_MOTOR, g_fase == F_PERSIGUE ? 40 + ABS(av.vf) / 32 : 0, 0, 70 + ABS(av.vf) * 100 / V_MAX);
    g_auto_x = av.x; g_auto_z = av.z; g_auto_giro = av.giro; g_auto_vel = av.vf / 16; g_carro_x = ca.x; g_carro_z = ca.z;
    g_patin = patin_t;
    g_wp_x = CEL(vuelta[ca.wp][0]); g_wp_z = CEL(vuelta[ca.wp][1]);
    if (g_resuelto) {               // remate: el carrito vuelve solo y Don Tejón sale corriendo detrás
        int t = g_t_resuelto, px = beto.x, pz = beto.z;
        ca.x = px - 1500 + t * 24; ca.z = pz + 700; ca.y = nivel_piso(ca.x, ca.z); ca.giro = 1024;
        tejon.x = ca.x - 600; tejon.z = ca.z; tejon.y = nivel_piso(tejon.x, tejon.z); tejon.giro = 1024; tejon.estado = T_VIGILA;
        figura_anim(&tejon.fig, ANIM_CAMINAR);
        figura_paso(&tejon.fig, 448);
        if (t == 30) { juego_efecto_en(SFX_RISA_BANDA, px, pz, 100); juego_aviso("Don Tejón: ¡Ese carrito es MÍO!", 110); }
    }
}

void ronda_dibujar(void)
{
    int k;
    sombra_dibujar(av.x, av.y, av.z, 230);
    modelo_dibujar(MODELO_RONDIN, av.x, av.y, av.z, av.giro, 0, 336);
    if (g_fase == F_PERSIGUE) figura_dibujar(&conductor, av.x, av.y + ASIENTO, av.z, av.giro);
    sombra_dibujar(ca.x, ca.y, ca.z, 200);
    modelo_dibujar(MODELO_CARRITO, ca.x, ca.y, ca.z, ca.giro, 0, 256);
    for (k = 0; k < BARRILES; k++)
        if (barril[k].vida) {
            sombra_dibujar(barril[k].x, barril[k].y, barril[k].z, 90);
            modelo_dibujar(MODELO_BARRIL, barril[k].x, barril[k].y, barril[k].z, k * 700, 0, 256);
        }
    if (g_fase == F_VUELTA)
        for (k = 0; k < 8; k++)
            modelo_dibujar(MODELO_ROCA, CEL(52) + (k & 3) * 512, 768, CEL(derrumbes[k >> 2]), k * 800, 0, 300);
    if (g_bateria && !bateria_puesta && g_fase == F_PIE)
        modelo_dibujar(MODELO_BATERIA, beto.x - (seno(beto.giro_visto) * 90 >> 12), beto.y + 150,
                       beto.z - (coseno(beto.giro_visto) * 90 >> 12), beto.giro_visto, 0, 160);
    if (g_fase == F_PERSIGUE && g_pantalla == P_JUEGO) {
        char t[24];
        fraccion_texto(t, "Golpes ", g_golpes, GOLPES);
        texto(52, 12, t, C_AMBAR, T_NORMAL);
        video_rect_semi(48, 9, texto_ancho(t, T_NORMAL) + 8, 14, 10, 14, 30, CAPA_PANEL, 0);
        {   // hacia dónde está el carrito
            int a = angulo_de(ca.x - av.x, ca.z - av.z) - camara.giro, cx = 160, cy = 30;
            int s = seno(a), c = coseno(a);
            video_tri(cx + (s * 12 >> 12), cy - (c * 12 >> 12), cx + (seno(a + 1500) * 8 >> 12), cy - (coseno(a + 1500) * 8 >> 12),
                      cx + (seno(a - 1500) * 8 >> 12), cy - (coseno(a - 1500) * 8 >> 12), 255, 200, 60, CAPA_TEXTO);
        }
        juego_ayuda("Equis: acelerar     Cuadrado: frenar");
    }
}
