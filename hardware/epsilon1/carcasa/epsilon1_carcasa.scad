// =====================================================================
//  EPSILON 1 - Carcasa parametrica (lector NFC + interfonia SIP)
//  Rev. A1 - 2026-12-08 - Compatible con OpenSCAD 2021.01
//  (A1: agujeros de montaje A-D movidos, microfono a la izquierda del OLED,
//   pestana de tamper en la placa de pared, ficha RJ45 acodada en la explosion)
//
//  Fuente de verdad: docs/EPSILON1-diseno.md (seccion 6, Mecanica).
//  Todas las cotas estan como variables al principio del archivo.
//
//  SISTEMA DE COORDENADAS DEL DISENO (el mismo del documento):
//    X = ancho  (0 a 48, de izquierda a derecha mirando el frente)
//    Y = alto   (0 ARRIBA a 150 ABAJO)   <-- ojo: en el documento Y baja
//    Z = profundidad (0 = pared, 32 = cara frontal)
//  OpenSCAD usa Y hacia arriba, asi que internamente se convierte con
//  y_scad = H - Y_documento. Los modulos auxiliares (caja_c, cil_z, en2)
//  reciben coordenadas "de documento" (Y hacia abajo) para que las cotas
//  de este archivo coincidan 1:1 con las del documento.
//
//  USO:  openscad -D 'pieza="cuerpo"' epsilon1_carcasa.scad
//  pieza = "todo" | "cuerpo" | "tapa" | "placa_pared" | "explosion"
// =====================================================================

/* [Seleccion de pieza] */
// Que se genera / muestra
pieza = "todo";                 // "todo" | "cuerpo" | "tapa" | "placa_pared" | "explosion"
// true = gira el cuerpo con el frente apoyado en la cama (para imprimir)
orientar_impresion = false;
// true = en "todo" agrega las PCB y componentes (para ver el ensamblado)
mostrar_pcb = false;
// true = corta la mitad X<24 para ver el interior (solo "todo"/"explosion")
corte_medio = false;
// Separacion en Z entre grupos en "explosion" (mm). 0 = ensamblado real
explosion_sep = 22;

/* [Exterior] */
W = 48;                // ancho exterior (X)
H = 150;               // alto exterior (Y)
D = 32;                // profundidad total (Z)
pared = 2;             // espesor de pared lateral
r_ext = 4;             // radio de esquinas verticales
chaflan = 1;           // chaflan frontal
holgura = 0.2;         // holgura tapa/placa contra el interior del cuerpo

/* [Apilado en Z (seccion 6.2)] */
esp_placa = 1.5;       // placa de pared (acero)
esp_tapa = 2.0;        // tapa trasera
zona_trasera = 14.0;   // componentes de la cara trasera de la principal
esp_pcb = 1.6;         // espesor de ambas PCB
zona_entre = 7.0;      // entre placa principal y frontal
zona_frontal = 2.3;    // OLED + espuma / pulsadores
esp_frente = 2.0;      // frente de la carcasa
z_placa0 = 0;
z_placa1 = z_placa0 + esp_placa;        // 1.5
z_tapa0  = z_placa1;                     // 1.5
z_tapa1  = z_tapa0 + esp_tapa;           // 3.5
z_pcb1_0 = z_tapa1 + zona_trasera;       // 17.5  principal (cara inferior)
z_pcb1_1 = z_pcb1_0 + esp_pcb;           // 19.1  principal (cara superior)
z_pcb2_0 = z_pcb1_1 + zona_entre;        // 26.1  frontal   (cara inferior)
z_pcb2_1 = z_pcb2_0 + esp_pcb;           // 27.7  frontal   (cara superior)
z_frente0 = z_pcb2_1 + zona_frontal;     // 30.0  cara interior del frente
assert(abs(z_frente0 + esp_frente - D) < 0.001);   // el apilado debe cerrar en D

/* [Placas de circuito (seccion 6.4)] */
pcb_x0 = 2.5;          // borde izquierdo de ambas PCB (X carcasa)
pcb_y0 = 6.0;          // borde superior de ambas PCB (Y carcasa)
pcb_ancho = 43;
pcb1_alto = 128;       // placa principal
pcb2_alto = 108;       // placa frontal
pcb_hole_in = 3.5;     // agujeros a 3,5 mm de las esquinas de la placa
pcb_hole_d = 2.7;      // agujero de la PCB (M2,5)

// Rev. A1: agujeros A, B, C, D de la PCB principal (coordenadas de PLACA, origen
// en su esquina superior izquierda). Los de la frontal son A, B y C (mismos puntos).
agujeros_placa = [[39.5, 3.5], [3.5, 85], [40, 100], [14.5, 124.5]];
// Posiciones en coordenadas de CARCASA (X + 2,5 ; Y + 6)
pos_ag_principal = [ for (h = agujeros_placa) [pcb_x0 + h[0], pcb_y0 + h[1]] ];   // A B C D
pos_ag_frontal   = [ for (i = [0:2]) pos_ag_principal[i] ];                       // A B C

/* [Aberturas del frente (seccion 6.5)] */
oled_x = 24;  oled_y = 18.6;  oled_w = 23.7;  oled_h = 12.9;
acrilico_esp = 0.8;    // vidrio/acrilico de la ventana
oled_reb_extra = 2.0;  // el rebaje es 2 mm mas grande que la ventana
led_x = 24;   led_y = 33.5;   led_d = 3;
nfc_x = 24;   nfc_y = 56;     nfc_l = 34;   nfc_r = 3;
nfc_prof = 0.3;        // profundidad del bajorrelieve
nfc_trazo = 0.8;       // ancho del surco del contorno
llamada_x = 24; llamada_y = 88;  llamada_d = 14;
funcion_x = 24; funcion_y = 102; funcion_d = 8;
mic_x = 6.5;  mic_y = 18.0;   mic_d = 1.0;   // Rev. A1: MK1 en (4;12) de la frontal
mic_junta_d = 3.2;     // alojamiento de la junta de espuma (interior)
spk_x = 24;   spk_y = 129;
spk_rej_d = 18;        // circulo de la rejilla
spk_ranuras = 7;  spk_ran_w = 1.2;  spk_ran_l = 14;  spk_paso = 2.4;
spk_d = 20;  spk_h = 5;  spk_anillo_d = 20.4;
spk_z0 = 25;           // el parlante ocupa Z 25 - 30
av_x = 24;  av_z = 9;  av_d = 3.4;   // tornillo anti-vandalico (cara inferior)
av_boss_d = 8;

/* [Refuerzos internos] */
guia_tecla_pared = 1.5;   // espesor del manguito guia de las teclas
guia_tecla_z0 = 28.0;     // el manguito va de Z 28 a 30
led_tubo_od = 5.4;  led_tubo_z0 = 28.2;
mic_anillo_od = 6.4; mic_anillo_z0 = 28.2;
spk_anillo_pared = 2.0;
nervio_y = [76, 112];     // nervios horizontales detras del frente (Y carcasa)
nervio_esp = 1.2;  nervio_alto = 1.4;
apoyo_y = [30, 70];      // apoyos de la tapa en las paredes laterales
apoyo_l = 12;  apoyo_sal = 1.2;  apoyo_h = 2.0;   // Z 3,5 a 5,5

/* [Union tapa-cuerpo: 2 tornillos M2,5 ocultos bajo la placa de pared] */
tornillo_tapa_pos = [[5, 75], [43, 75]];
boss_d = 6.4;  boss_h = 8.5;  piloto_d = 2.1;  piloto_prof = 6;
avellanado_d = 5.4;       // cabeza avellanada en la cara trasera de la tapa
avellanado_h = 1.2;

/* [Tapa trasera] */
vent_x0 = 5;  vent_y0 = 98;  vent_w = 38;  vent_h = 44;   // ventana de cables
sep_anillo_od = 7.8;  sep_anillo_id = 6.0;  sep_anillo_h = 1.5;  // aloja separador hex M2,5
tamper_x = 36.5;  tamper_y = 66;  tamper_d = 8;           // (34;60) de placa + (2,5;6); agujero Ø8 de la tapa
tab_tam_w = 5;  tab_tam_h = 3.5;                          // pestana de la placa de pared que aprieta el pulsador (3,5 hacia adentro)
acc_pared_d = 10;         // acceso a las cabezas de los tornillos de pared
gancho_x = [16, 32];      // ejes de los 2 ganchos
gancho_w = 8;  ranura_w = 8.4;  ranura_y0 = 4.8;  ranura_y1 = 7.0;
notch_x0 = 18.5;  notch_w = 11;  notch_y0 = 144.3;        // paso de la pestana inferior

/* [Placa de pared (acero inox 1,5 mm)] */
chapa = 1.5;
placa_y0 = 6.5;  placa_y1 = 145;            // contorno plano (Y carcasa)
placa_ag_d = 4.2;  placa_ag_y = [30, 90];  placa_ag_x = 24;
gancho_h = 5.0;  gancho_labio = 3.1;        // altura del gancho y largo del labio
tab_w = 10;  tab_h = 13;  tab_ag_d = 3.2;   // pestana inferior doblada (agujero M3 / tuerca PEM)

/* [Volumenes para la vista de interferencias (estimados, ver CSV/diseno)] */
rj45_w = 15.9;  rj45_l = 21.3;  rj45_h = 13.5;  rj45_x = 34.5;  rj45_y = 118.4;
poe_w = 14;  poe_l = 21;  poe_h = 13;  poe_x = 17.5;  poe_y = 98.5;
born_w = 7.6;  born_h = 12.5;             // altura de la bornera con ficha: SUPUESTO
j2_x = 5.5;  j2_y = 101;  j2_l = 23;
j3_x = 5.5;  j3_y = 119;  j3_l = 12.5;
tamper_sw = 6;  tamper_sw_h = 13;  tamper_sw_x = 34;  tamper_sw_y = 60;
oled_panel_w = 26.7;  oled_panel_h = 19.26;  oled_panel_t = 1.45;
$fn = 48;

// =====================================================================
//  HELPERS
// =====================================================================

// Rectangulo 2D con esquinas redondeadas, esquina inferior izquierda en el origen
module rect_red(w, h, r) {
    rr = max(r, 0.01);
    translate([rr, rr]) offset(r = rr) square([w - 2*rr, h - 2*rr]);
}
// Rectangulo 2D redondeado centrado en el origen
module rect_c(w, h, r) { translate([-w/2, -h/2]) rect_red(w, h, r); }

// Traslada a coordenadas 2D "de documento" (Y hacia abajo)
module en2(x, y) { translate([x, H - y]) children(); }
// Rectangulo 2D por esquina superior-izquierda (x0,y0) y tamano (w,h), Y de documento
module en2_rect(x0, y0, w, h) { translate([x0, H - y0 - h]) square([w, h]); }

// Caja 3D centrada en (x,y) de documento, de z0 a z1
module caja_c(x, y, w, h, z0, z1) {
    translate([x - w/2, H - y - h/2, z0]) cube([w, h, z1 - z0]);
}
// Cilindro vertical (eje Z) en (x,y) de documento, de z0 a z1
module cil_z(x, y, d, z0, z1, fn = 48) {
    translate([x, H - y, z0]) cylinder(d = d, h = z1 - z0, $fn = fn);
}
// Arco 2D (centro en el origen, abierto hacia +X): radio r, ancho w, semiangulo a
module arco(r, w, a) {
    R = 3 * (r + w);
    intersection() {
        difference() { circle(r = r + w/2, $fn = 64); circle(r = r - w/2, $fn = 64); }
        polygon([[0, 0], [R*cos(a), R*sin(a)], [R*cos(a), -R*sin(a)]]);
    }
}

// =====================================================================
//  CUERPO (frente + laterales, abierto atras)
//  El interior (44 x 146) forma 2 zonas: Z 0-1,5 = rebaje de la placa de
//  pared, Z 1,5-3,5 = alojamiento de la tapa (queda al ras de los apoyos).
// =====================================================================

module cuerpo_exterior() {
    hull() {
        linear_extrude(height = D - chaflan) rect_red(W, H, r_ext);
        translate([0, 0, D - 0.01]) linear_extrude(height = 0.01)
            translate([chaflan, chaflan])
                rect_red(W - 2*chaflan, H - 2*chaflan, r_ext - chaflan);
    }
}

module bolsillo() {
    translate([pared, pared, -0.01])
        linear_extrude(height = z_frente0 + 0.01)
            rect_red(W - 2*pared, H - 2*pared, r_ext - pared);
}

// Material que se agrega dentro del bolsillo (bosses, guias, nervios, apoyos)
module refuerzos() {
    // 2 bosses M2,5 para unir tapa y cuerpo (nacen en la cara de la tapa)
    for (p = tornillo_tapa_pos)
        cil_z(p[0], p[1], boss_d, z_tapa1 - 0.01, z_tapa1 + boss_h);

    // apoyos para la tapa (4 tacos en las paredes laterales, Z 3,5 - 5,5)
    for (y = apoyo_y) {
        translate([pared - 0.01, H - y - apoyo_l/2, z_tapa1]) cube([apoyo_sal, apoyo_l, apoyo_h]);
        translate([W - pared - apoyo_sal + 0.01, H - y - apoyo_l/2, z_tapa1]) cube([apoyo_sal, apoyo_l, apoyo_h]);
    }

    // nervios horizontales de rigidez detras del frente (Z 28,6 a 30)
    for (y = nervio_y)
        translate([pared - 0.01, H - y - nervio_esp/2, z_frente0 - nervio_alto])
            cube([W - 2*pared + 0.02, nervio_esp, nervio_alto + 0.01]);   // +0,01: llega al techo del bolsillo (que sube a z_frente0 + 0,01)

    // manguitos guia de las teclas
    cil_z(llamada_x, llamada_y, llamada_d + 2*guia_tecla_pared, guia_tecla_z0, z_frente0 + 0.01);
    // (+0,4 mm de diametro en el manguito de la tecla de funcion: con 2*guia exacto era TANGENTE al de la tecla de llamada
    //  en Y = 96,5 y generaba una arista no-manifold en el STL)
    cil_z(funcion_x, funcion_y, funcion_d + 2*guia_tecla_pared + 0.4, guia_tecla_z0, z_frente0 + 0.01);

    // tubo guia de luz del LED
    cil_z(led_x, led_y, led_tubo_od, led_tubo_z0, z_frente0 + 0.01);

    // anillo del alojamiento de la junta del microfono
    cil_z(mic_x, mic_y, mic_anillo_od, mic_anillo_z0, z_frente0 + 0.01);

    // anillo de sujecion del parlante (Z 25 - 30)
    cil_z(spk_x, spk_y, spk_anillo_d + 2*spk_anillo_pared, spk_z0, z_frente0 + 0.01);

    // boss del tornillo anti-vandalico (apoyado en la pared inferior, eje Y)
    translate([av_x, pared - 0.1, av_z]) rotate([-90, 0, 0])
        cylinder(d = av_boss_d, h = 1.6 + 0.1, $fn = 48);
}

// Grabado del bajorrelieve NFC (2D, centrado en el origen)
module nfc_2d() {
    // contorno: surco de 0,8 mm
    difference() {
        rect_c(nfc_l, nfc_l, nfc_r);
        rect_c(nfc_l - 2*nfc_trazo, nfc_l - 2*nfc_trazo, max(nfc_r - nfc_trazo, 0.2));
    }
    // icono de ondas
    translate([-6.5, 0]) {
        circle(r = 1.4, $fn = 32);
        for (k = [1:3]) arco(4*k, 1.4, 40);
    }
}

// Todo lo que se resta del cuerpo
module aberturas() {
    zc0 = z_frente0 - 0.5;     // base de los cortes que atraviesan el frente
    zc1 = D + 1;

    // ventana OLED + rebaje interior para el acrilico de 0,8 mm
    caja_c(oled_x, oled_y, oled_w, oled_h, zc0, zc1);
    caja_c(oled_x, oled_y, oled_w + oled_reb_extra, oled_h + oled_reb_extra,
           z_frente0 - 0.5, z_frente0 + acrilico_esp + 0.1);

    // guia de luz del LED
    cil_z(led_x, led_y, led_d, led_tubo_z0 - 0.5, zc1);

    // teclas (agujero pasante a traves del manguito guia)
    cil_z(llamada_x, llamada_y, llamada_d, guia_tecla_z0 - 0.5, zc1, 96);
    cil_z(funcion_x, funcion_y, funcion_d, guia_tecla_z0 - 0.5, zc1, 64);

    // microfono: agujero Ø1,0 + alojamiento de junta hacia adentro
    cil_z(mic_x, mic_y, mic_d, z_frente0 - 0.5, zc1, 24);
    cil_z(mic_x, mic_y, mic_junta_d, mic_anillo_z0 - 0.5, z_frente0, 32);

    // parlante: alojamiento Ø20,4 (Z 25 - 30) y rejilla de 7 ranuras dentro de Ø18
    cil_z(spk_x, spk_y, spk_anillo_d, spk_z0 - 0.01, z_frente0, 72);
    intersection() {
        cil_z(spk_x, spk_y, spk_rej_d, z_frente0 - 0.5, zc1, 72);
        union() {
            for (i = [-(spk_ranuras - 1)/2 : (spk_ranuras - 1)/2])
                caja_c(spk_x + i*spk_paso, spk_y, spk_ran_w, spk_ran_l, z_frente0 - 0.6, zc1 + 0.1);
        }
    }

    // zona NFC en bajorrelieve de 0,3 mm en la cara exterior
    translate([nfc_x, H - nfc_y, D - nfc_prof])
        linear_extrude(height = nfc_prof + 0.1) nfc_2d();

    // cara inferior: agujero Ø3,4 del tornillo anti-vandalico (eje Y, Z = 9)
    translate([av_x, -1, av_z]) rotate([-90, 0, 0])
        cylinder(d = av_d, h = pared + 1.7 + 1.8, $fn = 32);   // atraviesa pared + boss

    // piloto de los tornillos M2,5 tapa-cuerpo
    for (p = tornillo_tapa_pos)
        cil_z(p[0], p[1], piloto_d, z_tapa1 - 0.1, z_tapa1 + piloto_prof, 24);
}

module cuerpo() {
    difference() {
        union() {
            difference() { cuerpo_exterior(); bolsillo(); }
            refuerzos();
        }
        aberturas();
    }
}

// =====================================================================
//  TAPA TRASERA (Z 1,5 - 3,5)
// =====================================================================

module tapa_contorno() {
    translate([pared + holgura, pared + holgura])
        rect_red(W - 2*(pared + holgura), H - 2*(pared + holgura), r_ext - pared - holgura);
}

module tapa_2d() {
    difference() {
        union() {
            // placa con ventana de cables 38 x 44 (X 5-43, Y 98-142)
            difference() {
                tapa_contorno();
                en2_rect(vent_x0, vent_y0, vent_w, vent_h);
            }
            // orejetas que sostienen los dos separadores inferiores dentro de la ventana
            intersection() {
                tapa_contorno();
                union() {
                    for (p = pos_ag_principal)
                        if (p[1] > vent_y0 - 5 && p[1] < vent_y0 + vent_h + 5)
                            hull() {
                                en2(p[0], p[1]) circle(d = 8, $fn = 40);
                                // destino del brazo: borde derecho (C) o borde inferior, desplazado a la izquierda de la pestana (D)
                                if (p[0] > W/2 + 10) en2(W - pared, p[1]) circle(d = 8, $fn = 40);
                                else en2(p[0] - 7, H - pared - 2) circle(d = 8, $fn = 40);
                            }
                }
            }
        }
        // paso de la pestana inferior de la placa de pared
        en2_rect(notch_x0, notch_y0, notch_w, 6);
        // agujero del tamper
        en2(tamper_x, tamper_y) circle(d = tamper_d, $fn = 40);
        // acceso a las cabezas de los tornillos de pared (X=24, Y=30 y 90)
        for (y = placa_ag_y) en2(placa_ag_x, y) circle(d = acc_pared_d, $fn = 40);
        // ranuras de los ganchos de la placa de pared
        for (x = gancho_x) en2_rect(x - ranura_w/2, ranura_y0, ranura_w, ranura_y1 - ranura_y0);
    }
}

// Anillo que centra el separador hexagonal M2,5 (5 mm entre caras)
module anillo_sep() {
    difference() {
        cylinder(d = sep_anillo_od, h = sep_anillo_h, $fn = 48);
        translate([0, 0, -0.1]) cylinder(d = sep_anillo_id, h = sep_anillo_h + 0.2, $fn = 48);
    }
}

module tapa() {
    translate([0, 0, z_tapa0]) {
        difference() {
            union() {
                linear_extrude(height = esp_tapa) tapa_2d();
                // 4 bosses/columnas para separadores M2,5 x 14 (agujeros de la placa principal)
                for (p = pos_ag_principal)
                    translate([p[0], H - p[1], esp_tapa - 0.01]) anillo_sep();
            }
            // agujeros M2,5 + avellanado en la cara trasera (separadores y tornillos al cuerpo)
            for (p = concat(pos_ag_principal, tornillo_tapa_pos)) {
                translate([p[0], H - p[1], -0.5]) cylinder(d = pcb_hole_d, h = esp_tapa + 2, $fn = 24);
                translate([p[0], H - p[1], -0.01]) cylinder(h = avellanado_h, d1 = avellanado_d, d2 = pcb_hole_d, $fn = 24);
            }
        }
    }
}

// =====================================================================
//  PLACA DE PARED (acero inox 1,5 mm; plana + pestanas, sin radios de plegado)
//  Flat pattern: contorno + 2 agujeros + ventana + 2 ganchos + 1 pestana.
// =====================================================================

module placa_2d() {
    difference() {
        translate([pared + holgura, H - placa_y1])
            rect_red(W - 2*(pared + holgura), placa_y1 - placa_y0, 1);
        for (y = placa_ag_y) en2(placa_ag_x, y) circle(d = placa_ag_d, $fn = 40);
        en2_rect(vent_x0, vent_y0, vent_w, vent_h);     // misma ventana que la tapa
        // recorte de la pestana del tamper (Rev. A1)
        en2_rect(tamper_x - tab_tam_w/2, tamper_y - 1, tab_tam_w, 5);
    }
}

module placa_pared() {
    linear_extrude(height = chapa) placa_2d();

    // 2 ganchos superiores: pestana vertical + labio que abraza la tapa
    for (x = gancho_x) {
        translate([x - gancho_w/2, H - placa_y0, 0]) cube([gancho_w, chapa, gancho_h]);
        translate([x - gancho_w/2, H - placa_y0, gancho_h - chapa]) cube([gancho_w, gancho_labio, chapa]);
    }

    // pestana del tamper (Rev. A1): plegada 3,5 mm hacia adentro, pasa por el agujero Ø8 de la tapa
    translate([tamper_x - tab_tam_w/2, H - tamper_y - 0.5, 0]) cube([tab_tam_w, chapa, chapa + tab_tam_h]);

    // pestana inferior doblada con agujero M3 (eje Y, a Z = av_z)
    difference() {
        translate([av_x - tab_w/2, H - placa_y1 - chapa, 0]) cube([tab_w, chapa, tab_h]);
        translate([av_x, H - placa_y1 - chapa - 1, av_z]) rotate([-90, 0, 0])
            cylinder(d = tab_ag_d, h = chapa + 2, $fn = 32);
    }
}

// =====================================================================
//  ELECTRONICA (volumenes de referencia para detectar interferencias)
//  Coordenadas de placa (x;y) -> carcasa: X = pcb_x0 + x, Y = pcb_y0 + y
// =====================================================================

function cx(x) = pcb_x0 + x;
function cy(y) = pcb_y0 + y;

// Separadores hexagonales (5 mm entre caras = 5,77 mm entre vertices)
module separador(x, y, z0, z1) { color("silver") cil_z(x, y, 5.77, z0, z1, 6); }

module ensamble_principal() {
    // PCB principal 43 x 128 x 1,6
    color("darkgreen") caja_c(pcb_x0 + pcb_ancho/2, pcb_y0 + pcb1_alto/2, pcb_ancho, pcb1_alto, z_pcb1_0, z_pcb1_1);
    // separadores M2,5 x 14 (tapa -> principal)
    for (p = pos_ag_principal) separador(p[0], p[1], z_tapa1, z_pcb1_0);

    // --- cara superior (hacia el frente) ---
    color("royalblue") caja_c(cx(11), cy(16.6), 18, 31.4, z_pcb1_1, z_pcb1_1 + 3.3);        // U1 ESP32-WROVER-E
    color("dodgerblue") caja_c(cx(31), cy(20), 7, 7, z_pcb1_1, z_pcb1_1 + 1.4);             // U2 W5500
    color("orange") caja_c(cx(33), cy(82), 10, 6.5, z_pcb1_1, z_pcb1_1 + 5.2);              // K1 rele
    color("gold") caja_c(cx(21.5), cy(101), 14.5, 4.2, z_pcb1_1, z_pcb1_1 + zona_entre);    // J5/J10 2x10
    color("orchid") caja_c(cx(39), cy(122), 5, 3.5, z_pcb1_1, z_pcb1_1 + 4.25);             // J6 JST SH

    // --- cara inferior (hacia la pared) ---
    color("crimson") caja_c(cx(rj45_x), cy(rj45_y), rj45_w, rj45_l, z_pcb1_0 - rj45_h, z_pcb1_0);   // J1 RJ45
    color("tomato", 0.6) caja_c(cx(poe_x), cy(poe_y), poe_w, poe_l, z_pcb1_0 - poe_h, z_pcb1_0);    // PS1 PoE (DNP)
    color("limegreen") caja_c(cx(j2_x), cy(j2_y), born_w, j2_l, z_pcb1_0 - born_h, z_pcb1_0);       // J2 bornera 6p
    color("limegreen") caja_c(cx(j3_x), cy(j3_y), born_w, j3_l, z_pcb1_0 - born_h, z_pcb1_0);       // J3 bornera 3p
    color("yellow") caja_c(cx(tamper_sw_x), cy(tamper_sw_y), tamper_sw, tamper_sw,
                           z_pcb1_0 - tamper_sw_h, z_pcb1_0);                                       // SW3 tamper
}

// Patch cord con ficha RJ45 acodada 90 grados hacia atras (Rev. A1): la ficha entra por
// la boca del jack (Y 135) y el cable sale hacia la pared por la ventana trasera.
module patch_acodado() {
    xj = cx(rj45_x);  yj = cy(rj45_y) + rj45_l/2;      // boca del jack
    zc = z_pcb1_0 - rj45_h/2;                           // centro del jack en Z
    color("black") {
        caja_c(xj, yj + 3, 11.7, 6, zc - 4, zc + 4);                       // cuerpo de la ficha fuera del jack
        cil_z(xj, yj + 3, 5, -6, zc - 4 + 0.01, 24);                       // cable hacia la pared
    }
}

module ensamble_frontal() {
    // PCB frontal 43 x 108 x 1,6
    color("seagreen") caja_c(pcb_x0 + pcb_ancho/2, pcb_y0 + pcb2_alto/2, pcb_ancho, pcb2_alto, z_pcb2_0, z_pcb2_1);
    // separadores M2,5 x 7 (principal -> frontal)
    for (p = pos_ag_frontal) separador(p[0], p[1], z_pcb1_1, z_pcb2_0);
    // OLED 0,96" sobre la cara frontal
    color("deepskyblue") caja_c(cx(21.5), cy(12.6), oled_panel_w, oled_panel_h, z_pcb2_1, z_pcb2_1 + oled_panel_t);
    // pulsadores 5,1 x 5,1 x 1,5
    color("yellow") caja_c(cx(21.5), cy(82), 5.1, 5.1, z_pcb2_1, z_pcb2_1 + 1.5);
    color("yellow") caja_c(cx(21.5), cy(96), 5.1, 5.1, z_pcb2_1, z_pcb2_1 + 1.5);
}

module parlante() {
    color("dimgray") cil_z(spk_x, spk_y, spk_d, spk_z0, spk_z0 + spk_h, 72);
}

module electronica() {
    ensamble_principal();
    patch_acodado();
    ensamble_frontal();
    parlante();
}

// =====================================================================
//  VISTAS
// =====================================================================

module ensamblado() {
    color("lightgray") cuerpo();
    color("khaki") tapa();
    color("steelblue") placa_pared();
    if (mostrar_pcb) electronica();
}

// Explosion: cada grupo se separa k*explosion_sep en Z.
// Con explosion_sep = 0 queda el ensamblado real con PCB y componentes.
module explosion() {
    s = explosion_sep;
    translate([0, 0, -2*s]) color("steelblue") placa_pared();
    translate([0, 0, -1*s]) color("khaki") tapa();
    translate([0, 0,  0*s]) { ensamble_principal(); patch_acodado(); }
    translate([0, 0,  1*s]) ensamble_frontal();
    translate([0, 0,  2*s]) { color("lightgray", 0.85) cuerpo(); parlante(); }
}

module recorte() {
    if (corte_medio)
        difference() {
            children();
            translate([-1, -1, -100]) cube([W/2 + 1, H + 2, 400]);
        }
    else children();
}

// Para imprimir: el frente apoyado en la cama (Z=0 = cara frontal)
module orientar_cuerpo() {
    if (orientar_impresion) translate([0, H, D]) rotate([180, 0, 0]) children();
    else children();
}
module orientar_tapa() {
    if (orientar_impresion) translate([0, 0, -z_tapa0]) children();
    else children();
}

if (pieza == "cuerpo")           orientar_cuerpo() cuerpo();
else if (pieza == "tapa")        orientar_tapa() tapa();
else if (pieza == "placa_pared") placa_pared();
else if (pieza == "explosion")   recorte() explosion();
else                             recorte() ensamblado();
