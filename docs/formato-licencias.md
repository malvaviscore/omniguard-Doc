# Formato de los archivos de licencia (versión 1)

Contrato entre el servidor (`server/src/license*.js`) y la mini aplicación (`tools/licencias`). Todo en UTF-8 sin BOM.

## Solicitud: `.req`

```
OMNIGUARD-REQ 1
{ ...JSON con sangría... }
SHA256 <64 hex en minúsculas>
```

- Fin de línea LF. Al leer: quitar BOM y todos los `\r`; quitar saltos finales.
- La suma es SHA-256 de los bytes UTF-8 del JSON: lo que hay entre el primer `\n` y el último `\n` (sin incluirlos).
- Máximo 64 KB. La suma solo detecta archivos dañados: el `.req` no va firmado.

```json
{
  "id": "REQ-3F9A1C27",
  "createdAt": "2026-12-24T18:00:00.000Z",
  "product": "OmniGuard",
  "version": "1.26.0",
  "client": "texto o vacío (hasta 120)",
  "note": "texto o vacío (hasta 500)",
  "machine": { "name": "", "manufacturer": "", "model": "", "os": "", "platform": "win32", "cpu": "", "memoryGb": 32 },
  "fingerprint": {
    "boardUuid": null, "boardSerial": null, "biosSerial": null,
    "diskSerial": null, "cpuId": null, "osId": null, "macs": []
  },
  "modules": [ { "key": "alarms", "name": "Alarmas y protocolos", "description": "", "requires": null } ]
}
```

- `modules`: solo los opcionales de esa versión, en orden. La mini aplicación muestra esta lista, no una propia.
- `fingerprint`: cada valor es texto en mayúsculas, sin espacios a los lados, o `null` si falta o es de relleno. `macs`: 12 hex en mayúsculas sin separadores, ordenadas.
- Una solicitud sin ningún dato de placa ni, a la vez, disco e identificador de sistema no sirve para licenciar.

## Clave pública: `.pub`

```json
{ "format": "omniguard-pub", "version": 1, "alg": "ECDSA-P256-SHA256", "keyId": "16 hex", "x": "base64url", "y": "base64url" }
```

`keyId`: primeros 16 caracteres hexadecimales (minúsculas) de SHA-256(X || Y), con X e Y de 32 bytes.

## Licencia: `.lic`

```json
{ "format": "omniguard-lic", "version": 1, "keyId": "16 hex", "data": "base64 estándar", "signature": "base64 estándar" }
```

- `data`: bytes UTF-8 del JSON de la licencia. Se firma y se verifica sobre esos bytes exactos, sin volver a serializar.
- `signature`: ECDSA P-256 con SHA-256, 64 bytes `r || s` (IEEE P1363), sobre `"OmniGuard-LIC-v1\n"` (ASCII) seguido de los bytes de `data`.
- Máximo 64 KB.

Contenido de `data`:

```json
{
  "number": "OG-2026-0001",
  "client": "Nombre del cliente",
  "issuedAt": "2026-12-24T18:30:00.000Z",
  "expiresOn": "2027-12-24",
  "modules": ["alarms", "reports"],
  "requestId": "REQ-3F9A1C27",
  "machine": { "name": "", "manufacturer": "", "model": "", "platform": "win32" },
  "fingerprint": { "...": "copiado tal cual del .req" }
}
```

- `expiresOn`: último día de vigencia inclusive, en la hora local del servidor; `null` = sin vencimiento.
- `modules`: claves de los opcionales licenciados. Una clave desconocida para el servidor se ignora (no invalida).
- Campos desconocidos se ignoran, para poder agregar datos más adelante.

## Mismo equipo

Placa: `boardUuid` igual, o `boardSerial` igual. Además, al menos uno igual: `diskSerial`, `osId` o alguna `macs`.
Si la licencia no tiene `boardUuid` ni `boardSerial`: deben coincidir `diskSerial` y `osId`.
`null` nunca coincide con `null`. `biosSerial` y `cpuId` son informativos.
