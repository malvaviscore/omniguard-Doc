// Control de acceso: «Tarjeta no válida». Portería con torniquete; se compara la tarjeta presentada con la
// ficha del sistema y con la persona, y se autoriza o se deniega. A veces alguien intenta forzar la puerta.
#include <psxpad.h>
#include "mision.h"
#include "hud.h"
#include "mundo.h"
#include "modelos.h"
#include "mando.h"
#include "sonido.h"
#include "generado/texturas.h"

#define ANCHO_MAPA 9
#define ALTO_MAPA 10
#define PUERTA_X CEL(4)
#define PUERTA_Z CEL(5)          // el torniquete
#define HOY_DIA 14
#define HOY_MES 5
#define ZONA_PUERTA 1            // Zona B

static const char *const plano[ALTO_MAPA] = {
    "#########",
    "#ooooooo#",
    "#ooooooo#",
    "##ooooo##",
    "#ooooooo#",
    "#ooooooo#",
    "#ooooooo#",
    "#ooooooo#",
    "#ooooooo#",
    "#########",
};
static const Lampara lamparas[] = {
    { CEL(4), CEL(5), 170, 170, 180, 18 }, { CEL(2), CEL(2), 150, 140, 120, 14 },
    { CEL(6), CEL(7), 120, 140, 190, 14 },
};
static const Objeto objetos[] = {
    { OBJ_TORNIQUETE, PUERTA_X, PUERTA_Z },
    { OBJ_ESCRITORIO, CEL(6) + 100, CEL(4) },
    { OBJ_MONITOR, CEL(6) + 100, CEL(4) },
    { OBJ_CAJAS, CEL(1), CEL(7) },
};
static const Mapa mapa = { ANCHO_MAPA, ALTO_MAPA, plano, lamparas, 3, objetos, 4, { 62, 70, 100 }, 0 };

// ------------------------------------------------------------------ datos ficticios

static const char *const nombres[24] = {
    "Ana Rojas", "Luis Paredes", "Marta Soto", "Diego Funes", "Carla Núñez", "Julio Vera", "Elena Ibáñez", "Pablo Rivas",
    "Sofía Luna", "Hugo Ortiz", "Nora Campos", "Iván Bravo", "Laura Peña", "Tomás Gil", "Rosa Molina", "Andrés Cruz",
    "Irene Salas", "Mario Duarte", "Celia Ponce", "Bruno Arias", "Lucía Mena", "Raúl Sosa", "Paula Ferro", "Simón Vidal",
};
static const char *const empresas[6] = { "Aseo Austral", "Frío Norte", "Logística Sur", "Redes Andinas", "Obras del Lago", "Aceros Pampa" };
static const char *const parecidas[6] = { "Aseo Astral", "Frío Nortes", "Logística Surco", "Redes Andes", "Obras del Lado", "Aceros Pampas" };
static const char *const zonas[4] = { "A · Oficinas", "B · Bodega", "C · Taller", "D · Patio" };

static const uint8_t pieles[4][3] = { { 228, 180, 148 }, { 196, 140, 110 }, { 150, 100, 76 }, { 236, 196, 170 } };
static const uint8_t pelos[4][3] = { { 46, 32, 26 }, { 214, 168, 70 }, { 160, 62, 34 }, { 168, 170, 180 } };
static const uint8_t camisas[6][3] = { { 60, 130, 100 }, { 200, 206, 220 }, { 190, 90, 50 }, { 110, 70, 150 }, { 200, 160, 40 }, { 80, 110, 170 } };

typedef struct { uint8_t piel, pelo_color, pelo, gafas; } Rasgos;

typedef struct {
    uint8_t nombre, empresa, empresa_tarjeta_mal, vence_dia, vence_mes, zona, bloqueada, camisa;
    int8_t falla;                     // -1: válida; 0 estado, 1 fecha, 2 zona, 3 empresa, 4 foto
    Rasgos real, foto;
} Ficha;

#define COLA 3
enum { F_REGLA, F_LLEGA, F_DECIDE, F_PASA, F_SEVA, F_FORZADA, F_FIN };

typedef struct __attribute__((may_alias)) {
    int fps, dificultad, total, actual, errores, puntos, racha, mejor_racha, aciertos;
    int fase, t, paciencia, paciencia_max, reglas, reglas_vistas;
    int cuadros, forzadas, forzada_en[3], n_forzadas, bloqueo, bloqueadas;
    int giro_torno, puerta, fin, suma_rapidez;
    int decision;                     // 1 autorizó, 0 denegó, -1 no respondió
    Aviso aviso;
    Ficha ficha[COLA];                // la actual y las dos que esperan
    Persona gente[COLA], intruso;
    int usados;                       // nombres ya usados
    char resumen[3][48];
} Estado;

_Static_assert(sizeof(Estado) <= ARENA_BYTES, "la mision no entra en la arena");
#define E (*(Estado *)g_arena)

// A la vista de las pruebas.
int g_acc_fase, g_acc_valida, g_acc_persona, g_acc_errores, g_acc_bloqueo;

static void aviso(const char *s, int segundos) { aviso_poner(&E.aviso, s, segundos * E.fps); }

static int reglas_en(int n) { return n < 2 ? 1 : n < 4 ? 2 : n < 7 ? 3 : n < 10 ? 4 : 5; }

static const char *const regla_nueva[5] = {
    "La credencial debe figurar Activa en el sistema. Si está Bloqueada, no pasa.",
    "Revise la fecha de vencimiento contra la de hoy, que está arriba.",
    "Esta puerta es la Zona B. El sistema debe permitir esa zona.",
    "La empresa de la tarjeta debe ser la misma que la de la ficha.",
    "La foto de la tarjeta debe ser de la persona que está en la puerta.",
};
static const char *const regla_corta[5] = { "estado", "fecha", "zona", "empresa", "foto" };

static void vestir(int puesto, const Ficha *f)
{
    Ropa r;
    int i;
    for (i = 0; i < 3; i++) {
        r.torso[i] = camisas[f->camisa][i];
        r.chaleco[i] = (uint8_t)(camisas[f->camisa][i] * 7 / 8);
        r.piernas[i] = (uint8_t)(40 + 14 * i);
        r.piel[i] = pieles[f->real.piel][i];
        r.cabeza[i] = pelos[f->real.pelo_color][i];
        r.zapatos[i] = 30;
    }
    r.pelo = f->real.pelo;
    r.gafas = f->real.gafas;
    modelos_vestir(ROPA_PROPIA + puesto, &r);
}

// Genera la ficha de la persona número n (desde 0).
static void generar(Ficha *f, int n)
{
    int reglas = reglas_en(n), k, mala;
    do k = (int)(azar() % 24); while (E.usados & (1 << k));
    E.usados |= 1 << k;
    f->nombre = (uint8_t)k;
    f->empresa = (uint8_t)(azar() % 6);
    f->empresa_tarjeta_mal = 0;
    f->camisa = (uint8_t)(azar() % 6);
    f->zona = ZONA_PUERTA;
    f->bloqueada = 0;
    f->vence_mes = (uint8_t)(HOY_MES + 1 + azar() % 6);
    f->vence_dia = (uint8_t)(1 + azar() % 28);
    if (azar() % 4 == 0) { f->vence_mes = HOY_MES; f->vence_dia = (uint8_t)(E.dificultad ? HOY_DIA + 1 : HOY_DIA + 3 + azar() % 12); }
    f->real.piel = (uint8_t)(azar() & 3);
    f->real.pelo_color = (uint8_t)(azar() & 3);
    f->real.pelo = (uint8_t)(azar() & 3);
    f->real.gafas = (uint8_t)(azar() % 3 == 0);
    f->foto = f->real;

    mala = (int)(azar() % 100) < 46;
    f->falla = -1;
    if (!mala) return;
    // la primera persona después de una regla nueva suele ponerla a prueba
    if (n > 0 && reglas != reglas_en(n - 1) && (azar() & 1)) f->falla = (int8_t)(reglas - 1);
    else f->falla = (int8_t)(azar() % reglas);
    switch (f->falla) {
    case 0: f->bloqueada = 1; break;
    case 1:
        f->vence_mes = (uint8_t)(E.dificultad ? HOY_MES : HOY_MES - (int)(azar() & 1));
        f->vence_dia = (uint8_t)(f->vence_mes == HOY_MES ? (E.dificultad ? HOY_DIA - 1 : 1 + azar() % (HOY_DIA - 4)) : 1 + azar() % 28);
        break;
    case 2: f->zona = (uint8_t)((ZONA_PUERTA + 1 + azar() % 3) & 3); break;
    case 3: f->empresa_tarjeta_mal = 1; break;
    case 4:
        if (E.dificultad) {                 // diferencias más sutiles
            if (azar() & 1) f->foto.gafas ^= 1;
            else f->foto.pelo_color = (uint8_t)((f->foto.pelo_color + 1 + azar() % 3) & 3);
            if (f->foto.pelo == PELO_CALVO && !f->foto.gafas == !f->real.gafas) f->foto.gafas ^= 1;
        } else {                            // otra cara
            f->foto.piel = (uint8_t)((f->foto.piel + 2) & 3);
            f->foto.pelo_color = (uint8_t)((f->foto.pelo_color + 1 + azar() % 3) & 3);
            f->foto.pelo = (uint8_t)((f->foto.pelo + 1 + azar() % 3) & 3);
        }
        break;
    }
}

static void publicar(void)
{
    g_acc_fase = E.fase;
    g_acc_valida = E.ficha[0].falla < 0;
    g_acc_persona = E.actual;
    g_acc_errores = E.errores;
    g_acc_bloqueo = E.bloqueo;
}

static void poner_persona(int puesto, int en_cola)
{
    Persona *p = &E.gente[puesto];
    p->x = PUERTA_X; p->z = PUERTA_Z - 330 - en_cola * 330;
    p->giro = 0; p->anim = ANIM_QUIETO; p->fase = (int)(azar() & 4095);
    p->ropa = ROPA_PROPIA + puesto;
}

static void cambiar(int fase)
{
    E.fase = fase;
    E.t = 0;
}

static void siguiente_turno(void)
{
    int i;
    if (E.errores >= 3) { E.fin = MIS_PERDIDA; cambiar(F_FIN); return; }
    if (E.actual >= E.total) { E.fin = MIS_GANADA; cambiar(F_FIN); return; }
    for (i = 0; i < E.n_forzadas; i++)
        if (E.forzada_en[i] == E.actual) {
            E.forzada_en[i] = -1;
            E.bloqueo = 0;
            E.intruso.x = CEL(1); E.intruso.z = PUERTA_Z - 1100;
            E.intruso.giro = 512; E.intruso.anim = ANIM_CORRER; E.intruso.ropa = ROPA_INTRUSO; E.intruso.fase = 0;
            sonido_bucle(BUCLE_SIRENA, SFX_SIRENA, 80, 0, 100);
            aviso("Puerta forzada. Mantenga Cuadrado para bloquearla.", 5);
            cambiar(F_FORZADA);
            return;
        }
    if (reglas_en(E.actual) > E.reglas_vistas) {
        E.reglas = E.reglas_vistas = reglas_en(E.actual);
        sonido_efecto(SFX_ALERTA, 80, 0);
        cambiar(F_REGLA);
        return;
    }
    E.paciencia = E.paciencia_max;
    cambiar(F_LLEGA);
}

static void iniciar(int dificultad)
{
    uint32_t *p = g_arena;
    unsigned i;
    int k;
    for (i = 0; i < ARENA_BYTES / 4; i++) p[i] = 0;
    mundo_cargar(&mapa);
    E.fps = video_es_pal() ? 25 : 30;
    E.dificultad = dificultad;
    E.total = dificultad ? 18 : 14;
    E.paciencia_max = (dificultad ? 9 : 14) * E.fps;
    E.n_forzadas = dificultad ? 3 : 2;
    E.forzada_en[0] = 4 + (int)(azar() % 3);
    E.forzada_en[1] = 9 + (int)(azar() % 3);
    E.forzada_en[2] = 14 + (int)(azar() % 3);
    for (k = 0; k < COLA; k++) {
        generar(&E.ficha[k], k);
        vestir(k, &E.ficha[k]);
        poner_persona(k, k);
    }
    aviso("Compare la tarjeta con la ficha del sistema.", 6);
    siguiente_turno();
    publicar();
}

// El que estaba primero se fue: la cola avanza y entra otra persona por detrás.
static void avanzar_cola(void)
{
    int k;
    for (k = 0; k + 1 < COLA; k++) {
        E.ficha[k] = E.ficha[k + 1];
        E.gente[k] = E.gente[k + 1];
        vestir(k, &E.ficha[k]);
        E.gente[k].ropa = ROPA_PROPIA + k;
    }
    if (E.actual + COLA - 1 < 24) generar(&E.ficha[COLA - 1], E.actual + COLA - 1);
    vestir(COLA - 1, &E.ficha[COLA - 1]);
    poner_persona(COLA - 1, COLA - 1);
    E.gente[COLA - 1].z -= 300;
}

static const char *motivo(const Ficha *f)
{
    switch (f->falla) {
    case 0: return "la credencial figura Bloqueada.";
    case 1: return "la tarjeta está vencida.";
    case 2: return "el sistema no le permite la Zona B.";
    case 3: return "la empresa de la tarjeta no coincide con la ficha.";
    case 4: return "la foto no es de la persona.";
    }
    return "todos los datos estaban en orden.";
}

static void decidir(int autoriza)
{
    const Ficha *f = &E.ficha[0];
    int bien = autoriza == (f->falla < 0);
    char texto_aviso[112];
    char *p;
    E.decision = autoriza;
    if (autoriza) sonido_efecto(SFX_PORTON, 80, 0);
    if (autoriza < 0) {
        E.errores++;
        E.racha = 0;
        sonido_efecto(SFX_ERROR, 110, 0);
        p = texto_copiar(texto_aviso, "Se cansó de esperar. Responda antes de que se agote la barra.");
    } else if (bien) {
        int rapidez = E.paciencia * 100 / E.paciencia_max;
        E.aciertos++;
        E.racha++;
        if (E.racha > E.mejor_racha) E.mejor_racha = E.racha;
        E.suma_rapidez += rapidez;
        E.puntos += 100 + rapidez + MINIMO(E.racha, 6) * 10;
        sonido_efecto(SFX_ACEPTAR, 110, 0);
        p = texto_copiar(texto_aviso, autoriza ? "Correcto. Puede pasar." : "Correcto: ");
        if (!autoriza) p = texto_copiar(p, motivo(f));
    } else {
        E.errores++;
        E.racha = 0;
        sonido_efecto(SFX_ERROR, 120, 0);
        p = texto_copiar(texto_aviso, autoriza ? "No debía pasar: " : "Sí podía pasar: ");
        p = texto_copiar(p, motivo(f));
    }
    aviso(texto_aviso, 4);
    E.actual++;
    cambiar(autoriza > 0 ? F_PASA : F_SEVA);
}

static void mover_cola(void)
{
    int k;
    for (k = 0; k < COLA; k++) {
        int meta = PUERTA_Z - 330 - k * 330;
        Persona *p = &E.gente[k];
        if (k == 0 && (E.fase == F_PASA || E.fase == F_SEVA)) continue;
        if (p->z < meta) {
            p->z = MINIMO(meta, p->z + 14);
            p->anim = ANIM_CAMINAR;
            p->fase += 190;
        } else {
            p->anim = ANIM_QUIETO;
            p->fase += 30;
        }
    }
}

static int actualizar(void)
{
    E.t++;
    E.cuadros++;
    aviso_paso(&E.aviso);
    mover_cola();
    if (E.fase != F_PASA && E.puerta > 0) E.puerta -= 16;
    switch (E.fase) {
    case F_REGLA:
        if (E.t > E.fps / 2 && (mando.nuevo & PAD_CROSS)) {
            sonido_efecto(SFX_SELECCION, 100, 0);
            mando.nuevo &= (uint16_t)~PAD_CROSS;
            E.paciencia = E.paciencia_max;
            cambiar(F_LLEGA);
        }
        break;
    case F_LLEGA:
        if (E.gente[0].z >= PUERTA_Z - 332 && E.t > E.fps / 3) {
            sonido_efecto(SFX_CERRADURA, 60, 0);
            cambiar(F_DECIDE);
        }
        break;
    case F_DECIDE:
        if (mando.nuevo & PAD_CROSS) decidir(1);
        else if (mando.nuevo & PAD_CIRCLE) decidir(0);
        else if (--E.paciencia <= 0) decidir(-1);
        break;
    case F_PASA: {
        Persona *p = &E.gente[0];
        p->anim = ANIM_CAMINAR;
        p->giro = 0;
        p->fase += 200;
        p->z += 22;
        if (p->z > PUERTA_Z - 120 && p->z < PUERTA_Z + 200) E.giro_torno += 57;
        if (p->z > PUERTA_Z + 120) E.puerta = MINIMO(256, E.puerta + 32);
        if (p->z > PUERTA_Z + 900) {
            E.giro_torno = 0;
            avanzar_cola();
            siguiente_turno();
        }
        break;
    }
    case F_SEVA: {
        Persona *p = &E.gente[0];
        p->anim = ANIM_CAMINAR;
        p->giro = 3072;
        p->fase += 200;
        p->x -= 24;
        if (p->x < PUERTA_X - 800) {
            avanzar_cola();
            siguiente_turno();
        }
        break;
    }
    case F_FORZADA: {
        Persona *p = &E.intruso;
        int limite = (E.dificultad ? 3 : 4) * E.fps;
        int antes = E.bloqueo;
        if (mando.puesto & PAD_SQUARE) E.bloqueo += 1000 * 2 / (3 * E.fps);
        else E.bloqueo = MAXIMO(0, E.bloqueo - 12);
        if (antes / 250 != E.bloqueo / 250 && E.bloqueo > antes) sonido_efecto(SFX_SELECCION, 70, 0);
        p->fase += 330;
        p->x = CEL(1) + (PUERTA_X - CEL(1)) * E.t / limite;
        p->z = PUERTA_Z - 1100 + 1000 * E.t / limite;
        p->giro = angulo_de(PUERTA_X - CEL(1), 1000);
        if (E.bloqueo >= 1000) {
            E.bloqueadas++;
            E.puntos += 200;
            sonido_callar();
            sonido_efecto(SFX_ATRAPADO, 120, 0);
            aviso("Puerta bloqueada a tiempo. Siga con la fila.", 4);
            E.forzadas++;
            siguiente_turno();
        } else if (E.t >= limite) {
            E.errores++;
            E.racha = 0;
            E.forzadas++;
            sonido_callar();
            sonido_efecto(SFX_ERROR, 127, 0);
            aviso("Entró por la puerta forzada. Cuenta como error.", 5);
            siguiente_turno();
        }
        break;
    }
    case F_FIN:
        if (E.t > 2 * E.fps) { publicar(); return E.fin; }
        break;
    }
    publicar();
    return MIS_SIGUE;
}

// ------------------------------------------------------------------ dibujo

static void barra_3d(int x0, int y0, int z0, int x1, int y1, int z1, int grosor, int r, int g, int b)
{
    Vert a, c, q[4];
    int i;
    video_vertice(&a, x0, y0, z0);
    video_vertice(&c, x1, y1, z1);
    if ((a.fuera | c.fuera) & 1) return;
    q[0] = a; q[1] = c; q[2] = c; q[3] = a;
    q[2].sy = (int16_t)(q[2].sy + grosor); q[3].sy = (int16_t)(q[3].sy + grosor);
    for (i = 0; i < 4; i++) {
        int k = i < 2 ? 256 : 150;
        q[i].r = (uint8_t)(r * k >> 8); q[i].g = (uint8_t)(g * k >> 8); q[i].b = (uint8_t)(b * k >> 8);
        q[i].fuera = 0;
    }
    video_cara(q, 4, -1, video_capa_z((a.z + c.z) >> 1) - 8);
}

static void lector(int color_r, int color_g, int color_b)
{
    Vert v;
    barra_3d(PUERTA_X + 200, -270, PUERTA_Z - 200, PUERTA_X + 200, -350, PUERTA_Z - 200, 3, 90, 100, 130);
    video_vertice(&v, PUERTA_X + 200, -370, PUERTA_Z - 200);
    if (v.fuera) return;
    video_rect(v.sx - 3, v.sy - 3, 7, 7, color_r, color_g, color_b, video_capa_z(v.z) - 3);
    video_rect(v.sx - 4, v.sy - 4, 9, 9, 30, 34, 48, video_capa_z(v.z) - 2);
    video_halo(v.sx, v.sy, 12, color_r / 3, color_g / 3, color_b / 3, video_capa_z(v.z) - 4);
}

static void puerta_de_vidrio(int abierta)
{
    int i, corre = abierta * 230 >> 8, z = PUERTA_Z + 620;
    for (i = 0; i < 2; i++) {
        int x0 = i ? PUERTA_X + corre : PUERTA_X - 330 - corre, x1 = x0 + 330, k;
        Vert q[4];
        video_vertice(&q[0], x0, -600, z);
        video_vertice(&q[1], x1, -600, z);
        video_vertice(&q[2], x1, 0, z);
        video_vertice(&q[3], x0, 0, z);
        for (k = 0; k < 4; k++) { q[k].r = 26; q[k].g = 56; q[k].b = (uint8_t)(k < 2 ? 96 : 60); }
        video_cara_semi(q, 4, video_capa_z((q[0].z + q[2].z) >> 1), 1);
        barra_3d(x0, -600, z, x1, -600, z, 2, 110, 140, 200);
        barra_3d(x0, -300, z, x1, -300, z, 1, 80, 110, 170);
    }
}

static void escena(const Camara *cam, int luz_lector)
{
    int k, r, g, b;
    video_camara(cam);
    mundo_dibujar(cam, 8);
    for (k = 0; k < 3; k++) {        // tres aspas: una cruza el paso
        int a = (E.giro_torno + k * 1365) & 4095;
        int dx = coseno(a) * 300 >> 12, dy = seno(a) * 130 >> 12;
        barra_3d(PUERTA_X - 160, -230, PUERTA_Z, PUERTA_X - 160 + MAXIMO(dx, -40), -230 + dy, PUERTA_Z + (dy >> 1), 4, 190, 200, 226);
    }
    puerta_de_vidrio(E.puerta);
    lector(luz_lector == 1 ? 40 : luz_lector == 2 ? 255 : 60, luz_lector == 1 ? 240 : luz_lector == 2 ? 50 : 120,
           luz_lector == 1 ? 110 : luz_lector == 2 ? 50 : 255);
    for (k = 0; k < COLA; k++) {
        const Persona *p = &E.gente[k];
        if (E.actual + k >= E.total) continue;
        mundo_luz_en(p->x, p->z, &r, &g, &b);
        modelos_persona(p, r + 20, g + 20, b + 20);
    }
    if (E.fase == F_FORZADA) modelos_persona(&E.intruso, 150, 90, 90);
}

// Retrato de 40 x 44 con los rasgos dados.
static void retrato(int x, int y, const Rasgos *s, int camisa)
{
    const uint8_t *p = pieles[s->piel], *h = pelos[s->pelo_color], *c = camisas[camisa];
    int capa = CAPA_ADORNO;
    // lo que se agrega primero queda delante
    if (s->gafas) {
        video_marco(x + 11, y + 17, 8, 6, 16, 18, 26, capa);
        video_marco(x + 21, y + 17, 8, 6, 16, 18, 26, capa);
        video_rect(x + 19, y + 19, 2, 1, 16, 18, 26, capa);
    }
    video_rect(x + 14, y + 19, 2, 2, 30, 20, 20, capa);
    video_rect(x + 24, y + 19, 2, 2, 30, 20, 20, capa);
    video_rect(x + 16, y + 28, 8, 2, p[0] * 5 / 8, p[1] / 2, p[2] / 2, capa);
    video_rect(x + 19, y + 22, 2, 3, p[0] * 7 / 8, p[1] * 3 / 4, p[2] * 3 / 4, capa);
    switch (s->pelo) {
    case PELO_CORTO: video_rect(x + 9, y + 6, 22, 7, h[0], h[1], h[2], capa); video_rect(x + 9, y + 13, 3, 4, h[0], h[1], h[2], capa);
        video_rect(x + 28, y + 13, 3, 4, h[0], h[1], h[2], capa); break;
    case PELO_LARGO: video_rect(x + 9, y + 6, 22, 7, h[0], h[1], h[2], capa); video_rect(x + 6, y + 9, 5, 26, h[0], h[1], h[2], capa);
        video_rect(x + 29, y + 9, 5, 26, h[0], h[1], h[2], capa); break;
    case PELO_GORRA: video_rect(x + 9, y + 5, 22, 8, h[0], h[1], h[2], capa); video_rect(x + 7, y + 12, 26, 3, h[0] / 2, h[1] / 2, h[2] / 2, capa); break;
    default: video_rect(x + 15, y + 9, 6, 2, 250, 230, 214, capa); break;
    }
    video_rect(x + 10, y + 10, 20, 23, p[0], p[1], p[2], capa);
    video_rect(x + 16, y + 33, 8, 4, p[0] * 3 / 4, p[1] * 3 / 4, p[2] * 3 / 4, capa);
    video_rect(x + 6, y + 36, 28, 8, c[0], c[1], c[2], capa);
    video_marco(x - 1, y - 1, 42, 46, 88, 134, 255, capa);
    video_degradado(x, y, 40, 44, RGB(52, 62, 100), RGB(26, 32, 58), CAPA_PANEL);
}

static void fila_dato(int y, const char *nombre, const char *valor, int color)
{
    texto(162, y, nombre, C_GRIS, T_NORMAL);
    texto(218, y, valor, color, T_NORMAL);
}

static void fecha(char *d, int dia, int mes)
{
    int n = texto_numero(d, dia, 2);
    d[n++] = '/';
    texto_numero(d + n, mes, 2);
}

static void panel_datos(void)
{
    const Ficha *f = &E.ficha[0];
    char vence[8];
    int visible = E.fase == F_DECIDE || E.fase == F_PASA || E.fase == F_SEVA;
    if (E.fase == F_PASA || E.fase == F_SEVA) f = 0;       // la persona ya se decidió y la ficha cambia
    video_panel(156, 30, 156, 160, CAPA_PANEL + 1);
    video_rect(160, 141, 148, 1, 60, 84, 160, CAPA_ADORNO);
    if (!visible || !f) {
        texto_centrado(234, 80, E.fase == F_FORZADA ? "Lector detenido" : "Esperando tarjeta", C_GRIS, T_NORMAL);
        return;
    }
    retrato(170, 34, &f->real, f->camisa);
    retrato(246, 34, &f->foto, f->camisa);
    texto_centrado(190, 80, "Cámara", C_GRIS, T_NORMAL);
    texto_centrado(266, 80, "Tarjeta", C_CELESTE, T_NORMAL);
    fecha(vence, f->vence_dia, f->vence_mes);
    fila_dato(94, "Nombre", nombres[f->nombre], C_BLANCO);
    fila_dato(106, "Empresa", f->empresa_tarjeta_mal ? (E.dificultad ? parecidas[f->empresa] : empresas[(f->empresa + 2) % 6]) : empresas[f->empresa], C_BLANCO);
    fila_dato(118, "Vence", vence, C_BLANCO);
    texto(162, 130, "Ficha del sistema", C_AMBAR, T_NORMAL);
    fila_dato(144, "Estado", f->bloqueada ? "Bloqueada" : "Activa", f->bloqueada ? C_ROJO : C_VERDE);
    fila_dato(156, "Empresa", empresas[f->empresa], C_CELESTE);
    fila_dato(168, "Zona", zonas[f->zona], C_CELESTE);
}

static void panel_regla(void)
{
    char t[16];
    fraccion_texto(t, "Regla ", E.reglas, 5);
    texto_capa(CAPA_AVISO);
    texto_centrado(160, 66, t, C_AMBAR, T_TITULO);
    texto_capa(CAPA_AVISO);
    texto_parrafo(52, 94, 216, regla_nueva[E.reglas - 1], C_BLANCO, 999);
    texto_capa(CAPA_AVISO);
    texto_centrado(160, 148, "Equis: continuar", C_VERDE, T_NORMAL);
    video_marco(36, 56, 248, 112, 255, 186, 48, CAPA_AVISO);
    video_rect(37, 57, 246, 110, 12, 14, 28, CAPA_AVISO);
}

static void dibujar(void)
{
    static const Camara cam = { PUERTA_X - 820, -720, PUERTA_Z - 1150, 440, 330 };
    char linea[32];
    char *p;
    int i, x;
    video_fondo(5, 6, 12);
    video_ventana(8, 30, 144, 130, 130);
    video_niebla(2600, 6000, 60);
    escena(&cam, E.fase == F_PASA ? 1 : E.fase == F_SEVA || E.fase == F_FORZADA ? 2 : 0);
    video_pantalla_completa();

    // marco de la vista: tapa lo que sobresale
    video_rect(0, 0, 320, 30, 5, 6, 12, CAPA_PANEL);
    video_rect(0, 160, 156, 80, 5, 6, 12, CAPA_PANEL);
    video_rect(0, 30, 8, 130, 5, 6, 12, CAPA_PANEL);
    video_rect(152, 30, 168, 130, 5, 6, 12, CAPA_PANEL + 2);
    video_rect(312, 160, 8, 80, 5, 6, 12, CAPA_PANEL);
    video_marco(7, 29, 146, 132, 61, 107, 255, CAPA_ADORNO);
    video_rayas(8, 30, 144, 130, 3, 12, 12, 10, CAPA_ADORNO, 2);

    texto(16, 14, "Puerta · Zona B", C_BLANCO, T_NORMAL);
    fraccion_texto(linea, "", MINIMO(E.actual + 1, E.total), E.total);
    texto_centrado(160, 14, linea, C_GRIS, T_NORMAL);
    p = texto_copiar(linea, "Hoy ");
    fecha(p, HOY_DIA, HOY_MES);
    texto_derecha(304, 14, linea, C_AMBAR, T_NORMAL);

    texto(10, 33, "Errores", C_BLANCO, T_NORMAL);
    for (i = 0; i < 3; i++) {
        if (i < E.errores) video_rect(56 + i * 11, 34, 8, 8, 255, 70, 70, CAPA_TEXTO);
        else video_marco(56 + i * 11, 34, 8, 8, 160, 170, 200, CAPA_TEXTO);
    }

    // paciencia y reglas vigentes
    if (E.fase == F_DECIDE) barra(9, 165, 142, E.paciencia, E.paciencia_max,
                                  E.paciencia * 3 < E.paciencia_max ? 255 : 90, E.paciencia * 3 < E.paciencia_max ? 120 : 160,
                                  E.paciencia * 3 < E.paciencia_max ? 60 : 255);
    x = texto(10, 170, "Revise: ", C_GRIS, T_NORMAL);
    {
        int y = 170;
        for (i = 0; i < E.reglas; i++) {
            if (x + texto_ancho(regla_corta[i], T_NORMAL) > 150) { x = 10; y += 11; }
            x = texto(x, y, regla_corta[i], C_CELESTE, T_NORMAL);
            if (i + 1 < E.reglas) x = texto(x, y, ", ", C_GRIS, T_NORMAL);
        }
    }

    panel_datos();

    if (E.fase == F_FORZADA) {
        texto_centrado(234, 196, "Mantenga Cuadrado", C_AMBAR, T_NORMAL);
        barra(166, 210, 136, E.bloqueo, 1000, 255, 186, 48);
        if ((E.t / 6) & 1) video_marco(7, 29, 146, 132, 255, 70, 70, CAPA_TEXTO);
        texto_centrado(80, 140, "PUERTA FORZADA", C_ROJO, T_NORMAL);
    } else {
        texto(168, 196, "Equis: autorizar", C_VERDE, T_NORMAL);
        texto(168, 208, "Círculo: denegar", C_ROJO, T_NORMAL);
    }
    // el aviso de Vigi va abajo, a lo ancho de la vista
    if (E.aviso.t > 0 && E.fase != F_REGLA) {
        texto_parrafo(16, 193, 148, E.aviso.texto, C_BLANCO, E.aviso.letras);
        video_rect(10, 192, 2, 36, 61, 107, 255, CAPA_ADORNO);
    }
    if (E.fase == F_REGLA) panel_regla();
    if (E.fase == F_FIN) cartel(E.fin == MIS_GANADA ? "Turno de puerta completo" : "Demasiados errores",
                               E.fin == MIS_GANADA ? C_VERDE : C_ROJO, 96);
}

static void terminar(Resultado *res)
{
    int validadas = E.aciertos, media = validadas ? E.suma_rapidez / validadas : 0;
    char *p;
    res->tiempo = E.cuadros / E.fps;
    res->puntaje = 0;
    res->calificacion = 0;
    if (E.fin == MIS_GANADA) {
        res->puntaje = E.puntos + (E.dificultad ? 500 : 0);
        if (E.errores == 0 && media >= 55) res->calificacion = 4;
        else if (E.errores <= 1 && media >= 35) res->calificacion = 3;
        else if (media >= 25) res->calificacion = 2;
        else res->calificacion = 1;
    }
    p = fraccion_texto(E.resumen[0], "Decisiones correctas: ", E.aciertos, E.total);
    p = texto_copiar(E.resumen[1], "Mejor racha: ");
    texto_numero(p, E.mejor_racha, 1);
    fraccion_texto(E.resumen[2], "Puertas bloqueadas: ", E.bloqueadas, E.forzadas);
    res->detalle[0] = E.resumen[0];
    res->detalle[1] = E.resumen[1];
    res->detalle[2] = E.resumen[2];
    res->n_detalle = 3;
    res->comentario = E.fin != MIS_GANADA ? "Revise dato por dato antes de autorizar. Con tres errores se cierra el turno."
                    : E.errores == 0 ? "Ni un error en la puerta. Muy buen ojo." : "Puerta controlada. Se puede afinar un poco más.";
}

static void vista_previa(const Rect *r, int t)
{
    static const Camara cam = { PUERTA_X - 820, -720, PUERTA_Z - 1150, 440, 330 };
    static const Rasgos a = { 0, 0, PELO_LARGO, 0 }, b = { 2, 3, PELO_CORTO, 1 };
    Persona p;
    Ropa ro;
    int i, c = (t * 4) % 900;
    if (mundo_mapa() != &mapa) mundo_cargar(&mapa);
    for (i = 0; i < 3; i++) {
        ro.torso[i] = camisas[2][i]; ro.chaleco[i] = camisas[2][i]; ro.piernas[i] = (uint8_t)(40 + 14 * i);
        ro.piel[i] = pieles[a.piel][i]; ro.cabeza[i] = pelos[b.pelo_color][i]; ro.zapatos[i] = 30;
    }
    ro.pelo = a.pelo; ro.gafas = a.gafas;
    modelos_vestir(ROPA_PROPIA, &ro);
    video_ventana(r->x, r->y, r->w, r->h, r->w * 7 / 8);
    video_niebla(2600, 6000, 60);
    mundo_detalle(1);
    video_camara(&cam);
    mundo_dibujar(&cam, 7);
    mundo_detalle(4);
    barra_3d(PUERTA_X - 160, -230, PUERTA_Z, PUERTA_X + 140, -230, PUERTA_Z, 2, 190, 200, 226);
    lector(255, 50, 50);
    p.x = PUERTA_X; p.z = PUERTA_Z - 700 + MINIMO(c, 370); p.giro = 0; p.ropa = ROPA_PROPIA;
    p.anim = c < 370 ? ANIM_CAMINAR : ANIM_QUIETO; p.fase = t * 160;
    modelos_persona(&p, 140, 140, 160);
    video_pantalla_completa();
}

static const char *const lineas[] = {
    "El torniquete rechazó una tarjeta en la portería.",
    "Hay gente en fila. Compare cada tarjeta con la ficha del sistema.",
};

static const char *const controles[] = {
    "Equis", "Autorizar el paso",
    "Círculo", "Denegar",
    "Cuadrado", "Mantener: trabar puerta",
    "Start", "Pausa",
};

const Mision mision_acceso = {
    "acceso", "Control de acceso", MOD_ACCESO, 3, "Tarjeta no válida", "Portería",
    lineas, 2,
    "Valide a las personas de la fila. Con tres errores pierde.",
    { "14 s por persona", "9 s por persona" },
    controles, 4,
    iniciar, actualizar, dibujar, vista_previa, terminar,
};
