# Plan 1.25.3 — Contraseña SIP elegida por el usuario

Fecha: 2026-12-23. Estado: **programada, 468/468 tests; compilada (Rojo y Azul); Azul instalada el 2026-12-23 21:08 (base de datos nueva); falta probar con un equipo real**. Va después de la 1.25.2.

**Pedido:** al registrar un intercomunicador, poder escribir la contraseña. Hasta ahora OmniGuard siempre generaba una de 24
caracteres. En el equipo real, la extensión 2003 fue rechazada con «Failed to authenticate» (contraseña distinta en el equipo).

- Alta (`Dispositivos > Agregar intercomunicador`): campo «Contraseña SIP». Vacío = se genera una, como antes.
- Intercomunicador existente: «Contraseña nueva» + «Guardar contraseña»; «Regenerar contraseña» sigue disponible.
- Reglas: 8 a 64 caracteres ASCII visibles, sin espacios, distinta de la extensión.
- La contraseña escrita no se devuelve en la respuesta ni se guarda en la auditoría; se cifra como las demás.
- API: `POST /api/devices` acepta `sipPassword`; `POST /api/devices/:id/sip-secret` acepta `password` (privilegio
  «Gestionar telefonía»).
