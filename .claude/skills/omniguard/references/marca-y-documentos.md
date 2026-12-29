# Marca, textos y documentos

## Textos

- **"Usted" o impersonal** en pantallas, manuales y página web; nunca "vos" ni "tú". Excepción: los títulos comerciales que eligió el
  usuario («Adquiere una licencia», «Solicita una demo»).
- Frases cortas, sin exclamaciones ni jerga. Un error dice qué pasó y qué hacer.
- No prometer lo que el producto no hace ni inventar clientes, cifras, dirección o teléfono.

## Paletas

| | Rojo | Azul |
|---|---|---|
| Acento | `#ff1f3d` | `#3d6bff` |
| Uso actual | Windows Server | Raspberry, este PC y página web |

Fondo negro `#050505`, tipografía Rajdhani incluida localmente (sin CDN), escudo con visor. Colores y logotipo salen de
`shared/theme.js`, `shared/styles.css` y `shared/Brand.jsx`; las piezas, de `brand/` y `brand/OmniGuard-<Color>/`. La mascota es
**Vigi**, con modelo 3D propio.

Revise todo cambio visual en las cuatro combinaciones: Rojo y Azul, claro y oscuro.

## Manual de usuario

`docs/manual-usuario/`. **El contenido está en Python**, no en el Word: lo editado a mano en el `.docx` se pierde al regenerar.

1. Editar `_generador/p1_inicio.py` a `p4_anexos.py`.
2. Reemplazar capturas en `_generador/capturas/{azul,rojo}`, tomadas de un sitio de ejemplo con datos ficticios.
3. `_generador/generar.ps1 -Paleta ambas` (requiere Microsoft Word). Quita el nombre personal que Word guarda como autor.
4. Mirar las páginas en imagen (`-PngDir <carpeta>`) antes de entregar.

Comparte `build_docx.py` con el manual de instalación y el control de cambios: si cambia ese archivo, compruebe que los tres se
sigan generando.

## Capturas

Sin datos reales: nada de direcciones, seriales, nombres de equipo o de usuario, rutas locales ni contraseñas.
