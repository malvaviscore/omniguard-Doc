// Nivel 10, «Pesca mayor»: imán, cajones de metal, balsa, grúa y jaula.
#include "perimetro.h"

#define ALCANCE_IMAN 1536       // 6 m
#define TIRA 12                 // cuánto se arrastra por paso
#define BALSA_MEDIO 256
#define BALSA_ALTO 64
#define GRUA_ALTO 1300
#define GRUA_DUR 45

enum { OB_NADA, OB_CAJON, OB_MOJON, OB_BALSA };

// a la vista de las pruebas
int g_balsa_x, g_balsa_z, g_iman, g_grua, g_jaula_x, g_jaula_z, g_jaula_map, g_cajon_m1x, g_cajon_m1z, g_cajon_m1y,
    g_cajon_m2x, g_cajon_m2z, g_cajon_m2y;

static int8_t mov_de[OBJETOS_MAX];
static struct { int16_t x, y, z; uint8_t encajado; } fijo[MOVILES_MAX];
static int balsa_m, balsa_obj;
static int iman_t, iman_dir, blanco, blanco_i, blanco_x, blanco_y, blanco_z;
static int grua_i, grua_pos, grua_t, grua_carga, grua_cual, grua_mx, grua_my, grua_mz;
static int16_t grua_p[3][2];
static int jaula_i, jaula_x, jaula_y, jaula_z, jaula_m;
static int reap_vistas, t_nivel;

// ---------------------------------------------------------------- balsa y cajones

static void balsa_poner(Movil *m, int x, int z)
{
    m->x = m->ox = m->bx = x;
    m->z = m->oz = m->bz = z;
    m->t = 0; m->dx = m->dz = 0;
}

void balsa_iniciar(int i, const Objeto *o)
{
    Movil *m;
    balsa_obj = i; balsa_m = -1;
    if (n_moviles >= MOVILES_MAX) return;
    balsa_m = n_moviles++;
    m = &moviles[balsa_m];
    m->tipo = MOV_PLATAFORMA; m->estado = CAJ_QUIETO; m->sostenido = 0; m->metal = 1; m->de_zona = 0;
    m->medio = BALSA_MEDIO; m->alto = BALSA_ALTO;
    m->y = m->oy = o->y + 128;              // flota: la cubierta queda un escalón bajo la orilla
    m->vel = TIRA; m->espera = 0; m->sentido = 1; m->vy = 0;
    balsa_poner(m, o->x, o->z);
}

void balsa_reponer(int i, const Objeto *o) { (void)i; if (balsa_m >= 0) balsa_poner(&moviles[balsa_m], o->x, o->z); }

void balsa_dibujar(int i, const Objeto *o)
{
    const Movil *m;
    (void)i; (void)o;
    if (balsa_m < 0) return;
    m = &moviles[balsa_m];
    modelo_dibujar(MODELO_BALSA, m->x, m->y + BALSA_ALTO + 14 + (seno(t_nivel * 60) * 4 >> 12), m->z, 0, 0, 256);
}

void cajonm_iniciar(int i, const Objeto *o)
{
    Movil *m;
    mov_de[i] = -1;
    if (n_moviles >= MOVILES_MAX) return;
    mov_de[i] = (int8_t)n_moviles;
    fijo[n_moviles].encajado = 0;
    m = &moviles[n_moviles++];
    m->tipo = MOV_CAJON; m->estado = CAJ_QUIETO; m->sostenido = 0; m->metal = 1; m->de_zona = 0;
    m->x = m->ox = o->x; m->y = m->oy = o->y; m->z = m->oz = o->z;
    m->medio = MEDIO_CAJON; m->alto = ALTO_CAJON;
    m->t = 0; m->sentido = 1; m->vy = m->dx = m->dz = 0;
}

// Los que ya hacen de puente en el agua se quedan: así «Volver al punto de control» nunca corta el camino.
void cajonm_reponer(int i, const Objeto *o)
{
    int k = mov_de[i];
    (void)o;
    if (k >= 0 && fijo[k].encajado) {
        moviles[k].x = fijo[k].x; moviles[k].y = fijo[k].y; moviles[k].z = fijo[k].z;
        moviles[k].estado = CAJ_QUIETO;
    }
}

// ¿Puede la balsa estar ahí? Solo agua debajo y nada sólido a su altura.
static int balsa_cabe(int x, int z)
{
    const Movil *m = &moviles[balsa_m];
    int i, a, b, r = BALSA_MEDIO - 6;
    for (a = -r; a <= r; a += r)
        for (b = -r; b <= r; b += r)
            if (nivel_material(x + a, z + b) != MAT_AGUA) return 0;
    for (i = 0; i < g_niv->n_cajas; i++) {
        const CajaFija *c = &g_niv->cajas[i];
        if (x - r < c->x1 && x + r > c->x0 && z - r < c->z1 && z + r > c->z0 && c->y0 < m->y + BALSA_ALTO + 40 && c->y1 > m->y + 8)
            return 0;
    }
    for (i = 0; i < n_moviles; i++) {
        const Movil *o = &moviles[i];
        if (i != balsa_m && ABS(o->x - x) < r + o->medio && ABS(o->z - z) < r + o->medio && o->y < m->y + BALSA_ALTO
            && o->y + o->alto > m->y) return 0;
    }
    return 1;
}

static int balsa_mover(int dx, int dz)
{
    Movil *m = &moviles[balsa_m];
    int x = m->x + dx, z = m->z + dz;
    if (!balsa_cabe(x, z)) return 0;
    m->bx = m->ox = x; m->bz = m->oz = z; m->t = 0; m->vel = TIRA;
    return 1;
}

// ---------------------------------------------------------------- imán

static void soltar(void)
{
    if (blanco == OB_CAJON && blanco_i >= 0) moviles[blanco_i].sostenido = 0;
    blanco = OB_NADA; blanco_i = -1;
}

// ¿Hay un muro o una reja entre Beto y el punto a «largo» delante?
static int tapado(int ax, int az, int largo)
{
    int l;
    for (l = 96; l < largo; l += 96) {
        int x = beto.x + ax * l, z = beto.z + az * l;
        if (nivel_material(x, z) == MAT_REJA || nivel_piso(x, z) > beto.y + 200) return 1;
    }
    return 0;
}

static void probar(int clase, int i, int x, int y, int z, int medio, int ax, int az, int *mejor)
{
    int a = (x - beto.x) * ax + (z - beto.z) * az, l = ABS((x - beto.x) * az) + ABS((z - beto.z) * ax);
    if (a <= 0 || a > ALCANCE_IMAN || l > medio + 110 || a >= *mejor || tapado(ax, az, a - medio)) return;
    *mejor = a; blanco = clase; blanco_i = i; blanco_x = x; blanco_y = y; blanco_z = z;
}

static void buscar(int ax, int az)
{
    int i, mejor = 1 << 20, en_balsa = beto.apoyo_movil == balsa_m && balsa_m >= 0;
    soltar();
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        if (m->tipo == MOV_CAJON && m->metal && m->estado == CAJ_QUIETO && !m->de_zona && ABS(m->y - beto.y) <= 96
            && beto.apoyo_movil != i)
            probar(OB_CAJON, i, m->x, m->y + 128, m->z, m->medio, ax, az, &mejor);
    }
    if (en_balsa) {
        for (i = 0; i < g_niv->n_objetos; i++) {
            const Objeto *o = &g_niv->objetos[i];
            if (o->tipo == OBJ_MOJON) probar(OB_MOJON, i, o->x, o->y + 300, o->z, 140, ax, az, &mejor);
        }
    } else if (balsa_m >= 0) {
        const Movil *m = &moviles[balsa_m];
        probar(OB_BALSA, balsa_m, m->x, m->y + 80, m->z, BALSA_MEDIO, ax, az, &mejor);
    }
}

static int iman_gancho(int cam_giro)
{
    int e = beto.estado, ax, az, d;
    int quiere = aparatos_tiene(AP_IMAN) && g_aparato == AP_IMAN && (mando.puesto & PAD_CIRCLE) && beto.en_suelo
                 && !beto.cargando && !g_resuelto && tejon.estado != T_ATRAPA
                 && (e == B_QUIETO || e == B_SIGILO || e == B_CAMINA || e == B_CORRE || e == B_ATERRIZA || e == B_ESCONDIDO);
    (void)cam_giro;
    g_iman = 0;
    if (!quiere) { iman_t = 0; soltar(); return -1; }
    if (++iman_t < 5) return -1;
    if (iman_t == 5) iman_dir = ((beto.giro + 512) / 1024 * 1024) & 4095;
    beto.forzado = 1; beto.vx = beto.vz = 0; beto.giro = iman_dir;
    ax = seno(iman_dir) / 4096; az = coseno(iman_dir) / 4096;
    // el blanco se elige al empezar y se mantiene mientras siga valiendo
    if (blanco == OB_NADA || (iman_t % 6) == 0) buscar(ax, az);
    g_iman = blanco;
    if (!(iman_t % 24)) {
        juego_efecto_en(SFX_IMAN, beto.x, beto.z, 70);
        juego_ruido(beto.x, beto.y, beto.z, 640);
    }
    if (blanco == OB_CAJON) {
        Movil *m = &moviles[blanco_i];
        if (m->estado != CAJ_QUIETO) { soltar(); return -1; }
        m->sostenido = 1;
        d = (m->x - beto.x) * ax + (m->z - beto.z) * az - m->medio - RADIO_CUERPO - 40;
        if (d > 0) {
            int v = MINIMO(d, TIRA), nx = m->x - ax * v, nz = m->z - az * v;
            if (fisica_libre(nx, nz, m->medio - 4, m->y, m->alto, blanco_i)) {
                m->x = nx; m->z = nz;
                if (!(iman_t & 7)) juego_nube(m->x, m->y, m->z, 2, 4, MOTA_POLVO);
                if (!(iman_t % 20)) { juego_efecto_en(SFX_CAJON, m->x, m->z, 90); juego_ruido(m->x, m->y, m->z, 1024); }
            }
        }
        blanco_x = m->x; blanco_y = m->y + 128; blanco_z = m->z;
    } else if (blanco == OB_MOJON) {
        balsa_mover(ax * TIRA, az * TIRA);
    } else if (blanco == OB_BALSA) {
        Movil *m = &moviles[balsa_m];
        balsa_mover(-ax * TIRA, -az * TIRA);
        blanco_x = m->x; blanco_z = m->z;
    }
    return -1;
}

void iman_usar(void) { if (iman_t < 5) juego_aviso("Imán: deje Círculo apretado.", 60); }   // al soltar tras usarlo, nada

void iman_dibujar(void)
{
    int k, s, c, largo;
    if (!aparatos_tiene(AP_IMAN) || g_aparato != AP_IMAN || g_niv->num != 10) return;
    if (iman_t < 5) return;
    s = seno(iman_dir); c = coseno(iman_dir);
    modelo_dibujar(MODELO_IMAN_MANO, beto.x + (s * 110 >> 12), beto.y + 200, beto.z + (c * 110 >> 12), iman_dir, 0, 256);
    largo = blanco == OB_NADA ? ALCANCE_IMAN : distancia(blanco_x - beto.x, blanco_z - beto.z);
    // ondas que vuelven hacia Beto
    for (k = 0; k < 6; k++) {
        int l = largo - ((t_nivel * 40 + k * 256) % MAXIMO(largo, 256)), j, ancho = 40 + l / 14;
        Vert a, b;
        if (l < 180) continue;
        for (j = -1; j <= 1; j += 2) {
            int x = beto.x + (s * l >> 12), z = beto.z + (c * l >> 12);
            video_vertice(&a, x + j * (c * ancho >> 12), -(beto.y + 210), z - j * (s * ancho >> 12));
            video_vertice(&b, x + (s * 60 >> 12), -(beto.y + 210), z + (c * 60 >> 12));
            if (a.z > 200 && b.z > 200 && !a.fuera && !b.fuera)
                video_linea_3d(&a, &b, video_capa_z(MINIMO(a.z, b.z) - 80), blanco ? 120 : 110, blanco ? 230 : 110, 255, 0);
        }
    }
    if (blanco != OB_NADA) {                    // qué está agarrando
        Vert v;
        video_vertice(&v, blanco_x, -(blanco_y + 40), blanco_z);
        if (v.z > 200 && v.sx > 0 && v.sx < 320 && (t_nivel & 4))
            video_marco(v.sx - 11, v.sy - 11, 22, 22, 120, 230, 255, CAPA_TEXTO);
    }
}

void iman_icono(int x, int y)
{
    video_rect(x + 8, y + 7, 6, 17, 226, 70, 60, CAPA_ADORNO);
    video_rect(x + 21, y + 7, 6, 17, 226, 70, 60, CAPA_ADORNO);
    video_rect(x + 8, y + 22, 19, 6, 226, 70, 60, CAPA_ADORNO);
    video_rect(x + 8, y + 5, 6, 5, 210, 224, 240, CAPA_ADORNO - 1);
    video_rect(x + 21, y + 5, 6, 5, 210, 224, 240, CAPA_ADORNO - 1);
}

// ---------------------------------------------------------------- grúa y jaula

void grua_iniciar(int i, const Objeto *o)
{
    grua_i = i; grua_pos = 0; grua_t = 0; grua_carga = OB_NADA;
    grua_p[0][0] = o->x; grua_p[0][1] = o->z;
    grua_p[1][0] = (int16_t)CEL(o->p[1]); grua_p[1][1] = (int16_t)CEL(o->p[2]);
    grua_p[2][0] = (int16_t)CEL(o->p[3]); grua_p[2][1] = (int16_t)CEL(o->p[4]);
    grua_mx = o->x; grua_mz = o->z; grua_my = GRUA_ALTO;
}

enum { G_NADA, G_JAULA, G_CAJON };

void grua_accionar(int i, const Objeto *o)
{
    int k;
    (void)i; (void)o;
    if (grua_t) return;
    grua_carga = G_NADA;
    if (ABS(jaula_x - grua_p[grua_pos][0]) < 100 && ABS(jaula_z - grua_p[grua_pos][1]) < 100) grua_carga = G_JAULA;
    else for (k = 0; k < n_moviles; k++) {
        Movil *m = &moviles[k];
        if (m->tipo == MOV_CAJON && m->metal && m->estado == CAJ_QUIETO && ABS(m->x - grua_p[grua_pos][0]) < 200
            && ABS(m->z - grua_p[grua_pos][1]) < 200 && !fijo[k].encajado) { grua_carga = G_CAJON; grua_cual = k; m->de_zona = 1; break; }
    }
    grua_t = 1;
    sonido_efecto(SFX_GRUA, 110, 0);
    juego_aviso(grua_carga == G_JAULA ? (jaula_m >= 0 ? "La grúa se lleva la jaula... con pasajero." : "La grúa se lleva la jaula.")
                : grua_carga == G_CAJON ? "La grúa se lleva el cajón." : "La grúa se mueve. Nada de metal debajo.", 90);
}

static void grua_paso(void)
{
    int sig = (grua_pos + 1) % 3, x0 = grua_p[grua_pos][0], z0 = grua_p[grua_pos][1], x1 = grua_p[sig][0], z1 = grua_p[sig][1];
    int suelo0, suelo1, k, alto;
    if (!grua_t) return;
    grua_t++;
    suelo0 = nivel_piso(x0, z0); suelo1 = nivel_piso(x1, z1);
    k = ACOTAR((grua_t - 10) * 256 / (GRUA_DUR - 20), 0, 256);
    grua_mx = x0 + (x1 - x0) * k / 256;
    grua_mz = z0 + (z1 - z0) * k / 256;
    // baja a buscar, viaja en alto y baja a dejar
    if (grua_t < 10) alto = GRUA_ALTO - (GRUA_ALTO - suelo0 - 270) * (grua_t < 5 ? grua_t : 10 - grua_t) / 5;
    else if (grua_t > GRUA_DUR - 10) alto = GRUA_ALTO;
    else alto = GRUA_ALTO;
    grua_my = alto;
    if (grua_carga == G_JAULA) {
        jaula_x = grua_mx; jaula_z = grua_mz;
        jaula_y = grua_t < 10 ? suelo0 + (GRUA_ALTO - 300 - suelo0) * MAXIMO(grua_t - 4, 0) / 6
                  : grua_t > GRUA_DUR - 10 ? suelo1 + (GRUA_ALTO - 300 - suelo1) * (GRUA_DUR - grua_t) / 10 : GRUA_ALTO - 300;
        if (grua_t > GRUA_DUR - 10) grua_my = jaula_y + 260;
    } else if (grua_carga == G_CAJON) {
        Movil *m = &moviles[grua_cual];
        m->x = grua_mx; m->z = grua_mz;
        m->y = grua_t < 10 ? suelo0 + (GRUA_ALTO - 340 - suelo0) * MAXIMO(grua_t - 4, 0) / 6 : GRUA_ALTO - 340;
    }
    if (grua_t >= GRUA_DUR) {
        grua_t = 0; grua_pos = sig;
        if (grua_carga == G_CAJON) { moviles[grua_cual].de_zona = 0; moviles[grua_cual].vy = 0; }
        if (grua_carga == G_JAULA) jaula_y = suelo1;
        grua_my = GRUA_ALTO;
        juego_efecto_en(SFX_CHOQUE, x1, z1, 80);
        juego_nube(x1, suelo1, z1, 8, 9, MOTA_POLVO);
    }
}

void jaula_iniciar(int i, const Objeto *o) { jaula_i = i; jaula_x = o->x; jaula_y = o->y; jaula_z = o->z; jaula_m = -1; }

void jaula_dibujar(int i, const Objeto *o)
{
    (void)i; (void)o;
    if (!grua_t || grua_carga != G_JAULA) sombra_dibujar(jaula_x, jaula_y, jaula_z, 150);
    modelo_dibujar(MODELO_JAULA, jaula_x, jaula_y, jaula_z, 0, 0, 256);
}

static void jaula_paso(void)
{
    int i, en_casa = ABS(jaula_x - grua_p[0][0]) < 60 && ABS(jaula_z - grua_p[0][1]) < 60;
    if (jaula_m < 0) {
        for (i = 0; i < n_mapaches; i++) {
            Mapache *m = &mapaches[i];
            if ((m->estado == M_GALLETA || m->estado == M_QUIETO || m->estado == M_ATURDIDO)
                && ABS(m->x - jaula_x) < 170 && ABS(m->z - jaula_z) < 170 && ABS(m->y - jaula_y) < 100) {
                if (m->estado == M_GALLETA) galletas_quitar(m->galleta);
                jaula_m = i; m->estado = M_CAJON; m->t = 0;
                juego_efecto_en(SFX_CERRADURA, jaula_x, jaula_z, 100);
                juego_aviso("El mapache se metió en la jaula.", 90);
                break;
            }
        }
    } else {
        Mapache *m = &mapaches[jaula_m];
        if (m->estado != M_CAJON && m->estado != M_ATURDIDO) { jaula_m = -1; return; }
        m->x = jaula_x; m->z = jaula_z; m->y = jaula_y + 20;
        // bajado de la grúa queda mareado: se lo puede alzar sin que chille
        if (!grua_t && !en_casa) { m->estado = M_ATURDIDO; m->t = 0; } else m->estado = M_CAJON;
    }
}

// ---------------------------------------------------------------- el nivel

void rio_iniciar_nivel(void)
{
    beto_gancho = iman_gancho;
    nivel_alcance = 3072;
    g_cosas_lejos = 2048; g_cosas_contorno = 768;
    iman_t = 0; blanco = OB_NADA; blanco_i = -1; reap_vistas = 0; t_nivel = 0;
}

// Tras caer al agua o ser atrapado, la balsa vuelve a la orilla desde donde se la puede llamar.
static void balsa_a_mano(void)
{
    const Objeto *o = &g_niv->objetos[balsa_obj];
    if (balsa_m >= 0 && beto.apoyo_movil != balsa_m) balsa_poner(&moviles[balsa_m], o->x, o->z);
}

void rio_paso(void)
{
    int i, n = 0;
    t_nivel++;
    if (g_reapariciones != reap_vistas) { reap_vistas = g_reapariciones; balsa_a_mano(); }
    grua_paso();
    jaula_paso();
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        if (m->tipo != MOV_CAJON || !m->metal) continue;
        if (!fijo[i].encajado && m->estado == CAJ_QUIETO && !m->de_zona && nivel_material(m->x, m->z) == MAT_AGUA
            && m->y == nivel_piso(m->x, m->z)) {
            fijo[i].encajado = 1; fijo[i].x = (int16_t)m->x; fijo[i].y = (int16_t)m->y; fijo[i].z = (int16_t)m->z;
            juego_efecto_en(SFX_AGUA, m->x, m->z, 110);
            juego_nube(m->x, m->y + 256, m->z, 10, 11, MOTA_AGUA);
            juego_aviso("El cajón quedó encajado: ya es puente.", 80);
        }
        if (n == 0) { g_cajon_m1x = m->x; g_cajon_m1y = m->y; g_cajon_m1z = m->z; }
        if (n == 1) { g_cajon_m2x = m->x; g_cajon_m2y = m->y; g_cajon_m2z = m->z; }
        n++;
    }
    if (balsa_m >= 0) {
        const Movil *b = &moviles[balsa_m];
        g_balsa_x = b->x; g_balsa_z = b->z;
        // lo que se deja sobre la balsa viaja con ella
        for (i = 0; i < n_mapaches; i++) {
            Mapache *m = &mapaches[i];
            if (m->estado != M_QUIETO && m->estado != M_ATURDIDO && m->estado != M_GALLETA && m->estado != M_COME) continue;
            if (ABS(m->x - b->x) < b->medio + 40 && ABS(m->z - b->z) < b->medio + 40 && ABS(m->y - (b->y + b->alto)) < 90) {
                m->x += b->dx; m->z += b->dz; m->y = b->y + b->alto;
                if (m->estado == M_QUIETO && m->t > 60) m->t = 0;       // en el agua no se va a ningún lado
            }
        }
    }
    g_grua = grua_pos + (grua_t ? 10 : 0);
    g_jaula_x = jaula_x; g_jaula_z = jaula_z; g_jaula_map = jaula_m;
    // remate: el pescado que quedó en la patrulla le cae a Don Tejón en la cabeza
    if (g_resuelto) {
        int px = beto.x, pz = beto.z;
        for (i = 0; i < g_niv->n_objetos; i++)
            if (g_niv->objetos[i].tipo == OBJ_PATRULLA) { px = g_niv->objetos[i].x; pz = g_niv->objetos[i].z; }
        tejon.x = px + 620; tejon.z = pz - 200; tejon.y = nivel_piso(tejon.x, tejon.z); tejon.giro = 2560;
        tejon.estado = T_VIGILA; tejon.det = 0;
        if (g_t_resuelto == 60) { juego_efecto_en(SFX_GOLPE, beto.x, beto.z, 120); juego_aviso("Don Tejón: ¡Mi cena!", 90); }
        if (g_t_resuelto > 60 && g_t_resuelto < 90) juego_nube(tejon.x, tejon.y + 560, tejon.z, 1, 8, MOTA_AGUA);
    }
}

void rio_dibujar(void)
{
    int i, tx = 0, tz = 0, ty = 0;
    for (i = 0; i < g_niv->n_objetos; i++)
        if (g_niv->objetos[i].tipo == OBJ_TORRE) { tx = g_niv->objetos[i].x; ty = g_niv->objetos[i].y + 960; tz = g_niv->objetos[i].z; }
    if (tx) {           // el brazo, en tramos de 2 m hacia el electroimán, y su cable
        int dx = grua_mx - tx, dz = grua_mz - tz, d = distancia(dx, dz), a = angulo_de(dx, dz), l;
        Vert p, q;
        for (l = 0; l < d; l += 512) {
            int l2 = MINIMO(l, d - 256);
            modelo_dibujar(MODELO_BRAZO, tx + (seno(a) * MAXIMO(l2, 0) >> 12), MAXIMO(ty, GRUA_ALTO + 200), tz + (coseno(a) * MAXIMO(l2, 0) >> 12), a, 0, 256);
        }
        video_vertice(&p, grua_mx, -MAXIMO(ty, GRUA_ALTO + 200), grua_mz);
        video_vertice(&q, grua_mx, -(grua_my + 100), grua_mz);
        if (p.z > 200 && q.z > 200) video_linea_3d(&p, &q, video_capa_z(q.z - 40), 40, 36, 50, 0);
        modelo_dibujar(MODELO_ELECTRO, grua_mx, grua_my, grua_mz, 0, 0, 256);
        sombra_dibujar(grua_mx, nivel_piso(grua_mx, grua_mz), grua_mz, 110);
    }
    if (g_resuelto && g_t_resuelto > 20) {
        int t = MINIMO(g_t_resuelto - 20, 40);
        int x = beto.x + (tejon.x - beto.x) * t / 40, z = beto.z + (tejon.z - beto.z) * t / 40;
        int y = beto.y + 300 + (tejon.y + 620 - beto.y - 300) * t / 40 + t * (40 - t) * 2;
        modelo_dibujar(MODELO_PEZ, x, y, z, g_t_resuelto < 60 ? g_t_resuelto * 200 : 1024, 0, 256);
    }
}
