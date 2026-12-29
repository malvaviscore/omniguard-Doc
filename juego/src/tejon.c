#include <inline_c.h>
#include "consola.h"
#include "tejon.h"
#include "juego.h"
#include "beto.h"
#include "aparatos.h"
#include "mapache.h"
#include "texto.h"
#include "sonido.h"
#include "camara.h"
#include "zonas.h"
#include "guardado.h"

#define VISTA_NIVEL (g_tejon_alcance ? g_tejon_alcance : g_niv->vista)
#define ALCANCE_VISTA (progreso.ayuda ? VISTA_NIVEL * 7 / 10 : VISTA_NIVEL)     // con la ayuda, 30 % menos
#define MEDIO_CONO (g_tejon_medio ? g_tejon_medio : 398)    // 35 grados
#define TOQUE 170               // con antifaz: atrapa lo que tiene a esta distancia
#define CERCA_SIEMPRE 384       // 1,5 m: percibe alrededor
#define VEL_ANDA (progreso.ayuda ? 13 : 17)     // 2 m/s
#define VEL_CORRE (progreso.ayuda ? 34 : 43)    // 5 m/s
#define CUERPO 100
#define RAYOS 13
#define ANILLO(l) (ALCANCE_VISTA * ((l) + 1) / TRAMOS)
#define SIN_PISO -30000         // ahí no hay suelo a su altura: el cono no se dibuja en el aire
#define TRAMOS 5               // anillos del cono: cortos, para que cada uno se ordene bien entre los muros

Tejon tejon;
int g_tejon_x, g_tejon_z, g_tejon_giro, g_tejon_estado, g_tejon_det, g_tejon_ve;
int g_tejon_ciego, g_tejon_alcance, g_tejon_medio;
const TejonPapel *g_tejon_papel;

static int16_t rayo[RAYOS];                 // largo libre de cada rayo del cono
static int16_t cono_y[RAYOS][TRAMOS];
static int turno_rayo;
static int sandia_t, sx0, sy0, sz0, sx1, sy1, sz1;
static int agarre_x, agarre_y, agarre_z;
static const Objeto *arbustos[24];           // aparte: la línea de vista los mira muchas veces
static int n_arbustos;

static const Puesto *puesto(void) { return &g_niv->puestos[tejon.puesto]; }

static void estado(int e)
{
    if (tejon.estado != e) { tejon.estado = e; tejon.t = 0; }
}

static int en_silla(void)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = &g_niv->objetos[i];
        if (o->tipo == OBJ_SILLA && distancia(o->x - tejon.x, o->z - tejon.z) < 100) return 1;
    }
    return 0;
}

void tejon_reiniciar(void)
{
    const Puesto *p;
    if (!g_niv->n_puestos) { tejon.estado = T_AUSENTE; g_tejon_estado = 0; return; }
    tejon.puesto = 0;
    p = puesto();
    tejon.x = p->x; tejon.z = p->z; tejon.y = nivel_piso(p->x, p->z);
    tejon.giro = p->giro;
    tejon.espera = p->cuadros;
    tejon.estado = p->duerme ? T_DUERME : T_VIGILA;
    tejon.t = tejon.det = tejon.perdido = tejon.atascado = tejon.recarga = tejon.ve = 0;
    ruta_cancelar(&tejon.ruta);
    sandia_t = 0;
}

void tejon_iniciar(void)
{
    int i;
    g_tejon_ciego = g_tejon_alcance = g_tejon_medio = 0;
    g_tejon_papel = 0;
    figura_iniciar(&tejon.fig, MODELO_TEJON);
    n_arbustos = 0;
    for (i = 0; i < g_niv->n_objetos && n_arbustos < 24; i++)
        if (g_niv->objetos[i].tipo == OBJ_ARBUSTO) arbustos[n_arbustos++] = &g_niv->objetos[i];
    tejon_reiniciar();
    for (i = 0; i < RAYOS; i++) rayo[i] = 0;
    turno_rayo = 0;
}

// ¿Hay línea libre entre los ojos y el punto? Las rejas dejan ver; los arbustos tapan lo bajo.
static int linea(int x0, int y0, int z0, int x1, int y1, int z1)
{
    int d = distancia(x1 - x0, z1 - z0), n = d / 96 + 1, i, k;
    for (i = 1; i < n; i++) {
        int x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n, z = z0 + (z1 - z0) * i / n;
        if (nivel_material(x, z) == MAT_REJA) continue;        // las rejas dejan ver
        if (nivel_piso(x, z) > y || fisica_en_caja(x, y, z, 0)) return 0;
        for (k = 0; k < n_arbustos; k++) {
            const Objeto *o = arbustos[k];
            if (y < o->y + 190 && ABS(x - o->x) < 120 && ABS(z - o->z) < 120) return 0;
        }
    }
    return 1;
}

static int puede_ver(int bx, int by, int bz)
{
    static const int16_t h[3] = { 80, 220, 360 };
    int dx = bx - tejon.x, dz = bz - tejon.z, d = distancia(dx, dz), i;
    if (g_tejon_ciego) return 0;
    if (d > ALCANCE_VISTA || ABS(by - tejon.y) > 900) return 0;
    if (d > CERCA_SIEMPRE && ABS(diferencia_angulo(tejon.giro, angulo_de(dx, dz))) > MEDIO_CONO) return 0;
    for (i = 0; i < 3; i++)
        if (linea(tejon.x, tejon.y + 420, tejon.z, bx, by + (g_tejon_papel ? h[i] * g_tejon_papel->blanco / 360 : h[i]), bz)) return 1;
    return 0;
}

static int beto_oculto(void)
{
    return beto.estado == B_ESCONDIDO || beto.estado == B_HUNDE || aparatos_oculto();
}

void tejon_oir(int x, int y, int z, int radio)
{
    int d = distancia(x - tejon.x, z - tejon.z);
    (void)y;
    if (g_niv->carton || tejon.estado == T_AUSENTE || tejon.estado == T_ATRAPA || tejon.estado == T_LANZA) return;
    // persiguiendo no escucha, salvo con antifaz: entonces persigue justamente lo que oye
    if (tejon.estado == T_PERSIGUE && !g_tejon_ciego) return;
    if (tejon.estado == T_DUERME) radio /= 2;
    if (d >= radio) return;
    if (g_tejon_ciego) {
        int propio = distancia(x - beto.x, z - beto.z) < 200;     // lo hizo Beto (o lo que lleva)
        if (propio) { tejon.det = MINIMO(1000, tejon.det + 190); tejon.perdido = 0; }
        if (tejon.estado == T_PERSIGUE) {
            if (!propio && radio < 4000) return;
            tejon.ix = x; tejon.iz = z;
            if (!propio) { tejon.det = 300; estado(T_SOSPECHA); }  // un timbre fuerte lo distrae
            return;
        }
    }
    tejon.ix = x; tejon.iz = z;
    if (tejon.det < 340) tejon.det = 340;
    if (tejon.estado != T_SOSPECHA) {
        sonido_efecto(SFX_GRUNIDO, 100, 0);
        estado(T_SOSPECHA);
    } else if (tejon.t > 30) tejon.t = 30;
    // un ruido repetido en el mismo sitio no tira el camino que ya se está buscando
    if (distancia(x - tejon.ruta.dx, z - tejon.ruta.dz) > 160) ruta_cancelar(&tejon.ruta);
}

static void girar(int a, int tope)
{
    tejon.giro = (tejon.giro + ACOTAR(diferencia_angulo(tejon.giro, a), -tope, tope)) & 4095;
}

// Camina hacia (x, z) rodeando obstáculos; devuelve 1 cuando llega.
static int ir(int x, int z, int vel)
{
    int tx, tz, r, nx, nz, ox = tejon.x, oz = tejon.z, a, piso;
    Apoyo ap;
    if (distancia(x - tejon.x, z - tejon.z) < 80) return 1;
    if (!tejon.ruta.pendiente && (distancia(x - tejon.ruta.dx, z - tejon.ruta.dz) > 160 || tejon.atascado > 12)) {
        ruta_pedir(&tejon.ruta, tejon.x, tejon.z, x, z);
        tejon.atascado = 0;
    }
    r = ruta_siguiente(&tejon.ruta, tejon.x, tejon.z, &tx, &tz);
    if (r < 0) return 0;
    if (!r) return 1;
    a = angulo_de(tx - tejon.x, tz - tejon.z);
    girar(a, vel > VEL_ANDA ? 260 : 170);
    if (ABS(diferencia_angulo(tejon.giro, a)) < 700) {
        vel = MINIMO(vel, distancia(tx - tejon.x, tz - tejon.z) + 1);
        nx = tejon.x + (seno(a) * vel >> 12);
        nz = tejon.z + (coseno(a) * vel >> 12);
        fisica_apartar(&nx, &nz, tejon.y + 64, CUERPO, 560, -1);
        piso = suelo_en(nx, nz, tejon.y + 64, 40, &ap);
        if (piso > tejon.y - 200 && nivel_material(nx, nz) != MAT_AGUA && nivel_material(nx, nz) != MAT_FOSO) {
            tejon.x = nx; tejon.z = nz; tejon.y = piso;
        }
    }
    if (distancia(tejon.x - ox, tejon.z - oz) < vel / 3) tejon.atascado++;
    else if (tejon.atascado) tejon.atascado--;
    return 0;
}

static void lanzar_sandia(void)
{
    estado(T_LANZA);
    figura_reiniciar_anim(&tejon.fig, ANIM_LANZAR);
    juego_efecto_en(SFX_SILBIDO_VUELO, tejon.x, tejon.z, 100);
}

static void atrapar(void)
{
    estado(T_ATRAPA);
    g_atrapado++;
    if (zona_nivel(g_niv->num)->al_atrapar) zona_nivel(g_niv->num)->al_atrapar();
    agarre_x = beto.x; agarre_y = beto.y; agarre_z = beto.z;
    mapache_beto_atrapado();
    beto_accion(B_ATRAPADO);
    sonido_efecto(SFX_ATRAPADO, 120, 0);
    figura_anim(&tejon.fig, ANIM_ATRAPADO);
}

// Escena de 1,5 s: lo levanta, lo hace girar y lo manda volando.
static void escena(void)
{
    int t = tejon.t, cx, cz, manos;
    girar(angulo_de(camara.x - tejon.x, camara.z - tejon.z), 220);
    cx = tejon.x + (seno(tejon.giro) * 60 >> 12);
    cz = tejon.z + (coseno(tejon.giro) * 60 >> 12);
    manos = g_tejon_papel ? g_tejon_papel->manos : 600;
    if (t <= 10) {
        beto.x = agarre_x + (cx - agarre_x) * t / 10;
        beto.z = agarre_z + (cz - agarre_z) * t / 10;
        beto.y = agarre_y + (tejon.y + manos - agarre_y) * t / 10;
    } else if (t <= 30) {
        beto.x = cx; beto.z = cz;
        beto.y = tejon.y + manos + (seno(t * 400) * 24 >> 12);
        beto.giro = beto.giro_visto = (beto.giro_visto + 520) & 4095;
    } else {
        int k = t - 30;
        beto.x = cx + (seno(tejon.giro + 700) * k * 110 >> 12);
        beto.z = cz + (coseno(tejon.giro + 700) * k * 110 >> 12);
        beto.y = tejon.y + manos + k * 70 - k * k * 2;
        beto.giro_visto = (beto.giro_visto + 700) & 4095;
        if (k == 1) juego_efecto_en(SFX_SILBIDO_VUELO, tejon.x, tejon.z, 110);
    }
    beto.fx = beto.x << 4; beto.fy = beto.y << 4; beto.fz = beto.z << 4;
    if (t >= 46) {
        juego_reaparecer(CAUSA_ATRAPADO);
        tejon_reiniciar();
    }
}

void tejon_paso(void)
{
    int bx = beto.x, by = beto.y, bz = beto.z, d, anim = ANIM_QUIETO, sentado;
    const Puesto *p;
    if (tejon.estado == T_AUSENTE) return;
    tejon.t++;
    if (tejon.recarga) tejon.recarga--;
    if (tejon.estado == T_ATRAPA) { escena(); figura_paso(&tejon.fig, 256); goto fin; }
    p = puesto();
    d = distancia(bx - tejon.x, bz - tejon.z);
    tejon.ve = tejon.estado != T_DUERME && beto.estado != B_ATRAPADO && !beto_oculto() && !g_resuelto && puede_ver(bx, by, bz);
    if (tejon.ve) {
        // de cerca llena en 0,3 s; a 11 m, en 1,2 s
        tejon.det = MINIMO(1000, tejon.det + 1000 / (9 + 27 * MINIMO(d, ALCANCE_VISTA) / ALCANCE_VISTA));
        tejon.ix = bx; tejon.iz = bz;
        tejon.perdido = 0;
    } else {
        tejon.perdido++;
        if (tejon.estado != T_PERSIGUE && tejon.estado != T_LANZA) tejon.det = MAXIMO(0, tejon.det - (g_tejon_ciego ? 5 : 20));
    }
    if (tejon.estado != T_PERSIGUE && tejon.estado != T_LANZA) {
        if (tejon.det >= 1000) {
            estado(T_PERSIGUE);
            g_visto++;
            sonido_efecto(g_tejon_papel ? g_tejon_papel->silbato : SFX_ALERTA, 110, 0);
            tejon.atascado = 0;
        } else if (tejon.ve && tejon.det > 220 && tejon.estado != T_SOSPECHA) {
            estado(T_SOSPECHA);
            ruta_cancelar(&tejon.ruta);
        }
    }
    sentado = en_silla();
    if (g_tejon_ciego && d < TOQUE && ABS(by - tejon.y) < 280 && beto.estado != B_ATRAPADO && !g_resuelto && !beto_oculto()) {
        g_visto++;
        atrapar();
        goto fin;
    }
    if (g_niv->carton) {            // el de cartón: gira de a poco y, si lo ve, suena la bocina y se vuelve atrás
        p = puesto();
        girar(p->giro, 40);
        if (--tejon.espera <= 0) { tejon.puesto = (tejon.puesto + 1) % g_niv->n_puestos; tejon.espera = puesto()->cuadros; }
        tejon.estado = tejon.det > 250 ? T_SOSPECHA : T_VIGILA;
        if (tejon.det >= 1000) {
            sonido_efecto(SFX_SIRENA, 110, 0);
            juego_aviso("Don Tejón de cartón lo vio. Se vuelve atrás.", 100);
            juego_reaparecer(CAUSA_CARTON);
            tejon.det = 0;
        }
        figura_anim(&tejon.fig, ANIM_QUIETO);
        goto fin;
    }

    switch (tejon.estado) {
    case T_DUERME:
    case T_VIGILA:
        if (distancia(p->x - tejon.x, p->z - tejon.z) > 90) {
            ir(p->x, p->z, VEL_ANDA);
            anim = ANIM_CAMINAR;
            break;
        }
        girar(p->giro, 110);
        anim = tejon.estado == T_DUERME ? ANIM_ESCONDIDO : sentado ? ANIM_SENTADO : ANIM_QUIETO;
        if (tejon.estado == T_DUERME && !(tejon.t % 48)) juego_efecto_en(SFX_RONQUIDO, tejon.x, tejon.z, 70);
        if (--tejon.espera <= 0) {
            tejon.puesto = (tejon.puesto + 1) % g_niv->n_puestos;
            p = puesto();
            tejon.espera = p->cuadros;
            tejon.estado = p->duerme ? T_DUERME : T_VIGILA;
            tejon.t = 0;
        }
        break;
    case T_SOSPECHA:
        girar(angulo_de(tejon.ix - tejon.x, tejon.iz - tejon.z), 130);
        if (tejon.t > 36 && !tejon.ve) {
            if (ir(tejon.ix, tejon.iz, VEL_ANDA) || tejon.t > 260) estado(T_BUSCA);
            else anim = ANIM_CAMINAR;
        }
        break;
    case T_BUSCA:
        girar((tejon.giro + (tejon.t < 40 || tejon.t > 80 ? 1024 : -1024)) & 4095, 44);
        if (tejon.t > 120) { estado(T_REGRESA); ruta_cancelar(&tejon.ruta); }
        break;
    case T_REGRESA:
        if (ir(p->x, p->z, VEL_ANDA)) {
            estado(p->duerme ? T_DUERME : T_VIGILA);
            tejon.espera = p->cuadros;
        } else anim = ANIM_CAMINAR;
        break;
    case T_PERSIGUE: {
        int alto = ABS(by - tejon.y) > 140 && beto.en_suelo;
        anim = ANIM_CAMINAR;
        if (d < 180 && ABS(by - tejon.y) < 280 && !beto_oculto()) { atrapar(); goto fin; }
        ir(tejon.ix, tejon.iz, VEL_CORRE);
        if (tejon.ve && (alto || tejon.atascado > 8)) {
            if (++tejon.t > 90 && !tejon.recarga) lanzar_sandia();
        }
        if (tejon.perdido > 75) { estado(T_BUSCA); tejon.det = 300; }
        break;
    }
    case T_LANZA:
        girar(angulo_de(bx - tejon.x, bz - tejon.z), 300);
        anim = ANIM_LANZAR;
        if (tejon.t == 12) {
            sandia_t = 1;
            sx0 = tejon.x; sy0 = tejon.y + 560; sz0 = tejon.z;
            sx1 = bx; sy1 = by; sz1 = bz;
        }
        if (tejon.t > 45) { estado(T_PERSIGUE); tejon.recarga = 60; }
        break;
    }

    if (sandia_t && ++sandia_t > 24) {
        sandia_t = 0;
        juego_nube(sx1, sy1, sz1, 10, 12, MOTA_CHISPA);
        juego_efecto_en(SFX_CHOQUE, sx1, sz1, 127);
        if (distancia(beto.x - sx1, beto.z - sz1) < 170 && ABS(beto.y - sy1) < 220 && beto.estado != B_ATRAPADO) {
            juego_reaparecer(CAUSA_SANDIA);
            g_atrapado++;
            tejon_reiniciar();
        }
    }
    figura_anim(&tejon.fig, anim);
    figura_paso(&tejon.fig, tejon.estado == T_PERSIGUE ? 420 : 256);
fin:
    if (tejon.fig.anim != ANIM_CAMINAR || tejon.estado != T_PERSIGUE) { /* sin pasos sonoros */ }
    tejon.fig.expr = tejon.estado == T_PERSIGUE || tejon.estado == T_LANZA ? EXPR_ENOJADA
                     : tejon.estado == T_SOSPECHA || tejon.estado == T_BUSCA ? EXPR_ASUSTADA
                     : tejon.estado == T_ATRAPA ? EXPR_CONTENTA : EXPR_NEUTRA;

    // un rayo del cono cada vez: dos por paso
    if (tejon.estado != T_DUERME) {
        int k;
        for (k = 0; k < 2; k++) {
            int i = turno_rayo, a = tejon.giro - MEDIO_CONO + i * (2 * MEDIO_CONO) / (RAYOS - 1), l, y = tejon.y + 130;
            int dx = seno(a), dz = coseno(a);
            for (l = 128; l <= ALCANCE_VISTA; l += 128) {
                int x = tejon.x + (dx * l >> 12), z = tejon.z + (dz * l >> 12);
                if (nivel_material(x, z) != MAT_REJA && (nivel_piso(x, z) > y || fisica_en_caja(x, y, z, 0))) break;
            }
            rayo[i] = (int16_t)MINIMO(l - 96, ALCANCE_VISTA);
            for (l = 0; l < TRAMOS; l++) {
                int r = MINIMO(rayo[i], ANILLO(l)), h = nivel_piso(tejon.x + (dx * r >> 12), tejon.z + (dz * r >> 12));
                cono_y[i][l] = (int16_t)(ABS(h - tejon.y) > 256 ? SIN_PISO : h);
            }
            turno_rayo = (turno_rayo + 1) % RAYOS;
        }
    }
    g_tejon_x = tejon.x; g_tejon_z = tejon.z; g_tejon_giro = tejon.giro;
    g_tejon_estado = tejon.estado; g_tejon_det = tejon.det; g_tejon_ve = tejon.ve;
}

// Agrega un polígono translúcido con su propio modo (aditivo): las sombras restan y lo dejan puesto.
static void mezclado(void *p, int capa)
{
    DR_TPAGE *modo;
    addPrim(&video_ot[capa], p);
    modo = video_reservar(sizeof(DR_TPAGE));
    if (!modo) return;
    setDrawTPage(modo, 0, 1, getTPage(0, 1, 0, 0));
    addPrim(&video_ot[capa], modo);
}

// ¿El terreno tapa este punto del suelo visto desde la cámara? Las caras de los muros se ordenan por su centro y el cono
// se vería a través de la mitad cercana; por eso los trozos tapados no se dibujan.
static int tapado_por_muro(int x, int y, int z)
{
    int dx = camara.x - x, dy = -camara.y - y, dz = camara.z - z, n = distancia(dx, dz) / 128, i;
    if (n < 1) return 0;
    dx = dx * 256 / n; dy = dy * 256 / n; dz = dz * 256 / n;
    if (n > 24) n = 24;
    for (i = 1; i <= n; i++) {
        int h = y + (dy * i >> 8);
        if (h > y + 1100) return 0;             // más alto que cualquier muro de alrededor
        if (nivel_piso(x + (dx * i >> 8), z + (dz * i >> 8)) > h + 16) return 1;
    }
    return 0;
}

// Abanico translúcido en el suelo: verde; ámbar si sospecha; rojo si persigue.
void tejon_cono(void)
{
    static uint32_t xy[1 + RAYOS * TRAMOS];
    static int32_t hz[1 + RAYOS * TRAMOS];
    static int16_t px[1 + RAYOS * TRAMOS], py[1 + RAYOS * TRAMOS], pz[1 + RAYOS * TRAMOS];
    static uint8_t tapado[RAYOS][TRAMOS], turno;       // se revisa un cuarto por cuadro
    int i, r, g, b, anillo[TRAMOS];
    if (tejon.estado == T_AUSENTE || tejon.estado == T_DUERME || tejon.estado == T_ATRAPA || g_resuelto || g_tejon_ciego) return;
    if (tejon.estado == T_PERSIGUE || tejon.estado == T_LANZA) { r = 255; g = 60; b = 50; }
    else if (tejon.estado == T_SOSPECHA || tejon.estado == T_BUSCA || tejon.det > 120) { r = 255; g = 180; b = 30; }
    else if (g_tejon_papel) { r = g_tejon_papel->r; g = g_tejon_papel->g; b = g_tejon_papel->b; }
    else { r = 90; g = 255; b = 110; }
    for (i = 0; i < TRAMOS; i++) anillo[i] = ANILLO(i);
    for (i = 0; i < 1 + RAYOS * TRAMOS; i++) {
        SVECTOR v;
        int32_t z;
        if (!i) { v.vx = (int16_t)tejon.x; v.vy = (int16_t)(-tejon.y - 8); v.vz = (int16_t)tejon.z; }
        else {
            int n = (i - 1) / TRAMOS, l = (i - 1) % TRAMOS, a = tejon.giro - MEDIO_CONO + n * (2 * MEDIO_CONO) / (RAYOS - 1);
            int d = MINIMO(rayo[n], anillo[l]);
            v.vx = (int16_t)(tejon.x + (seno(a) * d >> 12));
            if (cono_y[n][l] == SIN_PISO) { hz[i] = 0; continue; }      // los trozos que lo usan no se dibujan
            v.vy = (int16_t)(-cono_y[n][l] - 8);
            v.vz = (int16_t)(tejon.z + (coseno(a) * d >> 12));
        }
        px[i] = v.vx; py[i] = (int16_t)-v.vy; pz[i] = v.vz;
        EN_MEMORIA(&v);
        gte_ldv0(&v);
        gte_rtps();
        gte_stsxy(&xy[i]);
        gte_stsz(&z);
        hz[i] = z;
    }
    turno = (uint8_t)((turno + 1) & 3);
    for (i = 0; i + 1 < RAYOS; i++) {
        int m0 = 1 + i * TRAMOS, m1 = m0 + TRAMOS, k, corto = MINIMO(rayo[i], rayo[i + 1]);
        POLY_F3 *t;
        if ((i & 3) == turno)
            for (k = 0; k < TRAMOS && (!k || anillo[k - 1] < corto); k++) {          // k = 0: la punta; k: el cuadrilátero que termina en el anillo k
                int a = k ? m0 + k - 1 : 0, b = m0 + k, c = m1 + k;
                tapado[i][k] = (uint8_t)tapado_por_muro((px[a] * 2 + px[b] + px[c]) >> 2, (py[a] * 2 + py[b] + py[c]) >> 2,
                                                        (pz[a] * 2 + pz[b] + pz[c]) >> 2);
            }
        // con la profundidad del punto más cercano el piso no lo tapa
        if (!tapado[i][0] && hz[0] >= 150 && hz[m0] >= 150 && hz[m1] >= 150 && (t = video_reservar(sizeof(POLY_F3))) != NULL) {
            setPolyF3(t); setSemiTrans(t, 1); setRGB0(t, r / 2, g / 2, b / 2);
            *(uint32_t *)&t->x0 = xy[0]; *(uint32_t *)&t->x1 = xy[m0]; *(uint32_t *)&t->x2 = xy[m1];
            mezclado(t, video_capa_z(MINIMO(MINIMO(hz[0], hz[m0]), hz[m1]) - 40));
        }
        for (k = 0; k + 1 < TRAMOS && anillo[k] < corto; k++) {     // no más allá del rayo corto: cruzaría la esquina
            int a = m0 + k, c = m1 + k, brillo = 9 - k;        // se apaga hacia la punta
            POLY_F4 *q;
            if (tapado[i][k + 1] || hz[a] < 150 || hz[a + 1] < 150 || hz[c] < 150 || hz[c + 1] < 150) continue;
            if ((q = video_reservar(sizeof(POLY_F4))) == NULL) return;
            setPolyF4(q); setSemiTrans(q, 1); setRGB0(q, r * brillo / 20, g * brillo / 20, b * brillo / 20);
            *(uint32_t *)&q->x0 = xy[a]; *(uint32_t *)&q->x1 = xy[a + 1]; *(uint32_t *)&q->x2 = xy[c]; *(uint32_t *)&q->x3 = xy[c + 1];
            mezclado(q, video_capa_z(MINIMO(MINIMO(hz[a], hz[a + 1]), MINIMO(hz[c], hz[c + 1])) - 40));
        }
    }
}

void tejon_dibujar(void)
{
    if (tejon.estado == T_AUSENTE) return;
    sombra_dibujar(tejon.x, tejon.y, tejon.z, 190);
    if (g_niv->carton) modelo_dibujar(MODELO_POSTE, tejon.x, tejon.y, tejon.z, 0, 0, 300);
    figura_dibujar(&tejon.fig, tejon.x, tejon.y + (g_niv->carton ? 110 : 0), tejon.z, tejon.giro);
}

static void sobre(int x, int y, int z, const char *s, int color, int escala)
{
    Vert v;
    video_vertice(&v, x, -y, z);
    if (v.z < 200 || v.sx < 8 || v.sx > 312) return;
    texto_grande(v.sx, ACOTAR(v.sy, 8, 200) - 10, s, color, escala);
}

void tejon_senales(void)
{
    if (tejon.estado == T_AUSENTE) return;
    if (sandia_t) {
        int k = sandia_t - 1, n = 23;
        int x = sx0 + (sx1 - sx0) * k / n, z = sz0 + (sz1 - sz0) * k / n;
        int y = sy0 + (sy1 - sy0) * k / n + 500 * k * (n - k) / (n * n / 4) / 2;
        sombra_dibujar(x, nivel_piso(x, z), z, 90);
        modelo_dibujar(g_tejon_papel ? g_tejon_papel->proyectil : MODELO_SANDIA, x, y, z, k * 300, 0, 256);
    }
    if (hay_panel()) return;
    if (tejon.estado == T_PERSIGUE || tejon.estado == T_LANZA) sobre(tejon.x, tejon.y + 800, tejon.z, "!", C_ROJO, 640);
    else if (tejon.estado == T_SOSPECHA || tejon.estado == T_BUSCA) sobre(tejon.x, tejon.y + 800, tejon.z, "?", C_AMBAR, 560);
    else if (tejon.estado == T_DUERME) {
        int k = (tejon.t % 60);
        sobre(tejon.x + k * 2, tejon.y + 620 + k * 4, tejon.z, "Z", C_CELESTE, 256 + k * 4);
        k = (tejon.t + 30) % 60;
        sobre(tejon.x + k * 2, tejon.y + 620 + k * 4, tejon.z, "z", C_CELESTE, 256 + k * 3);
    }
}
