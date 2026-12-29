#include <psxpad.h>
#include "beto.h"
#include "mando.h"

// Una sola tabla con todo lo que se puede ajustar. Velocidades en dieciseisavos de unidad por paso (30 pasos/s).
static const struct {
    int sigilo, camina, corre, empuja;
    int frenar_pasos, arrancar_pasos;
    int impulso, impulso_cargado, corte, gravedad, gravedad_caida, caida_max;
    int margen, recuerdo;
    int colgar_min, colgar_max;     // altura del borde sobre el suelo
    int manos;                      // del borde a los pies al colgarse
} T = {
    .sigilo = 150,          // 1,1 m/s
    .camina = 382,          // 2,8 m/s
    .corre = 628,           // 4,6 m/s
    .empuja = 12 * 16,      // 1,4 m/s
    .frenar_pasos = 4, .arrancar_pasos = 5,
    .impulso = 948, .impulso_cargado = 660, .corte = 320, .gravedad = 80, .gravedad_caida = 96, .caida_max = 1200,
    .margen = 4, .recuerdo = 4,
    .colgar_min = 320, .colgar_max = 576, .manos = 336,
};

Beto beto;
int g_beto_x, g_beto_y, g_beto_z, g_beto_estado, g_beto_giro, g_beto_en_suelo, g_beto_cargando, g_beto_salto_max;

// El personaje que se maneja: Beto, salvo que un nivel ponga otro.
static int cuerpo_modelo = MODELO_BETO, cuerpo_radio = RADIO_CUERPO, cuerpo_alto = ALTO_CUERPO;

void beto_personaje(int modelo, int radio, int alto)
{
    cuerpo_modelo = modelo; cuerpo_radio = radio; cuerpo_alto = alto;
}
static int y_despegue;
int (*beto_gancho)(int cam_giro);

static void publicar(void)
{
    g_beto_x = beto.x; g_beto_y = beto.y; g_beto_z = beto.z;
    g_beto_estado = beto.estado; g_beto_giro = beto.giro; g_beto_en_suelo = beto.en_suelo;
    g_beto_cargando = beto.cargando;
}

static void estado(int e)
{
    if (beto.estado != e) { beto.estado = e; beto.t = 0; }
}

void beto_colocar(int x, int y, int z, int giro)
{
    Apoyo a;
    beto.x = x; beto.y = y; beto.z = z;
    beto.fx = x << 4; beto.fy = y << 4; beto.fz = z << 4;
    beto.vx = beto.vy = beto.vz = 0;
    beto.giro = beto.giro_visto = giro;
    beto.estado = B_QUIETO; beto.t = 0;
    beto.en_suelo = 1; beto.margen = beto.pedido = beto.saltando = 0;
    beto.cajon = -1; beto.apoyo_movil = -1;
    beto.forzado = beto.sin_dibujo = 0;
    suelo_en(x, z, y, APOYO_BORDE, &a);
    beto.suelo_y = beto.sombra_y = beto.cima = a.y;
    beto.material = a.material;
    figura_iniciar(&beto.fig, cuerpo_modelo);
    publicar();
}

void beto_iniciar(int x, int z, int giro)
{
    beto.cargando = 0;
    g_beto_salto_max = 0;
    beto_colocar(x, nivel_piso(x, z), z, giro);
}

void beto_accion(int e)
{
    estado(e);
    beto.t = 0;
    beto.vx = beto.vz = 0;
    if (e == B_LANZA) figura_reiniciar_anim(&beto.fig, ANIM_LANZAR);
    else if (e == B_APARATO) figura_reiniciar_anim(&beto.fig, ANIM_USAR);
    else if (e == B_ATRAPADO) figura_reiniciar_anim(&beto.fig, ANIM_ATRAPADO);
    else if (e == B_CELEBRA) figura_reiniciar_anim(&beto.fig, ANIM_CELEBRAR);
    else if (e == B_SENTADO) figura_reiniciar_anim(&beto.fig, ANIM_SENTADO);
    publicar();
}

// Dirección pedida respecto del mundo; devuelve la intensidad 0..127.
static int pedida(int cam_giro, int *dx, int *dz)
{
    int ex = mando.ejex, ey = -mando.ejey, m = raiz((uint32_t)(ex * ex + ey * ey)), a;
    if (m < 24) { *dx = *dz = 0; return 0; }
    a = cam_giro + angulo_de(ex, ey);
    *dx = seno(a); *dz = coseno(a);
    return MINIMO(m, 127);
}

static void acercar_velocidad(int tx, int tz, int tope)
{
    int hay = tx || tz;
    int paso = MAXIMO(tope, T.camina) / (hay ? T.arrancar_pasos : T.frenar_pasos);
    int dx = tx - beto.vx, dz = tz - beto.vz, d = distancia(dx, dz);
    if (d <= paso || !d) { beto.vx = tx; beto.vz = tz; }
    else { beto.vx += dx * paso / d; beto.vz += dz * paso / d; }
}

static void mover_horizontal(void)
{
    int x, z;
    beto.fx += beto.vx;
    beto.fz += beto.vz;
    x = beto.fx >> 4;
    z = beto.fz >> 4;
    if (fisica_apartar(&x, &z, beto.y, cuerpo_radio, cuerpo_alto, -1)) {
        beto.fx = x << 4;
        beto.fz = z << 4;
    }
    beto.x = x;
    beto.z = z;
}

static void girar_hacia(int a)
{
    beto.giro = a & 4095;
}

// ¿Hay delante un borde del que colgarse?
static int buscar_borde(int dx, int dz)
{
    int ax, az, i, top, mat, abajo, px, pz, borde;
    Apoyo a;
    if (ABS(dx) >= ABS(dz)) { ax = dx > 0 ? 1 : -1; az = 0; }
    else { ax = 0; az = dz > 0 ? 1 : -1; }
    px = beto.x + ax * (cuerpo_radio + 26);
    pz = beto.z + az * (cuerpo_radio + 26);
    top = fisica_borde(px, pz, beto.y, &mat);
    if (mat == MAT_MURO || mat == MAT_REJA || top >= ALTURA_FUERA) return 0;
    abajo = suelo_en(beto.x, beto.z, beto.y, 0, &a);
    if (top - abajo < T.colgar_min || top - abajo > T.colgar_max) return 0;
    if (top - beto.y < 80 || top - beto.y > T.manos - 16) return 0;
    // el filo: el primer punto, desde Beto hacia delante, que ya está a la altura del borde
    borde = 0;
    for (i = 0; i <= cuerpo_radio + 30; i += 4)
        if (fisica_borde(beto.x + ax * i, beto.z + az * i, beto.y, NULL) >= top) { borde = i; break; }
    if (!borde) return 0;
    borde -= 2;
    // arriba tiene que haber lugar para pararse
    px = beto.x + ax * (borde + cuerpo_radio + 8);
    pz = beto.z + az * (borde + cuerpo_radio + 8);
    if (!fisica_libre(px, pz, cuerpo_radio - 16, top, cuerpo_alto, -1)) return 0;
    beto.borde_dx = ax; beto.borde_dz = az;
    beto.borde_x = beto.x + ax * borde;
    beto.borde_z = beto.z + az * borde;
    beto.borde_y = top;
    return 1;
}

static void colgarse(void)
{
    estado(B_CUELGA);
    beto.vx = beto.vy = beto.vz = 0;
    if (beto.borde_dx) beto.x = beto.borde_x - beto.borde_dx * (cuerpo_radio - 20);
    else beto.z = beto.borde_z - beto.borde_dz * (cuerpo_radio - 20);
    beto.y = beto.borde_y - T.manos;
    beto.fx = beto.x << 4; beto.fy = beto.y << 4; beto.fz = beto.z << 4;
    beto.giro = beto.giro_visto = angulo_de(beto.borde_dx, beto.borde_dz);
    beto.saltando = 0;
    beto.en_suelo = 0;
}

static int paso_colgado(int cam_giro)
{
    int dx, dz, m = pedida(cam_giro, &dx, &dz), ev = 0, adelante, atras;
    adelante = m > 60 && (dx * beto.borde_dx + dz * beto.borde_dz) > 2900;
    atras = m > 60 && (dx * beto.borde_dx + dz * beto.borde_dz) < -2900;
    if (beto.t > 4 && ((mando.nuevo & PAD_CROSS) || (adelante && beto.t > 8))) {
        estado(B_TREPA);
        ev |= EV_TREPA;
    } else if (beto.t > 2 && ((mando.nuevo & PAD_CIRCLE) || (atras && beto.t > 8))) {
        estado(B_CAE);
        beto.x -= beto.borde_dx * 24; beto.z -= beto.borde_dz * 24;
        beto.fx = beto.x << 4; beto.fz = beto.z << 4;
        beto.cima = beto.y;
        beto.margen = 0;
        y_despegue = -ALTURA_FUERA;
    }
    return ev;
}

static void paso_trepar(void)
{
    // primero sube pegado a la pared y después pasa por encima del borde
    int sube = 10, avanza = 10, n = beto.t;
    int y0 = beto.borde_y - T.manos;
    if (n <= sube) beto.y = y0 + (beto.borde_y - y0) * n / sube;
    else {
        int k = MINIMO(n - sube, avanza), d = -(cuerpo_radio - 20) + (cuerpo_radio - 20 + cuerpo_radio + 8) * k / avanza;
        beto.y = beto.borde_y;
        if (beto.borde_dx) beto.x = beto.borde_x + beto.borde_dx * d;
        else beto.z = beto.borde_z + beto.borde_dz * d;
    }
    beto.fx = beto.x << 4; beto.fy = beto.y << 4; beto.fz = beto.z << 4;
    if (n >= sube + avanza) {
        estado(B_QUIETO);
        beto.en_suelo = 1;
        beto.suelo_y = beto.cima = beto.y;
    }
}

// ¿Hay un cajón justo delante, a su misma altura?
static int cajon_delante(void)
{
    int i, ax, az, sx = seno(beto.giro), cz = coseno(beto.giro);
    if (ABS(sx) >= ABS(cz)) { ax = sx > 0 ? 1 : -1; az = 0; }
    else { ax = 0; az = cz > 0 ? 1 : -1; }
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        int frente, costado;
        if (m->tipo != MOV_CAJON || m->metal || m->estado != CAJ_QUIETO || ABS(m->y - beto.y) > 32) continue;
        frente = (m->x - beto.x) * ax + (m->z - beto.z) * az - m->medio;
        costado = ABS((m->x - beto.x) * az) + ABS((m->z - beto.z) * ax);
        if (frente >= cuerpo_radio - 20 && frente <= cuerpo_radio + 34 && costado < m->medio) {
            beto.cajon = i; beto.eje_x = ax; beto.eje_z = az;
            return 1;
        }
    }
    return 0;
}

static void soltar_cajon(void)
{
    if (beto.cajon >= 0) moviles[beto.cajon].sostenido = 0;
    beto.cajon = -1;
    estado(B_QUIETO);
}

static void paso_empujar(int cam_giro)
{
    Movil *m = &moviles[beto.cajon];
    int dx, dz, fuerza = pedida(cam_giro, &dx, &dz), proy, mov = 0, d, lado, bx, bz;
    Apoyo a;
    int ax = beto.eje_x, az = beto.eje_z;
    static int giro_empuje;             // cámara con la que se empezó a empujar: si se ladea, la orden no cambia
    if (!(mando.puesto & PAD_SQUARE) || m->estado != CAJ_QUIETO || ABS(m->y - beto.y) > 32) { soltar_cajon(); return; }
    m->sostenido = 1;
    proy = fuerza > 50 ? (dx * ax + dz * az) : 0;
    if (beto.t <= 1 || fuerza <= 50) giro_empuje = cam_giro;
    else {
        int ex, ez, p = pedida(giro_empuje, &ex, &ez) > 50 ? ex * ax + ez * az : 0;
        if (p > 2048 || p < -2048) proy = p;            // mientras se mantiene la palanca, manda la vista de antes
        else giro_empuje = cam_giro;                    // si corrige hacia la vista nueva, se toma esa
    }
    if (proy > 2048) mov = T.empuja >> 4;
    else if (proy < -2048) mov = -(T.empuja >> 4);
    // Beto se centra en la cara del cajón
    d = m->medio + cuerpo_radio + 2;
    lado = az ? m->x - beto.x : m->z - beto.z;
    lado = ACOTAR(lado, -10, 10);
    bx = ax ? m->x - ax * d : beto.x + lado;
    bz = az ? m->z - az * d : beto.z + lado;
    if (mov) {
        int nx = m->x + ax * mov, nz = m->z + az * mov, bnx = bx + ax * mov, bnz = bz + az * mov;
        int puede = fisica_libre(nx, nz, m->medio, m->y, m->alto, beto.cajon);
        if (mov < 0) {
            // al arrastrar, Beto retrocede: necesita lugar y suelo detrás
            puede = puede && fisica_libre(bnx, bnz, cuerpo_radio - 8, beto.y, cuerpo_alto, beto.cajon)
                    && suelo_en(bnx, bnz, beto.y, 0, &a) >= beto.y - SUBE_SOLO;
        }
        if (puede) { m->x = nx; m->z = nz; bx = bnx; bz = bnz; }
        else mov = 0;
    }
    beto.x = bx; beto.z = bz;
    beto.fx = bx << 4; beto.fz = bz << 4;
    beto.giro = angulo_de(ax, az);
    figura_anim(&beto.fig, mov > 0 ? ANIM_EMPUJAR : mov < 0 ? ANIM_ARRASTRAR : ANIM_EMPUJAR_QUIETO);
}

static int en_arbusto(void)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo == OBJ_ARBUSTO && ABS(o->y - beto.y) < 100 && distancia(o->x - beto.x, o->z - beto.z) < 190) return 1;
    }
    return 0;
}

static void elegir_animacion(int ritmo_base)
{
    int v = distancia(beto.vx, beto.vz), anim = beto.fig.anim, ritmo = 256;
    switch (beto.estado) {
    case B_QUIETO: anim = ANIM_QUIETO; break;
    case B_SIGILO: anim = v > 24 ? ANIM_SIGILO : ANIM_SIGILO_QUIETO; if (v > 24) ritmo = v * 256 / T.sigilo; break;
    case B_CAMINA: anim = ANIM_CAMINAR; ritmo = v * 256 / T.camina; break;
    case B_CORRE: anim = ANIM_CORRER; ritmo = v * 256 / T.corre; break;
    case B_CARGA: anim = v > 24 ? ANIM_CARGA_CAMINAR : ANIM_CARGA_QUIETO; if (v > 24) ritmo = v * 256 / T.camina; break;
    case B_SALTA: anim = ANIM_SALTAR; break;
    case B_CAE: case B_HUNDE: anim = ANIM_CAER; break;
    case B_ATERRIZA: anim = ANIM_ATERRIZAR; break;
    case B_CUELGA: anim = ANIM_COLGADO; break;
    case B_TREPA: anim = ANIM_TREPAR; break;
    case B_ESCONDIDO: anim = ANIM_ESCONDIDO; break;
    case B_SENTADO: anim = ANIM_SENTADO; break;
    case B_LANZA: anim = ANIM_LANZAR; break;
    case B_APARATO: anim = ANIM_USAR; break;
    case B_ATRAPADO: anim = ANIM_ATRAPADO; break;
    case B_CELEBRA: anim = ANIM_CELEBRAR; break;
    case B_EMPUJA: ritmo = 256; break;
    }
    if (beto.estado != B_EMPUJA) figura_anim(&beto.fig, anim);
    beto.fig.expr = (beto.estado == B_ATRAPADO || beto.estado == B_HUNDE || beto.estado == B_CAE || beto.estado == B_SENTADO) ? EXPR_ASUSTADA
                    : beto.estado == B_CELEBRA ? EXPR_CONTENTA
                    : (beto.estado == B_EMPUJA || beto.estado == B_CORRE || beto.estado == B_TREPA || beto.estado == B_CUELGA) ? EXPR_ENOJADA
                    : EXPR_NEUTRA;
    figura_paso(&beto.fig, ACOTAR(ritmo, 64, 448) * ritmo_base >> 8);
}

int beto_paso(int cam_giro)
{
    int ev = 0, dx, dz, m, tope, tx, tz, piso, techo, antes_en_suelo = beto.en_suelo, v, clave_antes;
    Apoyo a;
    beto.t++;
    if (mando.nuevo & PAD_CROSS) beto.pedido = T.recuerdo;
    // viaja con la plataforma o con el cajón sobre el que está
    if (beto.en_suelo && beto.apoyo_movil >= 0) {
        const Movil *mv = &moviles[beto.apoyo_movil];
        beto.fx += mv->dx << 4; beto.fz += mv->dz << 4;
        beto.x = beto.fx >> 4; beto.z = beto.fz >> 4;
    }

    beto.forzado = 0;
    if (beto_gancho) {
        int r = beto_gancho(cam_giro);
        if (r >= 0) { ev = r; goto fin; }
    }

    switch (beto.estado) {
    case B_CUELGA:
        ev |= paso_colgado(cam_giro);
        beto.pedido = 0;
        goto fin;
    case B_TREPA:
        paso_trepar();
        beto.pedido = 0;
        goto fin;
    case B_EMPUJA:
        paso_empujar(cam_giro);
        beto.pedido = 0;
        if (beto.estado == B_EMPUJA) {
            suelo_en(beto.x, beto.z, beto.y, APOYO_BORDE, &a);
            if (a.y < beto.y - SUBE_SOLO) { soltar_cajon(); beto.en_suelo = 0; beto.margen = 0; estado(B_CAE); beto.cima = beto.y; y_despegue = beto.y; }
        }
        goto fin;
    case B_HUNDE:
        beto.vy = MAXIMO(beto.vy - 16, -96);
        beto.fy += beto.vy;
        beto.y = beto.fy >> 4;
        if (beto.t >= 28) ev |= EV_REAPARECE;
        goto fin;
    case B_ATRAPADO:
    case B_CELEBRA:
        beto.pedido = 0;
        goto fin;
    case B_LANZA:
    case B_APARATO:
        if (beto.t > 4 && figura_termino(&beto.fig)) estado(B_QUIETO);
        beto.pedido = 0;
        goto fin;
    case B_SENTADO:
        beto.pedido = 0;
        if (beto.t >= 30) estado(B_QUIETO);
        goto fin;
    }

    m = pedida(cam_giro, &dx, &dz);
    // velocidad deseada
    if (beto.cargando) tope = (mando.puesto & PAD_L1) ? T.sigilo : T.camina;
    else if (mando.puesto & PAD_L1) tope = T.sigilo;
    else if (mando.puesto & PAD_R1) tope = T.corre;
    else tope = T.camina;
    if (beto.material == MAT_AGUA) tope = T.sigilo;
    v = tope * MINIMO(m, 112) / 112;
    tx = dx * v >> 12;
    tz = dz * v >> 12;
    if (beto.forzado) {
        // la velocidad ya está puesta
    } else if (beto.en_suelo) {
        acercar_velocidad(tx, tz, tope);
        if (m) girar_hacia(angulo_de(dx, dz));
    } else if (m) {
        // en el aire se conserva el impulso y se corrige un poco
        int quiere = MAXIMO(distancia(beto.vx, beto.vz), MINIMO(v, T.camina));
        acercar_velocidad(dx * quiere >> 12, dz * quiere >> 12, T.camina / 2);
        girar_hacia(angulo_de(dx, dz));
    }

    // saltar
    if (beto.pedido && (beto.en_suelo || beto.margen > 0) && beto.estado != B_ATERRIZA) {
        beto.vy = beto.cargando ? T.impulso_cargado : T.impulso;
        beto.en_suelo = 0; beto.margen = 0; beto.pedido = 0; beto.saltando = 1;
        y_despegue = beto.y;
        beto.cima = beto.y;
        estado(B_SALTA);
        ev |= EV_SALTO;
        figura_reiniciar_anim(&beto.fig, ANIM_SALTAR);
    }
    if (beto.pedido) beto.pedido--;

    // empujar o arrastrar
    if (beto.en_suelo && !beto.cargando && (mando.puesto & PAD_SQUARE) && cajon_delante()) {
        beto.vx = beto.vz = 0;
        estado(B_EMPUJA);
        figura_anim(&beto.fig, ANIM_EMPUJAR_QUIETO);
        goto fin;
    }

    mover_horizontal();

    if (beto.en_suelo) {
        piso = suelo_en(beto.x, beto.z, beto.y, APOYO_BORDE, &a);
        if (piso >= beto.y - SUBE_SOLO) {
            beto.y = piso; beto.fy = piso << 4;
            beto.material = a.material;
            beto.apoyo_movil = a.movil;
            beto.suelo_y = piso;
            beto.cima = piso;
            // cintas: arrastran
            if (a.movil < 0) {
                int c = nivel_cinta(beto.x, beto.z);
                if (c && piso == nivel_piso(beto.x, beto.z)) {
                    int ex = c == DIR_E ? 8 : c == DIR_O ? -8 : 0, ez = c == DIR_N ? 8 : c == DIR_S ? -8 : 0;
                    int x, z;
                    beto.fx += ex << 4; beto.fz += ez << 4;
                    x = beto.fx >> 4; z = beto.fz >> 4;
                    if (fisica_apartar(&x, &z, beto.y, cuerpo_radio, cuerpo_alto, -1)) { beto.fx = x << 4; beto.fz = z << 4; }
                    beto.x = x; beto.z = z;
                }
            }
        } else {
            beto.en_suelo = 0;
            beto.margen = T.margen;
            beto.vy = 0;
            beto.apoyo_movil = -1;
            y_despegue = beto.y;
            estado(B_CAE);
        }
    }
    if (!beto.en_suelo) {
        int g = (beto.vy > 0) ? T.gravedad : T.gravedad_caida;
        if (beto.margen > 0) { beto.margen--; g = beto.margen ? 0 : g; }
        if (beto.saltando && !(mando.puesto & PAD_CROSS) && beto.vy > T.corte) beto.vy = T.corte;
        beto.vy = MAXIMO(beto.vy - g, -T.caida_max);
        beto.fy += beto.vy;
        beto.y = beto.fy >> 4;
        if (beto.y > beto.cima) beto.cima = beto.y;
        if (beto.y - y_despegue > g_beto_salto_max) g_beto_salto_max = beto.y - y_despegue;
        techo = fisica_techo(beto.x, beto.z, cuerpo_radio - 16, beto.y - (beto.vy >> 4));
        if (beto.vy > 0 && beto.y + cuerpo_alto > techo) {
            beto.y = techo - cuerpo_alto; beto.fy = beto.y << 4; beto.vy = 0;
        }
        if (beto.vy <= 260 && m > 40 && !beto.cargando && buscar_borde(dx, dz)) {
            colgarse();
            ev |= EV_CUELGA;
            goto fin;
        }
        if (beto.vy <= 0) {
            // También lo que quedó a menos de un escalón por encima.
            piso = suelo_en(beto.x, beto.z, MAXIMO(beto.y, beto.y - (beto.vy >> 4) - SUBE_SOLO), APOYO_BORDE, &a);
            // Desde la altura de antes de caer (con la que fisica_apartar dejó entrar sobre un borde) puede aparecer una
            // caja más alta en la que quedaría metido: ahí se queda parado encima. Si sobra solo un escalón, se sube
            // caminando y no se toca.
            {
                Apoyo b;
                int arriba = suelo_en(beto.x, beto.z, beto.y - (beto.vy >> 4), APOYO_BORDE, &b);
                if (arriba > piso + SUBE_SOLO && !fisica_libre(beto.x, beto.z, cuerpo_radio - 16, MAXIMO(beto.y, piso), cuerpo_alto, -1)) {
                    piso = arriba; a = b;
                }
            }
            if (beto.y <= piso) {
                int caida = beto.cima - piso;
                beto.y = piso; beto.fy = piso << 4; beto.vy = 0;
                beto.en_suelo = 1; beto.saltando = 0;
                beto.material = a.material;
                beto.apoyo_movil = a.movil;
                beto.suelo_y = piso;
                beto.cima = piso;
                if (caida > 4 * 256) { beto_accion(B_SENTADO); ev |= EV_GOLPE; }
                else if (caida > 24) {
                    estado(B_ATERRIZA);
                    beto.fig.aplaste = -MINIMO(caida / 8, 56);
                    ev |= EV_ATERRIZA;
                }
            }
        } else if (beto.estado != B_SALTA) estado(B_SALTA);
        if (!beto.en_suelo && beto.vy < 0 && beto.estado == B_SALTA && beto.vy < -200) estado(B_CAE);
    }

    // agua y fosos: se hunde y vuelve al punto de control
    if (beto.en_suelo && beto.apoyo_movil < 0 && (beto.material == MAT_AGUA || beto.material == MAT_FOSO)) {
        estado(B_HUNDE);
        beto.vx = beto.vz = 0;
        beto.vy = beto.material == MAT_AGUA ? -48 : 0;
        beto.en_suelo = 0;
        ev |= EV_HUNDE;
        goto fin;
    }

    if (beto.en_suelo && beto.estado != B_SENTADO) {
        int vel = distancia(beto.vx, beto.vz);
        if (beto.estado == B_ATERRIZA && beto.t < 5 && vel < T.sigilo) { /* se recompone */ }
        else if (beto.cargando) estado(B_CARGA);
        else if (mando.puesto & PAD_L1) estado(vel < 24 && en_arbusto() ? B_ESCONDIDO : B_SIGILO);
        else if (vel < 24) estado(B_QUIETO);
        else if (vel > (T.camina + T.corre) / 2) estado(B_CORRE);
        else estado(B_CAMINA);
    }
fin:
    (void)antes_en_suelo;
    clave_antes = beto.fig.clave;
    elegir_animacion(256);
    if ((beto.estado == B_CAMINA || beto.estado == B_CORRE) && beto.fig.clave != clave_antes && !(beto.fig.clave & 1)) ev |= EV_PASO;
    // el giro que se ve alcanza al real en unos 3 pasos
    {
        int d = diferencia_angulo(beto.giro_visto, beto.giro);
        beto.giro_visto = (beto.giro_visto + (ABS(d) < 64 ? d : d * 9 / 16)) & 4095;
    }
    beto.sombra_y = suelo_en(beto.x, beto.z, beto.y, 0, NULL);
    publicar();
    return ev;
}

void beto_dibujar(void)
{
    if (beto.sin_dibujo) return;
    if (beto.sombra_y > -ALTURA_FUERA && beto.estado != B_HUNDE) sombra_dibujar(beto.x, beto.sombra_y, beto.z, cuerpo_radio + 12);
    figura_dibujar(&beto.fig, beto.x, beto.y, beto.z, beto.giro_visto);
}
