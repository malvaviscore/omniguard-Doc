# OmniGuard Licencias

Aplicación de Windows para quien emite las licencias: abre la solicitud (`.req`) que envía un cliente, permite elegir los módulos y genera el archivo `.lic` firmado.

**No se entrega al cliente ni se incluye en los instaladores de OmniGuard.** Tampoco la clave.

## Compilar

```
powershell -ExecutionPolicy Bypass -File compilar.ps1
```

Queda `dist\OmniGuard-Licencias.exe` (un solo archivo, sin instalador). Pruebas: `node probar.mjs`.

## Primer uso

1. Elegí una contraseña (al menos 10 caracteres). Se crea tu clave. Si olvidás la contraseña no se puede recuperar.
2. Guardá la copia de la clave (`.ogkey`). Es obligatorio.
3. Exportá el archivo `.pub` y pasalo para incluirlo en OmniGuard. No es secreto.

Nunca compartas la contraseña ni el archivo `.ogkey`.

## Emitir una licencia

1. Abrí el `.req` o arrastralo a la ventana.
2. Revisá el cliente, marcá los módulos y elegí el vencimiento.
3. **Generar .lic** y enviá ese archivo al cliente.

En **Emitidas** está el historial: permite volver a emitir con otros módulos o guardar otra copia de un `.lic`.

## La clave y sus copias

- Se guarda cifrada en `%APPDATA%\OmniGuard Licencias\clave.ogkey`, junto con `emitidas.json`.
- Tené una copia fuera de esta PC (pendrive u otro lugar seguro). **No la guardes dentro de la carpeta del proyecto.**
- Sin la clave o sin la contraseña no se pueden emitir más licencias para las versiones ya entregadas.
- Para pasar a otra PC: **Restaurar una copia**. Copiá también `emitidas.json` para conservar el historial y la numeración.

Para usar otra carpeta de datos: `OmniGuard-Licencias.exe --datos <carpeta>`.
