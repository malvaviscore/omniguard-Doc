// La consola OmniGuard dentro del nivel: cámaras fijas, plano y accionamiento a distancia.
#pragma once

extern int g_camara_nivel;

void vigilancia_entrar(void);
// Un cuadro. Devuelve 1 para volver al juego. «pasos»: los de lógica que tocan (para mostrar lo accionado).
int  vigilancia_cuadro(int pasos);
