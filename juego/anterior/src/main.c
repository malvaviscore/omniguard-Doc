// OmniGuard: Turno de noche. Recorrido: título, consola, instrucciones, misión, resultado, consola.
#include <psxpad.h>
#include "consola.h"
#include "texto.h"
#include "mando.h"
#include "sonido.h"
#include "modelos.h"

uint32_t g_arena[ARENA_BYTES / 4];

// A la vista de las pruebas.
int g_pantalla = P_TITULO, g_mision_actual = -1;
int g_record_calif, g_record_puntaje, g_cuadros;
int g_res_calif, g_res_puntaje, g_res_tiempo;

static Resultado resultado;
static int pantalla_tras_guardar, espera_guardar;
static int cierre;              // 0 no; 1 turno de día recién completado; 2 el nocturno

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

static void publicar_record(void)
{
    g_record_calif = progreso.record[0][0].calificacion;
    g_record_puntaje = (int)progreso.record[0][0].puntaje;
}

static void guardar_y_seguir(int destino)
{
    pantalla_tras_guardar = destino;
    espera_guardar = 0;
    g_pantalla = P_GUARDANDO;
}

static void empezar_mision(void)
{
    g_mision_actual = g_seleccion;
    sonido_callar();
    misiones[g_mision_actual]->iniciar(g_nocturno);
    sonido_musica(TEMA_TENSION);
    g_pantalla = P_MISION;
    mando_tragar();
}

static void a_la_consola(void)
{
    sonido_callar();
    consola_entrar();
    g_pantalla = P_CONSOLA;
    g_mision_actual = -1;
    mando_tragar();
}

static void fin_de_mision(int como)
{
    const Mision *m = misiones[g_mision_actual];
    Record *r = &progreso.record[g_mision_actual][g_nocturno];
    m->terminar(&resultado);
    g_res_calif = resultado.calificacion; g_res_puntaje = resultado.puntaje; g_res_tiempo = resultado.tiempo;
    sonido_callar();
    sonido_musica(como == MIS_GANADA ? TEMA_VICTORIA : TEMA_DERROTA);
    pantalla_resultado_entrar();
    consola_comentario(resultado.comentario, como == MIS_GANADA ? CARA_FELIZ : CARA_PREOCUPADA);
    mando_tragar();
    if (como == MIS_GANADA) {
        int antes = turno_completo(g_nocturno);
        if (resultado.calificacion > r->calificacion) r->calificacion = (uint8_t)resultado.calificacion;
        if ((uint32_t)resultado.puntaje > r->puntaje) {
            r->puntaje = (uint32_t)resultado.puntaje;
            r->tiempo = (uint16_t)resultado.tiempo;
        }
        if (!antes && turno_completo(g_nocturno)) cierre = 1 + g_nocturno;
        publicar_record();
        guardar_y_seguir(P_RESULTADO);
    } else g_pantalla = P_RESULTADO;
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
    sonido_modo(progreso.sonido);
    sonido_musica(TEMA_CONSOLA);
    publicar_record();

    for (;;) {
        int pasos;
        video_inicio_cuadro();
        pasos = pasos_del_cuadro();
        mando_leer();
        g_cuadros++;
        azar();

        if (!mando.conectado && g_cuadros > 60) {
            if (g_pantalla == P_MISION) {          // pausa automática
                g_pantalla = P_PAUSA;
                pantalla_pausa_entrar();
                sonido_callar();
            }
            pantalla_aviso_mando();
        }

        switch (g_pantalla) {
        case P_TITULO:
            if (pantalla_titulo() == ACC_SI) a_la_consola();
            break;
        case P_CONSOLA:
            a = pantalla_consola();
            if (a == ACC_SI) {
                g_pantalla = P_INSTRUCCIONES;
                mando_tragar();
            } else if (a == ACC_OPCIONES) {
                g_pantalla = P_OPCIONES;
                mando_tragar();
            }
            break;
        case P_OPCIONES:
            a = pantalla_opciones();
            if (a == ACC_VOLVER) { g_pantalla = P_CONSOLA; mando_tragar(); }
            else if (a == ACC_GUARDAR) { publicar_record(); guardar_y_seguir(P_CONSOLA); mando_tragar(); }
            break;
        case P_INSTRUCCIONES:
            a = pantalla_instrucciones();
            if (a == ACC_SI) empezar_mision();
            else if (a == ACC_VOLVER) a_la_consola();
            break;
        case P_MISION: {
            const Mision *m = misiones[g_mision_actual];
            if (mando.nuevo & PAD_START) {
                g_pantalla = P_PAUSA;
                pantalla_pausa_entrar();
                sonido_callar();
                sonido_efecto(SFX_SELECCION, 90, 0);
                mando_tragar();
                m->dibujar();
                break;
            }
            for (r = MIS_SIGUE; pasos > 0 && r == MIS_SIGUE; pasos--) {
                r = m->actualizar();
                mando.nuevo = mando.repetido = 0;     // una pulsación cuenta una sola vez
            }
            m->dibujar();
            if (r != MIS_SIGUE) fin_de_mision(r);
            break;
        }
        case P_PAUSA:
            misiones[g_mision_actual]->dibujar();
            if (!mando.conectado) break;
            a = pantalla_pausa();
            if (a == ACC_VOLVER) { g_pantalla = P_MISION; mando_tragar(); }
            else if (a == ACC_REINICIAR) empezar_mision();
            else if (a == ACC_SALIR) a_la_consola();
            break;
        case P_RESULTADO:
            a = pantalla_resultado(&resultado);
            if (a == ACC_REINICIAR) { g_seleccion = g_mision_actual; empezar_mision(); }
            else if (a == ACC_SALIR) {
                if (cierre) {                   // primero el cierre del turno
                    g_pantalla = P_TURNO;
                    cierre_entrar();
                    sonido_musica(TEMA_VICTORIA);
                    mando_tragar();
                } else a_la_consola();
            }
            break;
        case P_TURNO:
            if (pantalla_turno(cierre == 2) == ACC_SI) {
                if (cierre == 2) {
                    g_pantalla = P_CREDITOS;
                    cierre_entrar();
                    mando_tragar();
                } else a_la_consola();
                cierre = 0;
            }
            break;
        case P_CREDITOS:
            if (pantalla_creditos() == ACC_SI) a_la_consola();
            break;
        case P_GUARDANDO:
            pantalla_guardando("Guardando. No retire la tarjeta.");
            // primero se muestra el aviso; recién con él en pantalla se escribe
            if (++espera_guardar == 4) {
                r = guardado_guardar();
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
