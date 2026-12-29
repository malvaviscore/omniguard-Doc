#include <psxpad.h>
#include "camara.h"
#include "mando.h"
#include "beto.h"

int camara_vehiculo;
#define DIST (camara_vehiculo ? 1700 : 1229)    // 4,8 m
#define ALTURA (camara_vehiculo ? 700 : 850)    // 3,3 m
#define BAJA_MIRA 175           // el eje pasa por encima de Beto: queda abajo y el horizonte entra en cuadro
#define BLANCO_ALTO 220         // punto de Beto al que se mira
#define ALTURA_BAJA 330
#define MARGEN 56
#define CERCA 420               // con menos sitio por detrás acabaría mirando a plomo
#define HOLGADO 700             // sitio que se busca al ladear
#define LADEO 36                // por paso: unos 95 grados por segundo

Camara camara;
int g_cam_x, g_cam_y, g_cam_z, g_cam_giro, g_cam_dentro, g_cam_tapado, g_cam_tapado_max, g_cam_dist;

static int giro, vel_giro, dist, extra, base_y, manual, levanta, volado;
static int bx, by, bz;          // punto que se sigue (suavizado)
int g_cam_ladeado;                    // lo que giró sola desde que se mantiene la misma palanca
static int lado;                // hacia dónde se está ladeando para salir de una pared (0: no)

// Avanza desde el blanco hasta la cámara deseada y devuelve el tramo libre, 0..256.
static int tramo_libre(int tx, int ty, int tz, int cx, int cy, int cz)
{
    int i, n = 15;
    for (i = 1; i <= n; i++) {
        int x = tx + (cx - tx) * i / n, y = ty + (cy - ty) * i / n, z = tz + (cz - tz) * i / n;
        // un muro alto corta aunque la línea pase por encima: si no, su tapa llena media pantalla
        int h = nivel_piso(x, z);
        // el terreno se mira en un punto; las cajas, con margen (la comprobación final de la cámara es completa)
        if (h > y - MARGEN || h > ty + 420 || ((g_niv->n_cajas || n_moviles || n_puertas) && fisica_en_caja(x, y, z, MARGEN)))
            return (i - 1) * 256 / n;
    }
    return 256;
}

static void deseada(int d, int alto, int *x, int *y, int *z)
{
    *x = bx - (seno(giro) * d >> 12);
    *z = bz - (coseno(giro) * d >> 12);
    *y = by + alto;
}

// Parte libre (0..256) hasta el sitio de cámara a esa distancia y altura. El sitio tiene que estar fuera de todo:
// la vista puede pasar por encima del muro del borde y terminar fuera del mapa, que es macizo.
static int libre_hasta(int ty, int lejos, int alto)
{
    int cx, cy, cz, libre;
    deseada(lejos, alto, &cx, &cy, &cz);
    libre = tramo_libre(bx, ty, bz, cx, cy, cz);
    if (libre == 256) while (libre > 24) {
        deseada(lejos * libre >> 8, BLANCO_ALTO + ((alto - BLANCO_ALTO) * libre >> 8), &cx, &cy, &cz);
        if (!fisica_solido(cx, cy, cz, 24)) break;
        libre -= 32;
    }
    return libre;
}

// Cuánto sitio libre quedaría por detrás de Beto mirando con el rumbo g.
static int libre_detras(int g)
{
    int i, d, mejor = 0, antes = giro;
    giro = g & 4095;
    for (i = 0; i < 2; i++) {
        d = DIST * libre_hasta(by + BLANCO_ALTO, DIST, ALTURA + i * 380) >> 8;
        mejor = MAXIMO(mejor, d);
    }
    giro = antes;
    return mejor;
}

// Rumbo con el que se lee el mando: si la cámara se ladeó sola, la palanca que ya estaba puesta sigue apuntando al
// mismo sitio del mundo hasta que se suelta, se mueve o se gira la cámara a mano.
int camara_mando(void)
{
    static int antes;
    int a, m = ABS(mando.ejex) + ABS(mando.ejey);
    if (m < 24 || manual) { g_cam_ladeado = 0; antes = -1; return giro; }
    a = angulo_de(mando.ejex, -mando.ejey);
    if (antes < 0 || ABS(diferencia_angulo(antes, a)) > 200) { g_cam_ladeado = 0; antes = a; }
    return (giro - g_cam_ladeado) & 4095;
}

// De espaldas a un muro alto, en vez de subir a plomo se gira de a poco hacia el lado libre más cercano.
// Mientras cuelga o trepa no se toca; empujando va más lento (beto.c conserva la orden del empuje).
static void ladear(void)
{
    int o, k;
    int paso = beto.estado == B_EMPUJA ? LADEO * 2 / 3 : LADEO;
    if (manual || beto.estado == B_CUELGA || beto.estado == B_TREPA) { lado = 0; return; }
    if (!lado && g_cam_dist >= CERCA) return;
    if (libre_detras(giro) >= (lado ? HOLGADO : CERCA)) { lado = 0; return; }
    for (o = 256; o <= 2048; o += 256)
        for (k = 0; k < 2; k++) {
            int s = (k ? -1 : 1) * (lado ? lado : 1);
            if (libre_detras(giro + s * o) >= HOLGADO) {
                lado = s;
                giro = (giro + s * paso) & 4095;
                g_cam_ladeado += s * paso;
                return;
            }
        }
    lado = 0;                                           // encerrada de verdad
}

static void colocar(int saltar)
{
    int cx, cy, cz, libre, mejor_d = 0, mejor_a = ALTURA, i, d, techo, ty = by + BLANCO_ALTO;
    // si hay pared detrás, se acerca y sube: se prueban alturas cada vez mayores
    // la última opción es baja, para pasar por debajo de puentes y plataformas
    for (i = 0; i < 5; i++) {
        int alto = i < 4 ? ALTURA + levanta + i * 190 : ALTURA_BAJA, lejos = DIST - (i < 4 ? i * 90 : 90);
        libre = libre_hasta(ty, lejos, alto);
        d = lejos * libre >> 8;
        if (d > mejor_d + 60 || i == 0) {
            int a = BLANCO_ALTO + ((alto - BLANCO_ALTO) * libre >> 8);
            // si desde la misma altura se ve bien, mejor acercarse sin bajar: se mira más de arriba
            if (libre < 256) {
                // bajar solo en parte al acercarse mantiene el horizonte en cuadro
                int a2 = BLANCO_ALTO + ((alto - BLANCO_ALTO) * MAXIMO(libre, 170) >> 8);
                deseada(d, a2, &cx, &cy, &cz);
                if (tramo_libre(bx, ty, bz, cx, cy, cz) == 256) a = a2;
                else {
                    deseada(d, alto, &cx, &cy, &cz);
                    if (tramo_libre(bx, ty, bz, cx, cy, cz) == 256) a = alto;
                }
            }
            mejor_d = d; mejor_a = a;
        }
        if (libre == 256) { mejor_d = lejos; mejor_a = alto; break; }
    }
    // muy encerrada: casi en vertical sobre Beto; bajo un puente no, que quedaría encima del piso de arriba
    techo = fisica_techo(bx, bz, MARGEN * 3, by) < by + 700;
    if (mejor_d < 330) {
        mejor_d = MAXIMO(mejor_d, 40);
        mejor_a = techo ? MINIMO(mejor_a, ALTURA_BAJA) : MAXIMO(mejor_a, ALTO_CUERPO + 520 - mejor_d);
    }
    if (saltar) { dist = mejor_d; extra = mejor_a; }
    else {
        if (mejor_d < dist) dist += (mejor_d - dist - 1) / 2;       // se acerca enseguida
        else dist += (mejor_d - dist) / 8;                          // y se aleja despacio
        extra += (mejor_a - extra) / 5;
    }
    deseada(dist, extra, &cx, &cy, &cz);
    // el suavizado no puede dejarla dentro de nada
    // si al moverse queda dentro de algo (cruzando un puente, por ejemplo), salta al sitio elegido, que está libre
    if (!saltar && fisica_solido(cx, cy, cz, 24)) {
        dist = mejor_d; extra = mejor_a;
        deseada(dist, extra, &cx, &cy, &cz);
    }
    for (i = 0; i < 10 && fisica_solido(cx, cy, cz, 24); i++) {
        dist = dist * 3 / 4;
        extra += techo ? -50 : 60;
        deseada(dist, extra, &cx, &cy, &cz);
    }
    for (i = 0; i < 40 && fisica_solido(cx, cy, cz, 24); i++) cy += 48;
    camara.x = cx; camara.y = -cy; camara.z = cz;
    camara.giro = giro;
    d = MAXIMO(distancia(bx - cx, bz - cz), 1);
    camara.cabeceo = angulo_de(cy - ty, d) & 4095;
    if (camara.cabeceo > 2048) camara.cabeceo -= 4096;
    camara.cabeceo -= BAJA_MIRA * MINIMO(d, 800) / 800;
    camara.cabeceo = ACOTAR(camara.cabeceo, -120, 900);
    g_cam_x = cx; g_cam_y = cy; g_cam_z = cz; g_cam_giro = giro; g_cam_dist = dist;
}

// Si nada de lo anterior la destapa, gira hacia el primer lado desde el que Beto se ve.
static void buscar_hueco(int x, int y, int z)
{
    static const int16_t lados[7] = { 400, -400, 850, -850, 1400, -1400, 2048 };
    int i, k, cx, cy, cz, antes = giro;
    for (k = 0; k < 7; k++)
        for (i = 0; i < 4; i++) {
            giro = (antes + lados[k]) & 4095;
            deseada(i < 2 ? DIST * 2 / 3 : DIST / 3, (i & 1) ? ALTURA : ALTURA_BAJA, &cx, &cy, &cz);
            if (tramo_libre(x, y + 200, z, cx, cy, cz) == 256) {
                giro = (antes + ACOTAR(lados[k], -72, 72)) & 4095;
                return;
            }
        }
    giro = antes;
}

void camara_iniciar(int x, int y, int z, int g)
{
    giro = g; vel_giro = 0; manual = 0; levanta = 0; camara_vehiculo = 0; volado = 0; lado = 0; g_cam_ladeado = 0;
    bx = x; by = base_y = y; bz = z;
    colocar(1);
    g_cam_tapado = g_cam_tapado_max = 0;
}

void camara_paso(int x, int y, int z, int suelo_y, int mira, int andando, int quieto)
{
    int quiere = 0, d, altura;
    // girar con L2 y R2
    if (mando.puesto & PAD_L2) quiere -= 92;
    if (mando.puesto & PAD_R2) quiere += 92;
    if (quiere) { vel_giro += ACOTAR(quiere - vel_giro, -18, 18); manual = 60; }
    else { vel_giro += ACOTAR(-vel_giro, -24, 24); if (manual) manual--; }
    giro = (giro + vel_giro) & 4095;
    if (camara_vehiculo && !manual) giro = (giro + diferencia_angulo(giro, mira) / 7) & 4095;
    // acomodarse detrás sin pelear: solo corrige la parte lateral del avance
    if (andando && !manual) {
        d = diferencia_angulo(giro, mira);
        if (ABS(d) < 1500) {
            int g = (giro + (seno(d) * 17 >> 12)) & 4095;
            // acomodarse detrás no puede meterla contra una pared
            if (lado) g = giro;
            else if (g != giro && g_cam_dist < HOLGADO && libre_detras(g) < MINIMO(libre_detras(giro), CERCA)) g = giro;
            giro = g;
        }
    }
    // el punto seguido: en horizontal va pegado a Beto; en vertical sigue el último suelo pisado
    bx += (x - bx) / 2 + ((x - bx) > 0 ? 1 : (x - bx) < 0 ? -1 : 0);
    bz += (z - bz) / 2 + ((z - bz) > 0 ? 1 : (z - bz) < 0 ? -1 : 0);
    altura = suelo_y;
    if (y < suelo_y - 64) altura = y;                   // cae más abajo: se lo sigue
    else if (y > suelo_y + 420) altura = y - 420;
    // subida de golpe (resorte, chorro): la cámara no puede quedar muy abajo ni, al aterrizar, bajo el piso
    if (y - suelo_y > 660) volado = 1;          // más alto de lo que llega un salto o una trepada
    if (volado && y - base_y > 80) base_y = y - 80;
    if (volado && y <= suelo_y + 8) { if (base_y < y - 100) base_y = y - 100; volado = 0; }
    base_y += (altura - base_y) / 5;
    by = base_y;
    // quieto junto a un borde alto: se levanta un poco para mostrar lo de abajo
    d = 0;
    if (quieto) {
        int fx = x + (seno(mira) * 200 >> 12), fz = z + (coseno(mira) * 200 >> 12);
        if (nivel_piso(fx, fz) < y - 200) d = 260;
    }
    levanta += (d - levanta) / 10;
    ladear();
    colocar(0);
    g_cam_dentro += fisica_solido(g_cam_x, g_cam_y, g_cam_z, 0);
    {   // ¿Beto tapado? se prueban el pecho y la cabeza
        int libre1 = tramo_libre(x, y + 200, z, g_cam_x, g_cam_y, g_cam_z);
        int libre2 = libre1 == 256 ? 256 : tramo_libre(x, y + 370, z, g_cam_x, g_cam_y, g_cam_z);
        if (libre1 < 236 && libre2 < 236) g_cam_tapado++;
        else g_cam_tapado = 0;
        if (g_cam_tapado > g_cam_tapado_max) g_cam_tapado_max = g_cam_tapado;
        if (g_cam_tapado > 8 && !quiere) buscar_hueco(x, y, z);
    }
}
