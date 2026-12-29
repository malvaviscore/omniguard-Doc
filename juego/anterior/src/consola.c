#include <psxpad.h>
#include "consola.h"
#include "texto.h"
#include "mando.h"
#include "sonido.h"
#include "modelos.h"

const Mision *const misiones[N_MISIONES] = { &mision_intruso, &mision_acceso, &mision_humo, &mision_perimetro };

int g_seleccion, g_nocturno;
const char *g_nota;
int g_nota_t;

static int t, t_alerta, opcion, confirmando, cambiado;
static const char *comentario;
static int t_comentario, cara_comentario;
static const char *const letras_calif[5] = { "-", "C", "B", "A", "S" };
static const int color_calif[5] = { C_GRIS, C_GRIS, C_CELESTE, C_VERDE, C_AMBAR };

static int resueltas(void)
{
    int i, n = 0;
    for (i = 0; i < N_MISIONES; i++) n += progreso.record[i][g_nocturno].calificacion > 0;
    return n;
}

int turno_disponible(void)
{
    int i;
    for (i = 0; i < N_MISIONES; i++)
        if (!progreso.record[i][0].calificacion) return 0;
    return 1;
}

static void fondo(void)
{
    video_fondo(5, 6, 12);
    video_pantalla_completa();
}

void pantalla_nota(void)
{
    if (!g_nota || g_nota_t <= 0) return;
    g_nota_t--;
    {
        int w = texto_ancho(g_nota, T_NORMAL) + 20;
        texto_capa(CAPA_AVISO);
        texto_centrado(160, 217, g_nota, C_AMBAR, T_NORMAL);
        video_marco(160 - w / 2, 212, w, 18, 150, 110, 30, CAPA_FRENTE);
        video_rect(160 - w / 2 + 1, 213, w - 2, 16, 22, 17, 8, CAPA_FRENTE);
    }
}

// ------------------------------------------------------------------ título

static void vigi_en(int x, int y, int ancho, int cara, int saludo, int alerta, int mx, int my)
{
    Vigi v;
    v.x = x; v.y = y; v.ancho = ancho; v.cara = cara; v.saludo = saludo;
    v.mira_x = mx; v.mira_y = my;
    v.antena_r = alerta ? 255 : 40; v.antena_g = alerta ? 160 : 235; v.antena_b = alerta ? 30 : 100;
    v.t = t;
    modelos_vigi(&v);
}

int pantalla_titulo(void)
{
    int i;
    t++;
    fondo();
    video_escudo(137, 13, 46, 51, 128, CAPA_PANEL);
    texto_grande(160, 68, "OmniGuard", C_BLANCO, 520);
    texto_grande(162, 70, "OmniGuard", C_AZUL, 520);        // sombra: lo agregado después queda detrás
    texto_centrado(160, 106, "Turno de noche", C_CELESTE, T_TITULO);
    video_rect(34, 112, 50, 1, 61, 107, 255, CAPA_PANEL);
    video_rect(236, 112, 50, 1, 61, 107, 255, CAPA_PANEL);
    vigi_en(160, 167, 74, CARA_NORMAL, (t % 240) < 70, 1, seno(t * 17) >> 5, seno(t * 29) >> 6);
    if ((t / 24) & 1 || t < 30) texto_centrado(160, 196, "Pulse START", C_BLANCO, T_TITULO);
    for (i = 0; i < 6; i++)
        video_rect(0, 196 + i * 8, 320, 1, 12 + i, 16 + i * 2, 34 + i * 5, CAPA_FONDO_UI);
    video_degradado(0, 96, 320, 144, RGB(5, 6, 12), RGB(14, 22, 52), CAPA_FONDO_UI + 1);
    pantalla_nota();
    if (mando.nuevo & (PAD_START | PAD_CROSS)) { sonido_efecto(SFX_ACEPTAR, 100, 0); return ACC_SI; }
    return ACC_NADA;
}

// ------------------------------------------------------------------ consola

void consola_comentario(const char *s, int cara)
{
    comentario = s;
    cara_comentario = cara;
    t_comentario = 0;
}

void consola_entrar(void)
{
    t_alerta = 0;
    t_comentario = 0;
    sonido_musica(TEMA_CONSOLA);
}

int turno_completo(int noche)
{
    int i;
    for (i = 0; i < N_MISIONES; i++)
        if (!progreso.record[i][noche].calificacion) return 0;
    return 1;
}

static void barra_superior(void)
{
    char hora[12];
    int s = 1 * 3600 + 52 * 60 + (int)(video_vsyncs() / 60), k;
    k = texto_numero(hora, (s / 3600) % 24, 2);
    hora[k++] = ':'; texto_numero(hora + k, s / 60 % 60, 2);
    video_escudo(15, 12, 15, 17, 128, CAPA_ADORNO);
    texto(34, 16, "OmniGuard", C_BLANCO, T_NORMAL);
    video_rect(101, 14, 1, 13, 60, 84, 160, CAPA_PANEL);
    if (g_nota && g_nota_t > 0) { g_nota_t--; texto(108, 16, g_nota, C_AMBAR, T_NORMAL); }     // el aviso de la tarjeta
    else texto(108, 16, "Parque Industrial Ejemplo", C_GRIS, T_NORMAL);
    texto_derecha(305, 16, hora, C_CELESTE, T_NORMAL);
    video_rect(14, 31, 292, 1, 34, 52, 110, CAPA_PANEL);
}

static void tarjeta_alerta(int i, int y)
{
    const Mision *m = misiones[i];
    const Record *r = &progreso.record[i][g_nocturno];
    int sel = i == g_seleccion;
    int cr = m->prioridad == 1 ? 232 : m->prioridad == 2 ? 232 : 90;
    int cg = m->prioridad == 1 ? 62 : m->prioridad == 2 ? 160 : 130;
    int cb = m->prioridad == 1 ? 62 : m->prioridad == 2 ? 36 : 255;
    char num[2];
    num[0] = (char)('0' + m->prioridad); num[1] = 0;
    texto_centrado(23, y + 5, num, C_BLANCO, T_NORMAL);
    video_rect(19, y + 3, 9, 13, cr * 3 / 5, cg * 3 / 5, cb * 3 / 5, CAPA_ADORNO);
    texto(33, y + 4, m->titulo, sel ? C_BLANCO : C_CELESTE, T_NORMAL);
    texto(33, y + 16, m->modulo, C_GRIS, T_NORMAL);
    if (r->calificacion) {
        texto_derecha(179, y + 16, letras_calif[r->calificacion], color_calif[r->calificacion], T_NORMAL);
        // si el módulo es largo no entra «Resuelto»: se muestra «Nota»
        if (texto_ancho(m->modulo, T_NORMAL) <= 70) texto_derecha(167, y + 16, "Resuelto", C_VERDE, T_NORMAL);
    } else texto_derecha(179, y + 16, "Nuevo", C_AMBAR, T_NORMAL);
    video_rect(15, y + 1, 2, 27, cr, cg, cb, CAPA_ADORNO);
    video_marco(14, y, 169, 29, sel ? 88 : 30, sel ? 134 : 40, sel ? 255 : 74, CAPA_PANEL);
    video_degradado(15, y + 1, 167, 27, sel ? RGB(26, 40, 86) : RGB(13, 17, 32), sel ? RGB(16, 24, 54) : RGB(9, 11, 22), CAPA_PANEL);
}

static void marco_camara(void)
{
    const Mision *m = misiones[g_seleccion];
    Rect r = { 188, 49, 116, 84 };
    int i;
    texto(187, 37, m->lugar, C_BLANCO, T_NORMAL);
    if (!m->iniciar) texto_centrado(246, 136, "En preparación", C_AMBAR, T_NORMAL);
    else texto_centrado(246, 136, "Equis: atender", C_VERDE, T_NORMAL);
    video_marco(r.x - 2, r.y - 2, r.w + 4, r.h + 4, 61, 107, 255, CAPA_ADORNO);
    if ((t / 20) & 1) video_rect(r.x + r.w - 9, r.y + 4, 5, 5, 255, 60, 60, CAPA_ADORNO);
    video_rayas(r.x, r.y + 1, r.w, r.h - 1, 3, 14, 14, 10, CAPA_ADORNO, 2);
    video_rect_semi(r.x, r.y + (t % (r.h - 6)), r.w, 6, 10, 14, 26, CAPA_ADORNO, 1);
    if (t_alerta < 10) {          // cambio de cámara: un instante de interferencia
        for (i = 0; i < 70; i++) {
            uint32_t z = azar();
            int v = 40 + (z & 95);
            video_rect(r.x + (z >> 8) % (r.w - 12), r.y + (z >> 16) % (r.h - 2), 3 + ((z >> 24) & 7), 2, v, v, v, CAPA_FRENTE);
        }
    }
    m->vista_previa(&r, t);
}

static void panel_vigi(void)
{
    const Mision *m = misiones[g_seleccion];
    const Record *r = &progreso.record[g_seleccion][g_nocturno];
    int pendientes = N_MISIONES - resueltas(), cara = CARA_NORMAL, lineas;
    const char *s;
    if (comentario && t_comentario < 320) {
        t_comentario++;
        s = comentario;
        cara = cara_comentario;
    } else {
        comentario = 0;
        if (r->calificacion) s = "Esta alerta quedó resuelta. Puede repetirla para mejorar la calificación.";
        else if (!m->iniciar) s = m->lineas_vigi[(t_alerta / 210) % m->n_lineas];
        else s = m->lineas_vigi[(t_alerta / 210) % m->n_lineas];
    }
    lineas = comentario ? t_comentario : t_alerta % 210;
    texto_parrafo(97, 180, 204, s, C_BLANCO, lineas * 2);
    video_marco(91, 175, 215, 53, 40, 60, 130, CAPA_PANEL);
    video_degradado(92, 176, 213, 51, RGB(14, 20, 42), RGB(8, 10, 22), CAPA_PANEL);
    video_tri(92, 193, 84, 199, 92, 205, 40, 60, 130, CAPA_ADORNO);
    vigi_en(50, 205, 56, cara, cara == CARA_FELIZ && t_comentario < 150, pendientes > 0,
            220, g_seleccion * 70 - 120);
}

int pantalla_consola(void)
{
    int i, pendientes;
    char linea[40];
    char *p;
    t++;
    t_alerta++;
    fondo();
    if (mando.repetido & PAD_UP) { g_seleccion = (g_seleccion + N_MISIONES - 1) % N_MISIONES; t_alerta = 0; comentario = 0; sonido_efecto(SFX_SELECCION, 90, 0); }
    if (mando.repetido & PAD_DOWN) { g_seleccion = (g_seleccion + 1) % N_MISIONES; t_alerta = 0; comentario = 0; sonido_efecto(SFX_SELECCION, 90, 0); }
    if (turno_disponible() && (mando.nuevo & (PAD_L1 | PAD_R1))) { g_nocturno ^= 1; sonido_efecto(SFX_ALERTA, 80, 0); }

    barra_superior();
    pendientes = N_MISIONES - resueltas();
    p = texto_copiar(linea, g_nocturno ? "Noche · " : "Alertas · ");
    if (pendientes) {
        p += texto_numero(p, pendientes, 1);
        texto_copiar(p, pendientes == 1 ? " pendiente" : " pendientes");
    } else texto_copiar(p, "todo resuelto");
    texto(15, 37, linea, pendientes ? C_AMBAR : C_VERDE, T_NORMAL);
    for (i = 0; i < N_MISIONES; i++) tarjeta_alerta(i, 49 + i * 30);
    marco_camara();
    panel_vigi();
    if (turno_disponible()) {          // interruptor de turno
        texto(188, 148, "L1/R1", C_GRIS, T_NORMAL);
        texto(222, 148, "Día", g_nocturno ? C_GRIS : C_AMBAR, T_NORMAL);
        texto_derecha(305, 148, "Noche", g_nocturno ? C_CELESTE : C_GRIS, T_NORMAL);
        video_rect(g_nocturno ? 255 : 245, 149, 8, 8, 230, 235, 255, CAPA_TEXTO);
        video_marco(243, 147, 22, 12, 88, 134, 255, CAPA_ADORNO);
        video_rect(244, 148, 20, 10, g_nocturno ? 40 : 90, g_nocturno ? 60 : 66, g_nocturno ? 150 : 30, CAPA_PANEL);
    }
    texto_derecha(305, 161, "Select: opciones", C_GRIS, T_NORMAL);

    if (mando.nuevo & PAD_CROSS) {
        if (misiones[g_seleccion]->iniciar) { sonido_efecto(SFX_ACEPTAR, 100, 0); return ACC_SI; }
        sonido_efecto(SFX_ERROR, 80, 0);
        consola_comentario("Esta alerta todavía está en preparación. Por ahora atienda la de video.", CARA_PREOCUPADA);
        t_comentario = 0;
    }
    if (mando.nuevo & (PAD_SELECT | PAD_START)) {
        sonido_efecto(SFX_ACEPTAR, 90, 0);
        opcion = 0; confirmando = 0; cambiado = 0;
        return ACC_OPCIONES;
    }
    return ACC_NADA;
}

// ------------------------------------------------------------------ menús

static void opcion_menu(int y, const char *s, int elegida, int ancho)
{
    texto_centrado(160, y, s, elegida ? C_BLANCO : C_GRIS, T_NORMAL);
    if (elegida) {
        video_marco(160 - ancho / 2, y - 5, ancho, 19, 88, 134, 255, CAPA_PANEL - 1);
        video_rect(160 - ancho / 2 + 1, y - 4, ancho - 2, 17, 24, 40, 96, CAPA_PANEL - 1);
    }
}

static int mover_opcion(int n)
{
    if (mando.repetido & PAD_UP) { opcion = (opcion + n - 1) % n; sonido_efecto(SFX_SELECCION, 90, 0); }
    if (mando.repetido & PAD_DOWN) { opcion = (opcion + 1) % n; sonido_efecto(SFX_SELECCION, 90, 0); }
    return opcion;
}

int pantalla_opciones(void)
{
    static const char *const sonidos[3] = { "Sonido: todo", "Sonido: solo efectos", "Sonido: apagado" };
    t++;
    fondo();
    video_panel(44, 34, 232, 172, CAPA_PANEL);
    if (confirmando) {
        mover_opcion(2);
        texto_centrado(160, 50, "Borrar progreso", C_AMBAR, T_TITULO);
        texto_parrafo(62, 78, 200, "¿Borrar su progreso? Solo cambia el archivo de este juego; no se tocan otros datos de la tarjeta.", C_BLANCO, 999);
        opcion_menu(146, "No, conservarlo", opcion == 0, 170);
        opcion_menu(170, "Sí, borrar", opcion == 1, 170);
        if (mando.nuevo & PAD_CIRCLE) { confirmando = 0; opcion = 1; }
        if (mando.nuevo & PAD_CROSS) {
            sonido_efecto(SFX_ACEPTAR, 100, 0);
            if (opcion == 1) {
                int s = progreso.sonido;
                guardado_vacio();
                progreso.sonido = (uint8_t)s;
                g_nocturno = 0;
                confirmando = 0;
                return ACC_GUARDAR;
            }
            confirmando = 0;
            opcion = 1;
        }
        return ACC_NADA;
    }
    mover_opcion(3);
    texto_centrado(160, 52, "Opciones", C_BLANCO, T_TITULO);
    opcion_menu(90, sonidos[progreso.sonido], opcion == 0, 180);
    opcion_menu(116, "Borrar progreso", opcion == 1, 180);
    opcion_menu(142, "Volver", opcion == 2, 180);
    texto_centrado(160, 184, "Equis: elegir    Círculo: volver", C_GRIS, T_NORMAL);
    if (opcion == 0 && (mando.nuevo & (PAD_CROSS | PAD_LEFT | PAD_RIGHT))) {
        progreso.sonido = (uint8_t)((progreso.sonido + ((mando.nuevo & PAD_LEFT) ? 2 : 1)) % 3);
        sonido_modo(progreso.sonido);
        sonido_efecto(SFX_ACEPTAR, 100, 0);
        cambiado = 1;
    } else if ((mando.nuevo & PAD_CROSS) && opcion == 1) {
        confirmando = 1;
        opcion = 0;
        sonido_efecto(SFX_ALERTA, 80, 0);
        return ACC_NADA;
    }
    if ((mando.nuevo & (PAD_CIRCLE | PAD_START | PAD_SELECT)) || ((mando.nuevo & PAD_CROSS) && opcion == 2)) {
        sonido_efecto(SFX_ACEPTAR, 80, 0);
        if (cambiado) { cambiado = 0; return ACC_GUARDAR; }
        return ACC_VOLVER;
    }
    return ACC_NADA;
}

int pantalla_instrucciones(void)
{
    const Mision *m = misiones[g_seleccion];
    int i, y;
    static int ti, ultimo;
    if (video_vsyncs() - (uint32_t)ultimo > 12) ti = 0;
    ultimo = (int)video_vsyncs();
    ti++;
    t++;
    fondo();
    texto(16, 17, m->titulo, C_BLANCO, T_TITULO);
    {   // con un título largo, el lugar no entra al lado
        const char *lugar = g_nocturno ? "Noche" : m->lugar;
        if (16 + texto_ancho(m->titulo, T_TITULO) + 10 + texto_ancho(lugar, T_NORMAL) <= 304)
            texto_derecha(304, 17, lugar, C_GRIS, T_NORMAL);
    }
    video_rect(14, 37, 292, 1, 61, 107, 255, CAPA_PANEL);
    vigi_en(42, 77, 50, CARA_NORMAL, ti < 45, 1, 220, -20);
    texto_parrafo(84, 48, 218, m->objetivo, C_BLANCO, ti * 2);
    {
        int x = texto(84, 78, "Tiempo disponible: ", C_AMBAR, T_NORMAL);
        texto(x, 78, m->tiempo[g_nocturno], C_BLANCO, T_NORMAL);
    }
    video_marco(76, 43, 230, 53, 40, 60, 130, CAPA_PANEL);
    video_degradado(77, 44, 228, 51, RGB(14, 20, 42), RGB(8, 10, 22), CAPA_PANEL);
    y = 108;
    for (i = 0; i < m->n_controles; i++, y += 16) {
        texto(30, y, m->controles[i * 2], C_CELESTE, T_NORMAL);
        texto(148, y, m->controles[i * 2 + 1], C_BLANCO, T_NORMAL);
        video_rect(26, y + 12, 268, 1, 22, 30, 58, CAPA_PANEL);
    }
    texto_centrado(160, 214, "Equis: comenzar    Círculo: volver", C_VERDE, T_NORMAL);
    if (ti > 8 && (mando.nuevo & PAD_CROSS)) { sonido_efecto(SFX_ACEPTAR, 100, 0); return ACC_SI; }
    if (mando.nuevo & PAD_CIRCLE) { sonido_efecto(SFX_SELECCION, 90, 0); return ACC_VOLVER; }
    return ACC_NADA;
}

static int t_res;

void pantalla_resultado_entrar(void)
{
    t_res = 0;
    opcion = 0;
}

int pantalla_resultado(const Resultado *r)
{
    int gano = r->calificacion > 0, i, puntos;
    char linea[32];
    char *p;
    t++;
    t_res++;
    fondo();
    texto_centrado(160, 17, gano ? "Alerta resuelta" : "Alerta sin resolver", gano ? C_VERDE : C_ROJO, T_TITULO);
    video_rect(14, 38, 292, 1, gano ? 50 : 150, gano ? 170 : 50, gano ? 100 : 56, CAPA_PANEL);

    if (gano) {
        texto_grande(56, 57, letras_calif[r->calificacion], color_calif[r->calificacion], t_res < 12 ? 900 - t_res * 30 : 540);
        video_marco(30, 46, 52, 48, 88, 134, 255, CAPA_PANEL);
        video_degradado(31, 47, 50, 46, RGB(20, 30, 66), RGB(8, 10, 22), CAPA_PANEL);
        puntos = r->puntaje * MINIMO(t_res, 40) / 40;
        texto(98, 50, "Puntaje", C_GRIS, T_NORMAL);
        texto_numero(linea, puntos, 1);
        texto(162, 48, linea, C_BLANCO, T_TITULO);
    } else {
        texto(98, 50, "No se registra puntaje.", C_GRIS, T_NORMAL);
    }
    texto(98, 70, "Tiempo", C_GRIS, T_NORMAL);
    p = linea + texto_numero(linea, r->tiempo / 60, 1);
    *p++ = ':';
    texto_numero(p, r->tiempo % 60, 2);
    texto(162, 68, linea, C_BLANCO, T_TITULO);
    for (i = 0; i < r->n_detalle; i++) texto(98, 85 + i * 11, r->detalle[i], C_CELESTE, T_NORMAL);

    vigi_en(52, 143, 54, gano ? CARA_FELIZ : CARA_PREOCUPADA, gano, !gano, 150, 0);
    texto_parrafo(100, 127, 196, r->comentario, C_BLANCO, t_res * 2);
    video_marco(92, 121, 214, 42, 40, 60, 130, CAPA_PANEL);
    video_degradado(93, 122, 212, 40, RGB(14, 20, 42), RGB(8, 10, 22), CAPA_PANEL);

    mover_opcion(2);
    if (!gano) {
        opcion_menu(173, "Reintentar", opcion == 0, 180);
        opcion_menu(192, "Volver a la consola", opcion == 1, 180);
    } else {
        opcion_menu(173, "Volver a la consola", opcion == 0, 180);
        opcion_menu(192, "Reintentar", opcion == 1, 180);
    }
    pantalla_nota();
    if (t_res > 25 && (mando.nuevo & PAD_CROSS)) {
        sonido_efecto(SFX_ACEPTAR, 100, 0);
        return (opcion == 0) == !gano ? ACC_REINICIAR : ACC_SALIR;
    }
    return ACC_NADA;
}

void pantalla_pausa_entrar(void) { opcion = 0; }

int pantalla_pausa(void)
{
    mover_opcion(3);
    texto_capa(CAPA_AVISO);
    texto_centrado(160, 68, "Pausa", C_BLANCO, T_TITULO);
    {
        static const char *const s[3] = { "Continuar", "Reiniciar", "Volver a la consola" };
        int i;
        for (i = 0; i < 3; i++) {
            texto_capa(CAPA_AVISO);
            texto_centrado(160, 102 + i * 26, s[i], opcion == i ? C_BLANCO : C_GRIS, T_NORMAL);
        }
        video_marco(70, 97 + opcion * 26, 180, 19, 88, 134, 255, CAPA_FRENTE);
        video_rect(71, 98 + opcion * 26, 178, 17, 24, 40, 96, CAPA_FRENTE);
    }
    video_marco(56, 54, 208, 128, 61, 107, 255, CAPA_TEXTO + 1);
    video_rect(57, 55, 206, 126, 10, 13, 28, CAPA_TEXTO + 1);
    video_rect_semi(0, 0, 320, 240, 0, 0, 0, CAPA_TEXTO + 2, 0);
    if (mando.nuevo & (PAD_START | PAD_CIRCLE)) return ACC_VOLVER;
    if (mando.nuevo & PAD_CROSS) {
        sonido_efecto(SFX_ACEPTAR, 90, 0);
        return opcion == 0 ? ACC_VOLVER : opcion == 1 ? ACC_REINICIAR : ACC_SALIR;
    }
    return ACC_NADA;
}

static int t_cierre;

void cierre_entrar(void) { t_cierre = 0; }

int pantalla_turno(int noche)
{
    int i;
    t++;
    t_cierre++;
    fondo();
    texto_centrado(160, 16, noche ? "Turno nocturno completo" : "Turno completo", C_VERDE, T_TITULO);
    video_rect(14, 38, 292, 1, 50, 170, 100, CAPA_PANEL);
    for (i = 0; i < N_MISIONES; i++) {
        int c = progreso.record[i][noche].calificacion, y = 48 + i * 22;
        if (t_cierre < 10 + i * 8) continue;          // van entrando una a una
        texto(30, y + 3, misiones[i]->titulo, C_BLANCO, T_NORMAL);
        texto_derecha(290, y, letras_calif[c], color_calif[c], T_TITULO);
        video_rect(24, y + 17, 272, 1, 22, 30, 58, CAPA_PANEL);
    }
    vigi_en(46 + (noche ? 0 : seno(t * 90) * 4 >> 12), 172 + (seno(t * 170) * 5 >> 12), 58, CARA_FELIZ, 1, 0,
            seno(t * 60) >> 4, 0);
    texto_parrafo(96, 148, 206, noche ? "Cuatro alertas de noche y el parque en calma. Fue un gusto hacer el turno con usted."
                                      : "Parque Industrial Ejemplo sin novedades. Se habilitó el Turno nocturno: L1 o R1 en la consola.",
                  C_BLANCO, t_cierre * 2);
    video_marco(88, 141, 218, 62, 40, 60, 130, CAPA_PANEL);
    video_degradado(89, 142, 216, 60, RGB(14, 20, 42), RGB(8, 10, 22), CAPA_PANEL);
    if (t_cierre > 45) {
        texto_centrado(160, 214, "Equis: continuar", C_VERDE, T_NORMAL);
        if (mando.nuevo & PAD_CROSS) { sonido_efecto(SFX_ACEPTAR, 100, 0); return ACC_SI; }
    }
    return ACC_NADA;
}

int pantalla_creditos(void)
{
    t++;
    t_cierre++;
    fondo();
    video_escudo(140, 38, 40, 46, 128, CAPA_PANEL);
    texto_centrado(160, 100, "OmniGuard: Turno de noche", C_BLANCO, T_TITULO);
    texto_centrado(160, 130, "Juego casero para una consola clásica", C_CELESTE, T_NORMAL);
    texto_centrado(160, 156, "Gracias por cuidar el parque.", C_GRIS, T_NORMAL);
    vigi_en(160, 190 + (seno(t * 110) * 3 >> 12), 34, CARA_FELIZ, 1, 0, 0, 0);
    if (t_cierre > 60) {
        texto_centrado(160, 218, "Equis: volver a la consola", C_VERDE, T_NORMAL);
        if (mando.nuevo & PAD_CROSS) { sonido_efecto(SFX_ACEPTAR, 100, 0); return ACC_SI; }
    }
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
