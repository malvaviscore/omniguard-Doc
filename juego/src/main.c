// OmniGuard: Operación Mapache. Recorrido: título, introducción, consola, instrucciones, nivel, resultado.
#include <psxpad.h>
#include "consola.h"
#include "fichas.h"
#include "escena.h"
#include "juego.h"
#include "texto.h"
#include "mando.h"
#include "sonido.h"
#include "vigilancia.h"
#include "nivel.h"
#include "beto.h"
#include "zonas.h"
#include "tejon.h"
#include "aparatos.h"
#include "final.h"

// A la vista de las pruebas.
int g_pantalla = P_TITULO, g_cuadros;

static int pantalla_tras_guardar, espera_guardar;
static int tras_escena, tras_controles, tras_creditos;

static const char *nota_de_tarjeta(int r, int al_guardar)
{
    switch (r) {
    case TARJETA_OK: return al_guardar ? "Progreso guardado." : 0;
    case TARJETA_NO: return al_guardar ? "Sin tarjeta: no se guardó." : "Sin tarjeta: no se guardará.";
    case TARJETA_SIN_FORMATO: return "Tarjeta sin formato: no se guarda.";
    case TARJETA_LLENA: return "Tarjeta llena: no se guardó.";
    }
    return "No se pudo usar la tarjeta.";
}

static void guardar_y_seguir(int destino)
{
    pantalla_tras_guardar = destino;
    espera_guardar = 0;
    g_pantalla = P_GUARDANDO;
}

// ------------------------------------------------------------------ música y sonidos de fondo

static int tema_de(int num)
{
    static const uint8_t temas_zona[4] = { TEMA_BODEGA, TEMA_OFICINAS, TEMA_PLANTA, TEMA_PERIMETRO };
    if (num == NIVEL_FINAL) return TEMA_FINAL;
    if (num == NIVEL_PATIO || num == NIVEL_SECRETO) return TEMA_PATIO;
    return nivel_zona(num) ? temas_zona[nivel_zona(num) - 1] : TEMA_BODEGA;
}

// El ventilador puesto y las cintas cercanas se oyen.
static void ambiente(void)
{
    int x, z, mejor = 4096, vol = 0;
    if (g_vent_estado == 2) vol = ventilador_sopla(beto.x, beto.z) ? 66 : 30;
    sonido_bucle(BUCLE_AMBIENTE, SFX_VENTILADOR, vol, 0, 100);
    for (z = -4; z <= 4; z++)
        for (x = -4; x <= 4; x++) {
            if (!nivel_cinta(beto.x + x * 256, beto.z + z * 256)) continue;
            mejor = MINIMO(mejor, distancia(x * 256, z * 256));
        }
    sonido_bucle(BUCLE_MOTOR, SFX_CINTA, mejor < 1280 ? 46 - mejor * 46 / 1280 : 0, 0, 100);
}

// La música del nivel: el tema de su zona y las capas según Don Tejón.
static void musica_del_nivel(void)
{
    int tension = TENSION_CALMA;
    if (g_resuelto) return;                             // suena la victoria
    if (tejon.estado == T_ATRAPA) {
        if (g_musica != TEMA_ATRAPADO) sonido_musica(TEMA_ATRAPADO);
        return;
    }
    if (tejon.estado == T_PERSIGUE || tejon.estado == T_LANZA) tension = TENSION_CAZA;
    else if (tejon.estado == T_SOSPECHA || tejon.estado == T_BUSCA || (tejon.estado != T_AUSENTE && tejon.det > 200))
        tension = TENSION_SOSPECHA;
    if (g_niv->num == NIVEL_FINAL) tension = MAXIMO(tension, g_jefe_tension);    // el jefe es actor de su zona
    sonido_tension(tension);
    if (g_musica != tema_de(g_niv->num)) sonido_musica(tema_de(g_niv->num));
}

// ------------------------------------------------------------------ cambios de pantalla

static void empezar_nivel(int num)
{
    int i = nivel_indice(num);
    if (i < 0) return;
    sonido_callar();
    consola_sincronizar();
    juego_iniciar(i);
    sonido_tension(TENSION_CALMA);
    sonido_musica(tema_de(num));
    g_pantalla = P_JUEGO;
    mando_tragar();
}

static void a_la_consola(void)
{
    sonido_callar();
    sonido_tension(TENSION_CALMA);
    sonido_musica(TEMA_CONSOLA);
    consola_entrar();
    g_pantalla = P_CONSOLA;
    mando_tragar();
}

static void ver_creditos(int despues)
{
    sonido_callar();
    creditos_entrar();
    tras_creditos = despues;
    g_pantalla = P_CREDITOS;
    sonido_musica(TEMA_CREDITOS);
    mando_tragar();
}

static const Escena *escena_actual;

static void ver_escena(const Escena *e, int despues)
{
    escena_actual = e;
    sonido_callar();
    escena_empezar(e);
    sonido_tension(TENSION_CALMA);
    sonido_musica(e->musica);
    tras_escena = despues;
    g_pantalla = P_ESCENA;
    mando_tragar();
}

// La lógica avanza según el tiempo real: un paso cada 2 VSync. Si un cuadro tarda más, se dan 2 o 3 pasos
// seguidos y el juego (y su reloj) no se frena. Después de una pausa larga se vuelve a empezar de 1.
static int pasos_del_cuadro(void)
{
    static uint32_t antes;
    static int resto;
    uint32_t ahora = video_vsyncs(), d = ahora - antes;
    int n;
    antes = ahora;
    if (d > 8) { resto = 0; return 1; }
    resto += (int)d;
    n = resto / 2;
    resto &= 1;
    return ACOTAR(n, 1, 3);
}

// Opción «invertir giro»: L2 y R2 cambian de lugar antes de que el nivel los lea.
static uint16_t cambiar_l2_r2(uint16_t b)
{
    uint16_t r = (uint16_t)(b & ~(PAD_L2 | PAD_R2));
    if (b & PAD_L2) r |= PAD_R2;
    if (b & PAD_R2) r |= PAD_L2;
    return r;
}

int main(void)
{
    int r, a;
    video_iniciar();
    texto_iniciar();
    mando_iniciar();
    guardado_iniciar(mando_arrancar);
    sonido_iniciar();
    azar_semilla(0x2b1f);

    for (a = 0; a < 2; a++) {       // dos veces: recién en el segundo cuadro queda a la vista
        video_inicio_cuadro();
        pantalla_guardando("Leyendo la tarjeta de memoria");
        video_fin_cuadro();
    }
    r = guardado_cargar();
    g_nota = nota_de_tarjeta(r, 0);
    g_nota_t = 200;
    consola_sincronizar();
    sonido_modo(progreso.sonido);
    sonido_musica(TEMA_TITULO);

    for (;;) {
        int pasos;
        video_inicio_cuadro();
        pasos = pasos_del_cuadro();
        mando_leer();
        g_cuadros++;
        azar();

        if (!mando.conectado && g_cuadros > 60) {
            if (g_pantalla == P_JUEGO) {          // pausa automática
                g_pantalla = P_PAUSA;
                pantalla_pausa_entrar();
                sonido_callar();
            }
            pantalla_aviso_mando();
        }

        switch (g_pantalla) {
        case P_TITULO:
            if (pantalla_titulo() == ACC_SI) {
                if (progreso.escenas >> escena_intro.bit & 1) a_la_consola();
                else ver_escena(&escena_intro, P_CONSOLA);
            }
            break;
        case P_CONSOLA:
            a = pantalla_consola();
            if (a == ACC_SI) {
                if (g_seleccion == NIVEL_PRUEBAS) { empezar_nivel(g_seleccion); break; }
                instrucciones_entrar();
                g_pantalla = P_INSTRUCCIONES;
                mando_tragar();
            } else if (a == ACC_VITRINA) { g_pantalla = P_VITRINA; vitrina_entrar(); mando_tragar(); }
            else if (a == ACC_OPCIONES) { g_pantalla = P_OPCIONES; mando_tragar(); }
            else if (a == ACC_GUARDAR) { guardar_y_seguir(P_CONSOLA); mando_tragar(); }
            break;
        case P_INSTRUCCIONES:
            a = pantalla_instrucciones();
            if (a == ACC_SI) {
                const Escena *e = zona_nivel(g_seleccion)->escena;
                if (e && !(progreso.escenas >> e->bit & 1)) ver_escena(e, P_JUEGO);
                else empezar_nivel(g_seleccion);
            }
            else if (a == ACC_VOLVER) { g_pantalla = P_CONSOLA; mando_tragar(); }
            break;
        case P_OPCIONES:
            a = pantalla_opciones();
            if (a == ACC_VOLVER) { g_pantalla = P_CONSOLA; mando_tragar(); }
            else if (a == ACC_GUARDAR) { guardar_y_seguir(P_CONSOLA); mando_tragar(); }
            else if (a == ACC_INTRO) ver_escena(&escena_intro, P_CONSOLA);
            else if (a == ACC_CREDITOS) { creditos_entrar(); tras_creditos = P_OPCIONES; g_pantalla = P_CREDITOS; sonido_musica(TEMA_CREDITOS); mando_tragar(); }
            break;
        case P_CREDITOS:
            if (pantalla_creditos() == ACC_VOLVER) {
                if (tras_creditos == P_OPCIONES) { sonido_musica(TEMA_CONSOLA); g_pantalla = P_OPCIONES; mando_tragar(); }
                else a_la_consola();
            }
            break;
        case P_ESCENA:
            a = 0;
            for (; pasos > 0; pasos--) a |= escena_paso();
            escena_dibujar();
            if (a || (mando.nuevo & PAD_START)) {
                progreso.escenas |= (uint16_t)(1u << escena_actual->bit);     // queda en la tarjeta con el próximo guardado
                if (tras_escena == P_CONSOLA) a_la_consola();
                else if (tras_escena == P_CREDITOS) ver_creditos(P_CONSOLA);
                else empezar_nivel(g_seleccion);
            }
            break;
        case P_VITRINA:
            if (pantalla_vitrina() == ACC_VOLVER) a_la_consola();
            break;
        case P_JUEGO:
            if (g_resuelto && g_t_resuelto > 100 && !g_remate_sigue) {
                sonido_callar();
                consola_anotar_resultado(g_niv->num);
                resultado_entrar(g_niv->num);
                juego_dibujar(0);
                if (g_niv->num == NIVEL_PRUEBAS) g_pantalla = P_RESULTADO;
                else guardar_y_seguir(P_RESULTADO);
                mando_tragar();
                break;
            }
            if ((mando.nuevo & PAD_TRIANGLE) && !g_resuelto && g_niv->n_camaras) {
                g_pantalla = P_CAMARA;
                vigilancia_entrar();
                mando_tragar();
            }
            if (mando.nuevo & PAD_START) {
                g_pantalla = P_PAUSA;
                pantalla_pausa_entrar();
                sonido_callar();
                sonido_efecto(SFX_SELECCION, 90, 0);
                mando_tragar();
                juego_dibujar(0);
                break;
            }
            if (progreso.invertir) {
                mando.puesto = cambiar_l2_r2(mando.puesto);
                mando.nuevo = cambiar_l2_r2(mando.nuevo);
            }
            for (; pasos > 0; pasos--) {
                juego_paso();
                mando.nuevo = mando.repetido = 0;     // una pulsación cuenta una sola vez
            }
            musica_del_nivel();
            ambiente();
            juego_dibujar(1);
            break;
        case P_CAMARA:
            if (vigilancia_cuadro(pasos)) { g_pantalla = P_JUEGO; mando_tragar(); }
            mando.nuevo = mando.repetido = 0;
            break;
        case P_RESULTADO:
            juego_dibujar(0);
            a = pantalla_resultado();
            if (a == ACC_SI) {
                if (g_niv->num == NIVEL_FINAL) ver_escena(&escena_final, P_CREDITOS);
                else a_la_consola();
            } else if (a == ACC_REINICIAR) empezar_nivel(g_niv->num);
            break;
        case P_PAUSA:
            juego_dibujar(0);
            if (!mando.conectado) break;
            a = pantalla_pausa();
            if (a == ACC_VOLVER) { g_pantalla = P_JUEGO; mando_tragar(); }
            else if (a == ACC_PUNTO) { juego_volver_punto(); g_pantalla = P_JUEGO; mando_tragar(); }
            else if (a == ACC_REINICIAR) empezar_nivel(g_niv->num);
            else if (a == ACC_SALIR) a_la_consola();
            else if (a == ACC_CONTROLES) { controles_entrar(); g_pantalla = P_CONTROLES; tras_controles = P_PAUSA; mando_tragar(); }
            break;
        case P_CONTROLES:
            juego_dibujar(0);
            if (pantalla_controles() == ACC_VOLVER) { g_pantalla = tras_controles; mando_tragar(); }
            break;
        case P_GUARDANDO:
            pantalla_guardando("Guardando. No retire la tarjeta.");
            // primero se muestra el aviso; recién con él en pantalla (y la música detenida) se escribe
            if (++espera_guardar == 1) sonido_pausa(1);
            else if (espera_guardar == 4) {
                r = guardado_guardar();
                sonido_pausa(0);
                g_nota = nota_de_tarjeta(r, 1);
                g_nota_t = 110;
            } else if (espera_guardar > 30) {
                g_pantalla = pantalla_tras_guardar;
                mando_tragar();
            }
            break;
        }
        video_fin_cuadro();
    }
    return 0;
}
