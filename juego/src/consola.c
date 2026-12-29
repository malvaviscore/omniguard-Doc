#include <psxpad.h>
#include "consola.h"
#include "fichas.h"
#include "texto.h"
#include "mando.h"
#include "sonido.h"
#include "modelos.h"
#include "nivel.h"
#include "personajes.h"
#include "juego.h"
#include "hud.h"

int g_seleccion, g_pestana;
int g_total_insignias;
const char *g_nota;
int g_nota_t;
int g_vit_quien, g_vit_giro, g_vit_anim;      // a la vista de las pruebas

static int t, opcion, confirmando, cambiado;
static int marcado_t;                   // cuadros desde que cambió la selección (Vigi vuelve a hablar)
static int todo_abierto;                // solo para pruebas: L2+R2+Select en la consola
static int res_num, res_t, res_nuevas, res_record, res_zona;

static void fondo(void)
{
    video_fondo(5, 5, 5);
    video_pantalla_completa();
}

static void sonar(int sfx, int vol) { sonido_efecto(sfx, vol, 0); }

void pantalla_nota(void)
{
    if (!g_nota || g_nota_t <= 0) return;
    g_nota_t--;
    {
        int w = 304;                                    // ancho fijo: tapa toda la ayuda
        texto_capa(CAPA_AVISO);
        texto_centrado(160, 226, g_nota, C_AMBAR, T_NORMAL);      // tapa un momento la ayuda del pie
        video_marco(160 - w / 2, 221, w, 18, 150, 110, 30, CAPA_AVISO);
        video_rect(160 - w / 2 + 1, 222, w - 2, 16, 22, 17, 8, CAPA_AVISO);
    }
}

// ------------------------------------------------------------------ progreso

static int insignias_de(int num) { return progreso.nivel[num & 15].insignias; }
static int resuelto(int num) { return insignias_de(num) & INS_RESUELTO; }

static int contar(void)
{
    int i, n = 0, k;
    for (i = 0; i <= NIVEL_FINAL; i++)
        for (k = 0; k < 3; k++) n += insignias_de(i) >> k & 1;
    return n;
}

static int resueltos_zona(int z)
{
    int i, n = 0;
    for (i = 0; i < 3; i++) n += resuelto((z - 1) * 3 + 1 + i) != 0;
    return n;
}

static int zona_abierta(int z)
{
    if (todo_abierto) return 1;
    if (z == 1) return resuelto(NIVEL_PATIO) || progreso.salto;
    return resueltos_zona(z - 1) >= 2;
}

static int nivel_abierto(int num)
{
    int z;
    if (todo_abierto) return 1;
    if (num == NIVEL_PATIO) return 1;
    if (num == NIVEL_SECRETO) return contar() == 14 * 3;
    if (num == NIVEL_FINAL) {
        for (z = 1; z <= ZONAS; z++)
            if (resueltos_zona(z) < 2) return 0;
        return 1;
    }
    return zona_abierta(nivel_zona(num));
}

void consola_sincronizar(void)
{
    int i;
    for (i = 0; i < NIVELES_GUARDADOS; i++) g_insignias[i] = progreso.nivel[i].insignias;
    g_total_insignias = contar();
}

void consola_anotar_resultado(int num)
{
    Record *r;
    int antes_abierta[ZONAS + 1], z, seg = g_tiempo_nivel / 30, ganadas, antes;
    if (num >= NIVELES_JUEGO) return;           // el campo de pruebas no deja marca
    for (z = 1; z <= ZONAS; z++) antes_abierta[z] = zona_abierta(z);
    r = &progreso.nivel[num];
    ganadas = INS_RESUELTO | (g_visto ? 0 : INS_SIN_SER_VISTO) | (g_credencial ? INS_CREDENCIAL : 0);
    antes = r->insignias;
    res_nuevas = ganadas & ~antes;
    r->insignias = (uint8_t)(antes | ganadas);
    seg = ACOTAR(seg, 1, 65535);
    res_record = !r->tiempo || seg < r->tiempo;
    if (res_record) r->tiempo = (uint16_t)seg;
    r->atrapado = (uint8_t)MINIMO(255, r->atrapado + g_atrapado);
    progreso.ultimo = (uint8_t)num;
    res_zona = 0;
    for (z = 2; z <= ZONAS; z++)
        if (!antes_abierta[z] && zona_abierta(z)) res_zona = z;
    consola_sincronizar();
}

// ------------------------------------------------------------------ piezas

static void vigi_en(int x, int y, int ancho, int cara, int saludo)
{
    Vigi v;
    v.x = x; v.y = y; v.ancho = ancho; v.cara = cara; v.saludo = saludo;
    v.mira_x = seno(t * 17) >> 5; v.mira_y = seno(t * 29) >> 6;
    v.antena_r = 40; v.antena_g = 235; v.antena_b = 100;
    if (cara == CARA_PREOCUPADA) { v.antena_r = 250; v.antena_g = 180; v.antena_b = 30; }
    v.t = t;
    modelos_vigi(&v);
}

static void centrado(int cx, int y, const char *s, int color, int tam, int capa)
{
    texto_capa(capa);
    texto_centrado(cx, y, s, color, tam);
}

static void en(int x, int y, const char *s, int color, int capa)
{
    texto_capa(capa);
    texto(x, y, s, color, T_NORMAL);
}

// Caja de la marca: borde azul y fondo casi negro.
static void caja(int x, int y, int w, int h, int capa, int viva)
{
    video_marco(x, y, w, h, viva ? 61 : 34, viva ? 107 : 52, viva ? 255 : 110, capa);
    video_rect(x + 1, y + 1, w - 2, h - 2, 10, 13, 28, capa + 1);
}

// Un personaje de verdad dentro de un recuadro de la pantalla, parado en (cx, piso).
static void figura_en(int quien, int cx, int piso, int lejos, int anim, int giro)
{
    static Figura fig;
    static int quien_puesto = -1;
    Camara c;
    if (quien != quien_puesto) { figura_iniciar(&fig, quien); quien_puesto = quien; }
    figura_anim(&fig, anim);
    fig.expr = EXPR_CONTENTA;
    figura_paso(&fig, 256);
    c.x = 0; c.z = -lejos; c.y = -120; c.giro = 0; c.cabeceo = 0;
    video_ventana(cx - 60, piso - 120 * 200 / lejos - 60, 120, 120, 200);
    video_camara(&c);
    figura_dibujar(&fig, 0, 0, 0, giro);
    video_pantalla_completa();
}

// ------------------------------------------------------------------ vista previa: una postal de cada zona

#define V_X 207
#define V_Y 50
#define V_W 106
#define V_H 84
#define FONDO_POSTAL (OT_N - 100)       // detrás de las figuras 3D

static void ojos(int x, int y, int fase, int capa)
{
    if (((t + fase) % 150) < 6) return;
    video_rect(x, y, 3, 3, 255, 238, 120, capa);
    video_rect(x + 6, y, 3, 3, 255, 238, 120, capa);
}

static void postal(int num, int existe)
{
    int x = V_X, y = V_Y, w = V_W, h = V_H, i;
    int c = FONDO_POSTAL, z = nivel_zona(num);
    video_marco(x - 1, y - 1, w + 2, h + 2, 61, 107, 255, CAPA_PANEL);
    if (!existe) {                      // señal sin contenido: nieve y barras
        for (i = 0; i < 70; i++) {
            int r = (int)(azar() % (unsigned)(w - 3)), s = (int)(azar() % (unsigned)(h - 2)), g = 60 + (int)(azar() & 63);
            video_rect(x + r, y + s, 3, 2, g, g, g + 30, c);
        }
        video_degradado(x, y, w, h, RGB(16, 20, 40), RGB(8, 10, 22), c + 1);
        centrado(x + w / 2, y + 30, "EN PREPARACIÓN", C_CELESTE, T_NORMAL, CAPA_ADORNO);
        centrado(x + w / 2, y + 46, "sin señal", C_GRIS, T_NORMAL, CAPA_ADORNO);
        video_rect_semi(x + 4, y + 26, w - 8, 34, 4, 6, 16, CAPA_PANEL - 1, 0);
        return;
    }
    if (num == NIVEL_SECRETO) {
        for (i = 0; i < 4; i++) ojos(x + 14 + i * 24, y + 20 + (i & 1) * 22, i * 37, c);
        video_degradado(x, y, w, h, RGB(30, 8, 50), RGB(4, 2, 10), c + 1);
        figura_en(MODELO_BETO, x + w / 2, y + h - 6, 1500, ANIM_SIGILO, 2048 + (seno(t * 20) >> 4));
    } else if (num == NIVEL_FINAL) {    // la guarida
        figura_en(MODELO_TEJON, x + w / 2, y + h - 4, 2300, (t % 200) < 150 ? ANIM_QUIETO : ANIM_CELEBRAR, 2048);
        for (i = 0; i < 3; i++) ojos(x + 6 + i * 44, y + 14 + (i & 1) * 9, i * 41, c);
        video_rect(x, y + h - 12, w, 12, 74, 46, 40, c + 2);
        video_tri(x, y + h - 12, x + 30, y + h - 12, x, y + 8, 46, 26, 34, c + 2);
        video_tri(x + w, y + h - 12, x + w - 34, y + h - 12, x + w, y + 14, 46, 26, 34, c + 2);
        video_degradado(x, y, w, h, RGB(90, 30, 40), RGB(30, 10, 24), c + 3);
    } else if (z == 1) {                // bodega: estantes, cajas y portón
        figura_en(MODELO_MAPACHE, x + 72, y + h - 6, 960, ANIM_USAR, 2048 + 400);
        for (i = 0; i < 3; i++) {
            video_rect(x + 8, y + 14 + i * 18, 40, 3, 110, 70, 40, c);
            video_rect(x + 11 + i * 3, y + 4 + i * 18, 13, 10, 232, 172, 88, c);
            video_rect(x + 29 - i * 2, y + 6 + i * 18, 12, 8, 190, 128, 60, c);
        }
        video_rect(x + 8, y + 4, 3, 62, 80, 50, 34, c + 1);
        video_rect(x + 45, y + 4, 3, 62, 80, 50, 34, c + 1);
        for (i = 0; i < 5; i++) video_rect(x + 62, y + 10 + i * 8, 38, 2, 150, 160, 180, c + 1);
        video_rect(x + 60, y + 6, 42, 48, 108, 118, 142, c + 2);
        video_rect(x, y + h - 16, w, 16, 150, 130, 108, c + 3);
        video_degradado(x, y, w, h, RGB(88, 150, 224), RGB(196, 224, 244), c + 4);
    } else if (z == 2) {                // oficinas: ventanal, escritorio y planta
        figura_en(MODELO_MAPACHE, x + 30, y + h - 8, 1000, ANIM_CELEBRAR, 2048 - 300);
        video_rect(x + 52, y + 44, 48, 5, 170, 108, 70, c);
        video_rect(x + 56, y + 49, 4, 22, 120, 74, 48, c);
        video_rect(x + 92, y + 49, 4, 22, 120, 74, 48, c);
        video_rect(x + 68, y + 28, 20, 15, 40, 48, 70, c);
        video_rect(x + 70, y + 30, 16, 11, 120, 220, 210, c - 1);
        video_tri(x + 8, y + 52, x + 26, y + 52, x + 17, y + 26, 66, 160, 96, c + 1);
        video_rect(x + 12, y + 52, 11, 12, 206, 110, 76, c + 1);
        for (i = 0; i < 3; i++) video_marco(x + 6 + i * 34, y + 6, 30, 34, 240, 244, 250, c + 1);
        for (i = 0; i < 3; i++) video_degradado(x + 7 + i * 34, y + 7, 28, 32, RGB(150, 204, 240), RGB(214, 236, 248), c + 2);
        video_rect(x, y + h - 14, w, 14, 96, 108, 150, c + 3);
        video_rect(x, y, w, h, 232, 224, 204, c + 4);
    } else if (z == 3) {                // planta: tuberías, caldera y vapor
        figura_en(MODELO_MAPACHE, x + 80, y + h - 6, 960, ANIM_QUIETO, 2048 + 200);
        for (i = 0; i < 4; i++) {
            int s = (t * 2 + i * 23) % 60, r = 3 + s / 9;
            video_rect_semi(x + 36 - r / 2 + (seno(s * 90 + i * 900) * 5 >> 12), y + 34 - s / 2, r + 2, r, 120, 130, 140, c - 1, 1);
        }
        video_rect(x + 14, y + 36, 36, 34, 214, 122, 52, c);
        video_rect(x + 18, y + 30, 28, 6, 236, 150, 70, c);
        video_rect(x + 24, y + 48, 16, 12, (t & 8) ? 255 : 230, (t & 8) ? 190 : 150, 40, c - 2);
        video_rect(x, y + 14, w, 7, 66, 170, 170, c + 1);
        video_rect(x + 58, y + 14, 7, 56, 52, 140, 142, c + 1);
        video_rect(x + 30, y + 14, 7, 18, 52, 140, 142, c + 1);
        video_rect(x, y + h - 14, w, 14, 110, 104, 108, c + 2);
        video_degradado(x, y, w, h, RGB(24, 58, 70), RGB(80, 122, 122), c + 3);
    } else if (z == 4) {                // perímetro: atardecer, lomas y cerca
        figura_en(MODELO_MAPACHE, x + 40, y + h - 6, 960, ANIM_CAMINAR, 2048 - 700);
        for (i = 0; i < 8; i++) {
            video_rect(x + 4 + i * 14, y + 52, 3, 16, 120, 76, 66, c);
        }
        video_rect(x, y + 56, w, 2, 150, 96, 80, c);
        video_rect(x, y + h - 14, w, 14, 156, 138, 62, c + 1);
        video_tri(x, y + 70, x + 70, y + 70, x + 30, y + 38, 116, 78, 140, c + 2);
        video_tri(x + 40, y + 70, x + w, y + 70, x + 82, y + 44, 140, 90, 140, c + 2);
        video_rect(x + 68, y + 20, 18, 18, 255, 222, 130, c + 3);
        video_degradado(x, y, w, h, RGB(92, 66, 148), RGB(255, 184, 128), c + 4);
    } else {                            // patio de práctica: pasto, arbusto y el Tejón de cartón
        figura_en(MODELO_BETO, x + 28, y + h - 6, 1500, (t % 220) < 90 ? ANIM_CELEBRAR : ANIM_QUIETO, 2048 - 200);
        video_rect(x + 82, y + 40, 3, 30, 150, 104, 60, c);
        video_rect(x + 70, y + 24, 27, 24, 190, 150, 96, c);
        video_rect(x + 80, y + 24, 7, 24, 236, 232, 220, c - 1);
        video_rect(x + 73, y + 31, 4, 4, 40, 26, 20, c - 2);
        video_rect(x + 90, y + 31, 4, 4, 40, 26, 20, c - 2);
        video_tri(x + 50, y + 70, x + 72, y + 70, x + 61, y + 48, 52, 150, 70, c - 3);
        video_rect(x, y + h - 14, w, 14, 108, 178, 80, c + 1);
        video_degradado(x, y, w, h, RGB(78, 140, 220), RGB(196, 226, 246), c + 2);
    }
}

// ------------------------------------------------------------------ título

int pantalla_titulo(void)
{
    int paseo;
    t++;
    fondo();
    video_escudo(139, 8, 42, 46, 128, CAPA_PANEL);
    texto_grande(160, 62, "OmniGuard", C_BLANCO, 520);
    texto_grande(162, 64, "OmniGuard", C_AZUL, 520);        // sombra: lo agregado después queda detrás
    centrado(160, 100, "Operación Mapache", C_CELESTE, T_TITULO, CAPA_TEXTO);
    video_rect(70, 122, 180, 1, 61, 107, 255, CAPA_PANEL);
    vigi_en(160, 162, 66, CARA_NORMAL, (t % 240) < 70);
    // un mapache cruza de punta a punta y Beto espera que se pulse algo
    paseo = (t * 2) % 640;
    if (paseo < 360) figura_en(MODELO_MAPACHE, -20 + paseo, 218, 1000, ANIM_CAMINAR, 1024);
    else figura_en(MODELO_BETO, 340 - (paseo - 360), 218, 1700, ANIM_CORRER, 3072);
    if ((t / 24) & 1 || t < 30) centrado(160, 198, "Pulse START", C_BLANCO, T_TITULO, CAPA_TEXTO);
    centrado(160, 222, "Parque Industrial Ejemplo - turno noche", C_GRIS, T_NORMAL, CAPA_TEXTO);
    video_degradado(0, 120, 320, 120, RGB(5, 5, 5), RGB(14, 22, 52), CAPA_FONDO);
    pantalla_nota();
    if (mando.nuevo & (PAD_START | PAD_CROSS)) { sonar(SFX_ACEPTAR, 100); return ACC_SI; }
    return ACC_NADA;
}

// ------------------------------------------------------------------ consola

#define FILAS_MAX 6

static int filas(int *f)
{
    int i, n = 0;
    for (i = 0; i < 3; i++) f[n++] = g_pestana * 3 + 1 + i;
    f[n++] = NIVEL_PATIO;
    f[n++] = NIVEL_FINAL;
    if (contar() == 14 * 3 || todo_abierto) f[n++] = NIVEL_SECRETO;
    return n;
}

static int fila_y(int i) { return i < 3 ? 62 + i * 19 : 126 + (i - 3) * 14 + (i > 3 ? 3 * (i - 3) : 0); }

void consola_entrar(void)
{
    int u = progreso.ultimo;
    consola_sincronizar();
    marcado_t = 0;
    if (g_seleccion == NIVEL_PRUEBAS) g_seleccion = 0;
    // al entrar por primera vez, donde quedó
    if (!t || (u && g_seleccion == 0 && !resuelto(0))) g_seleccion = u < NIVELES_JUEGO ? u : 0;
    if (nivel_zona(g_seleccion)) g_pestana = nivel_zona(g_seleccion) - 1;
}

static void cambiar_pestana(int d)
{
    int fila_zona = nivel_zona(g_seleccion) ? (g_seleccion - 1) % 3 : 0;
    g_pestana = (g_pestana + ZONAS + d) % ZONAS;
    g_seleccion = g_pestana * 3 + 1 + fila_zona;
    marcado_t = 0;
    sonar(SFX_SELECCION, 90);
}

static const char *motivo_cerrado(int num)
{
    int z = nivel_zona(num);
    if (num == NIVEL_FINAL) return "Cerrada. Resuelva dos alertas de cada zona y Don Tejón lo atenderá.";
    if (z == 1) return "Cerrada. Pase por el Patio de práctica, o pulse Cuadrado para saltarlo.";
    if (z == 2) return "Cerrada. Resuelva dos alertas de la Bodega y abro las Oficinas.";
    if (z == 3) return "Cerrada. Resuelva dos alertas de las Oficinas y abro la Planta.";
    return "Cerrada. Resuelva dos alertas de la Planta y abro el Perímetro.";
}

int pantalla_consola(void)
{
    int f[FILAS_MAX], n, i, k, donde = 0, num, existe, abierto;
    char s[40];
    t++;
    marcado_t++;
    fondo();
    if (mando.repetido & (PAD_LEFT | PAD_L1)) cambiar_pestana(-1);
    if (mando.repetido & (PAD_RIGHT | PAD_R1)) cambiar_pestana(1);
    n = filas(f);
    for (i = 0; i < n; i++)
        if (f[i] == g_seleccion) donde = i;
    if (mando.repetido & (PAD_UP | PAD_DOWN)) {
        donde = (donde + ((mando.repetido & PAD_UP) ? n - 1 : 1)) % n;
        marcado_t = 0;
        sonar(SFX_SELECCION, 90);
    }
    num = g_seleccion = f[donde];
    existe = nivel_indice(num) >= 0;
    abierto = nivel_abierto(num);
    // cabecera
    video_escudo(10, 7, 14, 16, 128, CAPA_ADORNO);
    en(29, 11, "OmniGuard", C_BLANCO, CAPA_TEXTO);
    en(100, 11, "Alertas", C_AZUL, CAPA_TEXTO);
    fraccion_texto(s, "Insignias ", contar(), 14 * 3);
    texto_derecha(310, 11, s, C_AMBAR, T_NORMAL);
    // pestañas de zona
    for (i = 0; i < ZONAS; i++) {
        int x = 10 + i * 76, si = i == g_pestana;
        centrado(x + 36, 34, zonas_pestana[i], si ? C_BLANCO : zona_abierta(i + 1) ? C_CELESTE : C_GRIS, T_NORMAL, CAPA_TEXTO);
        video_rect(x, 29, 72, 17, si ? 36 : 14, si ? 66 : 18, si ? 168 : 38, CAPA_PANEL);
        if (si) video_rect(x, 45, 72, 2, 61, 107, 255, CAPA_ADORNO);
    }
    video_rect(10, 46, 300, 1, 30, 44, 96, CAPA_PANEL);
    // filas
    for (i = 0; i < n; i++) {
        int q = f[i], y = fila_y(i), si = i == donde, ab = nivel_abierto(q), ex = nivel_indice(q) >= 0;
        const char *nom = q == NIVEL_SECRETO ? "Origen desconocido" : fichas[q].nombre;
        if (i < 3) {
            char num_s[4];
            texto_numero(num_s, q, 1);
            en(9, y, num_s, C_AZUL, CAPA_TEXTO);
        }
        en(i < 3 ? 22 : 9, y, nom, !ab || !ex ? C_GRIS : si ? C_BLANCO : C_CELESTE, CAPA_TEXTO);
        if (ex && ab)
            for (k = 0; k < 3; k++) insignia(189 + k * 6, y + 4, 3, k, insignias_de(q) >> k & 1, CAPA_ADORNO);
        else if (!ab) {                                     // candado
            video_marco(191, y - 1, 7, 7, 110, 124, 170, CAPA_ADORNO);
            video_rect(189, y + 4, 11, 7, 110, 124, 170, CAPA_ADORNO);
        }
        if (si) {
            video_marco(6, y - 4, 199, i < 3 ? 17 : 16, 88, 134, 255, CAPA_PANEL);
            video_rect(7, y - 3, 197, i < 3 ? 15 : 14, 24, 40, 96, CAPA_PANEL + 1);
        }
    }
    video_rect(10, 119, 188, 1, 30, 44, 96, CAPA_PANEL);
    // postal y marca
    postal(num, existe);
    if (existe && abierto && progreso.nivel[num].tiempo) {
        char *p = texto_copiar(s, "Mejor ");
        reloj(p, progreso.nivel[num].tiempo);
        centrado(V_X + V_W / 2, 140, s, C_CELESTE, T_NORMAL, CAPA_TEXTO);
    } else centrado(V_X + V_W / 2, 140, nivel_zona(num) ? zonas_nombre[nivel_zona(num) - 1] : "Turno especial", C_GRIS, T_NORMAL, CAPA_TEXTO);
    // Vigi presenta la alerta
    {
        const char *habla = !existe ? "Esa alerta todavía está en preparación. Le aviso apenas tenga imagen."
                          : !abierto ? motivo_cerrado(num) : fichas[num].presenta;
        texto_capa(CAPA_TEXTO);
        texto_parrafo(68, 180, 236, habla, C_BLANCO, marcado_t * 3);
        caja(62, 172, 250, 49, CAPA_PANEL, 0);
        video_tri(62, 190, 62, 200, 55, 195, 34, 52, 110, CAPA_PANEL);
        vigi_en(32, 198, 42, !existe || !abierto ? CARA_PREOCUPADA : resuelto(num) ? CARA_FELIZ : CARA_NORMAL, marcado_t < 45);
    }
    centrado(160, 227, "Equis: abrir    L1/R1: zona    Select: opciones", C_GRIS, T_NORMAL, CAPA_TEXTO);
    pantalla_nota();

    if ((mando.puesto & (PAD_L2 | PAD_R2)) == (PAD_L2 | PAD_R2)) {       // atajos para pruebas
        if (mando.nuevo & PAD_SELECT) { todo_abierto = 1; sonar(SFX_CREDENCIAL, 90); return ACC_NADA; }
        if (mando.nuevo & PAD_SQUARE && nivel_indice(NIVEL_PRUEBAS) >= 0) { g_seleccion = NIVEL_PRUEBAS; return ACC_SI; }
        if (mando.nuevo & PAD_TRIANGLE) return ACC_VITRINA;
        return ACC_NADA;
    }
    if ((mando.nuevo & PAD_SQUARE) && nivel_zona(num) == 1 && !abierto) {
        progreso.salto = 1;
        sonar(SFX_PUERTA, 100);
        marcado_t = 0;
        return ACC_GUARDAR;
    }
    if (mando.nuevo & PAD_CROSS) {
        if (!existe || !abierto) { sonar(SFX_ERROR, 90); marcado_t = 0; return ACC_NADA; }
        sonar(SFX_ACEPTAR, 100);
        return ACC_SI;
    }
    if (mando.nuevo & PAD_SELECT) { opcion = 0; confirmando = 0; cambiado = 0; return ACC_OPCIONES; }
    return ACC_NADA;
}

// ------------------------------------------------------------------ instrucciones

void instrucciones_entrar(void) { marcado_t = 0; }

int pantalla_instrucciones(void)
{
    int num = g_seleccion, idx = nivel_indice(num), k, z = nivel_zona(num);
    const char *objetivo, *nombre, *aparatos;
    static const char *const cuales[3] = { "Resuelto", "Sin ser visto", "Credencial" };
    t++;
    marcado_t++;
    fondo();
    if (idx < 0) return ACC_VOLVER;
    nombre = num < NIVELES_JUEGO ? fichas[num].nombre : niveles[idx]->nombre;
    objetivo = niveles[idx]->objetivo[0] ? niveles[idx]->objetivo : num < NIVELES_JUEGO ? fichas[num].objetivo : "Pruebe los movimientos.";
    aparatos = num < NIVELES_JUEGO ? fichas[num].aparatos : "Todos los que haya";
    centrado(160, 18, num == NIVEL_PATIO ? "Instrucción" : z ? zonas_nombre[z - 1] : "Turno especial", C_AZUL, T_NORMAL, CAPA_TEXTO);
    centrado(160, 36, nombre, C_BLANCO, T_TITULO, CAPA_TEXTO);
    video_rect(60, 57, 200, 1, 61, 107, 255, CAPA_PANEL);
    en(30, 70, "Objetivo", C_CELESTE, CAPA_TEXTO);
    texto_parrafo(96, 70, 200, objetivo, C_BLANCO, 999);
    en(30, 100, "Aparatos", C_CELESTE, CAPA_TEXTO);
    texto_parrafo(96, 100, 200, aparatos, C_BLANCO, 999);
    en(30, 120, "Ayuda", C_CELESTE, CAPA_TEXTO);
    texto_parrafo(96, 120, 200, "Select: pista. Start: pausa y controles.", C_GRIS, 999);
    for (k = 0; k < 3 && num < NIVELES_JUEGO; k++) {
        int x = 70 + k * 90, si = insignias_de(num) >> k & 1;
        insignia(x, 156, 9, k, si, CAPA_ADORNO);
        centrado(x, 171, cuales[k], si ? C_BLANCO : C_GRIS, T_NORMAL, CAPA_TEXTO);
    }
    vigi_en(34, 214, 34, CARA_NORMAL, marcado_t < 60);
    centrado(176, 209, "Equis: empezar     Círculo: volver", C_BLANCO, T_NORMAL, CAPA_TEXTO);
    caja(16, 10, 288, 180, CAPA_PANEL + 2, 1);
    if (mando.nuevo & (PAD_CROSS | PAD_START)) { sonar(SFX_ACEPTAR, 100); return ACC_SI; }
    if (mando.nuevo & (PAD_CIRCLE | PAD_TRIANGLE)) { sonar(SFX_SELECCION, 80); return ACC_VOLVER; }
    return ACC_NADA;
}

// ------------------------------------------------------------------ resultado

#define T_INSIGNIA(k) (20 + (k) * 24)
#define T_LISTO T_INSIGNIA(3)

void resultado_entrar(int num)
{
    res_num = num;
    res_t = 0;
    if (num >= NIVELES_JUEGO) { res_nuevas = res_record = res_zona = 0; }
}

int pantalla_resultado(void)
{
    static const char *const nombres[3] = { "Resuelto", "Sin ser visto", "Credencial" };
    char s[48];
    int i, b = g_insignias[res_num & 15];
    const char *frase = res_num < NIVELES_JUEGO ? fichas[res_num].celebra : "Buen turno.";
    int ganadas = INS_RESUELTO | (g_visto ? 0 : INS_SIN_SER_VISTO) | (g_credencial ? INS_CREDENCIAL : 0);
    t++;
    res_t++;
    video_pantalla_completa();
    centrado(160, 22, "Alerta resuelta", C_VERDE, T_TITULO, CAPA_AVISO);
    for (i = 0; i < 3; i++) {
        int x = 76 + i * 84, si = b >> i & 1, d = res_t - T_INSIGNIA(i);
        if (d == 0 && si) sonido_efecto((ganadas >> i & 1) ? SFX_CREDENCIAL : SFX_PLACA, 110, (i - 1) * 60);
        if (d < 0) continue;
        insignia(x, 58, 13 + (d < 8 ? 8 - d : 0), i, si, CAPA_FRENTE);
        centrado(x, 80, nombres[i], si ? C_BLANCO : C_GRIS, T_NORMAL, CAPA_AVISO);
        if (res_nuevas >> i & 1 && (t & 16)) centrado(x, 92, "¡Nueva!", C_AMBAR, T_NORMAL, CAPA_AVISO);
    }
    if (res_t >= T_LISTO) {
        char *p = texto_copiar(s, "Tiempo ");
        reloj(p, g_tiempo_nivel / 30);
        while (*p) p++;
        if (res_record) texto_copiar(p, "  ¡mejor marca!");
        centrado(160, 108, s, C_CELESTE, T_NORMAL, CAPA_AVISO);
        p = texto_copiar(s, "Veces atrapado: ");
        texto_numero(p, g_atrapado, 1);
        centrado(160, 122, s, C_CELESTE, T_NORMAL, CAPA_AVISO);
        if (res_zona) {
            p = texto_copiar(s, "Zona abierta: ");
            texto_copiar(p, zonas_nombre[res_zona - 1]);
            centrado(160, 136, s, (t & 16) ? C_AMBAR : C_BLANCO, T_NORMAL, CAPA_AVISO);
        }
        texto_capa(CAPA_AVISO);
        texto_parrafo(86, 152, 204, frase, C_BLANCO, (res_t - T_LISTO) * 3);
        centrado(160, 195, "Equis: consola     Cuadrado: repetir", C_GRIS, T_NORMAL, CAPA_AVISO);
    }
    vigi_en(52, 166, 40, CARA_FELIZ, 1);
    video_marco(20, 12, 280, 200, 61, 107, 255, CAPA_FONDO_UI);
    video_rect(21, 13, 278, 198, 10, 13, 28, CAPA_FONDO_UI + 1);
    if (res_t < T_LISTO) {
        if (res_t > 4 && (mando.nuevo & PAD_CROSS)) res_t = T_LISTO;
        return ACC_NADA;
    }
    if (mando.nuevo & PAD_CROSS) { sonar(SFX_ACEPTAR, 100); return ACC_SI; }
    if (mando.nuevo & PAD_SQUARE) { sonar(SFX_ACEPTAR, 100); return ACC_REINICIAR; }
    return ACC_NADA;
}

// ------------------------------------------------------------------ opciones

static void opcion_menu(int y, const char *s, int elegida, int ancho)
{
    centrado(160, y, s, elegida ? C_BLANCO : C_GRIS, T_NORMAL, CAPA_TEXTO);
    if (elegida) {
        video_marco(160 - ancho / 2, y - 5, ancho, 18, 88, 134, 255, CAPA_PANEL - 1);
        video_rect(160 - ancho / 2 + 1, y - 4, ancho - 2, 16, 24, 40, 96, CAPA_PANEL - 1);
    }
}

static int mover_opcion(int n)
{
    if (mando.repetido & PAD_UP) { opcion = (opcion + n - 1) % n; sonar(SFX_SELECCION, 90); }
    if (mando.repetido & PAD_DOWN) { opcion = (opcion + 1) % n; sonar(SFX_SELECCION, 90); }
    return opcion;
}

enum { O_SONIDO, O_INVERTIR, O_AYUDA, O_INTRO, O_CREDITOS, O_BORRAR, O_VOLVER, O_TOTAL };

int pantalla_opciones(void)
{
    static const char *const sonidos[3] = { "Sonido: todo", "Sonido: solo efectos", "Sonido: apagado" };
    const char *textos[O_TOTAL];
    int i, toca = mando.nuevo & (PAD_CROSS | PAD_LEFT | PAD_RIGHT);
    t++;
    fondo();
    video_panel(40, 20, 240, 206, CAPA_PANEL);
    if (confirmando) {
        mover_opcion(2);
        centrado(160, 40, "Borrar progreso", C_AMBAR, T_TITULO, CAPA_TEXTO);
        texto_parrafo(62, 72, 200, "¿Borrar su progreso? Solo cambia el archivo de este juego. No se toca nada más de la tarjeta.", C_BLANCO, 999);
        opcion_menu(146, "No, conservarlo", opcion == 0, 170);
        opcion_menu(170, "Sí, borrar", opcion == 1, 170);
        if (mando.nuevo & PAD_CIRCLE) { confirmando = 0; opcion = O_BORRAR; }
        if (mando.nuevo & PAD_CROSS) {
            sonar(SFX_ACEPTAR, 100);
            confirmando = 0;
            if (opcion == 1) {
                uint8_t sonido = progreso.sonido, inv = progreso.invertir, ayuda = progreso.ayuda;
                guardado_vacio();
                progreso.sonido = sonido; progreso.invertir = inv; progreso.ayuda = ayuda;
                opcion = O_BORRAR;
                consola_sincronizar();
                g_seleccion = 0;
                return ACC_GUARDAR;
            }
            opcion = O_BORRAR;
        }
        return ACC_NADA;
    }
    mover_opcion(O_TOTAL);
    centrado(160, 32, "Opciones", C_BLANCO, T_TITULO, CAPA_TEXTO);
    textos[O_SONIDO] = sonidos[progreso.sonido];
    textos[O_INVERTIR] = progreso.invertir ? "Invertir giro de cámara: sí" : "Invertir giro de cámara: no";
    textos[O_AYUDA] = progreso.ayuda ? "Ayuda: sí" : "Ayuda: no";
    textos[O_INTRO] = "Ver la introducción";
    textos[O_CREDITOS] = "Créditos";
    textos[O_BORRAR] = "Borrar progreso";
    textos[O_VOLVER] = "Volver";
    for (i = 0; i < O_TOTAL; i++) opcion_menu(60 + i * 20, textos[i], opcion == i, 210);
    centrado(160, 208, opcion == O_AYUDA ? "Don Tejón más lento y ve 30 % menos." : "Equis: elegir    Círculo: volver",
             C_GRIS, T_NORMAL, CAPA_TEXTO);
    if (opcion == O_SONIDO && toca) {
        progreso.sonido = (uint8_t)((progreso.sonido + ((mando.nuevo & PAD_LEFT) ? 2 : 1)) % 3);
        sonido_modo(progreso.sonido);
        sonar(SFX_ACEPTAR, 100);
        cambiado = 1;
    } else if (opcion == O_INVERTIR && toca) {
        progreso.invertir ^= 1;
        sonar(SFX_ACEPTAR, 100);
        cambiado = 1;
    } else if (opcion == O_AYUDA && toca) {
        progreso.ayuda ^= 1;
        sonar(SFX_ACEPTAR, 100);
        cambiado = 1;
    } else if (mando.nuevo & PAD_CROSS) {
        if (opcion == O_INTRO) { sonar(SFX_ACEPTAR, 100); return ACC_INTRO; }
        if (opcion == O_CREDITOS) { sonar(SFX_ACEPTAR, 100); return ACC_CREDITOS; }
        if (opcion == O_BORRAR) { confirmando = 1; opcion = 0; sonar(SFX_ALERTA, 80); return ACC_NADA; }
    }
    if ((mando.nuevo & (PAD_CIRCLE | PAD_START | PAD_SELECT)) || ((mando.nuevo & PAD_CROSS) && opcion == O_VOLVER)) {
        sonar(SFX_ACEPTAR, 80);
        if (cambiado) { cambiado = 0; return ACC_GUARDAR; }
        return ACC_VOLVER;
    }
    return ACC_NADA;
}

// ------------------------------------------------------------------ pausa y controles

#define PAUSA_TOTAL 5

void pantalla_pausa_entrar(void) { opcion = 0; }

int pantalla_pausa(void)
{
    static const char *const s[PAUSA_TOTAL] = { "Continuar", "Volver al punto de control", "Reiniciar nivel", "Controles", "Salir" };
    static const int acc[PAUSA_TOTAL] = { ACC_VOLVER, ACC_PUNTO, ACC_REINICIAR, ACC_CONTROLES, ACC_SALIR };
    int i;
    mover_opcion(PAUSA_TOTAL);
    centrado(160, 46, "Pausa", C_BLANCO, T_TITULO, CAPA_AVISO);
    for (i = 0; i < PAUSA_TOTAL; i++) centrado(160, 76 + i * 22, s[i], opcion == i ? C_BLANCO : C_GRIS, T_NORMAL, CAPA_AVISO);
    video_marco(56, 71 + opcion * 22, 208, 19, 88, 134, 255, CAPA_FRENTE);
    video_rect(57, 72 + opcion * 22, 206, 17, 24, 40, 96, CAPA_FRENTE);
    video_marco(44, 34, 232, 156, 61, 107, 255, CAPA_TEXTO + 1);
    video_rect(45, 35, 230, 154, 10, 13, 28, CAPA_TEXTO + 1);
    video_rect_semi(0, 0, 320, 240, 0, 0, 0, CAPA_TEXTO + 2, 0);
    if (mando.nuevo & (PAD_START | PAD_CIRCLE)) return ACC_VOLVER;
    if (mando.nuevo & PAD_CROSS) {
        sonar(SFX_ACEPTAR, 90);
        return acc[opcion];
    }
    return ACC_NADA;
}

void controles_entrar(void) { marcado_t = 0; }

int pantalla_controles(void)
{
    static const char *const filas_c[][2] = {
        { "Cruceta / palanca", "Mover" }, { "Equis", "Saltar y aceptar" }, { "Cuadrado", "Agarrar, soltar y empujar" },
        { "Círculo", "Usar el aparato o volver" }, { "Triángulo", "Consola: cámaras y plano" }, { "L1 (mantener)", "Sigilo" },
        { "R1 (mantener)", "Correr" }, { "L2 y R2", "Girar la vista" }, { "Círculo + cruceta", "Elegir aparato" },
        { "Select", "Pedir una pista" }, { "Start", "Pausa" },
    };
    int i;
    t++;
    marcado_t++;
    video_pantalla_completa();
    centrado(160, 14, "Controles", C_BLANCO, T_TITULO, CAPA_AVISO);
    for (i = 0; i < 11; i++) {
        en(24, 40 + i * 15, filas_c[i][0], C_CELESTE, CAPA_AVISO);
        en(140, 40 + i * 15, filas_c[i][1], C_BLANCO, CAPA_AVISO);
    }
    centrado(160, 214, "Círculo: volver", C_GRIS, T_NORMAL, CAPA_AVISO);
    video_marco(16, 6, 288, 226, 61, 107, 255, CAPA_TEXTO + 1);
    video_rect(17, 7, 286, 224, 10, 13, 28, CAPA_TEXTO + 1);
    video_rect_semi(0, 0, 320, 240, 0, 0, 0, CAPA_TEXTO + 2, 0);
    if (marcado_t > 2 && (mando.nuevo & (PAD_CIRCLE | PAD_CROSS | PAD_START))) { sonar(SFX_SELECCION, 80); return ACC_VOLVER; }
    return ACC_NADA;
}

// ------------------------------------------------------------------ créditos (sin nombres de personas)

static int cred_y;

void creditos_entrar(void) { cred_y = 0; }

int pantalla_creditos(void)
{
    static const struct { const char *s; uint8_t color, salto; } l[] = {
        { "OmniGuard", C_AZUL, 20 }, { "Operación Mapache", C_BLANCO, 34 },
        { "Guardia de turno", C_CELESTE, 14 }, { "Beto", C_BLANCO, 24 },
        { "Dueño de la siesta", C_CELESTE, 14 }, { "Don Tejón", C_BLANCO, 24 },
        { "Intrusos", C_CELESTE, 14 }, { "La banda de mapaches", C_BLANCO, 24 },
        { "Central de alertas", C_CELESTE, 14 }, { "Vigi", C_BLANCO, 24 },
        { "Escenarios", C_CELESTE, 14 }, { "Bodega, Oficinas,", C_BLANCO, 14 }, { "Planta y Perímetro", C_BLANCO, 24 },
        { "Música y efectos", C_CELESTE, 14 }, { "Originales, sintetizados para este juego", C_BLANCO, 24 },
        { "Letra Rajdhani", C_GRIS, 14 }, { "Hecho con PSn00bSDK", C_GRIS, 34 },
        { "Ningún mapache salió lastimado.", C_VERDE, 16 }, { "Las galletas, sí.", C_VERDE, 50 },
        { "Gracias por cuidar el parque.", C_AMBAR, 20 },
    };
    int i, y = 232 - cred_y / 2, fin;
    t++;
    fondo();
    cred_y += (mando.puesto & (PAD_CROSS | PAD_DOWN)) ? 4 : 1;
    for (i = 0; i < (int)(sizeof(l) / sizeof(l[0])); i++) {
        if (y > 18 && y < 204) centrado(160, y, l[i].s, l[i].color, i < 2 ? T_TITULO : T_NORMAL, CAPA_TEXTO);
        y += l[i].salto;
    }
    fin = y < 110;
    vigi_en(32, 214, 34, CARA_FELIZ, 1);
    centrado(176, 222, "Start: volver     Equis: más rápido", C_GRIS, T_NORMAL, CAPA_TEXTO);
    figura_en(MODELO_MAPACHE, 288, 214, 900, ANIM_CELEBRAR, 2048);
    if ((mando.nuevo & (PAD_START | PAD_CIRCLE)) || fin) return ACC_VOLVER;
    return ACC_NADA;
}

// ------------------------------------------------------------------ personajes de cerca

static Figura vit;
static int vit_objetivo;

void vitrina_entrar(void)
{
    g_vit_quien = 0; g_vit_giro = vit_objetivo = 2048; g_vit_anim = ANIM_QUIETO;
    figura_iniciar(&vit, 0);
}

int pantalla_vitrina(void)
{
    static const char *const nombres[3] = { "Beto", "Don Tejón", "Mapache" };
    static const char *const anims[ANIM_TOTAL] = { "quieto", "sigilo quieto", "sigilo", "caminar", "correr", "saltar", "caer",
        "aterrizar", "colgado", "trepar", "empujar", "arrastrar", "carga quieto", "carga caminar", "lanzar", "usar",
        "escondido", "atrapado", "celebrar", "sentado", "empujar quieto" };
    static const int16_t dist[3] = { 660, 960, 420 }, alto[3] = { 310, 420, 190 };
    static const uint8_t exprs[4] = { EXPR_NEUTRA, EXPR_CONTENTA, EXPR_ASUSTADA, EXPR_ENOJADA };
    static int expr;
    Camara c;
    int q;
    t++;
    video_fondo(150, 196, 236);
    video_pantalla_completa();
    if (mando.nuevo & PAD_UP) { g_vit_quien = (g_vit_quien + 2) % 3; figura_iniciar(&vit, g_vit_quien); }
    if (mando.nuevo & PAD_DOWN) { g_vit_quien = (g_vit_quien + 1) % 3; figura_iniciar(&vit, g_vit_quien); }
    if (mando.nuevo & PAD_LEFT) vit_objetivo = (vit_objetivo + 512) & 4095;
    if (mando.nuevo & PAD_RIGHT) vit_objetivo = (vit_objetivo - 512) & 4095;
    g_vit_giro = (g_vit_giro + ACOTAR(diferencia_angulo(g_vit_giro, vit_objetivo), -128, 128)) & 4095;
    if (mando.nuevo & PAD_CROSS) g_vit_anim = (g_vit_anim + 1) % ANIM_TOTAL;
    if (mando.nuevo & PAD_SQUARE) g_vit_anim = (g_vit_anim + ANIM_TOTAL - 1) % ANIM_TOTAL;
    if (mando.nuevo & PAD_TRIANGLE) expr = (expr + 1) & 3;
    q = g_vit_quien;
    figura_anim(&vit, g_vit_anim);
    vit.expr = exprs[expr];
    if (!figura_termino(&vit)) figura_paso(&vit, 256);
    else if (!(t % 45)) figura_reiniciar_anim(&vit, g_vit_anim);
    else figura_paso(&vit, 0);
    c.x = 0; c.z = -dist[q]; c.y = -alto[q]; c.giro = 0; c.cabeceo = 150;
    video_camara(&c);
    sombra_dibujar(0, 0, 0, q == 1 ? 210 : q == 0 ? 100 : 80);
    figura_dibujar(&vit, 0, 0, 0, g_vit_giro);
    video_degradado(0, 0, 320, 240, RGB(96, 156, 232), RGB(214, 236, 248), CAPA_FONDO);
    texto_centrado(160, 16, nombres[q], C_BLANCO, T_TITULO);
    video_rect_semi(100, 11, 120, 24, 10, 16, 36, CAPA_PANEL, 0);
    texto_centrado(160, 214, anims[g_vit_anim], C_BLANCO, T_NORMAL);
    video_rect_semi(90, 209, 140, 20, 10, 16, 36, CAPA_PANEL, 0);
    if (mando.nuevo & PAD_CIRCLE) return ACC_VOLVER;
    return ACC_NADA;
}

void pantalla_aviso_mando(void)
{
    texto_capa(CAPA_AVISO);
    texto_centrado(160, 106, "Mando desconectado", C_AMBAR, T_TITULO);
    texto_capa(CAPA_AVISO);
    texto_centrado(160, 132, "Conecte el mando en el puerto 1.", C_BLANCO, T_NORMAL);
    video_marco(48, 92, 224, 62, 200, 150, 40, CAPA_AVISO);
    video_rect(49, 93, 222, 60, 14, 12, 10, CAPA_AVISO);
}

void pantalla_guardando(const char *s)
{
    fondo();
    video_escudo(142, 60, 36, 40, 128, CAPA_PANEL);
    texto_centrado(160, 126, s, C_BLANCO, T_NORMAL);
}
