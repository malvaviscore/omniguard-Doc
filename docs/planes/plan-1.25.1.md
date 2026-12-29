# Plan 1.25.1 — Configurar la contraseña ARI desde el programa

Fecha: 2026-12-23. Estado: **implementada y compilada el 2026-12-23; instalada (Azul) ese día; OmniGuard conectado al Asterisk real. Pendiente: Asterisk tarda más de 2 minutos en arrancar y un cambio de clave en ese lapso se deshace**. Va después de la 1.25.0.

## Problema

Al abrir Telefonía por primera vez, la página pide la contraseña ARI de Asterisk. Esa clave la generó el instalador de
Asterisk y el usuario nunca la vio. La página solo guarda lo que se escriba en OmniGuard: no cambia la de Asterisk, así que
cualquier clave que se elija da «no coincide». El aviso manda a ejecutar de nuevo el instalador.

## Objetivo

La primera vez, el usuario **elige la contraseña ARI en el programa** y queda puesta en los dos lados: Asterisk y OmniGuard.
Sin instalador, sin comandos y sin tener que conocer la clave anterior.

## Por qué en la app de escritorio

El Asterisk de este equipo vive en una distribución de WSL que pertenece al usuario de Windows. El servidor corre como
servicio con otra cuenta y no puede entrar en ella; la app de escritorio corre con la cuenta del usuario y sí puede.

- App de escritorio en la PC del servidor: configuración completa.
- Web, o escritorio en otra PC: la página lo explica e indica hacerlo en la PC del servidor. Escribir a mano la clave de un
  Asterisk existente sigue funcionando en todos lados.

## 1. Asistente «Conectar con Asterisk» (Telefonía > Conexión)

Se muestra solo si no hay clave guardada o si Asterisk la rechaza. Después queda como botón **Cambiar contraseña ARI**.

1. **Contraseña ARI** y repetición, con botón **Generar**. De 12 a 64 caracteres: letras, números y `! @ # % + = . _ -`.
   Se excluyen `;`, `\`, comillas y espacios, que `ari.conf` interpreta.
2. **IP de este servidor para los intercomunicadores**, propuesta con la de la red local (hoy el campo está vacío y muestra
   un ejemplo que se confunde con un valor real).
3. **Guardar y conectar**: cambia la clave en Asterisk, la guarda en OmniGuard, activa la telefonía y prueba la conexión.
   No pide permisos de administrador.
4. **Preparar intercomunicadores** (aparte, opcional): abre el firewall y crea la tarea que inicia Asterisk con la sesión.
   Pide permiso de Windows una vez. Reutiliza `omnicontrol-servidor.ps1 -Accion ConfigurarTelefonia -Modo existente`.

Si en este equipo no está la distribución `OmniGuard-Asterisk`, el asistente ofrece conectar con otro Asterisk escribiendo su
dirección y su clave, e indica que para instalar uno se usa el instalador.

## 2. App de escritorio

- Nuevo `desktop/main/asterisk.cjs`, con puentes en `preload.cjs` (`window.omni.asterisk`): `estado`, `cambiarClave`,
  `deshacer` y `preparar`.
- `cambiarClave`: respalda `ari.conf` dentro de la distribución, cambia solo la clave del usuario `omniguard`, conserva dueño
  y permisos, recarga ARI y comprueba que la clave nueva funcione. Si algo falla, restaura el respaldo.
- Si después falla el guardado en OmniGuard, `deshacer` restaura el respaldo. Al terminar bien, el respaldo se borra.

## 3. Seguridad

- La clave viaja por la entrada estándar, nunca como argumento ni en registros. No se vuelve a mostrar después de guardar.
- Los puentes aceptan llamadas solo de la propia app, solo si el servidor configurado es este mismo equipo, y validan los
  datos en el proceso principal. El nombre de la distribución y los comandos son fijos.
- La página exige «Gestionar telefonía», y lo comprueba con el servidor **antes** de tocar Asterisk. El cambio queda en
  Auditoría, sin la clave.

## 4. Servidor y textos

- El aviso de clave rechazada apunta al asistente en vez de al instalador.
- Sin cambios en la base de datos ni en la API.

## 5. Pruebas y aceptación

- Automáticas: cambio de clave en copias de `ari.conf` (comentarios, otros usuarios, fin de línea), caracteres rechazados,
  restauración ante fallos, origen y servidor no permitidos, y que la clave no aparezca en argumentos ni registros.
- Interfaz: primera vez, clave rechazada, conectado, web, otra PC y sin permiso.
- En el equipo real, con aprobación: elegir una clave, ver «Conexión correcta» y que siga conectado tras reiniciar el servicio.

## Fuera de alcance

Instalar Asterisk desde el programa y cambiar la clave de un Asterisk que está en otro equipo.

## Reparto

Un solo `implementer`; revisión, pruebas de interfaz, compilación de las dos paletas e instalación con aprobación.
