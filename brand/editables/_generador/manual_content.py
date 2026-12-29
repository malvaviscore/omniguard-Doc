# -*- coding: utf-8 -*-
"""Contenido del Manual de marca de OmniGuard (fuente: brand/manual/OmniGuard-Manual-de-Marca.html)."""
import os
from common import *
from word_parts import *

PALETA = [  # nombre, hex, rgb, cmyk, pantone, uso
    ('Rojo neón', 'FF1F3D', '255 · 31 · 61', '0 / 88 / 76 / 0', '185 C (aprox.)', 'Color protagonista: escudo, acentos, llamadas a la acción. Es el rojo de la interfaz oscura.'),
    ('Rojo marca', 'B3001B', '179 · 0 · 27', '0 / 100 / 85 / 30', '200 C (aprox.)', 'Rojo para fondos claros y texto sobre blanco; es el acento del tema claro.'),
    ('Rojo oscuro', '8B0000', '139 · 0 · 0', '0 / 100 / 100 / 45', '—', 'Sombras y degradés del rojo, estados de error en tema claro.'),
    ('Negro', '050505', '5 · 5 · 5', '60 / 40 / 40 / 100 (negro enriquecido; texto: 0 / 0 / 0 / 100)', 'Black 6 C (aprox.)', 'Fondo principal de la marca. Para texto, K 100 %.'),
    ('Blanco perla', 'F6F4F4', '246 · 244 · 244', '0 / 1 / 1 / 4', '—', 'Fondo claro de la marca y de la interfaz en tema claro.'),
]
SECUND = [
    ('Superficie', '0C0809', '12 · 8 · 9', '0 / 33 / 25 / 95'),
    ('Texto oscuro', '1A1416', '26 · 20 · 22', '0 / 23 / 15 / 90'),
    ('Texto claro', 'F2EDED', '242 · 237 · 237', '0 / 2 / 2 / 5'),
    ('Gris cálido', 'A89A9C', '168 · 154 · 156', '0 / 8 / 7 / 34'),
    ('Gris texto (claro)', '6B5F61', '107 · 95 · 97', '0 / 11 / 9 / 58'),
    ('Gris apagado', '7A7577', '122 · 117 · 119', '0 / 4 / 2 / 52'),
]
ESTADOS = [('En línea', '39FF14', '1F9D3A'), ('Falla', 'FFB020', 'C77700'), ('Alarma', 'FF2BD6', 'C2189F'),
           ('Apagado', '7A7577', '8A8587'), ('Desconocido', '6F7684', '8B93A1')]

def swatch_cell(hexv, w, border=False, kn=''):
    b = f'<w:top w:val="single" w:sz="4" w:space="0" w:color="{PAL["rule"]}"/><w:left w:val="single" w:sz="4" w:space="0" w:color="{PAL["rule"]}"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="{PAL["rule"]}"/><w:right w:val="single" w:sz="4" w:space="0" w:color="{PAL["rule"]}"/>' if border else ''
    return tc(para('', 'Textodetabla', kn), w, fill=hexv, borders=b)

def color_table(rows, with_use=True):
    if with_use:
        widths = [900, 1400, 1500, 1500, 1250, 1955]
        head = ['Muestra', 'Color / HEX', 'RGB', 'CMYK', 'Pantone', 'Uso']
    else:
        widths = [1000, 2300, 2000, 3205]
        head = ['Muestra', 'Color / HEX', 'RGB', 'CMYK']
    out = [tr([tc(cell_p(t, 'Tablaencabezado'), w) for t, w in zip(head, widths)], header=True)]
    for ri, r in enumerate(rows):
        kn = '<w:keepNext/>' if ri < len(rows) - 1 else ''
        name, hx, rgb, cmyk = r[0], r[1], r[2], r[3]
        light = hx in ('F6F4F4', 'F2EDED')
        cells = [swatch_cell(hx, widths[0], border=light, kn=kn), tc(cell_p('**' + name + '**', ppr=kn) + cell_p('#' + hx, ppr=kn), widths[1]),
                 tc(cell_p(rgb, ppr=kn), widths[2]), tc(cell_p(cmyk, ppr=kn), widths[3])]
        if with_use:
            cells += [tc(cell_p(r[4], ppr=kn), widths[4]), tc(cell_p(r[5], ppr=kn), widths[5])]
        out.append(tr(cells, height=720))
    return table(out, widths, look='0420') + para('', ppr='<w:spacing w:after="120"/>')

def build_manual(bw):
    TITLE = 'Manual de marca'
    DATE = '2026-12-09'

    def body(ctx):
        c = lambda n: os.path.join(CROPS, n + '.png')
        lg = lambda n: os.path.join(LOGOS, n + '.png')
        W = lambda mm: int(mm * 36000)
        fig = lambda n, mm, cap, alt=None: figure(ctx, c(n), mm, cap, alt)
        b = []
        b.append(bw.cover(ctx, TITLE, 'OMNIGUARD · IDENTIDAD VISUAL', 'Guía de uso del logo, el color, la tipografía y las aplicaciones de OmniGuard, plataforma de seguridad electrónica. Versión 1.0 · 2026'))
        b.append(bw.toc_page())
        b.append(bw.control_doc(TITLE, DATE, 'Equipo de marca OmniGuard',
                                'Guía de uso del logo, el color, la tipografía, la iconografía y las aplicaciones de la marca OmniGuard.', '1.0 (diciembre de 2026)'))

        # 2. Esencia
        b += [h(1, 'Esencia de marca', True), h(2, 'Qué es OmniGuard'),
              para('OmniGuard es una plataforma de seguridad electrónica que reúne en un solo lugar el **video**, el **control de acceso**, las **alarmas** y la **automatización**.', ppr='<w:spacing w:after="200"/>', rpr='<w:sz w:val="23"/>'),
              para('Una única plataforma para ver, decidir y actuar: cámaras, accesos, alarmas y automatizaciones trabajan juntos, con una interfaz clara y datos en tiempo real.'),
              para('Menos herramientas dispersas, más control y una respuesta más rápida ante cada evento. El nombre lo dice todo: *omni*, todo; *guard*, guardián de los accesos, el video y las alarmas.'),
              h(2, 'Tono de voz'),
              simple_table(['Atributo', 'Cómo suena'], [['{{Profesional}}', 'Claro y directo. Sin jerga innecesaria ni exageraciones.'], ['{{Tecnológico}}', 'Preciso y actual. Habla de estados, eventos y datos.'], ['{{Confiable}}', 'Sobrio, sin alarmismo. Transmite calma y dominio de la situación.']], [2300, 6205]),
              para('**Redacción:** oraciones cortas, verbos de acción, sin signos de exclamación y sin mayúsculas sostenidas fuera de títulos.', 'Nota'),
              h(2, 'Eslogan y alternativas'),
              para('Eslogan sugerido', 'Sobrettulo'),
              para('Todo bajo {{control.}}', 'Ttulo', '<w:spacing w:after="80"/>', rpr='<w:sz w:val="72"/><w:szCs w:val="72"/>'),
              para('Breve y afirmativo: resume la promesa de la marca. Funciona como cierre de piezas y como titular.'),
              para('Alternativas:'),
              bullets(['«Seguridad integrada, sin puntos ciegos.»', '«Toda tu seguridad, en una sola plataforma.»'])]

        # 3. Logo
        b += [h(1, 'Logo', True), h(2, 'Versiones del logo'),
              para('El logo combina el **escudo** (ícono con lente) y el **wordmark** OMNIGUARD, con «OMNI» en color de texto y «GUARD» en rojo. La versión **horizontal** es la principal; usá la vertical cuando el espacio sea más alto que ancho, y el escudo solo para íconos, avatares y favicon.'),
              fig('logo-versiones', 150, 'Versiones del logo: horizontal, vertical, escudo y wordmark', 'Seis tarjetas con las versiones del logo sobre fondo oscuro y claro'),
              para('Cada versión se entrega en cinco variantes: **fondo oscuro**, **fondo claro**, **monocromo blanco**, **monocromo negro** y **1 tinta roja** (carpeta `logos/svg`, más PNG transparentes de 512 y 2048 px de ancho).'),
              h(2, 'Construcción y proporciones'),
              fig('construccion', 100, 'Construcción del escudo sobre la unidad X', 'Escudo con cuadrícula y cotas 4,4 X por 5,45 X'),
              fig('construccion-horizontal', 130, 'Proporciones del logo horizontal', 'Logo horizontal con separación 1,2 X'),
              simple_table(['Elemento', 'Medida'], [
                  ['**X** (unidad)', 'Radio del anillo del lente = 20 u del escudo (viewBox 100 × 110).'],
                  ['Escudo', '4,4 X de ancho × 5,45 X de alto, trazo incluido. Silueta de 8 u de trazo (0,4 X).'],
                  ['Lente', 'Anillo de 4 u (0,2 X) y punto central de radio 7,5 u (0,375 X), centrado en el escudo.'],
                  ['Separación', 'Entre el escudo y el texto: 1,2 X (24 u).'],
                  ['Wordmark', 'OMNI en Rajdhani Bold (700) y GUARD en Rajdhani Medium (500), todo en mayúsculas, con espaciado de 0,0375 em.'],
                  ['Vertical', 'Escudo centrado sobre el wordmark, con una separación de 0,9 X entre ambos.']], [2000, 6505]),
              para('La construcción es solo de referencia: no redibujes el logo, usá siempre los archivos originales.', 'Nota'),
              h(2, 'Zona de protección y tamaños mínimos'),
              fig('proteccion', 140, 'Zona de protección: 1 X en los cuatro lados', 'Logo horizontal con la zona de protección marcada'),
              para('**Zona de protección:** alrededor del logo se deja libre un margen igual a **1 X** (el radio del lente del escudo) en los cuatro lados. Nada —texto, bordes, otras marcas ni imágenes— puede invadirla.')]
        # tabla de tamaños con muestras de logo reales
        wsz = [3100, 1700, 1800, 1905]
        samples = [('horizontal-claro-512', 24, 'Horizontal', '30 mm de ancho', '120 px de ancho'), ('vertical-claro-512', 12, 'Vertical', '22 mm de ancho', '90 px de ancho'),
                   ('escudo-claro-512', 7, 'Escudo', '8 mm de alto', '24 px de alto'), ('wordmark-claro-512', 22, 'Wordmark', '22 mm de ancho', '90 px de ancho')]
        rows = [tr([tc(cell_p(t, 'Tablaencabezado'), w) for t, w in zip(['Muestra (escala reducida)', 'Versión', 'Impreso', 'Pantalla'], wsz)], header=True)]
        for img, wmm, nm, imp, pan in samples:
            rows.append(tr([tc(para(style='Textodetabla', raw_runs=drawing_inline(ctx, lg(img), W(wmm), 'Logo ' + nm)), wsz[0]), tc(cell_p('**' + nm + '**'), wsz[1]), tc(cell_p(imp), wsz[2]), tc(cell_p(pan), wsz[3])], height=620))
        b.append(table(rows, wsz, look='04A0') + para('', ppr='<w:spacing w:after="120"/>'))
        b += [para('Regla práctica: las mayúsculas del wordmark no deben medir menos de **2,3 mm** impresas ni **9 px** en pantalla. Por debajo de esos tamaños usá solo el escudo.'),
              para('**Tamaños recomendados:** tarjeta, horizontal de 54 mm. Hoja membretada, 13 mm de alto. Firma de correo, 180 px de ancho. Redes sociales: avatar con el escudo solo sobre fondo negro.', 'Nota'),
              h(2, 'Usos correctos'),
              para('Elegí la variante según el fondo y mantené siempre un contraste alto. En una tinta (impresos sin color, sellos, grabados) usá el monocromo negro o blanco; con solo tinta roja, la variante «1 tinta roja».'),
              fig('usos-correctos', 150, 'Variantes del logo según el fondo', 'Ocho combinaciones correctas de logo y fondo'),
              h(2, 'Usos incorrectos'),
              fig('usos-incorrectos', 150, 'Usos incorrectos del logo', 'Ocho ejemplos tachados: estirar, rotar, recolorear, sombras, efectos, fondos ruidosos, otra tipografía y bajo contraste'),
              bullets(['No estirar ni deformar.', 'No rotar ni inclinar.', 'No cambiar los colores.', 'No agregar sombras.', 'No aplicar efectos ajenos.',
                       'No usar sobre fondos ruidosos.', 'No reescribir con otra tipografía.', 'No usar con bajo contraste.'])]

        # 4. Color
        b += [h(1, 'Color', True), h(2, 'Paleta principal'),
              para('La marca es negra con acentos rojos. Las muestras de las tablas son celdas con el color real (editables) y los valores están en HEX, RGB, CMYK aproximado y Pantone aproximado.'),
              color_table(PALETA, True),
              para('**Importante:** los valores CMYK son una **conversión aproximada** desde RGB; el rojo neón (#FF1F3D) es más luminoso que lo que se puede lograr con tintas, así que en impresión se verá más apagado. Los Pantone son referencias visuales cercanas (185 C ≈ #E4002B, 200 C ≈ #BA0C2F, Black 6 C ≈ #101820): ninguno reproduce el neón de pantalla. Antes de una tirada conviene hacer una **prueba de imprenta (proof)** y validar contra la guía Pantone física.', 'Nota'),
              h(2, 'Paleta secundaria (neutros cálidos)'),
              color_table(SECUND, False),
              h(2, 'Proporción de uso')]
        wprop = [5953, 1701, 851]
        cellp = lambda t, col, w, fill: tc(para(t, 'Textodetabla', '<w:jc w:val="center"/>', rpr=f'<w:b/><w:color w:val="{col}"/>'), w, fill=fill)
        b.append(table([tr([cellp('70 % negro', PAL['textlight'], wprop[0], PAL['black']), cellp('20 % gris / blanco', PAL['text'], wprop[1], 'D9D2D3'), cellp('10 %', 'FFFFFF', wprop[2], PAL['red'])], height=700)], wprop, style='Tablanormal', look='0000')
                 + para('', ppr='<w:spacing w:after="80"/>'))
        b += [para('Regla 70 / 20 / 10: la marca es negra con acentos rojos, no roja. En versión clara, el 70 % pasa a blanco perla y el negro se usa para texto. El rojo se reserva para el logo, un titular y una llamada a la acción.'),
              h(2, 'Colores de estado (solo para la interfaz)')]
        ws = [2100, 900, 1650, 900, 1650, 1305]
        rows = [tr([tc(cell_p(t, 'Tablaencabezado'), w) for t, w in zip(['Estado', 'Oscuro', 'HEX', 'Claro', 'HEX', ''], ws)], header=True)]
        for k, (nm, d, l) in enumerate(ESTADOS):
            kn = '<w:keepNext/>' if k < len(ESTADOS) - 1 else ''
            rows.append(tr([tc(cell_p('**' + nm + '**', ppr=kn), ws[0]), swatch_cell(d, ws[1], kn=kn), tc(cell_p('#' + d, ppr=kn), ws[2]), swatch_cell(l, ws[3], kn=kn), tc(cell_p('#' + l, ppr=kn), ws[4]), tc(cell_p('', ppr=kn), ws[5])], height=520))
        b.append(table(rows, ws, look='04A0') + para('', ppr='<w:spacing w:after="120"/>'))
        b.append(para('**Verde, ámbar y magenta no forman parte de la identidad:** indican el estado de dispositivos y eventos (en línea, falla, alarma) dentro de la aplicación. No los uses en el logo, en impresos ni en piezas de marketing.', 'Nota'))

        # 5. Tipografía
        b += [h(1, 'Tipografía', True),
              fig('tipografia', 150, 'Rajdhani para títulos y marca; Segoe UI para texto', 'Muestras tipográficas de Rajdhani y Segoe UI'),
              h(2, 'Títulos y marca: Rajdhani'),
              para('Pesos **700 Bold** (títulos, «OMNI») y **500 Medium** (subtítulos, «GUARD»). Licencia **SIL Open Font License 1.1**: libre para uso comercial e impreso; se descarga de Google Fonts o del paquete @fontsource/rajdhani. Una copia está en `photoshop/fuentes/`.'),
              h(2, 'Texto: Segoe UI'),
              para('Es la tipografía de sistema que ya usa la aplicación (13 px) y viene instalada en Windows. Para piezas fuera de Windows, o cuando el archivo se comparte con terceros, usá **Inter** (libre, OFL, Google Fonts) y, como último recurso, Arial. Para cifras y códigos: Consolas.'),
              h(2, 'Jerarquía tipográfica')]
        wt = [2100, 1700, 2100, 2605]
        RJ = lambda t, sz, extra='': para(style='Textodetabla', raw_runs=run(t, RAJ + f'<w:b/><w:caps/><w:sz w:val="{sz}"/>' + extra))
        rows = [tr([tc(cell_p(t, 'Tablaencabezado'), w) for t, w in zip(['Nivel', 'Tipografía', 'Tamaño (impreso / pantalla)', 'Estilo'], wt)], header=True),
                tr([tc(RJ('Título', 40), wt[0]), tc(cell_p('Rajdhani 700'), wt[1]), tc(cell_p('28–48 pt / 32–64 px'), wt[2]), tc(cell_p('Mayúsculas, interlineado 0,95; una palabra en rojo'), wt[3])], height=560),
                tr([tc(RJ('Subtítulo', 28), wt[0]), tc(cell_p('Rajdhani 700'), wt[1]), tc(cell_p('14–20 pt / 20–28 px'), wt[2]), tc(cell_p('Mayúsculas, espaciado 0,04 em'), wt[3])], height=560),
                tr([tc(para(style='Textodetabla', raw_runs=run('Sobretítulo', RAJM + f'<w:caps/><w:color w:val="{PAL["red2"]}"/><w:spacing w:val="56"/><w:sz w:val="20"/>')), wt[0]), tc(cell_p('Rajdhani 500'), wt[1]), tc(cell_p('8–11 pt / 12–16 px'), wt[2]), tc(cell_p('Mayúsculas, espaciado 0,28 em, rojo'), wt[3])], height=560),
                tr([tc(cell_p('Cuerpo de texto'), wt[0]), tc(cell_p('Segoe UI / Inter 400'), wt[1]), tc(cell_p('9–11 pt / 13–16 px'), wt[2]), tc(cell_p('Interlineado 1,4–1,6; color #1A1416 o #F2EDED'), wt[3])], height=560),
                tr([tc(para('Pie y notas', 'Textodetabla', rpr=f'<w:color w:val="{PAL["graytext"]}"/><w:sz w:val="16"/>'), wt[0]), tc(cell_p('Segoe UI / Inter 400'), wt[1]), tc(cell_p('7–8 pt / 11–12 px'), wt[2]), tc(cell_p('Color #6B5F61 (claro) o #A89A9C (oscuro)'), wt[3])], height=560)]
        b.append(table(rows, wt, look='04A0') + para('', ppr='<w:spacing w:after="120"/>'))
        b.append(para('Esta plantilla de Word aplica la jerarquía con estilos propios (Título, Título 1 a 3, Normal, Sobretítulo, Cita, Nota, Pie de figura). Rajdhani va incrustada en el archivo; si el equipo no la tiene instalada y el archivo se edita en otra aplicación, Word la reemplaza por Segoe UI.', 'Nota'))

        # 6. Iconografía
        b += [h(1, 'Iconografía', True), h(2, 'Iconos en línea'),
              fig('iconos', 150, 'Iconos de la aplicación y complementarios para impresos', 'Trece iconos de la aplicación y cuatro complementarios (teléfono, correo, web, ubicación)'),
              h(2, 'Cámara bullet'),
              fig('camara-bullet', 62, 'Cámara bullet sobre la cuadrícula de 24 × 24', 'Ícono de cámara tipo bullet con cuadrícula'),
              para('**Cámara bullet:** cuerpo cilíndrico horizontal con visera, lente al frente y brazo de montaje.'),
              simple_table(None, [['**Cuadrícula**', 'viewBox 24 × 24, con 2 u de margen interno'], ['**Trazo**', '1,5 u, sin relleno'], ['**Terminaciones**', 'Extremos y uniones redondeados'],
                                  ['**Color**', 'currentColor: rojo #FF1F3D (oscuro), #B3001B (claro) o color de estado'], ['**Tamaños**', '16, 18, 24 y 40 px'], ['**Fuente**', '`shared/icons.jsx`']], [2200, 6305])]

        # 7. Elementos gráficos
        b += [h(1, 'Elementos gráficos', True),
              fig('elementos-graficos', 150, 'Brillo neón, líneas de circuito y fondo con degradé', 'Tres recursos gráficos sobre fondo negro'),
              h(2, 'Brillo neón'),
              para('Valor de la interfaz: `0 0 12px rgba(255,31,61,.75)`. Solo sobre fondo oscuro y en **un único elemento** por pieza (el escudo o el botón). Nunca sobre el texto corrido.'),
              h(2, 'Líneas de circuito'),
              para('Trazo fino de 1,5 u con quiebres a 45° y nodos circulares; nacen de una esquina o borde. Opacidad de 30 a 45 %, rojo #FF1F3D. No las pases detrás de bloques de texto.'),
              h(2, 'Fondo con degradé'),
              para('Negro #050505 con dos radiales rojos en esquinas opuestas (6–8 % en la interfaz; hasta 22 % en piezas de impacto). El escudo gigante va al 10–15 % y recortado por el borde.'),
              para('**Para no saturar:** combiná como máximo dos de estos recursos por pieza, dejá al menos un 40 % de espacio vacío y mantené el rojo pleno para el logo y un solo elemento destacado.', 'Nota'),
              h(2, 'Mosaico de portada'),
              para('La portada de este documento usa un mosaico de 3 columnas × 5 filas con los recursos de la marca: negro, rojo neón, rojo oscuro, puntos, líneas diagonales, circuito, contorno del escudo, la cámara bullet, degradé rojo y un mosaico oscuro con el logo. Sin fotografías.')]

        # 8. Aplicaciones
        b += [h(1, 'Aplicaciones', True), h(2, 'Tarjeta de presentación'),
              fig_row(ctx, [(c('tarjeta-frente'), 70, 'Frente · 90 × 50 mm · fondo negro, logo centrado, detalle rojo'), (c('tarjeta-dorso'), 70, 'Dorso · datos de contacto de ejemplo')], [4252, 4253]),
              h(2, 'Firma de correo'),
              fig('firma-correo', 120, 'Firma de correo', 'Firma de correo con logo, nombre, cargo y datos de contacto de ejemplo'),
              para('**Notas de uso.** Tarjeta: sangrado 3 mm, texto a más de 4 mm del corte, papel couché mate 350 g con laminado mate y barniz sectorizado opcional sobre el escudo (ver `tarjetas/LEEME.md`). Firma: tabla simple compatible con Gmail y Outlook, logo de 180 px de ancho, nombre en negrita, cargo en rojo #B3001B y un máximo de cuatro líneas.', 'Nota'),
              h(2, 'Papelería y presentaciones'),
              fig('hoja-membretada', 85, 'Hoja membretada A4 · márgenes de 20 mm', 'Hoja membretada con logo, filete rojo y pie con datos de contacto'),
              figure(ctx, os.path.join(OUTROOT, 'plantillas', 'portada-16x9.png'), 130, 'Portada de presentación 16:9 · 1920 × 1080 px', 'Portada de presentación'),
              para('Hoja: encabezado con logo claro a 13 mm de alto y filete rojo superior; pie con web, teléfono y correo. Presentación: fondo negro con degradé, título en Rajdhani 700 en mayúsculas con una palabra en rojo, escudo gigante al 13 % y circuito a baja opacidad.'),
              h(2, 'Redes sociales y credencial'),
              fig_row(ctx, [(os.path.join(OUTROOT, 'plantillas', 'post-1080x1080.png'), 52, 'Post 1080 × 1080 px'), (os.path.join(OUTROOT, 'plantillas', 'story-1080x1920.png'), 38, 'Story 1080 × 1920 px · zonas seguras: 250 px arriba y abajo'), (c('credencial'), 38, 'Credencial / gafete 54 × 86 mm')], [3300, 2600, 2605]),
              para('**Criterios.** Un solo mensaje por pieza. Titular en Rajdhani 700 mayúsculas con una palabra en rojo, bajada en gris cálido #A89A9C, logo y web al pie. En historias, lo importante va dentro de las zonas seguras. En la credencial, la banda inferior puede variar por rol, siempre en gama roja o neutra.', 'Nota'),
              h(2, 'Ploteo de vehículo y roll-up'),
              fig_row(ctx, [(c('ploteo'), 95, 'Ploteo de vehículo utilitario · lateral'), (c('rollup'), 40, 'Roll-up 85 × 200 cm')], [5700, 2805]),
              para('**Vehículo:** carrocería blanca, logo claro en el panel de carga, franja inferior negra con filete rojo y web en Rajdhani 700. Respetá la zona de protección del logo y evitá cruzar el logo con juntas o manijas. **Roll-up** (85 × 200 cm): logo vertical arriba, titular en el tercio central y la web sobre una banda roja inferior; dejá libres los 20 cm inferiores, que quedan tapados por la base.')]

        # 9. Anexo
        b += [h(1, 'Anexo: archivos de la marca', True), h(2, 'Estructura de la carpeta brand'),
              simple_table(['Carpeta / archivo', 'Contenido'], [
                  ['`logos/svg/`', 'Vectores (20 archivos): escudo, wordmark, horizontal y vertical en cinco variantes.'],
                  ['`logos/png/`', 'Fondo transparente, 512 y 2048 px de ancho (40 archivos).'],
                  ['`manual/`', 'Manual de marca en HTML autocontenido y en PDF (A4 horizontal, 16 páginas).'],
                  ['`tarjetas/`', 'Tarjetas de 90 × 50 mm y 85 × 55 mm con sangrado, versión con marcas de corte, SVG y HTML editable.'],
                  ['`plantillas/`', 'Firma de correo, hoja membretada, portada 16:9, post y story.'],
                  ['`editables/`', 'Este manual y las plantillas editables en Word, PowerPoint y Photoshop.']], [2600, 5905]),
              para('Nomenclatura de logos: `{versión}-{variante}`. Versiones: `escudo`, `wordmark`, `horizontal` (principal), `vertical`. Variantes: `oscuro`, `claro`, `blanco`, `negro`, `rojo`. Ejemplo: `logos/svg/horizontal-oscuro.svg`.'),
              h(2, 'Archivos editables'),
              simple_table(['Archivo', 'Uso'], [
                  ['`word/OmniGuard-Plantilla.dotx`', 'Plantilla de documento con portada mosaico, índice, control de documento y estilos de marca.'],
                  ['`word/OmniGuard-Hoja-Membretada.dotx`', 'Membrete A4 para cartas.'],
                  ['`word/OmniGuard-Manual-de-Marca.docx`', 'Este manual en Word.'],
                  ['`powerpoint/OmniGuard-Plantilla.potx`', 'Plantilla de diapositivas con siete diseños.'],
                  ['`powerpoint/OmniGuard-Manual-de-Marca.pptx`', 'El manual como presentación 16:9.'],
                  ['`photoshop/*.psd`', 'Tarjetas, post, story y portada con capas; fuentes en `photoshop/fuentes/`.']], [3700, 4805]),
              h(2, 'Datos de ejemplo'),
              para('Todos los nombres, teléfonos, correos y direcciones de las piezas (Nombre Apellido, +56 9 0000 0000, nombre@omniguard.cl, omniguard.cl) son ficticios. Reemplazalos antes de usarlos.')]
        return ''.join(b)

    return bw.assemble(os.path.join(bw.OUT, 'OmniGuard-Manual-de-Marca.docx'), body, template=False, title=TITLE,
                       subject='Identidad visual de OmniGuard', creator='Equipo de marca OmniGuard',
                       desc='Manual de marca de OmniGuard: logo, color, tipografía, iconografía, elementos gráficos y aplicaciones.',
                       doc_date=DATE, code='OG-MARCA R1.0', keywords='OmniGuard; marca; identidad visual; manual')
