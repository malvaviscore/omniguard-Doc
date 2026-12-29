// Pantallas fuera de las misiones: título, consola, opciones, instrucciones, resultado y pausa.
#pragma once
#include "mision.h"

enum { P_TITULO, P_CONSOLA, P_OPCIONES, P_INSTRUCCIONES, P_MISION, P_PAUSA, P_RESULTADO, P_GUARDANDO, P_TURNO, P_CREDITOS };
enum { ACC_NADA, ACC_SI, ACC_VOLVER, ACC_OPCIONES, ACC_GUARDAR, ACC_REINICIAR, ACC_SALIR };

#define N_MISIONES 4
extern const Mision *const misiones[N_MISIONES];
extern int g_seleccion, g_nocturno;
extern const char *g_nota;          // aviso breve de la tarjeta (o NULL)
extern int g_nota_t;

void consola_entrar(void);
void consola_comentario(const char *texto_vigi, int cara);
int  pantalla_titulo(void);
int  pantalla_consola(void);
int  pantalla_opciones(void);       // ACC_VOLVER al salir, ACC_GUARDAR si cambió algo
int  pantalla_instrucciones(void);
void pantalla_resultado_entrar(void);
int  pantalla_resultado(const Resultado *r);
void pantalla_pausa_entrar(void);
int  pantalla_pausa(void);
void pantalla_aviso_mando(void);
void pantalla_guardando(const char *texto_central);
void pantalla_nota(void);           // dibuja g_nota si corresponde
int  turno_disponible(void);
int  turno_completo(int noche);     // las cuatro alertas de ese turno están resueltas
void cierre_entrar(void);
int  pantalla_turno(int noche);     // «Turno completo» con las cuatro calificaciones; ACC_SI al seguir
int  pantalla_creditos(void);
