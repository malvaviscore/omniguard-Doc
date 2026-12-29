// Zona Mapas · Perímetro (niveles 10 a 12): tablas. El código está en src/perimetro_*.c.
#include "personajes.h"
#include "nivel.h"
#include "perimetro.h"
#include "escena.h"

static void molino_dibujar(int i, const Objeto *o)
{
    (void)i;
    modelo_rueda(MODELO_HELICE, o->x, o->y + 720, o->z - 56, 0, g_tiempo_nivel * 40);
    modelo_rueda(MODELO_HELICE, o->x, o->y + 720, o->z - 60, 0, g_tiempo_nivel * 40 + 512);
}

#define ADORNO(obj, modelo, sombra) { obj, 0, modelo, sombra, NULL, NULL, NULL, NULL, NULL, NULL, NULL }

// Lo del costado del camino y las orillas: juncos, farol, valla, charco y letrero (clase=0 a 4).
static void borde_dibujar(int i, const Objeto *o)
{
    static const uint8_t modelo[5] = { MODELO_JUNCOS, MODELO_POSTE_LUZ, MODELO_VALLA, MODELO_CHARCO, MODELO_LETRERO };
    (void)i;
    modelo_dibujar(modelo[o->p[1] % 5], o->x, o->y, o->z, o->giro, 0, 256);
}

static const TipoObjeto tipos[] = {
    { OBJ_BALSA, 0, -1, 0, balsa_iniciar, balsa_reponer, NULL, balsa_dibujar, NULL, NULL, NULL },
    ADORNO(OBJ_MOJON, MODELO_MOJON, 70),
    { OBJ_CAJONMETAL, 0, -1, 0, cajonm_iniciar, cajonm_reponer, NULL, NULL, NULL, NULL, NULL },
    { OBJ_GRUA, 0, -1, 0, grua_iniciar, NULL, NULL, NULL, NULL, NULL, grua_accionar },
    { OBJ_JAULA, 0, -1, 0, jaula_iniciar, NULL, NULL, jaula_dibujar, NULL, NULL, NULL },
    ADORNO(OBJ_TORRE, MODELO_TORRE, 150),
    { OBJ_BATERIA, 0, -1, 0, bateria_iniciar, NULL, NULL, bateria_dibujar, bateria_ayuda, bateria_usar, NULL },
    { OBJ_RONDIN, 0, -1, 0, rondin_iniciar, rondin_reponer, NULL, NULL, rondin_ayuda, rondin_usar, NULL },
    { OBJ_CARRITO, 0, -1, 0, carrito_iniciar, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_MANGA, 0, MODELO_MASTIL, 40, NULL, NULL, NULL, manga_dibujar, manga_ayuda, manga_usar, NULL },
    ADORNO(OBJ_ROCA, MODELO_ROCA, 150),
    { OBJ_BORDE, 0, -1, 0, NULL, NULL, NULL, borde_dibujar, NULL, NULL, NULL },
    ADORNO(OBJ_CASETA, MODELO_CASETA, 0),
    { OBJ_MOLINO, 0, MODELO_MOLINO, 160, NULL, NULL, NULL, molino_dibujar, NULL, NULL, NULL },
    { OBJ_GLOBOCRED, 0, -1, 0, globocred_iniciar, NULL, globocred_paso, globocred_dibujar, NULL, NULL, NULL },
    ADORNO(OBJ_CARPA, MODELO_CARPA, 0),
};

// ------------------------------------------------------------ aparatos
static const AparatoZona aparatos[] = {
    { AP_IMAN, "Imán. Mantenga Círculo para atraer metal.", NULL, NULL, iman_usar, NULL, iman_dibujar, iman_icono },
    { AP_PATINES, "Patines cohete. Círculo: encender y apagar.", NULL, NULL, patines_usar, NULL, patines_dibujar, patines_icono },
    { AP_GLOBOS, "Globos. Círculo ata lo que tenga delante.", NULL, globos_reponer, globos_usar, NULL, NULL, globos_icono },
};

static int remate_corto(int t) { return t < 150; }

// En las cámaras de la consola se ve más lejos (desde arriba hace falta); al volver se deja como estaba.
static void camara_larga(int antes)
{
    static int alcance, lejos, contorno;
    if (antes) {
        alcance = nivel_alcance; lejos = g_cosas_lejos; contorno = g_cosas_contorno;
        nivel_alcance = g_niv->num == 11 ? 3072 : 3840; g_cosas_lejos = 4000; g_cosas_contorno = 0;
    } else {
        nivel_alcance = alcance; g_cosas_lejos = lejos; g_cosas_contorno = contorno;
    }
}

static const GanchosNivel niveles_zona[] = {
    { 10, rio_iniciar_nivel, rio_paso, rio_dibujar, NULL, remate_corto, &escena_perimetro, NULL, camara_larga },
    { 11, ronda_iniciar_nivel, ronda_paso, ronda_dibujar, NULL, remate_corto, NULL, NULL, camara_larga },
    { 12, aire_iniciar_nivel, aire_paso, aire_dibujar, NULL, remate_corto, NULL, NULL, camara_larga },
};

const Zona zona_perimetro = { tipos, sizeof(tipos) / sizeof(tipos[0]), aparatos, sizeof(aparatos) / sizeof(aparatos[0]),
                              niveles_zona, sizeof(niveles_zona) / sizeof(niveles_zona[0]) };
