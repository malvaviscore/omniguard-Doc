# Plan 1.25.2 — Telefonía: arranque rápido y recuperación tras un reinicio

Fecha: 2026-12-23. Estado: **compilada (Rojo y Azul), 467/467 tests; Azul instalada el 2026-12-23 19:54, teléfono 2001 registrado; arranque rápido aplicado a las 20:23: Asterisk carga en 1 s (antes 2 min 15 s)**. Va después de la 1.25.1.

## Fallas vistas en el equipo real

| Falla | Causa comprobada |
|---|---|
| Asterisk tarda 2 min 15 s en arrancar | `res_config_pgsql` espera un PostgreSQL en 127.0.0.1 que no existe (135 s en el registro) |
| La contraseña ARI elegida se deshace | El cambio se hizo mientras Asterisk arrancaba: la comprobación falla y se restaura la anterior |
| «Teléfono sin registrar» permanente | El registro falló antes de que OmniGuard cargara la extensión, y el softphone no reintenta |
| «HTTPS no pudo iniciar (puerto 443)» | El servidor informa `listening: false` sin error mientras abre el puerto; el aviso queda aunque después abra |
| Seguridad: «Failed to fetch» y «Cargando…» | Consultó durante el reinicio; no repite la consulta al volver el servidor y el texto está en inglés |
| Varias copias del script de arranque | Cada tarea nueva deja otra copia esperando a que Asterisk termine |

## 1. Asterisk

- `modules.conf`: no cargar los módulos de bases de datos y registro externo que OmniGuard no usa (PostgreSQL, LDAP, ODBC,
  Radius, TDS, buzón por ODBC o IMAP).
- «Usar el Asterisk de este equipo» y «Preparar intercomunicadores» agregan a la distribución existente solo las líneas que
  falten, con respaldo, y reinician Asterisk únicamente si algo cambió.
- `omniguard-asterisk.sh`: la copia nueva reemplaza a las que estén esperando. Nunca detiene Asterisk.
- Instalador: si Asterisk ya está, la primera opción dice que se trata de una reinstalación.

## 2. Asistente de contraseña ARI

- Si Asterisk está arrancando, espera hasta 3 minutos **antes** de cambiar nada, y lo dice en pantalla. Si no responde, no toca
  la configuración.
- Tras «Preparar intercomunicadores», muestra si Asterisk ya está conectado o todavía arranca.

## 3. Teléfono de la app

- Reintenta con espera creciente cuando el registro falla, pidiendo de nuevo las credenciales, y enseguida cuando OmniGuard
  vuelve a conectarse con Asterisk. No interrumpe llamadas.
- El servidor avisa que está conectado cuando las extensiones ya están cargadas.

## 4. Servidor e interfaz tras un reinicio

- El estado de HTTPS distingue «iniciando» de «falló»; el aviso solo aparece si falló, y se revisa al reconectar.
- Seguridad vuelve a consultar al reconectar. Se revisan las demás páginas con el mismo problema.
- Los errores de red se muestran en español.

## 5. Pruebas

- Automáticas para cada falla de la tabla, y toda la suite.
- En pantalla: reiniciar el servidor de prueba con Telefonía y Seguridad abiertas, y comprobar que todo se recupera solo.
- En el equipo real, con aprobación: arranque de Asterisk, cambio de contraseña y registro del teléfono.
