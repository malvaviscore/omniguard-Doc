// Nivel 12, «Carga aérea»: viento que cambia, mangas, globos que llevan carga y el globo suelto de la credencial.
#include "perimetro.h"
#include "consola.h"
extern int g_cuadros;

#define PERIODO 360             // 12 s
#define VIENTO 10               // unidades por paso (1,2 m/s)
#define SUBE 14
#define VUELO 1024              // 4 m sobre donde se ató
#define VIDA 1200               // 40 s y se desinflan
#define GLOBOS 2

enum { G_LIBRE, G_CAJON, G_MAPACHE };

// a la vista de las pruebas
int g_viento, g_viento_falta, g_globo_n, g_globo_x, g_globo_y, g_globo_z, g_cred_x, g_cred_z, g_cred_y, g_cajon_g_x,
    g_cajon_g_y, g_cajon_g_z;

static const uint16_t rumbos[4] = { 1024, 0, 3072, 2048 };       // este, norte, oeste, sur
static const char *const nombres[4] = { "este", "norte", "oeste", "sur" };
static struct { uint8_t clase, cual; int x, y, z, alto, t; } globo[GLOBOS];
static int t_viento, ojo_t;
static int cred_x, cred_z, cred_x0, cred_z0, cred_y;

static int fase(void) { return (t_viento / PERIODO) % 4; }

int viento_rumbo(void) { return rumbos[fase()]; }

void viento_en(int x, int y, int z, int *dx, int *dy, int *dz)
{
    (void)x; (void)y; (void)z;
    *dx = *dy = *dz = 0;
    if (!g_niv || g_niv->num != 12) return;
    *dx = seno(viento_rumbo()) * VIENTO >> 12;
    *dz = coseno(viento_rumbo()) * VIENTO >> 12;
}

// ---------------------------------------------------------------- globos

static void globo_soltar(int k)
{
    if (globo[k].clase == G_CAJON) {
        Movil *m = &moviles[globo[k].cual];
        m->de_zona = 0; m->estado = CAJ_CAE; m->vy = 0;
    } else if (globo[k].clase == G_MAPACHE) {
        Mapache *m = &mapaches[globo[k].cual];
        m->estado = M_VUELA; m->t = 0; m->vx = m->vz = 0; m->vy = 0;
    }
    juego_efecto_en(SFX_GLOBO, globo[k].x, globo[k].z, 110);
    juego_nube(globo[k].x, globo[k].y + 400, globo[k].z, 8, 10, MOTA_CHISPA);
    globo[k].clase = G_LIBRE;
}

void globos_reponer(void)
{
    int k;
    for (k = 0; k < GLOBOS; k++) {
        if (globo[k].clase == G_CAJON) moviles[globo[k].cual].de_zona = 0;
        globo[k].clase = G_LIBRE;
    }
}

static int atado(int clase, int cual)
{
    int k;
    for (k = 0; k < GLOBOS; k++) if (globo[k].clase == clase && globo[k].cual == cual) return 1;
    return 0;
}

static void atar(int clase, int cual, int x, int y, int z)
{
    int k;
    for (k = 0; k < GLOBOS && globo[k].clase != G_LIBRE; k++) {}
    if (k == GLOBOS) { juego_aviso("Ya tiene dos cosas volando.", 70); return; }
    globo[k].clase = (uint8_t)clase; globo[k].cual = (uint8_t)cual;
    globo[k].x = x; globo[k].y = y; globo[k].z = z; globo[k].alto = y + VUELO; globo[k].t = 0;
    if (clase == G_CAJON) { moviles[cual].de_zona = 1; moviles[cual].estado = CAJ_QUIETO; moviles[cual].sostenido = 0; }
    else { mapaches[cual].estado = M_CAJON; mapaches[cual].t = 0; }
    beto_accion(B_APARATO);
    juego_efecto_en(SFX_GLOBO, x, z, 110);
}

void globos_usar(void)
{
    int i, fx = beto.x + (seno(beto.giro) * 190 >> 12), fz = beto.z + (coseno(beto.giro) * 190 >> 12);
    if (!beto.en_suelo) return;
    for (i = 0; i < n_mapaches; i++) {
        Mapache *m = &mapaches[i];
        if (m->estado == M_ENTREGADO || m->estado == M_BRAZOS || atado(G_MAPACHE, i)) continue;
        if (distancia(m->x - fx, m->z - fz) > 220 || ABS(m->y - beto.y) > 150) continue;
        if (m->estado != M_GALLETA && m->estado != M_ATURDIDO && m->estado != M_QUIETO) {
            juego_aviso("No se deja atar. Que primero esté comiendo.", 90);
            sonido_efecto(SFX_ERROR, 70, 0);
            return;
        }
        if (m->estado == M_GALLETA) galletas_quitar(m->galleta);
        atar(G_MAPACHE, i, m->x, m->y, m->z);
        return;
    }
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        if (m->tipo != MOV_CAJON || m->estado != CAJ_QUIETO || atado(G_CAJON, i) || ABS(m->y - beto.y) > 96) continue;
        if (distancia(m->x - fx, m->z - fz) > 420) continue;     // se ata también a través de una reja
        atar(G_CAJON, i, m->x, m->y, m->z);
        return;
    }
    juego_aviso("Póngase delante de un cajón o del mapache.", 70);
}

void globos_icono(int x, int y)
{
    video_rect(x + 7, y + 6, 10, 12, 228, 72, 62, CAPA_ADORNO);
    video_rect(x + 18, y + 9, 10, 12, 61, 107, 255, CAPA_ADORNO);
    video_rect(x + 12, y + 14, 10, 11, 246, 188, 46, CAPA_ADORNO - 1);
    video_rect(x + 16, y + 25, 2, 7, 240, 240, 240, CAPA_ADORNO);
}

// ¿Beto alcanza la cuerda de este globo?
static int a_mano(int k)
{
    return globo[k].clase != G_LIBRE && distancia(globo[k].x - beto.x, globo[k].z - beto.z) < 250
           && globo[k].y - beto.y > -200 && globo[k].y - beto.y < 2200 && globo[k].t > 20;   // la cuerda cuelga larga
}

static void globo_paso(int k)
{
    int x, z, nx, nz, medio, propio = -1, sube, dx = 0, dz = 0, vx, vy, vz;
    globo[k].t++;
    x = globo[k].x; z = globo[k].z;
    if (globo[k].clase == G_CAJON) { propio = globo[k].cual; medio = MEDIO_CAJON - 8; } else medio = 90;
    sube = ACOTAR(globo[k].alto - globo[k].y, -SUBE, SUBE);
    globo[k].y += sube;
    viento_en(x, globo[k].y, z, &vx, &vy, &vz);
    if (globo[k].t > 24) { dx += vx; dz += vz; }
    if (ventilador_sopla(x, z)) ventilador_empuje(x, z, &dx, &dz), ventilador_empuje(x, z, &dx, &dz);
    nx = x + dx; nz = z + dz;
    fisica_apartar(&nx, &nz, globo[k].y, medio, 300, propio);
    nx = ACOTAR(nx, 384, g_niv->ancho * 256 - 384);
    nz = ACOTAR(nz, 384, g_niv->alto * 256 - 384);
    globo[k].x = nx; globo[k].z = nz;
    if (globo[k].clase == G_CAJON) {
        Movil *m = &moviles[globo[k].cual];
        m->dx = nx - m->x; m->dz = nz - m->z;
        m->x = nx; m->z = nz; m->y = globo[k].y;
    } else {
        Mapache *m = &mapaches[globo[k].cual];
        if (m->estado != M_CAJON) { globo[k].clase = G_LIBRE; return; }
        m->x = nx; m->z = nz; m->y = globo[k].y; m->giro = (m->giro + 20) & 4095;
    }
    if (globo[k].t > VIDA) globo_soltar(k);
}

// Un cajón que vuela o cae nunca se traga a Beto: lo corre a un costado.
static void apartar_de_beto(const Movil *m)
{
    int lado = m->medio + RADIO_CUERPO, dx = beto.x - m->x, dz = beto.z - m->z;
    if (m->tipo != MOV_CAJON || ABS(dx) >= lado || ABS(dz) >= lado) return;
    if (m->y >= beto.y + ALTO_CUERPO || m->y + m->alto <= beto.y + 16) return;
    if (ABS(dx) > ABS(dz)) beto.x = m->x + (dx < 0 ? -lado : lado);
    else beto.z = m->z + (dz < 0 ? -lado : lado);
    beto.fx = beto.x << 4; beto.fz = beto.z << 4;
}

// ---------------------------------------------------------------- globo suelto de la credencial

// Lo lleva el mismo viento: da una vuelta en cuadrado de 14 m.
void globocred_iniciar(int i, const Objeto *o) { (void)i; cred_x0 = o->x; cred_z0 = o->z; cred_x = o->x; cred_z = o->z; cred_y = o->y + 1100; }

void globocred_paso(int i, const Objeto *o)
{
    int vx, vy, vz;
    (void)i; (void)o;
    if (t_viento % (PERIODO * 4) == 0) { cred_x = cred_x0; cred_z = cred_z0; }
    viento_en(cred_x, cred_y, cred_z, &vx, &vy, &vz);
    cred_x += vx; cred_z += vz;
    g_cred_x = cred_x; g_cred_z = cred_z; g_cred_y = cred_y;
    if (!g_credencial && distancia(cred_x - beto.x, cred_z - beto.z) < 260 && cred_y - beto.y > -200 && cred_y - beto.y < 520) {
        g_credencial = 1;
        sonido_efecto(SFX_CREDENCIAL, 127, 0);
        juego_aviso("Credencial recuperada.", 90);
        juego_nube(cred_x, cred_y, cred_z, 10, 8, MOTA_CHISPA);
    }
}

void globocred_dibujar(int i, const Objeto *o)
{
    (void)i; (void)o;
    if (g_credencial) return;
    sombra_dibujar(cred_x, nivel_piso(cred_x, cred_z), cred_z, 70);
    modelo_dibujar(MODELO_GLOBOCRED, cred_x, cred_y + (seno(g_tiempo_nivel * 60) * 20 >> 12), cred_z, g_tiempo_nivel * 12, 0, 256);
}

// La veleta: Cuadrado junto a una manga adelanta el cambio de viento, para no tener que esperarlo.
static int junto_a_manga(const Objeto *o)
{
    return distancia(o->x - beto.x, o->z - beto.z) < 240 && ABS(o->y - beto.y) < 180 && beto.en_suelo && !beto.cargando;
}

const char *manga_ayuda(int i, const Objeto *o)
{
    (void)i;
    return junto_a_manga(o) && !g_resuelto ? "Cuadrado: girar la veleta" : NULL;
}

int manga_usar(int i, const Objeto *o)
{
    (void)i;
    if (!junto_a_manga(o)) return 0;
    if (PERIODO - t_viento % PERIODO <= 45) return 1;
    t_viento = (t_viento / PERIODO + 1) * PERIODO - 45;
    beto_accion(B_APARATO);
    sonido_efecto(SFX_PALANCA, 100, 0);
    juego_aviso(fase() == 0 ? "La veleta cruje: viento al norte." : fase() == 1 ? "La veleta cruje: viento al oeste."
                : fase() == 2 ? "La veleta cruje: viento al sur." : "La veleta cruje: viento al este.", 60);
    return 1;
}

void manga_dibujar(int i, const Objeto *o)
{
    (void)i;
    modelo_dibujar(MODELO_TELA, o->x, o->y + 400, o->z, viento_rumbo() + (seno(g_tiempo_nivel * 300) * 40 >> 12), 0, 256);
}

// ---------------------------------------------------------------- el nivel

static int aire_gancho(int cam_giro)
{
    (void)cam_giro;
    if (g_planea && !beto.en_suelo) {           // con la sombrilla abierta (zona_planta.c) lo lleva el viento
        int dx, dy, dz, x, z;
        viento_en(beto.x, beto.y, beto.z, &dx, &dy, &dz);
        x = beto.x + dx; z = beto.z + dz;
        fisica_apartar(&x, &z, beto.y, RADIO_CUERPO, ALTO_CUERPO, -1);
        beto.fx += (x - beto.x) << 4; beto.fz += (z - beto.z) << 4;
        beto.x = x; beto.z = z;
    }
    return -1;
}

void aire_iniciar_nivel(void)
{
    int k;
    beto_gancho = aire_gancho;
    nivel_alcance = 2560;
    g_cosas_lejos = 2688; g_cosas_contorno = 960;
    t_viento = 0; ojo_t = 0;
    for (k = 0; k < GLOBOS; k++) globo[k].clase = G_LIBRE;
}

void aire_paso(void)
{
    int k, n = 0, i;
    t_viento++;
    g_viento = fase();
    g_viento_falta = PERIODO - t_viento % PERIODO;
    if (g_viento_falta == 90 && !g_resuelto) juego_aviso(fase() == 0 ? "Vigi: en 3 s el viento gira al norte." : fase() == 1 ? "Vigi: en 3 s el viento gira al oeste."
                                          : fase() == 2 ? "Vigi: en 3 s el viento gira al sur." : "Vigi: en 3 s el viento gira al este.", 60);
    if (g_viento_falta == PERIODO) sonido_efecto(SFX_SILBIDO_VUELO, 70, 0);
    for (k = 0; k < GLOBOS; k++) {
        if (globo[k].clase == G_LIBRE) continue;
        globo_paso(k);
        if (globo[k].clase == G_LIBRE) continue;
        if (a_mano(k) && (mando.nuevo & PAD_SQUARE)) { globo_soltar(k); mando.nuevo &= ~PAD_SQUARE; continue; }
        g_globo_x = globo[k].x; g_globo_y = globo[k].y; g_globo_z = globo[k].z; n++;
    }
    g_globo_n = n;
    for (i = 0; i < n_moviles; i++)
        if (moviles[i].estado == CAJ_CAE || atado(G_CAJON, i)) apartar_de_beto(&moviles[i]);
    for (i = 0; i < n_moviles; i++)
        if (moviles[i].tipo == MOV_CAJON) { g_cajon_g_x = moviles[i].x; g_cajon_g_y = moviles[i].y; g_cajon_g_z = moviles[i].z; break; }
    // Don Tejón mira al cielo: lo que flota dentro de su cono lo hace ir hasta abajo
    if (ojo_t) ojo_t--;
    if (!ojo_t && tejon.estado != T_AUSENTE && tejon.estado != T_DUERME && tejon.estado != T_PERSIGUE && !g_resuelto)
        for (k = 0; k < GLOBOS; k++) {
            int dx, dz;
            if (globo[k].clase == G_LIBRE) continue;
            dx = globo[k].x - tejon.x; dz = globo[k].z - tejon.z;
            if (distancia(dx, dz) < 3300 && ABS(diferencia_angulo(tejon.giro, angulo_de(dx, dz))) < 520) {
                tejon_oir(globo[k].x, tejon.y, globo[k].z, 6000);
                juego_aviso("Don Tejón vio algo volando.", 70);
                ojo_t = 60;
                break;
            }
        }
    // si llega antes que usted adonde cayó el mapache, se lo lleva de vuelta
    for (i = 0; i < n_mapaches; i++) {
        Mapache *m = &mapaches[i];
        if (m->estado != M_ATURDIDO && m->estado != M_QUIETO) continue;
        if (distancia(m->x - tejon.x, m->z - tejon.z) < 260 && ABS(m->y - tejon.y) < 200 && tejon.estado != T_ATRAPA
            && tejon.estado != T_DUERME && tejon.estado != T_AUSENTE && distancia(m->x - m->casa_x, m->z - m->casa_z) > 700) {
            mapache_soltar_en_casa(m);
            juego_efecto_en(SFX_RISA_BANDA, beto.x, beto.z, 100);
            juego_aviso("Don Tejón lo mandó de vuelta a su sitio.", 100);
        }
    }
    if (g_resuelto) {                   // remate: a Don Tejón se lo llevan los globos
        int t = g_t_resuelto;
        static int rx, rz;
        if (t < 40) { rx = beto.x + (seno(camara.giro + 300) * 560 >> 12); rz = beto.z + (coseno(camara.giro + 300) * 560 >> 12); }   // a la vista
        tejon.x = rx + (t > 60 ? seno(g_tiempo_nivel * 40 + g_cuadros * 30) * 90 >> 12 : 0);
        tejon.z = rz;
        tejon.y = nivel_piso(tejon.x, tejon.z) + (t > 40 ? (t - 40) * 7 : 0);
        tejon.estado = T_VIGILA; tejon.giro = (tejon.giro + (t > 40 ? 30 : 0)) & 4095;
        if (t == 40) { juego_efecto_en(SFX_GLOBO, beto.x, beto.z, 127); juego_aviso("Don Tejón: ¡Bájenme! ¡Tengo vértigo!", 110); }
    }
}

void aire_dibujar(void)
{
    int k;
    for (k = 0; k < GLOBOS; k++) {
        if (globo[k].clase == G_LIBRE) continue;
        sombra_dibujar(globo[k].x, suelo_en(globo[k].x, globo[k].z, globo[k].y - 80, 0, NULL), globo[k].z, 130);
        modelo_dibujar(MODELO_GLOBOS, globo[k].x, globo[k].y + (globo[k].clase == G_CAJON ? 256 : 120), globo[k].z, 0, 0, 256);
    }
    if (g_resuelto && g_t_resuelto > 30) modelo_dibujar(MODELO_GLOBOS, tejon.x, tejon.y + 560, tejon.z, 0, 0, 320);
    if (g_pantalla == P_JUEGO) {   // el viento, arriba: flecha según la cámara y cuánto falta para que cambie
        int a = viento_rumbo() - camara.giro, cx = 60, cy = 20, f = fase();
        video_tri(cx + (seno(a) * 11 >> 12), cy - (coseno(a) * 11 >> 12), cx + (seno(a + 1500) * 8 >> 12), cy - (coseno(a + 1500) * 8 >> 12),
                  cx + (seno(a - 1500) * 8 >> 12), cy - (coseno(a - 1500) * 8 >> 12), 150, 220, 255, CAPA_TEXTO);
        texto(76, 14, nombres[f], C_BLANCO, T_NORMAL);
        barra(76, 27, 40, PERIODO - t_viento % PERIODO, PERIODO, 150, 220, 255);
        video_rect_semi(44, 8, 78, 25, 10, 14, 30, CAPA_PANEL, 0);
    }
    for (k = 0; k < GLOBOS; k++)
        if (a_mano(k)) { juego_ayuda("Cuadrado: cortar la cuerda"); break; }
}
