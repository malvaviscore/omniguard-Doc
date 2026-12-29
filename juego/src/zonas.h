// Lo que cada zona suma al juego sin tocar el código común. Cada zona vive en su src/zona_*.c (y en
// herramientas/zonas/*.py) y declara una tabla «Zona»; los números OBJ_* y AP_* salen de generado/zonas.h.
#pragma once
#include "nivel.h"
#include "generado/zonas.h"

typedef struct {                // un tipo de objeto: adorno o mecanismo
    uint8_t tipo;               // OBJ_*
    uint8_t fuente;             // 1: activa lo que lo tenga por «enlace» (como una placa)
    int16_t modelo;             // MODELO_* que se dibuja solo, o -1
    int16_t sombra;             // radio de la sombra (0: sin sombra)
    void (*iniciar)(int i, const Objeto *o);
    void (*reponer)(int i, const Objeto *o);        // «Volver al punto de control»
    void (*paso)(int i, const Objeto *o);
    void (*dibujar)(int i, const Objeto *o);
    const char *(*ayuda)(int i, const Objeto *o);   // qué decir abajo cuando Beto está cerca, o NULL
    int  (*usar)(int i, const Objeto *o);           // Cuadrado; 1 si lo usó
    void (*accionar)(int i, const Objeto *o);       // desde la consola del nivel (objetos con «remoto=1»)
} TipoObjeto;

typedef struct {                // un aparato nuevo (los tres primeros están en aparatos.c)
    uint8_t id;                 // AP_*
    const char *aviso;          // lo que dice Vigi al sacarlo del casillero
    void (*iniciar)(void);
    void (*reponer)(void);
    void (*usar)(void);         // toque de Círculo
    void (*paso)(void);         // cada paso, lo tenga puesto o no
    void (*dibujar)(void);
    void (*icono)(int x, int y);        // cuadro de 34x34 abajo a la derecha
    int  (*oculta)(void);       // 1: con él puesto, ahora mismo Don Tejón no lo reconoce
} AparatoZona;

typedef struct {                // comportamiento propio de un nivel (se busca por su número)
    uint8_t num;
    void (*iniciar)(void);
    void (*paso)(void);
    void (*dibujar)(void);
    void (*al_atrapar)(void);
    int  (*remate)(int t);      // ya resuelto: devuelve 1 mientras la escena final sigue
    const void *escena;         // Escena de la zona (escena.h): se ve una vez antes de este nivel
    int  (*ruido)(int x, int y, int z, int radio);  // cada ruido del nivel: devuelve el radio que se oye (0: tapado)
    void (*camara)(int antes);  // antes (1) y después (0) de dibujar una cámara de la consola
} GanchosNivel;

typedef struct {
    const TipoObjeto *tipos; int n_tipos;
    const AparatoZona *aparatos; int n_aparatos;
    const GanchosNivel *niveles; int n_niveles;
} Zona;

extern const Zona zona_bodega, zona_oficinas, zona_planta, zona_perimetro, zona_final;

const TipoObjeto *zona_tipo(int tipo);          // NULL si no es de ninguna zona
const AparatoZona *zona_aparato(int id);
const GanchosNivel *zona_nivel(int num);        // nunca NULL: si no hay, devuelve ganchos vacíos
#define AP_MAXIMO 24
