# Contenido del Manual de Usuario de OmniGuard. Bloques: los del manual de instalación más ('fig', captura, pie[, ancho_cm]).
import os, runpy
_d = os.path.dirname(os.path.abspath(__file__))
META = {
    'title': 'Manual de Usuario',
    'overline': 'OMNIGUARD · DOCUMENTACIÓN DE USUARIO',
    'subtitle': 'OmniGuard 1.26.4 · Cliente de escritorio',
    'author': 'OmniGuard · Ingeniería',
    'date': '2026-12-25',
    'code': 'OG-MU R1.0',
    'description': 'Uso del cliente de escritorio de OmniGuard: operación diaria, configuración y administración.',
    'toc_levels': '1-2',
    'revision': '1.0 (OmniGuard 1.26.4)',
}
HISTORY = [['1.0', '2026-12-25', '1.26.4', 'Versión inicial: todas las pantallas del cliente de escritorio, con guía por tarea, mensajes y glosario.']]
BODY = []
for p in ('p1_inicio', 'p2_operacion', 'p3_config', 'p4_anexos'):
    BODY += runpy.run_path(os.path.join(_d, p + '.py'))['BODY']
