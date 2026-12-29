#include "fichas.h"
#include "nivel.h"

const char *const zonas_pestana[ZONAS] = { "VIDEO", "ACCESO", "ALARMAS", "MAPAS" };
const char *const zonas_nombre[ZONAS] = { "Bodega", "Oficinas", "Planta", "Perímetro" };

const Ficha fichas[NIVELES_JUEGO] = {
    { "Patio de práctica", "Aprenda el oficio y entregue al mapache.", "Galletas",
      "Primero lo primero: un paseo por el patio. El Don Tejón de cartón no muerde. Casi nunca grita.",
      "Aprobado. Ya sabe más que el manual, y eso que el manual lo escribí yo." },
    { "El primero siempre es fácil", "Lleve al mapache a la patrulla.", "Galletas",
      "Cámara 3: un mapache come junto a Don Tejón, que duerme con un ojo abierto. Las galletas ayudan.",
      "Fácil, ¿vio? No le diga a nadie cuánto tardó." },
    { "Viento a favor", "Haga que el mapache cruce el foso.", "Ventilador y galletas",
      "El intruso está al otro lado de un foso y usted no vuela. El olor de una galleta, con ventilador, sí.",
      "Lo trajo el viento. Que conste en el informe." },
    { "Paquete en tránsito", "Meta al mapache en la cinta y recíbalo.", "Caja con patas y galletas",
      "Las cintas de la bodega no paran. Póngase la caja y quédese quieto: nadie sospecha de un paquete.",
      "Paquete entregado. Firme aquí, donde muerde menos." },
    { "Puerta para dos", "Dos mapaches, dos placas, una patrulla.", "Galletas y cajones",
      "Son dos y la puerta pide peso doble. Haga cuentas con cajas, con galletas y, si hace falta, con ellos.",
      "Dos por uno. La oferta del turno." },
    { "Uno más de la banda", "Cruce la fiesta disfrazado.", "Disfraz y galletas",
      "La banda festeja en el comedor. Hay un disfraz en el vestuario. Camine despacio y no pise colas.",
      "Qué bien le queda la cola. No se la quite todavía." },
    { "Ascensor sin servicio", "Suba usando contrapesos.", "Cajones y consola",
      "El ascensor no anda, pero las cuerdas sí. Lo que pesa baja. Lo demás sube. Incluido usted.",
      "Subió sin ascensor. Recursos Humanos no quiere saber cómo." },
    { "Ni un ruido", "Don Tejón no ve, pero oye todo.", "Despertador y galletas",
      "Se puso un antifaz para dormir. Buena noticia: no ve. Mala noticia: el piso es de chapa.",
      "Silencio absoluto. Hasta yo contuve la respiración, y no respiro." },
    { "Todo sube", "Llegue a lo alto y baje planeando.", "Resorte y sombrilla",
      "El mapache subió a lo más alto de la planta. Hay resortes, vapor y una sombrilla. No mire abajo.",
      "Aterrizaje de manual. De un manual muy optimista." },
    { "Se fue la luz", "Guíe a los mapaches con las luces.", "Consola: circuitos",
      "Sin luz no se ve nada, salvo en mis cámaras. A los mapaches les asusta lo oscuro. Úselo.",
      "Luz hecha. Los mapaches piden que la deje prendida." },
    { "Pesca mayor", "Cruce el río y traiga al pescador.", "Imán, galletas y grúa",
      "Un mapache pesca en medio del río. Tiene un imán y una grúa. Él solo tiene una caña. Ventaja suya.",
      "Buena pesca. Ese no se devuelve al agua." },
    { "Entrega urgente", "Alcance el carrito y vuelva a pie.", "Vehículo y patines cohete",
      "Se robaron un carrito. Vaya a buscarlo en la ronda. Y abróchese: después vienen los patines cohete.",
      "Entrega en tiempo récord. La multa se la mandan a la banda." },
    { "Carga aérea", "Mande al mapache por el aire.", "Globos, ventilador y sombrilla",
      "Hoy el viento cambia a cada rato. Con globos se llega lejos. Con suerte, adonde usted quiere.",
      "Vuelo sin escalas. El pasajero no aplaudió." },
    { "Don Tejón", "Capture al mismísimo Don Tejón.", "Todo lo aprendido",
      "Se terminó la siesta. Don Tejón está en su guarida y está de mal humor. Tres pasos. Use todo.",
      "Turno cerrado. Todos duermen en la patrulla y nadie salió lastimado." },
    { "Turno al revés", "Robe cinco sándwiches sin que lo vean.", "Sus patas",
      "Origen desconocido. La señal viene de un antifaz. Hoy el intruso es usted. No me mire así.",
      "Cinco sándwiches. Voy a tener que denunciarlo. Ante mí." },
};

int nivel_indice(int num)
{
    int i;
    for (i = 0; i < niveles_total; i++)
        if (niveles[i]->num == num) return i;
    return -1;
}

int nivel_zona(int num) { return num >= 1 && num <= 12 ? (num - 1) / 3 + 1 : 0; }
