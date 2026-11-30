# Contrato de API y permisos

> **Grupo 7 · Programación IV (UTN)** · Tarjeta «E0 · Contrato de API y permisos»
>
> **Estado:** este contrato incluye la configuración administrativa y el flujo de cotización de la rama E2 (§5.2 y §5.3), las transiciones de viaje de RF-09/RF-10 (§4.4 y §5.6) y las ofertas con vencimiento y el cierre por falta de candidatos de RF-07/RF-22 (§5.5). Los endpoints **existentes** están documentados tal como funcionan hoy; los **propuestos** todavía no existen y están marcados «Propuesto — tarjeta X».
>
> **Alcance:** variante de **precio dinámico**. No hay flotas, cupos ni administradores de flota.

**Documentos relacionados:** `docs/modelo.md` (entidades, estados y carreras), `docs/adr/0003` (autenticación), `docs/adr/0004` (asignación y cancelación), `docs/adr/0005` (cotización inmutable), `docs/adr/0007` y `docs/python.md` (integración con Python).

**Índice**

1. [Convenciones](#1-convenciones)
2. [Códigos de error](#2-códigos-de-error)
3. [Idempotencia](#3-idempotencia)
4. [Endpoints existentes](#4-endpoints-existentes)
5. [Endpoints propuestos](#5-endpoints-propuestos)
6. [Tabla de permisos](#6-tabla-de-permisos)
7. [Límites](#7-límites)
8. [Diferencias con el modelo](#8-diferencias-con-el-modelo)

---

## 1. Convenciones

| Tema | Regla |
|---|---|
| **URL base** | `http://localhost:3000` en desarrollo (puerto `APP_PORT`). Las rutas no llevan prefijo de versión. |
| **Formato** | JSON en UTF-8. Las solicitudes con cuerpo envían `Content-Type: application/json`. Los esquemas son **estrictos**: un campo no declarado se rechaza con `DATOS_INVALIDOS`. |
| **Autenticación** | `Authorization: Bearer <JWT>`, obtenido en `POST /auth/login` (ADR-0003). El esquema `Bearer` no distingue mayúsculas. El token vence a los `JWT_EXPIRES_IN_MINUTES` minutos (60 por defecto) y no hay refresh token. |
| **Identificadores** | UUID generados por el servidor. Un identificador de ruta que no es UUID se rechaza con `400 DATOS_INVALIDOS`. |
| **Montos** | Enteros en **centavos**, con sufijo `Centavos` en el nombre del campo (por ejemplo, `precioFijadoCentavos`). Nunca punto flotante. **El cliente nunca envía importes.** |
| **Multiplicador** | Texto decimal de escala fija (por ejemplo, `"1.25"`), para no perder precisión. Lo calcula el servidor al cotizar y queda guardado en la cotización y en el viaje. |
| **Distancias y tiempos** | Metros enteros (sufijo `M`) y segundos enteros (sufijo `S`). |
| **Fechas** | ISO-8601 en UTC con milisegundos y `Z` (por ejemplo, `2026-11-12T00:18:36.675Z`). La hora la fija siempre el servidor. |
| **Coordenadas** | Objeto `{ "lat": número, "lng": número }`, con `lat` entre −90 y 90 y `lng` entre −180 y 180. |
| **Correlación** | Cada respuesta incluye la cabecera `x-request-id`. Si la solicitud trae `x-request-id` (o `x-correlation-id`) con formato seguro (`[A-Za-z0-9._:-]`, hasta 128 caracteres) se reutiliza; si no, el servidor genera un UUID. |
| **Formato de error** | Todas las respuestas de error tienen esta forma (excepto `/ready`, ver §4.6): |

```json
{
  "error": {
    "codigo": "NO_AUTORIZADO",
    "mensaje": "No tenés permiso para realizar esta operación."
  },
  "requestId": "8d3b6c1e-2f4a-4b5c-9d6e-7f8a9b0c1d2e"
}
```

- `codigo` es estable y es lo que el cliente debe evaluar. `mensaje` es texto para personas y puede cambiar.
- `requestId` coincide con la cabecera `x-request-id` y con los logs del servidor.
- Nunca se devuelven stack traces, detalles del parser ni los valores recibidos.

En los ejemplos de este documento, los UUID, tokens y `requestId` reales se reemplazaron por valores de ejemplo coherentes:

| Valor de ejemplo | Representa |
|---|---|
| `3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01` | Usuario `pasajero@prog4.test` |
| `7c9e4b21-2d3f-4a8b-b6c5-1e0f9d8a2b02` | Usuario `chofer1@prog4.test` |
| `4e5f6a7b-8c9d-4e0f-a1b2-c3d4e5f6a7b8` | Usuario `chofer2@prog4.test` |
| `9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c03` | Usuario `admin@prog4.test` |
| `b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d04` | Usuario `soporte@prog4.test` |
| `c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e05` | Pasajero recién registrado |
| `d7e8f9a0-b1c2-4d3e-8f4a-5b6c7d8e9f06` | Chofer recién registrado |
| `5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10` | Viaje de ejemplo |
| `00000000-0000-4000-8000-000000000000` | Identificador que no existe |
| `8d3b6c1e-2f4a-4b5c-9d6e-7f8a9b0c1d2e` | `requestId` (en la realidad, uno distinto por solicitud) |
| `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.…` | JWT (abreviado) |

---

## 2. Códigos de error

### 2.1 Códigos del dominio (`error-mapping.js`)

Esta tabla coincide exactamente con `ESTADOS_HTTP_POR_CODIGO` en `src/infrastructure/adapters/in/http/error-mapping.js`. Con la excepción marcada *(previsto, E3)*, todos los códigos están implementados y pueden ser lanzados por un caso de uso, una entidad o un repositorio.

| Código | HTTP | Cuándo ocurre |
|---|---:|---|
| `DATOS_INVALIDOS` | 400 | El cuerpo no cumple el esquema (campo faltante, tipo incorrecto, campo no declarado), un identificador de ruta no es UUID, o una regla del dominio rechaza el dato (contraseña débil, coordenada fuera de rango, origen igual al destino, rol no autorregistrable). |
| `CREDENCIALES_INVALIDAS` | 401 | Login con email inexistente o contraseña incorrecta (mismo error para ambos, para no revelar qué cuentas existen). |
| `NO_AUTENTICADO` | 401 | Falta la cabecera `Authorization: Bearer`, el token no es válido, venció o no contiene una identidad válida. |
| `NO_AUTORIZADO` | 403 | El rol no está permitido en la ruta (verificación por rol) o el recurso no pertenece al solicitante (verificación por recurso). Ver §6.1. |
| `NO_ENCONTRADO` | 404 | El recurso pedido por identificador no existe (usuario, viaje o perfil de chofer). |
| `EMAIL_YA_REGISTRADO` | 409 | Registro con un email que ya tiene cuenta (sin distinguir mayúsculas). |
| `TRANSICION_INVALIDA` | 409 | El estado actual del viaje no admite la operación (por ejemplo, cancelar un viaje ya cancelado o finalizar uno que no está `EN_CURSO`), o el viaje ya tiene un cobro registrado. La excepción deliberada es `asignar()` sobre un estado terminal, que responde `VIAJE_NO_DISPONIBLE` (ADR-0004). |
| `VIAJE_NO_DISPONIBLE` | 409 | Se intenta aceptar un viaje que ya no está `SOLICITADO` (lo tomó otro chofer o se canceló). |
| `OFERTA_NO_PENDIENTE` | 409 | *(previsto, E3)* La oferta ya fue aceptada, rechazada o anulada. |
| `CHOFER_NO_ELEGIBLE` | 409 | El chofer no tiene perfil, no está habilitado, no está disponible o no tiene una ubicación reciente (al listar o aceptar viajes); también al declararse disponible o informar ubicación sin estar habilitado. |
| `CHOFER_OCUPADO` | 409 | El chofer ya tiene un viaje activo. |
| `PATENTE_YA_REGISTRADA` | 409 | La patente ya pertenece al vehículo de otro chofer. |
| `CHOFER_SIN_VEHICULO` | 409 | Se intenta habilitar a un chofer que no registró un vehículo. |
| `COTIZACION_YA_CONFIRMADA` | 409 | La cotización ya generó un viaje con otra clave de idempotencia. |
| `CLAVE_REUTILIZADA_CON_OTRO_CONTENIDO` | 409 | Se reutilizó una `Idempotency-Key` vigente con otro contenido (otra cotización, otro viaje o distinto cuerpo). |
| `CLAVE_DE_IDEMPOTENCIA_REQUERIDA` | 400 | Falta la cabecera `Idempotency-Key` (o está vacía) en una operación que la exige. |
| `OFERTA_VENCIDA` | 410 | *(previsto, E3)* La oferta venció: `ahora` es mayor o igual que `venceEn`. |
| `COTIZACION_VENCIDA` | 410 | La cotización venció antes de confirmarla. |
| `VERSION_YA_PUBLICADA` | 409 | Se intenta editar o volver a publicar una tarifa o regla publicada (I12). |
| `ZONAS_SUPERPUESTAS` | 409 | Una zona activa nueva o modificada se solapa con otra (I16). |
| `NOMBRE_YA_REGISTRADO` | 409 | Ya existe una zona con el mismo nombre, sin distinguir mayúsculas. |
| `CONFIGURACION_INCOMPLETA` | 503 | Falta una tarifa o una regla publicada y vigente para cotizar. |
| `SIMULACION_OCUPADA` | 503 | Ya hay demasiadas simulaciones de reglas en curso (ADR-0008). |
| `SIMULACION_TIEMPO_AGOTADO` | 503 | La simulación superó el tiempo máximo y se cortó (ADR-0008). |
| `FUERA_DE_COBERTURA` | 422 | El origen de la cotización no pertenece a ninguna zona activa. |

Un `ErrorDeDominio` con un código que **no** está en esta tabla se responde como `500 ERROR_INTERNO`. Por eso cada código nuevo de las próximas tarjetas se registra primero en `error-mapping.js`.

### 2.2 Códigos del adaptador HTTP

No son motivos del dominio: los generan Express, los middlewares o el manejador global.

| Código | HTTP | Origen | Cuándo ocurre |
|---|---:|---|---|
| `CUERPO_INVALIDO` | 400 | `error-mapping.js` (`entity.parse.failed`) | El cuerpo no es JSON válido. |
| `CUERPO_DEMASIADO_GRANDE` | 413 | `error-mapping.js` (`entity.too.large`) | El cuerpo supera `BODY_LIMIT` (100 kB por defecto). |
| `CODIFICACION_NO_SOPORTADA` | 415 | `error-mapping.js` (`encoding.unsupported`, `charset.unsupported`) | `Content-Encoding` o `charset` no soportados. |
| `RECURSO_NO_ENCONTRADO` | 404 | `not-found.js` | La ruta o el método no existen (no hay 405). |
| `DEMASIADAS_SOLICITUDES` | 429 | `rate-limit.js` (límites global, de registro y de viajes) y `login-rate-limit.js` | Se superó alguno de los límites de §7. Incluye `Retry-After`. |
| `SOLICITUD_INVALIDA` | 4xx | `error-handler.js` | Respaldo para un error técnico con estado 4xx sin código conocido. |
| `ERROR_INTERNO` | 500 | `error-handler.js` | Cualquier error no controlado. El detalle queda solo en el log. |

### 2.3 Códigos propuestos para las próximas tarjetas

Todavía **no** están en `error-mapping.js`. La tarjeta que los use debe agregarlos allí.

| Código propuesto | HTTP | Cuándo | Tarjeta |
|---|---:|---|---|
| `UBICACION_NO_DISPONIBLE` | 404 | Se consulta la ubicación de un viaje sin ubicación vigente del chofer. | E4 · tiempo real |
| `SERVICIO_NO_DISPONIBLE` | 503 | El servicio Python no respondió dentro del tiempo máximo (ADR-0007). | E4 · parte Python |

---

## 3. Idempotencia

### 3.1 Comportamiento actual

| Aspecto | Regla |
|---|---|
| **Operaciones que la exigen hoy** | `POST /viajes`, `POST /viajes/{id}/finalizar` y `POST /cotizaciones/{id}/confirmar`. La política detallada está en `docs/politica-de-idempotencia.md`. |
| **Cabecera** | `Idempotency-Key: <texto>`. Obligatoria y no vacía; sin ella se responde `400 CLAVE_DE_IDEMPOTENCIA_REQUERIDA`. Se recomienda un UUID v4 generado por el cliente. Longitud máxima efectiva: 255 caracteres (ver §8, D18). |
| **Alcance** | Usuario más operación: `viaje:crear:<pasajeroId>`, `viaje:finalizar:<choferId>` y `cotizacion:confirmar:<pasajeroId>`. La misma clave usada por dos usuarios distintos son dos claves distintas. |
| **Contenido comparado** | Huella SHA-256 del contenido normalizado, con las claves ordenadas: `origen` y `destino` al crear; `viajeId` al finalizar; `cotizacionId` y `pasajeroId` al confirmar. El orden de las propiedades del JSON no importa. La clave no forma parte de la huella. |
| **Atomicidad** | La clave se registra en la **misma transacción** que el efecto (el viaje creado, el viaje finalizado con su cobro, o la cotización confirmada con el viaje resultante). Dos solicitudes simultáneas con la misma clave producen un solo efecto y reciben la misma respuesta (ADR-0004, C5 y ADR-0005). |
| **Vigencia** | `IDEMPOTENCIA_TTL_MS`: 24 horas por defecto (configurable entre 1 minuto y 7 días). Pasado ese plazo la clave se olvida y una nueva solicitud con la misma clave crea otro viaje. |
| **Misma clave y mismo contenido** | `200 OK` con la cabecera `Idempotency-Replayed: true` y **la respuesta original guardada**, aunque el viaje haya cambiado de estado después. Para el estado actual se usa `GET /viajes/{id}`. |
| **Misma clave y otro contenido** | `409 CLAVE_REUTILIZADA_CON_OTRO_CONTENIDO`. No se crea nada. |
| **Orden de validación** | Autenticación → rol → esquema del cuerpo → cabecera `Idempotency-Key` → reglas del dominio. Un cuerpo inválido sin clave responde `DATOS_INVALIDOS`, no `CLAVE_DE_IDEMPOTENCIA_REQUERIDA`. |

### 3.2 Operaciones con clave y operaciones futuras

| Operación | Exige clave | Estado |
|---|---|---|
| `POST /cotizaciones/{id}/confirmar` | Sí. Alcance `cotizacion:confirmar:<pasajeroId>`, huella de `cotizacionId` + `pasajeroId`. | Implementado — tarjeta E2 · RF-17 + RF-18 + RF-19 |
| Cobro simulado | Ya existe: se ejecuta dentro de `POST /viajes/{id}/finalizar`, protegido por su clave y por `viaje_id` único en `cobros_simulados` (§4.4). | Implementado |
| Cancelar, `en-camino`, `iniciar` y finalizar sin clave | No. Repetirlas no duplica efectos: la segunda recibe `TRANSICION_INVALIDA` (o el replay de la clave en `finalizar`). | Implementado para las transiciones (§4.4) |
| Aceptar o rechazar oferta | No. Son idempotentes por su clave natural (`OFERTA_NO_PENDIENTE`). | Implementado — tarjeta E3 · RF-07 + RF-22 |
| Cotizar | No. Cada cotización es una foto nueva y no tiene efectos sobre otros recursos. | Implementado |

Confirmar no recibe importes del cliente: la huella protege la identidad de la cotización y el pasajero, y la respuesta guardada contiene el viaje con el precio ya fijado. En todas las operaciones con clave se mantienen las mismas reglas de §3.1 (alcance por usuario, huella, misma transacción, `Idempotency-Replayed`).

---

## 4. Endpoints existentes

Montados en `src/infrastructure/adapters/in/http/app.js`. Cada bloque indica los errores que se probaron o que el código puede devolver. Además de los listados, **todo endpoint** puede responder `400 CUERPO_INVALIDO`, `413 CUERPO_DEMASIADO_GRANDE`, `429 DEMASIADAS_SOLICITUDES` y `500 ERROR_INTERNO`; y todo endpoint autenticado puede responder `401 NO_AUTENTICADO`.

### 4.1 Autenticación (`/auth`)

#### `POST /auth/registro`

- **Roles:** público.
- **Descripción:** crea una cuenta de `PASAJERO` o `CHOFER`. Si el rol es `CHOFER`, en la misma transacción se crea el perfil operativo **inhabilitado y no disponible**. Las cuentas de operador y administrador no se crean por esta vía.
- **Cuerpo:**

| Campo | Tipo | Reglas |
|---|---|---|
| `email` | texto | Obligatorio, hasta 254 caracteres, formato de email. Se normaliza a minúsculas. |
| `nombre` | texto | Obligatorio, 1 a 100 caracteres (se recortan espacios). |
| `contrasena` | texto | 8 a 72 caracteres (máximo 72 bytes), al menos una letra y un número. |
| `rol` | texto | `PASAJERO` o `CHOFER`. |

```json
{
  "email": "ana.perez@prog4.test",
  "nombre": "Ana Pérez",
  "contrasena": "Secreta123",
  "rol": "PASAJERO"
}
```

- **Éxito:** `201 Created`

```json
{
  "usuario": {
    "id": "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e05",
    "email": "ana.perez@prog4.test",
    "nombre": "Ana Pérez",
    "rol": "PASAJERO",
    "creadoEn": "2026-11-12T00:18:33.863Z"
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `rol: "ADMINISTRADOR"` → `"Datos inválidos: rol: El rol debe ser PASAJERO o CHOFER."` |
| 400 | `DATOS_INVALIDOS` | Campo extra → `"Datos inválidos: campos no permitidos: admin"` |
| 400 | `DATOS_INVALIDOS` | `contrasena: "corta"` → `"Datos inválidos: contrasena: La contraseña debe tener al menos 8 caracteres.; contrasena: La contraseña debe incluir al menos un número."` |
| 400 | `CUERPO_INVALIDO` | JSON mal formado. |
| 409 | `EMAIL_YA_REGISTRADO` | `"Ya existe una cuenta con ese email."` |

#### `POST /auth/login`

- **Roles:** público, con límite de intentos fallidos (§7.1).
- **Descripción:** verifica las credenciales y devuelve un JWT.
- **Cuerpo:**

```json
{
  "email": "pasajero@prog4.test",
  "contrasena": "Pasajero1234!"
}
```

- **Éxito:** `200 OK`

```json
{
  "tipo": "Bearer",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.…",
  "expiraEn": "2026-11-12T01:18:34.735Z",
  "usuario": {
    "id": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
    "email": "pasajero@prog4.test",
    "nombre": "Pasajero de prueba",
    "rol": "PASAJERO",
    "creadoEn": "2026-11-12T00:18:32.837Z"
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | Falta `email` o `contrasena`, o hay campos extra. |
| 401 | `CREDENCIALES_INVALIDAS` | `"El email o la contraseña son incorrectos."` |
| 429 | `DEMASIADAS_SOLICITUDES` | `"Demasiados intentos de inicio de sesión. Intentá más tarde."`, con `Retry-After: 897`. |

#### `GET /auth/yo`

- **Roles:** cualquier usuario autenticado.
- **Descripción:** devuelve el perfil del dueño del token.
- **Éxito:** `200 OK`

```json
{
  "usuario": {
    "id": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
    "email": "pasajero@prog4.test",
    "nombre": "Pasajero de prueba",
    "rol": "PASAJERO",
    "creadoEn": "2026-11-12T00:18:32.837Z"
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 401 | `NO_AUTENTICADO` | Sin cabecera → `"Se requiere un token Bearer."` |
| 401 | `NO_AUTENTICADO` | Token inválido o vencido → `"El token no es válido o expiró."` |

### 4.2 Usuarios (`/usuarios`)

#### `GET /usuarios/{id}`

- **Roles:** autenticado. Por recurso: el **propio** usuario o un `ADMINISTRADOR`.
- **Parámetros:** `id` (UUID del usuario).
- **Éxito:** `200 OK`, con la misma forma que `GET /auth/yo`. Nunca incluye la credencial.
- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `id` no es UUID → `"El identificador no es válido."` |
| 403 | `NO_AUTORIZADO` | Un chofer o el operador de soporte consulta a otro usuario → `"No tenés permiso para ver este usuario."` |
| 404 | `NO_ENCONTRADO` | `"El usuario no existe."` (se evalúa **antes** que el permiso, ver §8, D16). |

#### `PATCH /usuarios/{id}`

- **Roles:** autenticado. Por recurso: **solo el propio** usuario (el administrador puede ver, pero no editar).
- **Parámetros:** `id` (UUID del usuario).
- **Cuerpo:** solo `nombre` (1 a 100 caracteres). `email` y `rol` no son editables.

```json
{ "nombre": "Pasajero de prueba" }
```

- **Éxito:** `200 OK` con `{ "usuario": { … } }` actualizado.
- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | Se envía `email` → `"Datos inválidos: campos no permitidos: email"` |
| 403 | `NO_AUTORIZADO` | El administrador edita a otro usuario → `"No tenés permiso para editar este usuario."` |
| 404 | `NO_ENCONTRADO` | `"El usuario no existe."` |
| 413 | `CUERPO_DEMASIADO_GRANDE` | Cuerpo de más de 100 kB. |

### 4.3 Choferes (`/choferes`)

El perfil operativo de chofer tiene esta forma en todas las respuestas:

| Campo | Descripción |
|---|---|
| `usuarioId` | Usuario del chofer. |
| `habilitado` | Lo decide el administrador. |
| `disponible` | Lo declara el chofer. Solo puede ser `true` si está habilitado. |
| `viajeActivoId` | Viaje que está atendiendo, o `null` si está libre. |
| `estado` | Derivado: `INHABILITADO`, `NO_DISPONIBLE`, `DISPONIBLE` u `OCUPADO` (`docs/modelo.md` §6.4). |

#### `GET /choferes/yo`

- **Roles:** `CHOFER`.
- **Descripción:** perfil operativo del chofer autenticado.
- **Éxito:** `200 OK`

```json
{
  "chofer": {
    "usuarioId": "7c9e4b21-2d3f-4a8b-b6c5-1e0f9d8a2b02",
    "habilitado": true,
    "disponible": true,
    "viajeActivoId": null,
    "estado": "DISPONIBLE"
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 403 | `NO_AUTORIZADO` | Otro rol → `"No tenés permiso para realizar esta operación."` |
| 404 | `NO_ENCONTRADO` | `"El perfil de chofer no existe."` |

#### `PATCH /choferes/yo`

- **Roles:** `CHOFER`. Por recurso: solo el propio perfil.
- **Descripción:** el chofer declara si está disponible. Si está `OCUPADO`, el cambio se registra pero no interrumpe el viaje activo.
- **Cuerpo:**

```json
{ "disponible": false }
```

- **Éxito:** `200 OK`

```json
{
  "chofer": {
    "usuarioId": "4e5f6a7b-8c9d-4e0f-a1b2-c3d4e5f6a7b8",
    "habilitado": true,
    "disponible": false,
    "viajeActivoId": null,
    "estado": "NO_DISPONIBLE"
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `disponible: "si"` → `"Datos inválidos: disponible: La disponibilidad debe ser booleana."` |
| 403 | `NO_AUTORIZADO` | Otro rol. |
| 404 | `NO_ENCONTRADO` | `"El perfil de chofer no existe."` |
| 409 | `CHOFER_NO_ELEGIBLE` | Declararse disponible sin estar habilitado → `"El chofer debe estar habilitado antes de declararse disponible."` |

#### `PATCH /choferes/{usuarioId}/habilitacion`

- **Roles:** `ADMINISTRADOR`.
- **Descripción:** habilita o inhabilita a un chofer. Para habilitar, el chofer tiene que haber registrado un vehículo (Q11); inhabilitar se permite siempre. Al inhabilitar, `disponible` pasa a `false`; si tenía un viaje activo, lo conserva (Q12).
- **Parámetros:** `usuarioId` (UUID del usuario chofer).
- **Cuerpo:**

```json
{ "habilitado": true }
```

- **Éxito:** `200 OK`

```json
{
  "chofer": {
    "usuarioId": "d7e8f9a0-b1c2-4d3e-8f4a-5b6c7d8e9f06",
    "habilitado": true,
    "disponible": false,
    "viajeActivoId": null,
    "estado": "NO_DISPONIBLE"
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `usuarioId` no es UUID, o `habilitado` no es booleano. |
| 403 | `NO_AUTORIZADO` | Otro rol → `"No tenés permiso para realizar esta operación."` |
| 404 | `NO_ENCONTRADO` | El usuario no existe o no es chofer → `"El perfil de chofer no existe."` |
| 409 | `CHOFER_SIN_VEHICULO` | Habilitar sin vehículo → `"El chofer debe registrar un vehículo antes de ser habilitado."` |

#### `PUT /choferes/yo/vehiculo`

- **Roles:** `CHOFER`. Por recurso: solo el propio vehículo.
- **Descripción:** registra el vehículo del chofer o reemplaza sus datos. Un chofer tiene a lo sumo un vehículo y la patente es única en el sistema. La patente se normaliza (sin espacios ni guiones, en mayúsculas) y acepta los formatos `ABC123` y `AB123CD`. El vehículo no se puede borrar, solo editar.
- **Cuerpo:**

| Campo | Tipo | Reglas |
|---|---|---|
| `patente` | texto | Obligatoria. Formato `ABC123` o `AB123CD`. |
| `marca`, `modelo` | texto | Obligatorios, 1 a 50 caracteres. |
| `anio` | entero | Opcional, entre 1950 y 2100. |
| `color` | texto | Opcional, 1 a 50 caracteres. |

```json
{
  "patente": "ab 123 cd",
  "marca": "Toyota",
  "modelo": "Etios",
  "anio": 2021,
  "color": "Gris"
}
```

- **Éxito:** `201 Created` si lo registra, `200 OK` si lo edita (conserva el `id`).

```json
{
  "vehiculo": {
    "id": "e2f3a4b5-c6d7-4e8f-9a0b-1c2d3e4f5a60",
    "choferId": "d7e8f9a0-b1c2-4d3e-8f4a-5b6c7d8e9f06",
    "patente": "AB123CD",
    "marca": "Toyota",
    "modelo": "Etios",
    "anio": 2021,
    "color": "Gris"
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `patente: "XYZ"` → `"La patente debe tener el formato ABC123 o AB123CD."`; `anio` decimal; campo extra. |
| 403 | `NO_AUTORIZADO` | Otro rol. |
| 404 | `NO_ENCONTRADO` | `"El perfil de chofer no existe."` |
| 409 | `PATENTE_YA_REGISTRADA` | `"La patente ya está registrada en otro vehículo."` |

#### `GET /choferes/yo/vehiculo`

- **Roles:** `CHOFER`.
- **Éxito:** `200 OK` con `{ "vehiculo": { … } }`, con la forma de `PUT /choferes/yo/vehiculo`.
- **Errores:** `403 NO_AUTORIZADO` (otro rol), `404 NO_ENCONTRADO` → `"El chofer todavía no registró un vehículo."`

#### `PUT /choferes/yo/ubicacion`

- **Roles:** `CHOFER`, habilitado. Por recurso: solo la propia ubicación.
- **Descripción:** reemplaza la ubicación vigente del chofer (RF-03). `actualizadaEn` es **la hora del servidor** al recibirla; el cliente no puede enviarla. La ubicación se guarda como `geography(Point, 4326)` con índice GiST (ADR-0006). Un envío que llega atrasado no pisa una ubicación más reciente.
- **Para qué sirve:** un chofer necesita una ubicación de menos de `UBICACION_VIGENCIA_MS` (60 segundos por defecto) para listar y aceptar viajes. La app del chofer debe enviarla periódicamente.
- **Cuerpo:**

```json
{ "lat": -34.6037, "lng": -58.3816 }
```

- **Éxito:** `200 OK`

```json
{
  "ubicacion": {
    "choferId": "7c9e4b21-2d3f-4a8b-b6c5-1e0f9d8a2b02",
    "punto": { "lat": -34.6037, "lng": -58.3816 },
    "actualizadaEn": "2026-11-18T23:38:43.838Z"
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `lat: 91` → `"La coordenada latitud no es válida."`; coordenada como texto; campo extra como `actualizadaEn`. |
| 403 | `NO_AUTORIZADO` | Otro rol. |
| 404 | `NO_ENCONTRADO` | `"El perfil de chofer no existe."` |
| 409 | `CHOFER_NO_ELEGIBLE` | Inhabilitado → `"Un chofer inhabilitado no puede informar su ubicación."` |

### 4.4 Viajes (`/viajes`)

`POST /viajes` se conserva como **ruta legacy/provisional**: crea el viaje con la
tarifa anterior, sin cotización ni multiplicador. El flujo nuevo es
`POST /cotizaciones` → `POST /cotizaciones/{id}/confirmar` (§5.3), que fija el
precio que vio el pasajero. Los viajes ya confirmados **no se recalculan**.

Forma del viaje en todas las respuestas:

| Campo | Descripción |
|---|---|
| `id`, `pasajeroId` | Identidad del viaje y de su pasajero. |
| `origen`, `destino` | Coordenadas. |
| `distanciaEstimadaM` | Distancia en línea recta (Haversine), en metros. |
| `precioFijadoCentavos` | Precio fijado al crear el viaje. Al confirmar una cotización se **copia** de ella; `POST /viajes` sigue usando la tarifa provisional por distancia (§8, D1). |
| `cotizacionId`, `multiplicadorFijado` | Cotización de origen y multiplicador copiado al confirmar (ADR-0005). Son `null` y `"1.0000"` en los viajes creados con `POST /viajes`. |
| `choferId` | Chofer asignado o `null`. Se conserva como historial si el viaje se cancela. |
| `estado` | Alcanzables por la API: `SOLICITADO`, `ASIGNADO`, `CHOFER_EN_CAMINO`, `EN_CURSO`, `FINALIZADO`, `CANCELADO_POR_PASAJERO`, `CANCELADO_POR_CHOFER`, `CANCELADO_POR_SOPORTE` (RF-15) y `SIN_CHOFERES_DISPONIBLES` (RF-22). Los nueve estados tienen productor. |
| `solicitadoEn`, `asignadoEn`, `iniciadoEn`, `cerradoEn` | Instantes de cada etapa. `iniciadoEn` se fija al `iniciar` y se conserva en `FINALIZADO`; es `null` en los estados previos. |
| `canceladoPorId`, `motivoCancelacion` | Autor y motivo de la cancelación. |

#### `POST /viajes`

- **Roles:** `PASAJERO`.
- **Cabeceras:** `Idempotency-Key` obligatoria (§3).
- **Descripción:** crea un viaje `SOLICITADO`. El servidor calcula la distancia y el precio; el cliente nunca envía importes.
- **Cuerpo:**

```json
{
  "origen": { "lat": -34.6037, "lng": -58.3816 },
  "destino": { "lat": -34.5889, "lng": -58.4306 }
}
```

- **Éxito:** `201 Created`

```json
{
  "viaje": {
    "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "pasajeroId": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
    "origen": { "lat": -34.6037, "lng": -58.3816 },
    "destino": { "lat": -34.5889, "lng": -58.4306 },
    "distanciaEstimadaM": 4777,
    "precioFijadoCentavos": 338850,
    "cotizacionId": null,
    "multiplicadorFijado": "1.0000",
    "choferId": null,
    "estado": "SOLICITADO",
    "solicitadoEn": "2026-11-12T00:18:36.675Z",
    "asignadoEn": null,
    "iniciadoEn": null,
    "cerradoEn": null,
    "canceladoPorId": null,
    "motivoCancelacion": null
  }
}
```

Con la tarifa por defecto: `100000 + round(4,777 km × 50000) = 338850`, acotado entre 150000 y 1000000 centavos.

- **Reintento con la misma clave y el mismo cuerpo:** `200 OK`, cabecera `Idempotency-Replayed: true` y el mismo `viaje` guardado (las propiedades pueden llegar en otro orden, porque la respuesta se guarda como JSONB).
- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `CLAVE_DE_IDEMPOTENCIA_REQUERIDA` | `"La cabecera Idempotency-Key es obligatoria para crear un viaje."` |
| 400 | `DATOS_INVALIDOS` | Campo `precio` → `"Datos inválidos: campos no permitidos: precio"` |
| 400 | `DATOS_INVALIDOS` | Origen igual al destino → `"El destino debe ser distinto del origen."` |
| 400 | `DATOS_INVALIDOS` | `lat: 100` → `"La coordenada latitud no es válida."` |
| 403 | `NO_AUTORIZADO` | Otro rol. |
| 409 | `CLAVE_REUTILIZADA_CON_OTRO_CONTENIDO` | `"La clave de idempotencia ya fue usada con otro contenido."` |
| 500 | `ERROR_INTERNO` | `Idempotency-Key` de más de 255 caracteres (bug, §8, D18). |

#### `GET /viajes/disponibles`

- **Roles:** `CHOFER`. Además, el chofer debe estar **habilitado, disponible, libre y con una ubicación reciente** (`PUT /choferes/yo/ubicacion` hace menos de `UBICACION_VIGENCIA_MS`).
- **Descripción:** lista hasta 50 viajes `SOLICITADO` cuyo origen está a `BUSQUEDA_RADIO_M` metros o menos (5000 por defecto) de la **ubicación vigente del chofer**, del más cercano al más lejano (RF-06). Cada viaje trae `distanciaM`: la distancia en metros desde el chofer hasta el origen, calculada por PostGIS. La búsqueda usa el índice GiST parcial `viajes_origen_solicitados_idx` (ADR-0006). La lista es orientativa: al aceptar se vuelve a validar todo.
- **Éxito:** `200 OK`. Ejemplo con el chofer en Congreso y el viaje en el Obelisco:

```json
{
  "viajes": [
    {
      "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
      "pasajeroId": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
      "origen": { "lat": -34.6037, "lng": -58.3816 },
      "destino": { "lat": -34.6097, "lng": -58.3925 },
      "distanciaEstimadaM": 1200,
      "precioFijadoCentavos": 160000,
      "cotizacionId": null,
      "multiplicadorFijado": "1.0000",
      "choferId": null,
      "estado": "SOLICITADO",
      "solicitadoEn": "2026-11-23T15:59:04.411Z",
      "asignadoEn": null,
      "iniciadoEn": null,
      "cerradoEn": null,
      "canceladoPorId": null,
      "motivoCancelacion": null,
      "distanciaM": 1201
    }
  ]
}
```

Si no hay viajes dentro del radio, responde `{ "viajes": [] }`.

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 403 | `NO_AUTORIZADO` | Otro rol. |
| 409 | `CHOFER_NO_ELEGIBLE` | No disponible, inhabilitado u ocupado → `"El chofer no está habilitado y disponible para aceptar viajes."` |
| 409 | `CHOFER_NO_ELEGIBLE` | Sin ubicación reciente → `"El chofer no tiene una ubicación reciente. Debe informar su ubicación para recibir viajes."` |

#### `GET /viajes/{id}`

- **Roles:** autenticado. Por recurso: el **pasajero del viaje**, el **chofer asignado**, `OPERADOR_SOPORTE` o `ADMINISTRADOR`.
- **Parámetros:** `id` (UUID del viaje).
- **Éxito:** `200 OK` con `{ "viaje": { … } }`, con la forma de `POST /viajes`.
- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `id` no es UUID. |
| 403 | `NO_AUTORIZADO` | Un chofer que no es el asignado → `"No tenés permiso para ver este viaje."` |
| 404 | `NO_ENCONTRADO` | `"El viaje no existe."` |

#### `POST /viajes/{id}/aceptar`

- **Roles:** `CHOFER`. Además, el chofer debe estar habilitado, disponible, libre y con una ubicación reciente.
- **Descripción:** asigna el viaje al chofer y lo marca ocupado, en una sola transacción con bloqueo de filas (viaje y después chofer, ADR-0004). Si varios choferes aceptan a la vez, gana exactamente uno.
- **Cuerpo:** ninguno.
- **Éxito:** `200 OK`

```json
{
  "viaje": {
    "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "pasajeroId": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
    "origen": { "lat": -34.6037, "lng": -58.3816 },
    "destino": { "lat": -34.5889, "lng": -58.4306 },
    "distanciaEstimadaM": 4777,
    "precioFijadoCentavos": 338850,
    "cotizacionId": null,
    "multiplicadorFijado": "1.0000",
    "choferId": "7c9e4b21-2d3f-4a8b-b6c5-1e0f9d8a2b02",
    "estado": "ASIGNADO",
    "solicitadoEn": "2026-11-12T00:18:36.675Z",
    "asignadoEn": "2026-11-12T00:18:36.937Z",
    "iniciadoEn": null,
    "cerradoEn": null,
    "canceladoPorId": null,
    "motivoCancelacion": null
  }
}
```

Después, `GET /choferes/yo` devuelve `"viajeActivoId": "5d2e8f14-…"` y `"estado": "OCUPADO"`.

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 403 | `NO_AUTORIZADO` | Otro rol. |
| 404 | `NO_ENCONTRADO` | `"El viaje no existe."` |
| 409 | `VIAJE_NO_DISPONIBLE` | Ya asignado o cancelado → `"El viaje ya no está disponible para ser aceptado."` |
| 409 | `CHOFER_OCUPADO` | `"El chofer ya tiene un viaje activo."` |
| 409 | `CHOFER_NO_ELEGIBLE` | Sin perfil, inhabilitado, no disponible o sin ubicación reciente. Se revalida dentro de la transacción. |

#### `POST /viajes/{id}/en-camino`

- **Roles:** `CHOFER`. Por recurso: solo el **chofer asignado**.
- **Descripción:** transición `ASIGNADO → CHOFER_EN_CAMINO`. Bloquea la fila del
  viaje y valida el estado de origen en el dominio antes de actualizar; no usa
  `UPDATE ... WHERE estado = origen`.
- **Cuerpo:** ninguno.
- **Éxito:** `200 OK` con `{ "viaje": { … } }`; `iniciadoEn` sigue en `null`.
- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `id` no es UUID. |
| 403 | `NO_AUTORIZADO` | Otro rol o chofer no asignado → `"Solo el chofer asignado puede marcar este viaje en camino."` |
| 404 | `NO_ENCONTRADO` | `"El viaje no existe."` |
| 409 | `TRANSICION_INVALIDA` | Origen distinto de `ASIGNADO` → `"Solo un viaje asignado puede marcarse en camino."` |

#### `POST /viajes/{id}/iniciar`

- **Roles:** `CHOFER`. Por recurso: solo el **chofer asignado**.
- **Descripción:** transición `CHOFER_EN_CAMINO → EN_CURSO`; fija `iniciadoEn`
  con el reloj del servidor. Serializa por la fila del viaje y valida en el
  dominio antes de actualizar.
- **Cuerpo:** ninguno.
- **Éxito:** `200 OK` con `{ "viaje": { … } }`, por ejemplo:

```json
{
  "viaje": {
    "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "choferId": "7c9e4b21-2d3f-4a8b-b6c5-1e0f9d8a2b02",
    "estado": "EN_CURSO",
    "asignadoEn": "2026-11-12T00:18:36.937Z",
    "iniciadoEn": "2026-11-12T00:20:10.120Z",
    "cerradoEn": null
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `id` no es UUID. |
| 403 | `NO_AUTORIZADO` | Otro rol o chofer no asignado → `"Solo el chofer asignado puede iniciar este viaje."` |
| 404 | `NO_ENCONTRADO` | `"El viaje no existe."` |
| 409 | `TRANSICION_INVALIDA` | Origen distinto de `CHOFER_EN_CAMINO` → `"Solo un viaje con el chofer en camino puede iniciarse."` |

#### `POST /viajes/{id}/cancelar`

- **Roles:** `PASAJERO`, `CHOFER` u `OPERADOR_SOPORTE`. Por recurso: el
  **pasajero dueño**, el **chofer asignado** o **cualquier operador de soporte**
  (RF-15). El administrador no puede cancelar: solo mira.
- **Descripción:** el estado final lo decide quién cancela:

| Actor | Puede cancelar desde | Estado final |
|---|---|---|
| Pasajero dueño | `SOLICITADO`, `ASIGNADO`, `CHOFER_EN_CAMINO` | `CANCELADO_POR_PASAJERO` |
| Chofer asignado | `ASIGNADO`, `CHOFER_EN_CAMINO` | `CANCELADO_POR_CHOFER` |
| Operador de soporte | `SOLICITADO`, `ASIGNADO`, `CHOFER_EN_CAMINO`, **`EN_CURSO`** | `CANCELADO_POR_SOPORTE` |

  Soporte es el único que puede cortar un viaje `EN_CURSO`, para que ningún viaje
  quede trabado. Si había chofer, se libera en la misma transacción y `choferId`
  se conserva como historial. **Cancelar nunca genera cobro.** `canceladoPorId`
  es el usuario que canceló.
- **Cuerpo:**

```json
{ "motivo": "Cambié de planes" }
```

`motivo`: obligatorio, no vacío y de hasta 500 caracteres. Se valida en HTTP
(Zod) y en el dominio (`DATOS_INVALIDOS`); en la base la columna es
`VARCHAR(500)` con check de no nulo para los estados cancelados, pero **sin
check de no vacío**. Superar 500 caracteres lo rechazan el dominio y la base
(`22001`).

- **Éxito:** `200 OK`

```json
{
  "viaje": {
    "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "pasajeroId": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
    "origen": { "lat": -34.6037, "lng": -58.3816 },
    "destino": { "lat": -34.5889, "lng": -58.4306 },
    "distanciaEstimadaM": 4777,
    "precioFijadoCentavos": 338850,
    "cotizacionId": null,
    "multiplicadorFijado": "1.0000",
    "choferId": "7c9e4b21-2d3f-4a8b-b6c5-1e0f9d8a2b02",
    "estado": "CANCELADO_POR_PASAJERO",
    "solicitadoEn": "2026-11-12T00:18:36.675Z",
    "asignadoEn": "2026-11-12T00:18:36.937Z",
    "cerradoEn": "2026-11-12T00:18:37.309Z",
    "canceladoPorId": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
    "motivoCancelacion": "Cambié de planes"
  }
}
```

- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | Sin `motivo` → `"Datos inválidos: motivo: Invalid input: expected string, received undefined"` (mensaje por defecto de Zod, §8, D20); vacío o >500 caracteres. |
| 403 | `NO_AUTORIZADO` | Administrador → `"No tenés permiso para realizar esta operación."` (por rol). |
| 403 | `NO_AUTORIZADO` | Otro pasajero u otro chofer → `"No tenés permiso para cancelar este viaje."` (por recurso). Un chofer sobre un viaje `SOLICITADO` también recibe `403`, porque no tiene vínculo como asignado. |
| 404 | `NO_ENCONTRADO` | `"El viaje no existe."` |
| 409 | `TRANSICION_INVALIDA` | Ya cancelado → `"El viaje ya no puede cancelarse en su estado actual."`; chofer en `EN_CURSO` → `"El viaje ya no puede cancelarse por el chofer en su estado actual."`; pasajero en `EN_CURSO` → la misma regla del pasajero; soporte sobre un viaje terminado. |

Ejemplo real de soporte cancelando un viaje solicitado:

```json
{
  "viaje": {
    "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "estado": "CANCELADO_POR_SOPORTE",
    "choferId": null,
    "cerradoEn": "2026-11-28T04:40:33.196Z",
    "canceladoPorId": "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d04",
    "motivoCancelacion": "Pedido duplicado"
  }
}
```

#### `GET /viajes`

- **Roles:** `PASAJERO` y `CHOFER`. Por recurso: solo los viajes donde el
  solicitante **participa**, como pasajero o como chofer asignado (RF-14). Nunca
  viajes ajenos. Soporte y administración usan `GET /viajes/activos` o
  `GET /viajes/{id}`.
- **Descripción:** historial propio, del más nuevo al más viejo (`solicitadoEn` y
  después `id`), en cualquier estado.
- **Parámetros de consulta** (estrictos: uno no declarado da `400`):

| Parámetro | Tipo | Reglas |
|---|---|---|
| `limite` | entero | 1 a 100, por defecto 20. |
| `cursor` | texto | Opcional. El `siguienteCursor` de la página anterior, tal cual. |
| `estado` | texto | Opcional. Un estado del viaje (por ejemplo, `FINALIZADO`). |

- **Paginación por cursor:** la respuesta trae `siguienteCursor`. Si es `null`, no
  hay más páginas; si no, se pide `GET /viajes?cursor=<siguienteCursor>`. El cursor
  es **opaco**: codifica en base64url la posición (`solicitadoEn`, `id`) del último
  viaje mostrado, y la página siguiente devuelve los viajes estrictamente
  anteriores. A diferencia de `OFFSET`, no repite ni saltea viajes si entran
  viajes nuevos mientras se pagina, y la base salta directo a la posición con los
  índices `viajes_pasajero_historial_idx` y `viajes_chofer_historial_idx`
  (migración `014`), sin leer las páginas anteriores.
- **Éxito:** `200 OK` (ejemplo real, `?limite=2`; se muestra un viaje):

```json
{
  "viajes": [
    {
      "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
      "pasajeroId": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
      "origen": { "lat": -34.6037, "lng": -58.3816 },
      "destino": { "lat": -34.6097, "lng": -58.3925 },
      "distanciaEstimadaM": 1200,
      "precioFijadoCentavos": 160000,
      "cotizacionId": null,
      "multiplicadorFijado": "1.0000",
      "choferId": null,
      "estado": "SOLICITADO",
      "solicitadoEn": "2026-11-28T04:40:33.148Z",
      "asignadoEn": null,
      "iniciadoEn": null,
      "cerradoEn": null,
      "canceladoPorId": null,
      "motivoCancelacion": null
    }
  ],
  "siguienteCursor": "eyJ0IjoiMjAyNi0xMS0yOFQwNDo0MDozMy4xMzJaIiwiaWQiOiI2ZWE0NjhlMC01OTFkLTRiZDctOGViMy01MTdkYjZkNDVmYzYifQ"
}
```

- **Errores:**

| HTTP | Código | Causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | Cursor inválido → `"El cursor no es válido."`; `limite` fuera de rango; `estado` inexistente; parámetro no declarado. |
| 401 | `NO_AUTENTICADO` | Sin token. |
| 403 | `NO_AUTORIZADO` | Soporte o administrador → `"El historial es solo para pasajeros y choferes."` |

#### `GET /viajes/activos`

- **Roles:** `OPERADOR_SOPORTE` (para atender reclamos y cancelar) y
  `ADMINISTRADOR` (solo lectura).
- **Descripción:** viajes `SOLICITADO`, `ASIGNADO`, `CHOFER_EN_CAMINO` y
  `EN_CURSO` de todo el sistema, del más nuevo al más viejo (RF-15). No incluye
  ubicaciones (RF-21).
- **Parámetros de consulta:** `limite` y `cursor`, con las mismas reglas que
  `GET /viajes`.
- **Éxito:** `200 OK` con `{ "viajes": [ … ], "siguienteCursor": "…" | null }`.
- **Errores:** `400 DATOS_INVALIDOS` (parámetros), `401`, `403 NO_AUTORIZADO`
  (pasajero o chofer → `"Solo soporte y administración ven los viajes activos."`).

#### `POST /viajes/{id}/finalizar`

- **Roles:** `CHOFER`. Por recurso: solo el **chofer asignado**.
- **Cabeceras:** `Idempotency-Key` obligatoria (§3).
- **Descripción:** finaliza un viaje **`EN_CURSO`** (`EN_CURSO → FINALIZADO`),
  libera al chofer y registra y ejecuta el cobro simulado, todo en una sola
  transacción. Desde `ASIGNADO` o `CHOFER_EN_CAMINO` se rechaza con
  `409 TRANSICION_INVALIDA`; ya no se acepta el origen `ASIGNADO` legacy. El
  servidor calcula `distanciaRealM` con los puntos `EN_CURSO` del recorrido (si
  hay menos de dos, usa `distanciaEstimadaM`) y `tiempoRealS` como
  `cerradoEn − iniciadoEn`. La tarifa final se calcula con la misma función de la
  estimación, la tarifa de la cotización y el `multiplicadorFijado`, y nunca
  supera `precioFijadoCentavos` (opción A de `docs/modelo.md` §7.3); la demanda,
  la regla y la tarifa vigentes al finalizar no participan. El cobro usa esa
  tarifa final. Los viajes legacy sin `cotizacionId` conservan
  `precioFijadoCentavos`. El cliente no envía importes. El simulador genera una
  referencia determinista `SIM-<viajeId>`.
- **Cuerpo:** ninguno.
- **Éxito:** `200 OK`

```json
{
  "viaje": {
    "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "pasajeroId": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
    "origen": { "lat": -34.6037, "lng": -58.3816 },
    "destino": { "lat": -34.5889, "lng": -58.4306 },
    "distanciaEstimadaM": 4777,
    "precioFijadoCentavos": 338850,
    "cotizacionId": null,
    "multiplicadorFijado": "1.0000",
    "choferId": "7c9e4b21-2d3f-4a8b-b6c5-1e0f9d8a2b02",
    "estado": "FINALIZADO",
    "solicitadoEn": "2026-11-18T22:40:14.779Z",
    "asignadoEn": "2026-11-18T22:40:14.826Z",
    "iniciadoEn": "2026-11-18T22:40:14.860Z",
    "cerradoEn": "2026-11-18T22:40:14.885Z",
    "distanciaRealM": 4777,
    "tiempoRealS": 0,
    "tarifaFinalCentavos": 338850,
    "canceladoPorId": null,
    "motivoCancelacion": null
  },
  "cobro": {
    "id": "b8c9d0e1-f2a3-4b4c-9d5e-6f7a8b9c0d50",
    "viajeId": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "montoCentavos": 338850,
    "estado": "COBRADO",
    "creadoEn": "2026-11-18T22:40:14.885Z",
    "cobradoEn": "2026-11-18T22:40:14.888Z",
    "referencia": "SIM-5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10"
  }
}
```

Después, `GET /choferes/yo` del chofer devuelve `"viajeActivoId": null`.

- **Reintento con la misma clave:** `200 OK`, cabecera `Idempotency-Replayed: true` y la misma respuesta guardada (viaje y cobro).
- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `CLAVE_DE_IDEMPOTENCIA_REQUERIDA` | `"La cabecera Idempotency-Key es obligatoria para finalizar un viaje y cobrar."` |
| 403 | `NO_AUTORIZADO` | Un pasajero → `"No tenés permiso para realizar esta operación."` (por rol). |
| 403 | `NO_AUTORIZADO` | Otro chofer, o un viaje todavía `SOLICITADO` → `"Solo el chofer asignado puede finalizar este viaje."` (por recurso; D27 sigue abierta: se valida chofer antes que estado, por eso es 403 y no 409). |
| 404 | `NO_ENCONTRADO` | `"El viaje no existe."` |
| 409 | `TRANSICION_INVALIDA` | Origen no `EN_CURSO` (por ejemplo `ASIGNADO`, `CHOFER_EN_CAMINO` o ya finalizado con otra clave) → `"Solo un viaje en curso puede finalizarse."` |
| 409 | `CLAVE_REUTILIZADA_CON_OTRO_CONTENIDO` | La clave se usó para finalizar otro viaje. |

#### `GET /viajes/{id}/cobro`

- **Roles:** autenticado. Por recurso: el **pasajero del viaje**, el **chofer asignado**, `OPERADOR_SOPORTE` o `ADMINISTRADOR`.
- **Éxito:** `200 OK` con `{ "cobro": { … } }`, con la forma del cobro de `POST /viajes/{id}/finalizar`.
- **Errores:**

| HTTP | Código | Ejemplo de causa |
|---:|---|---|
| 400 | `DATOS_INVALIDOS` | `id` no es UUID. |
| 403 | `NO_AUTORIZADO` | Un chofer que no es el asignado → `"No tenés permiso para ver este cobro."` |
| 404 | `NO_ENCONTRADO` | `"El viaje no existe."` o, si no está finalizado, `"El viaje todavía no tiene un cobro registrado."` |

### 4.5 Rutas inexistentes

Cualquier método o ruta no declarados responde:

```json
{
  "error": {
    "codigo": "RECURSO_NO_ENCONTRADO",
    "mensaje": "El recurso solicitado no existe."
  },
  "requestId": "8d3b6c1e-2f4a-4b5c-9d6e-7f8a9b0c1d2e"
}
```

### 4.6 Salud (`/health` y `/ready`)

#### `GET /health`

- **Roles:** público. **Liveness:** solo confirma que el proceso responde. Lo usa el healthcheck de Docker.
- **Éxito:** `200 OK`

```json
{
  "estado": "ok",
  "tipo": "liveness",
  "fecha": "2026-11-12T00:18:33.525Z"
}
```

#### `GET /ready`

- **Roles:** público. **Readiness:** ejecuta en paralelo cada chequeo de dependencias, con tiempo máximo `READINESS_TIMEOUT_MS` (3 s por defecto).
- **Éxito:** `200 OK`

```json
{
  "estado": "listo",
  "tipo": "readiness",
  "chequeos": {
    "baseDeDatos": { "ok": true },
    "usuarios": { "ok": true },
    "choferes": { "ok": true },
    "viajes": { "ok": true },
    "cobros": { "ok": true },
    "vehiculos": { "ok": true },
    "ubicaciones": { "ok": true },
    "zonas": { "ok": true },
    "tarifas": { "ok": true },
    "reglas": { "ok": true },
    "cotizaciones": { "ok": true },
    "idempotencia": { "ok": true },
    "reloj": { "ok": true }
  },
  "fecha": "2026-11-12T00:18:33.565Z"
}
```

- **Fallo:** `503 Service Unavailable` con la **misma forma** (no la de error), `"estado": "no_listo"` y `"ok": false` en los chequeos que fallaron.

---

## 5. Endpoints propuestos

Los bloques §5.2 y §5.3 ya están **implementados** en la rama E2, §5.5 quedó
**implementado** con RF-07/RF-22, §5.6 con RF-09/RF-10, §5.9 en E5 y el lado
Node de §5.10 con la integración Python, §5.7 con tiempo real y recorrido; el resto sigue
propuesto (E4 y E5). Cada tarjeta puede ajustar nombres o campos, pero cualquier
cambio se refleja aquí en el mismo PR. Valen las convenciones de §1: esquemas
estrictos, sin importes del cliente, montos en centavos, multiplicador como
texto, fechas en UTC.

### 5.1 Cuentas del personal

#### `POST /usuarios` — Propuesto — tarjeta E1 · RF-01 y base transversal

- **Roles:** `ADMINISTRADOR`.
- **Descripción:** crea cuentas de `OPERADOR_SOPORTE` o `ADMINISTRADOR`, que no se pueden autorregistrar (ADR-0003, Q7). Hoy solo las crea el seed.
- **Cuerpo:** `{ "email", "nombre", "contrasena", "rol" }`, con `rol` en `OPERADOR_SOPORTE` o `ADMINISTRADOR`.
- **Éxito:** `201 Created` con `{ "usuario": { … } }`.
- **Errores:** `400 DATOS_INVALIDOS`, `403 NO_AUTORIZADO`, `409 EMAIL_YA_REGISTRADO`.

### 5.2 Zonas, tarifas y reglas de multiplicador

**Implementado — tarjeta E2 · RF-23 + RF-16.** Montado en `/admin/configuracion`.
**Solo `ADMINISTRADOR`**, tanto para leer como para escribir: lo comprueba el
middleware de rol y lo vuelve a validar el caso de uso. No hay
`GET /zonas/{id}` ni `GET /zonas/{id}/multiplicador`: la medición de demanda se
guarda como parte de cada cotización (§5.3).

El `criterio` de una zona es `{ "tipo": "POLIGONO", "puntos": [{ "lat", "lng" }, …] }`
(mínimo tres puntos) y se convierte a `geography(Polygon, 4326)` en PostgreSQL,
según ADR-0006. Las zonas no se borran: se desactivan.

#### `GET /admin/configuracion/zonas`

- **Éxito:** `200 OK` con `{ "zonas": [ { "id", "nombre", "criterio", "activa", "creadaEn" } ] }`.
- **Errores:** `401 NO_AUTENTICADO`, `403 NO_AUTORIZADO`.

#### `POST /admin/configuracion/zonas`

- **Cuerpo:** `{ "nombre", "criterio" }`; `activa` es opcional y por defecto `true`.
- **Éxito:** `201 Created` con `{ "zona": { … } }`.
- **Errores:** `400 DATOS_INVALIDOS`, `409 NOMBRE_YA_REGISTRADO`, `409 ZONAS_SUPERPUESTAS`.

#### `PATCH /admin/configuracion/zonas/{id}`

- **Cuerpo:** al menos uno de `{ "nombre"?, "criterio"?, "activa"? }`. Permite
  desactivar (`"activa": false`) y reactivar la zona.
- **Éxito:** `200 OK` con `{ "zona": { … } }`.
- **Errores:** `400 DATOS_INVALIDOS`, `404 NO_ENCONTRADO`, `409 NOMBRE_YA_REGISTRADO`,
  `409 ZONAS_SUPERPUESTAS`.

#### Tarifas: `/admin/configuracion/tarifas`

`GET /tarifas`, `POST /tarifas`, `PATCH /tarifas/{id}` y
`POST /tarifas/{id}/publicar`.

- **Ciclo:** se crea un **borrador**, se edita y se **publica**. La versión la
  asigna la base; `publicar` no acepta `vigenteDesde` del cliente: usa una sola
  marca del reloj del servidor para `vigenteDesde`, `publicadaEn` y `creadaEn`.
  Una versión publicada no cambia nunca (I12); cambiarla es publicar otra.
- **Cuerpo de borrador / edición:**

```json
{
  "baseCentavos": 100000,
  "porKmCentavos": 50000,
  "porMinutoCentavos": 10000,
  "precioMaximoCentavos": 1000000
}
```

- **Éxito:** `201 Created` (borrador) o `200 OK`, con
  `{ "tarifa": { "id", "estado", "version", "baseCentavos", "porKmCentavos", "porMinutoCentavos", "precioMaximoCentavos", "vigenteDesde", "publicadaPorId", "publicadaEn", "creadaEn" } }`.
- **Errores:** `400 DATOS_INVALIDOS` (por ejemplo, `precioMaximoCentavos` menor
  que `baseCentavos`), `404 NO_ENCONTRADO`, `409 VERSION_YA_PUBLICADA`.

#### Reglas: `/admin/configuracion/reglas`

`GET /reglas`, `POST /reglas`, `PATCH /reglas/{id}` y `POST /reglas/{id}/publicar`.

- **Ciclo y roles:** iguales a las tarifas.
- **Cuerpo de borrador / edición:**

```json
{
  "umbralInferior": "0.5",
  "umbralSuperior": "3",
  "multiplicadorMinimo": "1",
  "multiplicadorMaximo": "2",
  "escalaMultiplicador": 2
}
```

Los decimales viajan como texto (0 a 4 lugares). Reglas: `umbralSuperior` mayor
que `umbralInferior`; `multiplicadorMinimo` entre `"1"` y el máximo. La fórmula
es siempre `LINEAL_POR_TRAMOS` y no se envía en el cuerpo.

- **Cuerpo de publicación:** opcional, `{ "motivo": "Hora pico de diciembre" }`.
  `vigenteDesde` y `publicadaEn` los fija el servidor.
- **Éxito:** `201 Created` (borrador) o `200 OK` con `{ "regla": { … } }`.
- **Errores:** los mismos que las tarifas.

#### `POST /admin/simulaciones/regla-multiplicador`

**Implementado** (tarjeta E4 · Simulador, carga y mediciones; ADR-0008).

- **Roles:** `ADMINISTRADOR`.
- **Descripción:** «¿Cuánto se hubiera cobrado con esta regla?». Recalcula cada viaje `FINALIZADO` con cotización cuyo `cerradoEn` cae en `[desde, hasta)`, con la regla propuesta y las entradas guardadas en su cotización (solicitudes, choferes disponibles, distancia, tiempo y tarifa usada). Usa las mismas funciones que la cotización: con la regla vigente, `diferenciaCentavos` da `0`. **No publica ni guarda nada.** Corre en un worker thread para no bloquear el event loop.
- **Cuerpo:**

```json
{
  "regla": {
    "umbralInferior": "0.5",
    "umbralSuperior": "3",
    "multiplicadorMinimo": "1.5",
    "multiplicadorMaximo": "3",
    "escalaMultiplicador": 2
  },
  "desde": "2026-11-29T17:43:32.028Z",
  "hasta": "2026-12-01T17:43:32.028Z"
}
```

`regla` usa el mismo esquema que el borrador de §5.2. `desde` y `hasta` son ISO-8601 con zona horaria; el rango máximo es `SIMULACION_RANGO_MAX_DIAS` (366). `estrategia` es opcional: `WORKER` (por defecto) o `BLOQUEANTE`, que corre en el hilo principal y solo se acepta con `SIMULACION_PERMITIR_BLOQUEANTE=true`, para medir.

- **Éxito:** `200 OK` (respuesta real de la app en memoria con tres viajes):

```json
{
  "simulacion": {
    "desde": "2026-11-29T17:43:32.028Z",
    "hasta": "2026-12-01T17:43:32.028Z",
    "estrategia": "WORKER",
    "regla": {
      "umbralInferior": "0.5",
      "umbralSuperior": "3",
      "multiplicadorMinimo": "1.5",
      "multiplicadorMaximo": "3",
      "escalaMultiplicador": 2
    },
    "viajes": 3,
    "recaudacionActualCentavos": 527151,
    "recaudacionSimuladaCentavos": 790725,
    "diferenciaCentavos": 263574,
    "viajesConMultiplicadorActual": 0,
    "viajesConMultiplicadorSimulado": 3,
    "porZona": [
      {
        "zonaId": "00000000-0000-4000-8000-000000000001",
        "viajes": 3,
        "recaudacionActualCentavos": 527151,
        "recaudacionSimuladaCentavos": 790725
      }
    ],
    "duracionMs": 30
  }
}
```

`duracionMs` es el tiempo del cálculo (sin la lectura de la base); sirve para las mediciones.

- **Errores:** `400 DATOS_INVALIDOS` (regla inválida, rango inválido, estrategia `BLOQUEANTE` deshabilitada o campos de más), `401 NO_AUTENTICADO`, `403 NO_AUTORIZADO`, `429 DEMASIADAS_SOLICITUDES` (comparte el contador «de viajes», §7.1), `503 SIMULACION_OCUPADA` (ya hay `SIMULACION_MAX_CONCURRENTES` en curso) y `503 SIMULACION_TIEMPO_AGOTADO` (superó `SIMULACION_TIMEOUT_MS`).

### 5.3 Cotización y confirmación

**Implementado — tarjeta E2 · RF-04 + RF-17 + RF-05 + RF-18 + RF-19.**
Implementa ADR-0005. El flujo nuevo es
`POST /cotizaciones` → `POST /cotizaciones/{id}/confirmar`; `POST /viajes`
permanece como ruta legacy/provisional y no se eliminó en esta entrega.

Al cotizar, el servidor estima distancia y tiempo (Haversine), busca la zona
activa del origen, cuenta solicitudes y choferes disponibles, calcula el
multiplicador con aritmética exacta y guarda todo como foto inmutable (I11).
Ningún importe ni multiplicador lo envía el cliente.

- **Solicitudes que cuentan:** viajes con origen en la zona en estado
  `SOLICITADO`, `ASIGNADO`, `CHOFER_EN_CAMINO` o `EN_CURSO`, con
  `solicitadoEn >= ahora - DEMANDA_VENTANA_MS` (300 000 ms por defecto).
- **Choferes que cuentan:** habilitados, disponibles, sin viaje activo y con
  ubicación vigente (`UBICACION_VIGENCIA_MS`) dentro de la zona.
- **Trazabilidad:** la cotización guarda conteos, `reglaId` y `reglaVersion`,
  `tarifaId` y `tarifaVersion`, `multiplicador`, `precioCentavos` y
  `parametrosConteo`. Los id y los parámetros se guardan para auditoría, pero la
  respuesta pública solo expone las versiones y los conteos.

#### `POST /cotizaciones`

- **Roles:** `PASAJERO`.
- **Cuerpo:**

```json
{
  "origen": { "lat": -34.6037, "lng": -58.3816 },
  "destino": { "lat": -34.5889, "lng": -58.4306 }
}
```

- **Éxito:** `201 Created`

```json
{
  "cotizacion": {
    "id": "f3a4b5c6-d7e8-4f9a-8b0c-1d2e3f4a5b30",
    "pasajeroId": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
    "origen": { "lat": -34.6037, "lng": -58.3816 },
    "destino": { "lat": -34.5889, "lng": -58.4306 },
    "distanciaEstimadaM": 4777,
    "tiempoEstimadoS": 840,
    "zonaId": "e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a20",
    "solicitudesUsadas": 12,
    "choferesDisponiblesUsados": 8,
    "reglaVersion": 3,
    "tarifaVersion": 2,
    "multiplicador": "1.25",
    "precioCentavos": 458563,
    "calculadaEn": "2026-11-20T18:30:00.000Z",
    "venceEn": "2026-11-20T18:35:00.000Z",
    "estado": "VIGENTE"
  }
}
```

- **Errores:** `400 DATOS_INVALIDOS`, `403 NO_AUTORIZADO`, `422 FUERA_DE_COBERTURA`,
  `503 CONFIGURACION_INCOMPLETA`, `429 DEMASIADAS_SOLICITUDES` (§7.1).

#### `GET /cotizaciones`

- **Roles:** `PASAJERO`.
- **Éxito:** `200 OK` con `{ "cotizaciones": [ … ] }`, solo las propias, con el
  `estado` efectivo calculado según la hora del servidor.

#### `GET /cotizaciones/{id}`

- **Roles:** autenticado. Por recurso: `PASAJERO` (propio), `OPERADOR_SOPORTE` o
  `ADMINISTRADOR`.
- **Éxito:** `200 OK` con `{ "cotizacion": { … } }`. El `estado` es el **efectivo**:
  una cotización vigente con `ahora ≥ venceEn` se devuelve como `VENCIDA`.
- **Errores:** `400 DATOS_INVALIDOS`, `403 NO_AUTORIZADO`, `404 NO_ENCONTRADO`.

#### `POST /cotizaciones/{id}/confirmar`

- **Roles:** `PASAJERO`. Por recurso: solo el **dueño** de la cotización.
- **Cabeceras:** `Idempotency-Key` obligatoria (§3).
- **Descripción:** convierte la cotización vigente en un viaje `SOLICITADO` con
  un `UPDATE` condicional sobre `estado = 'VIGENTE' AND vence_en > ahora`, en una
  sola transacción. `precioFijadoCentavos` y `multiplicadorFijado` se **copian de
  la cotización**: el pasajero paga exactamente el precio que vio, aunque la
  demanda haya cambiado. Dispara la búsqueda de ofertas después de confirmar la
  transacción (E3 · RF-07); si esa búsqueda falla, el barrido la retoma.
- **Cuerpo:** vacío. La ruta no valida campos adicionales; el precio nunca se
  toma del cliente.
- **Éxito:** `201 Created`

```json
{
  "viaje": {
    "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "pasajeroId": "3f1c2a9e-5b7d-4c11-9a2e-0d4b6f8e1a01",
    "cotizacionId": "f3a4b5c6-d7e8-4f9a-8b0c-1d2e3f4a5b30",
    "precioFijadoCentavos": 458563,
    "multiplicadorFijado": "1.25",
    "choferId": null,
    "estado": "SOLICITADO",
    "solicitadoEn": "2026-11-20T18:31:10.000Z"
  }
}
```

- **Reintento con la misma clave y la misma cotización:** `200 OK` con
  `Idempotency-Replayed: true` y el viaje original, aunque la demanda cambió.
- **Confirmaciones simultáneas:** la fila de la cotización se bloquea
  (`SELECT ... FOR UPDATE`) antes de buscar la clave, así que se ejecutan de a
  una. Con la **misma** clave, todas reciben el mismo viaje; con claves
  **distintas**, una crea el viaje y las demás reciben
  `409 COTIZACION_YA_CONFIRMADA`. Nunca se crean dos viajes (además, la base tiene
  `viajes.cotizacion_id` único).
- **Carrera con el recálculo (RF-19):** cotizar de nuevo o publicar una regla nueva
  mientras se confirma no altera el viaje: queda con el precio y el multiplicador
  de la cotización confirmada. Lo prueban los tests de
  `tests/integration/postgres/cotizaciones.test.js` en los dos órdenes y a la vez.
- **Errores:**

| HTTP | Código | Causa |
|---:|---|---|
| 400 | `CLAVE_DE_IDEMPOTENCIA_REQUERIDA` | Falta la cabecera. |
| 400 | `DATOS_INVALIDOS` | El identificador de la cotización no es UUID. |
| 403 | `NO_AUTORIZADO` | No es el dueño (otro rol o recurso ajeno). |
| 404 | `NO_ENCONTRADO` | La cotización no existe. |
| 409 | `COTIZACION_YA_CONFIRMADA` | Ya generó un viaje (con otra clave). |
| 409 | `CLAVE_REUTILIZADA_CON_OTRO_CONTENIDO` | La clave se usó para confirmar otra cotización. |
| 410 | `COTIZACION_VENCIDA` | `ahora ≥ venceEn`. |

### 5.4 Vehículo y ubicación del chofer

`GET` y `PUT /choferes/yo/vehiculo` y `PUT /choferes/yo/ubicacion` **ya existen** (§4.3). Quedan propuestos:

#### `GET /choferes/{usuarioId}` — Propuesto — tarjeta E5 · historial y soporte

- **Roles:** `OPERADOR_SOPORTE`, `ADMINISTRADOR`.
- **Descripción:** perfil operativo y vehículo de cualquier chofer. Los casos de uso `obtener-perfil-chofer.js` y `obtener-vehiculo.js` ya admiten al administrador y a soporte; falta la ruta.
- **Éxito:** `200 OK` con `{ "chofer": { … }, "vehiculo": { … } | null }`.

#### Recorrido histórico — implementado (RF-20, ADR-0009)

Con un viaje en seguimiento, `PUT /choferes/yo/ubicacion` también agrega un punto al recorrido (fase `ACERCAMIENTO` o `EN_CURSO`) en una tabla aparte, para no agrandar el índice de la ubicación vigente, y publica la posición por el canal de tiempo real. Detalle en §5.7.

### 5.5 Ofertas y asignación

Todas: **implementadas en E3 · RF-07 + RF-22**. La búsqueda es **secuencial**:
cada viaje tiene como máximo una oferta `PENDIENTE` a la vez; al rechazarla o
vencerla, el servidor ofrece al siguiente candidato. El vencimiento corre en el
servidor mediante un barrido periódico (`OFERTA_BARRIDO_MS`), aunque el cliente
esté cerrado. Si no quedan candidatos o vence la última oferta, el viaje pasa a
`SIN_CHOFERES_DISPONIBLES` (RF-22). El flujo directo
`GET /viajes/disponibles` + `POST /viajes/{id}/aceptar` se conserva y es
coherente con las ofertas (§8, D2).

Los candidatos de cada oferta salen del puerto `BuscadorDeChoferesCercanos`, **ya implementado** con PostGIS (RF-06): devuelve hasta `BUSQUEDA_MAX_CANDIDATOS` (10) choferes elegibles dentro de `BUSQUEDA_RADIO_M` (5000 m), del más cercano al más lejano. Medición en `docs/mediciones.md` §1.

Forma de la oferta:

```json
{
  "id": "a7b8c9d0-e1f2-4a3b-8c4d-5e6f7a8b9c40",
  "viajeId": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
  "choferId": "7c9e4b21-2d3f-4a8b-b6c5-1e0f9d8a2b02",
  "orden": 1,
  "estado": "PENDIENTE",
  "creadaEn": "2026-11-20T18:31:11.000Z",
  "venceEn": "2026-11-20T18:31:41.000Z",
  "respondidaEn": null,
  "viaje": {
    "origen": { "lat": -34.6037, "lng": -58.3816 },
    "destino": { "lat": -34.5889, "lng": -58.4306 },
    "distanciaEstimadaM": 4777,
    "precioFijadoCentavos": 458563,
    "multiplicadorFijado": "1.25"
  }
}
```

El resumen `viaje` no incluye datos personales del pasajero.

`venceEn` se fija con `OFERTA_VIGENCIA_MS` (30 s por defecto). Un viaje que
nunca tuvo ofertas se reintenta hasta `OFERTA_BUSQUEDA_TOTAL_MS` (120 s por
defecto) antes de cerrarse; si ya tuvo ofertas y se agotan los candidatos, se
cierra de inmediato. Al arrancar se valida que
`OFERTA_BUSQUEDA_TOTAL_MS >= OFERTA_VIGENCIA_MS`.

#### `GET /ofertas`

- **Roles:** `CHOFER` (solo las propias).
- **Parámetros de consulta:** `estado` (por defecto `PENDIENTE`).
- **Éxito:** `200 OK` con `{ "ofertas": [ … ] }`. Las ofertas con `ahora ≥ venceEn` se informan como `VENCIDA` aunque el proceso de vencimiento no haya corrido. El parámetro `estado` filtra por el estado **persistido**: el listado por defecto (`PENDIENTE`) incluye ofertas vencidas con `estado: "VENCIDA"`, mientras que `estado=VENCIDA` solo devuelve las ya persistidas por el barrido. En todos los casos el campo `estado` de la respuesta es el estado efectivo.

#### `POST /ofertas/{id}/aceptar`

- **Roles:** `CHOFER`. Por recurso: solo el **destinatario** de la oferta.
- **Descripción:** acepta la oferta y asigna el viaje, en una transacción con orden de bloqueo viaje → oferta → chofer (ADR-0004). La oferta pasa a `ACEPTADA`; las ofertas pendientes restantes del viaje, si las hubiera, pasan a `ANULADA` (o a `VENCIDA` si su plazo ya terminó).
- **Cuerpo:** ninguno.
- **Éxito:** `200 OK` con `{ "oferta": { …, "estado": "ACEPTADA" }, "viaje": { …, "estado": "ASIGNADO" } }`.
- **Errores:**

| HTTP | Código | Causa |
|---:|---|---|
| 403 | `NO_AUTORIZADO` | No es el destinatario. |
| 404 | `NO_ENCONTRADO` | La oferta no existe. |
| 409 | `OFERTA_NO_PENDIENTE` | Ya respondida o anulada (también al repetir la aceptación). |
| 409 | `VIAJE_NO_DISPONIBLE` | El viaje ya no está `SOLICITADO`. |
| 409 | `CHOFER_OCUPADO` / `CHOFER_NO_ELEGIBLE` | Se revalida al aceptar. |
| 410 | `OFERTA_VENCIDA` | `ahora ≥ venceEn`. |

#### `POST /ofertas/{id}/rechazar`

- **Roles:** `CHOFER` (destinatario).
- **Éxito:** `200 OK` con `{ "oferta": { …, "estado": "RECHAZADA" } }`. La búsqueda sigue con el próximo candidato.
- **Errores:** `403`, `404`, `409 OFERTA_NO_PENDIENTE`, `410 OFERTA_VENCIDA`.

### 5.6 Transiciones del viaje

Las transiciones de esta sección **ya están implementadas** (§4.4); la tabla se
consolida aquí para facilitar la trazabilidad con `docs/modelo.md` §6.1. Todas
tienen **cuerpo vacío** (salvo la cancelación, que exige `motivo`), devuelven
`200 OK` con `{ "viaje": { … } }` y rechazan con `409 TRANSICION_INVALIDA` si el
estado de origen no es el exigido.

| Endpoint | Roles | Estado origen → destino | Estado |
|---|---|---|---|
| `POST /viajes/{id}/en-camino` | `CHOFER` asignado | `ASIGNADO` → `CHOFER_EN_CAMINO` | Implementado |
| `POST /viajes/{id}/iniciar` | `CHOFER` asignado | `CHOFER_EN_CAMINO` → `EN_CURSO` (fija `iniciadoEn`) | Implementado |
| `POST /viajes/{id}/finalizar` | `CHOFER` asignado | `EN_CURSO` → `FINALIZADO` (con `Idempotency-Key`) | Implementado; cobro con `precioFijadoCentavos` (D7) |
| `POST /viajes/{id}/cancelar` | `PASAJERO` dueño, `CHOFER` asignado u `OPERADOR_SOPORTE` | Según actor y estado (§4.4) | Implementado, con soporte (RF-15) |

El serialize se logra con `SELECT ... FOR UPDATE` sobre la fila del viaje y
validación de dominio antes del `UPDATE`, no con `UPDATE ... WHERE estado =
origen`. Desde un estado terminal, `asignar()` devuelve
`VIAJE_NO_DISPONIBLE`, no `TRANSICION_INVALIDA`: es la excepción deliberada de
ADR-0004 para la carrera aceptación-vs-cancelación.

**Carreras con cancelación (estado actual):**

- `marcarEnCamino` contra cancelación del pasajero **no** es «un solo ganador»:
  por D3 el pasajero puede cancelar desde `CHOFER_EN_CAMINO`. Si el chofer marca
  en camino primero, la cancelación posterior también puede completarse. El
  invariante es de **coherencia**: el estado final es `CHOFER_EN_CAMINO` con el
  chofer ocupado, o `CANCELADO_POR_PASAJERO` con el chofer libre; nunca un viaje
  cancelado con chofer ocupado.
- `finalizar` contra cancelación del chofer: por R10-04 el chofer **no** puede
  cancelar desde `EN_CURSO`, así que `finalizar` gana siempre; la rama «gana la
  cancelación» no es alcanzable hoy. No hay doble cobro y el chofer queda libre.
- `iniciar` o `finalizar` contra cancelación del pasajero: solo se admite la
  cancelación desde `CHOFER_EN_CAMINO`, por lo que `finalizar` no compite con
  ella en un origen válido; `iniciar` se serializa por la fila del viaje.

**Tarifa final (implementada en E4 · RF-12).** `finalizar` calcula
`distanciaRealM` sumando los puntos `EN_CURSO` del recorrido y `tiempoRealS`
como `cerradoEn − iniciadoEn`; con menos de dos puntos `EN_CURSO` usa
`distanciaEstimadaM` (Q9). La tarifa final reutiliza `calcularPrecio` con la
tarifa de la cotización y el `multiplicadorFijado`, y toma el menor entre el
resultado y `precioFijadoCentavos` (`docs/modelo.md` §7.3, opción A). Esos tres
campos están en la respuesta y el monto del cobro es la tarifa final. El cliente
no envía distancia, tiempo ni importes.

**Cancelación actor-aware.** Mantiene la ruta y el cuerpo `{ "motivo" }`
actuales; el caso de uso decide según el vínculo con el viaje, no según el rol:

| Actor | Estados en los que puede cancelar | Estado final |
|---|---|---|
| `PASAJERO` dueño | `SOLICITADO`, `ASIGNADO`, `CHOFER_EN_CAMINO` | `CANCELADO_POR_PASAJERO` |
| `CHOFER` asignado | `ASIGNADO`, `CHOFER_EN_CAMINO` | `CANCELADO_POR_CHOFER` |
| `OPERADOR_SOPORTE` | `SOLICITADO`, `ASIGNADO`, `CHOFER_EN_CAMINO`, `EN_CURSO` | `CANCELADO_POR_SOPORTE` (Q10, RF-15) |

En todos los casos el chofer se libera en la misma transacción y se
conserva `choferId` como historial. `motivo` se valida en HTTP y dominio; la
base exige no nulo en cancelados y `VARCHAR(500)`, pero no valida el vacío.
Las ofertas pendientes pasan a `ANULADA` (o a `VENCIDA` si su plazo ya había
terminado) en la misma transacción. Errores: `400 DATOS_INVALIDOS`,
`403 NO_AUTORIZADO`, `404 NO_ENCONTRADO`, `409 TRANSICION_INVALIDA`.

### 5.7 Ubicación del viaje y tiempo real

**Implementado** (tarjeta E4 · RF-21 + RF-11 + RF-20; ADR-0009). Configuración en `env.js`:

| Variable | Para qué | Por defecto |
|---|---|---|
| `RECORRIDO_DISTANCIA_MINIMA_M` | Distancia mínima al punto anterior para guardar uno nuevo en el recorrido. | `20` |
| `RECORRIDO_RETENCION_DIAS` | Días que se conserva el recorrido de un viaje cerrado. | `90` |
| `RECORRIDO_BARRIDO_MS` | Cada cuánto corre el barrido que borra los recorridos vencidos. | `3600000` (1 h) |
| `EVENTOS_HISTORIAL` | Eventos que se guardan por usuario para reenviar al reconectar. | `50` |
| `EVENTOS_LATIDO_MS` | Cada cuánto se manda un latido por cada stream. | `15000` |

#### `GET /viajes/{id}/ubicacion`

- **Roles:** solo **participantes**: `PASAJERO` dueño y `CHOFER` asignado, y solo mientras el viaje está activo (`ASIGNADO`, `CHOFER_EN_CAMINO` o `EN_CURSO`). Soporte y administrador se rechazan (RF-21, I10).
- **Éxito:** `200 OK`:

```json
{ "ubicacion": { "punto": { "lat": -34.6001, "lng": -58.3816 }, "actualizadaEn": "2026-11-30T18:40:14.000Z" } }
```

- **Errores:** `403 NO_AUTORIZADO` (no participante o viaje no activo), `404 NO_ENCONTRADO`, `404 UBICACION_NO_DISPONIBLE` (el chofer todavía no informó su ubicación).

#### `GET /viajes/{id}/recorrido`

- **Roles:** solo **participantes**, también después de terminado el viaje (hasta que la retención lo borra). Soporte y administrador se rechazan (Q14, resuelta con la propuesta del modelo).
- **Descripción:** puntos del recorrido en orden. `PUT /choferes/yo/ubicacion` agrega un punto cuando el chofer tiene un viaje en seguimiento, si es el primero, si cambió la fase o si se alejó al menos `RECORRIDO_DISTANCIA_MINIMA_M` del anterior. Fases: `ACERCAMIENTO` (`ASIGNADO` y `CHOFER_EN_CAMINO`) y `EN_CURSO`.
- **Éxito:** `200 OK`:

```json
{
  "puntos": [
    { "secuencia": 1, "fase": "ACERCAMIENTO", "punto": { "lat": -34.6037, "lng": -58.3816 }, "registradaEn": "2026-11-30T18:40:12.000Z" },
    { "secuencia": 2, "fase": "EN_CURSO", "punto": { "lat": -34.6001, "lng": -58.3816 }, "registradaEn": "2026-11-30T18:46:02.000Z" }
  ]
}
```

- **Errores:** `403 NO_AUTORIZADO`, `404 NO_ENCONTRADO`.

#### `GET /eventos` — canal de tiempo real (SSE)

- **Roles:** cualquier usuario autenticado, con el mismo JWT (`Authorization: Bearer`). Sin token: `401 NO_AUTENTICADO`.
- **Respuesta:** `200 OK` con `Content-Type: text/event-stream`. La conexión queda abierta.
- **Al conectar** llega siempre `estado.actual`, sin `id`: `{ "viajes": [{ "viaje", "ubicacionChofer" }], "ofertas": [] }` con los viajes activos del usuario, la ubicación del chofer si la hay y, si es chofer, sus ofertas pendientes.
- **Reconexión:** cada evento lleva `id`. El cliente lo manda en `Last-Event-ID` al reconectarse (el `EventSource` del navegador lo hace solo) y recibe, en este orden: los eventos que se perdió (si siguen en los últimos `EVENTOS_HISTORIAL`), `estado.actual` y los eventos posteriores. Un reinicio del servidor borra el historial, pero `estado.actual` igual deja al cliente al día.
- **Latido:** un comentario `: latido` cada `EVENTOS_LATIDO_MS`. **Apagado:** antes de cerrar, el servidor manda `cierre` y corta el stream.
- **Navegadores:** `EventSource` no permite mandar `Authorization`; se usa `fetch` con el stream de la respuesta (ADR-0009). El token nunca va en la URL.

Reglas de los eventos:

- Cada evento llega solo a quien puede leer el recurso por HTTP: los participantes del viaje (§6). Lo decide `application/services/eventos-de-viaje.js`.
- Se publican **después** de confirmar la transacción, nunca con filas bloqueadas (ADR-0004).
- Forma común: `{ "tipo", "ocurridoEn", "datos" }`.

| Evento | Cuándo | Destinatarios | `datos` |
|---|---|---|---|
| `oferta.creada` | La búsqueda le ofrece el viaje a un chofer. | Chofer destinatario | La oferta (§5.5). |
| `viaje.estado_cambiado` | Aceptar (directo u oferta), en camino, iniciar, finalizar o cancelar. | Pasajero y chofer asignado | `{ "viajeId", "estado", "choferId" }` |
| `viaje.ubicacion_chofer` | Cada envío de ubicación con el viaje en seguimiento (sin filtro de distancia). | Pasajero y chofer asignado | `{ "viajeId", "punto", "actualizadaEn" }` |
| `viaje.sin_choferes` | No quedan candidatos (RF-22). | Pasajero | `{ "viajeId" }` |
| `cobro.registrado` | Finalizar, la primera vez (no en un reintento con la misma clave). | Pasajero y chofer | `{ "viajeId", "cobroId", "montoCentavos", "estado" }` |

Respecto de la propuesta original: `viaje.estado_cambiado` no lleva `estadoAnterior` (la transición se lee del estado nuevo y el cliente ya tiene el anterior), y `oferta.anulada` y `oferta.vencida` quedan pendientes: el chofer se entera por `estado.actual` o `GET /ofertas`.

Ejemplo real del stream de un pasajero (`curl -N -H "Authorization: Bearer <token>" http://localhost:3000/eventos`):

```text
retry: 2000

event: estado.actual
data: {"tipo":"estado.actual","ocurridoEn":"2026-11-30T18:40:12.000Z","datos":{"viajes":[],"ofertas":[]}}

id: 1
event: viaje.estado_cambiado
data: {"tipo":"viaje.estado_cambiado","ocurridoEn":"2026-11-30T18:40:12.000Z","datos":{"viajeId":"5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10","estado":"ASIGNADO","choferId":"c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e03"}}

id: 2
event: viaje.ubicacion_chofer
data: {"tipo":"viaje.ubicacion_chofer","ocurridoEn":"2026-11-30T18:40:14.000Z","datos":{"viajeId":"5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10","punto":{"lat":-34.6001,"lng":-58.3816},"actualizadaEn":"2026-11-30T18:40:14.000Z"}}
```

### 5.8 Cobro simulado

El cobro simulado **ya existe**: se registra y se ejecuta dentro de `POST /viajes/{id}/finalizar` y se consulta con `GET /viajes/{id}/cobro` (§4.4). No hace falta un endpoint aparte para cobrar. Desde E4 · RF-12 el monto es `tarifaFinalCentavos`, calculado sobre el recorrido y el tiempo reales y acotado por `precioFijadoCentavos` (§5.6 y §8, D24).

### 5.9 Historial y soporte

`GET /viajes` (historial propio), `GET /viajes/activos` (soporte y
administración) y la cancelación por soporte **ya existen** (§4.4). Quedan
propuestos para más adelante:

- Filtros por fecha `desde` y `hasta` en el historial.
- Que soporte vea los datos básicos de los participantes de los viajes que
  atiende (§8, D10) y el perfil del chofer (`GET /choferes/{usuarioId}`, §5.4).

### 5.10 Integración con Python

Lado Node: **implementado** (tarjeta E4 · Parte Python — Servicio de reportes por zona). Implementan ADR-0007 y `docs/python.md` §3. Los endpoints propios de Python siguen en la tarjeta de Python.

Configuración (`src/infrastructure/config/env.js`):

| Variable | Para qué | Por defecto |
|---|---|---|
| `REPORTES_SERVICE_TOKEN` | Credencial que comparten Node y Python, en los dos sentidos. Mínimo 32 caracteres. Sin ella, `/integracion` rechaza todo (fail-closed). | sin valor |
| `REPORTES_URL` | URL base del servicio Python. Sin ella, `/reportes` responde `503`. | sin valor (`http://reportes:8000` en Compose) |
| `REPORTES_TIMEOUT_MS` | Tiempo máximo de espera de cada llamada a Python. | `3000` |
| `INTEGRACION_RANGO_MAX_DIAS` | Rango máximo de `desde`–`hasta`. | `31` |

#### `GET /integracion/zonas/{zonaId}/viajes-finalizados`

- **Roles:** solo el **servicio Python**, con `Authorization: Bearer <REPORTES_SERVICE_TOKEN>`. No acepta JWT de usuarios: un token de usuario recibe `401 NO_AUTENTICADO`. La comparación de la credencial es en tiempo constante.
- **Parámetros de consulta:** `desde` y `hasta` (ISO-8601 **con zona horaria**, obligatorios; `desde` anterior a `hasta`; rango máximo `INTEGRACION_RANGO_MAX_DIAS`). El rango es semiabierto: incluye `desde` y excluye `hasta`, así dos semanas seguidas no cuentan dos veces el mismo viaje. Esquema estricto: otro parámetro da `400`.
- **Descripción:** viajes `FINALIZADO` cuyo `cerradoEn` cae en el rango y cuya **cotización** es de la zona, del más viejo al más nuevo. La zona sale de la cotización porque es la que fijó el multiplicador; los viajes de la ruta legacy `POST /viajes` no tienen cotización ni zona, y no aparecen. La respuesta es una proyección con lista blanca de campos, **sin datos personales** (sin pasajero, chofer, nombres, emails ni ubicaciones).
- **Campos:** `finalizadoEn` es `cerradoEn`; `duracionS` es `cerradoEn − iniciadoEn` en segundos; `multiplicador` es el `multiplicadorFijado` con cuatro decimales; `tarifaFinalCentavos` es la tarifa final persistida al finalizar (RF-12), con fallback al precio fijado en viajes legacy sin ese atributo.
- **Éxito:** `200 OK`

```json
{
  "zonaId": "e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a20",
  "desde": "2026-11-01T00:00:00.000Z",
  "hasta": "2026-11-08T00:00:00.000Z",
  "viajes": [
    {
      "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
      "finalizadoEn": "2026-11-02T14:10:00.000Z",
      "duracionS": 840,
      "tarifaFinalCentavos": 297500,
      "multiplicador": "1.2500"
    }
  ]
}
```

- **Errores:** `400 DATOS_INVALIDOS` (rango inválido, fecha sin zona horaria o identificador inválido), `401 NO_AUTENTICADO` (sin credencial, credencial incorrecta, JWT de usuario o credencial no configurada en el servidor), `404 NO_ENCONTRADO` (zona inexistente).

#### `GET /reportes/zonas/{zonaId}`

- **Roles:** `ADMINISTRADOR`.
- **Descripción:** Node primero verifica que la zona exista (un id inexistente no llega a Python). Después reenvía la consulta al `GET /reportes/zonas/{zonaId}` de Python con la credencial de servicio y `REPORTES_TIMEOUT_MS` de tiempo máximo, y devuelve el último reporte guardado. La respuesta de Python se valida con un esquema: si no respeta el contrato, se trata como servicio no disponible. Python no vuelve a llamar a Node en esta consulta.
- **Límite:** 10 consultas por minuto por administrador (§7.1), porque cada una llama a otro servicio.
- **Éxito:** `200 OK`

```json
{
  "reporte": {
    "zonaId": "e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a20",
    "desde": "2026-11-01T00:00:00.000Z",
    "hasta": "2026-11-08T00:00:00.000Z",
    "viajesFinalizados": 3,
    "sumaTarifasCentavos": 812000,
    "duracionPromedioS": 905,
    "multiplicadorPromedio": "1.17",
    "porcentajeConMultiplicador": 66.7,
    "calculadoEn": "2026-11-08T10:00:00.000Z"
  }
}
```

- **Errores:** `401 NO_AUTENTICADO`, `403 NO_AUTORIZADO` (cualquier rol que no sea administrador), `404 NO_ENCONTRADO` (zona inexistente o reporte nunca calculado, cuando Python responde `404`), `429 DEMASIADAS_SOLICITUDES`, `503 SERVICIO_NO_DISPONIBLE` (Python no respondió a tiempo, rechazó la conexión, respondió `5xx`, rompió el contrato o `REPORTES_URL` no está configurada). Una caída de Python no afecta al resto de la API: está probado en `tests/integration/integracion-reportes.test.js`.

Los endpoints propios de Python (`POST /reportes/zonas/{zonaId}/actualizar` y `GET /health`) los documenta su README; no forman parte de esta API.

---

## 6. Tabla de permisos

**✓** permitido · **✗** rechazado · **propio** solo sobre recursos propios · *cursiva* = endpoint propuesto.

| Endpoint | `PASAJERO` | `CHOFER` | `OPERADOR_SOPORTE` | `ADMINISTRADOR` | Servicio Python |
|---|:-:|:-:|:-:|:-:|:-:|
| `GET /health`, `GET /ready` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `POST /auth/registro` | ✓ | ✓ | ✓ | ✓ | ✗ |
| `POST /auth/login` | ✓ | ✓ | ✓ | ✓ | ✗ |
| `GET /auth/yo` | propio | propio | propio | propio | ✗ |
| `GET /usuarios/{id}` | propio | propio | propio | ✓ | ✗ |
| `PATCH /usuarios/{id}` | propio | propio | propio | propio | ✗ |
| `GET /choferes/yo` | ✗ | propio | ✗ | ✗ | ✗ |
| `PATCH /choferes/yo` | ✗ | propio | ✗ | ✗ | ✗ |
| `PATCH /choferes/{usuarioId}/habilitacion` | ✗ | ✗ | ✗ | ✓ | ✗ |
| `POST /viajes` | ✓ | ✗ | ✗ | ✗ | ✗ |
| `GET /viajes/disponibles` | ✗ | ✓ (elegible) | ✗ | ✗ | ✗ |
| `GET /viajes/{id}` | propio | propio (asignado) | ✓ | ✓ | ✗ |
| `POST /viajes/{id}/aceptar` | ✗ | ✓ (elegible) | ✗ | ✗ | ✗ |
| `POST /viajes/{id}/en-camino`, `…/iniciar` | ✗ | propio (asignado) | ✗ | ✗ | ✗ |
| `POST /viajes/{id}/cancelar` | propio (dueño) | propio (asignado) | ✓ (también `EN_CURSO`) | ✗ | ✗ |
| `POST /viajes/{id}/finalizar` | ✗ | propio (asignado) | ✗ | ✗ | ✗ |
| `GET /viajes/{id}/cobro` | propio | propio (asignado) | ✓ | ✓ | ✗ |
| *`POST /usuarios`* | ✗ | ✗ | ✗ | ✓ | ✗ |
| `GET`, `POST /admin/configuracion/zonas` y `PATCH /admin/configuracion/zonas/{id}` | ✗ | ✗ | ✗ | ✓ | ✗ |
| `GET`, `POST /admin/configuracion/tarifas`, `PATCH /…/{id}` y `POST /…/{id}/publicar` | ✗ | ✗ | ✗ | ✓ | ✗ |
| `GET`, `POST /admin/configuracion/reglas`, `PATCH /…/{id}` y `POST /…/{id}/publicar` | ✗ | ✗ | ✗ | ✓ | ✗ |
| `POST /admin/simulaciones/regla-multiplicador` | ✗ | ✗ | ✗ | ✓ | ✗ |
| `POST /cotizaciones`, `GET /cotizaciones` | ✓ | ✗ | ✗ | ✗ | ✗ |
| `GET /cotizaciones/{id}` | propio | ✗ | ✓ | ✓ | ✗ |
| `POST /cotizaciones/{id}/confirmar` | propio | ✗ | ✗ | ✗ | ✗ |
| `GET`, `PUT /choferes/yo/vehiculo` | ✗ | propio | ✗ | ✗ | ✗ |
| *`GET /choferes/{usuarioId}`* | ✗ | ✗ | ✓ | ✓ | ✗ |
| `PUT /choferes/yo/ubicacion` | ✗ | propio (habilitado) | ✗ | ✗ | ✗ |
| `GET /ofertas` | ✗ | propio | ✗ | ✗ | ✗ |
| `POST /ofertas/{id}/aceptar`, `…/rechazar` | ✗ | propio (destinatario) | ✗ | ✗ | ✗ |
| `GET /viajes/{id}/ubicacion` | propio (activo) | propio (asignado, activo) | ✗ | ✗ | ✗ |
| `GET /viajes/{id}/recorrido` | propio | propio (asignado) | ✗ | ✗ | ✗ |
| `GET /eventos` (canal de tiempo real) | sus eventos | sus eventos | sus eventos | sus eventos | ✗ |
| `GET /viajes` (historial) | propio | propio | ✗ | ✗ | ✗ |
| `GET /viajes/activos` | ✗ | ✗ | ✓ | ✓ (solo lectura) | ✗ |
| `GET /integracion/zonas/{zonaId}/viajes-finalizados` | ✗ | ✗ | ✗ | ✗ | ✓ |
| `GET /reportes/zonas/{zonaId}` | ✗ | ✗ | ✗ | ✓ | ✗ |

Notas sobre la tabla:

- Salud, registro y login son **públicos**: no exigen token. El registro siempre crea una cuenta nueva de `PASAJERO` o `CHOFER`, sin importar quién lo llame.
- En la columna «Servicio Python», ✗ significa que la credencial de servicio no es un JWT de usuario: en los endpoints autenticados se rechaza con `401 NO_AUTENTICADO`, y en registro y login no corresponde porque el servicio no tiene cuenta de usuario.
- «propio» en `PATCH /usuarios/{id}` incluye al administrador: puede ver cualquier cuenta, pero solo editar la suya.
- La configuración administrativa (§5.2) es de **lectura y escritura exclusiva** del `ADMINISTRADOR`; `OPERADOR_SOPORTE` no puede consultarla. Los datos necesarios para explicar un precio están en la cotización (§5.3).

### 6.1 Verificación por rol y verificación por recurso

Los permisos se controlan en **dos niveles**, como fija ADR-0003:

1. **Por rol, en la capa HTTP.** El middleware `crearAutorizacionPorRol(...)` se monta en la ruta, después de la autenticación, y rechaza con **`403 NO_AUTORIZADO`** y el mensaje genérico `"No tenés permiso para realizar esta operación."` a quien no tiene un rol permitido. No consulta la base: el rol viaja firmado en el JWT. Responde antes de validar el cuerpo y antes de buscar el recurso. Ejemplo: un administrador que llama a `POST /viajes/{id}/cancelar`, o un pasajero que llama a `POST /viajes/{id}/iniciar`.
2. **Por recurso, en el caso de uso** (`src/application/use-cases/`). El caso de uso recibe al solicitante (`usuarioId` y `rol`) y comprueba que el recurso le pertenezca o que su rol pueda verlo. También responde **`403 NO_AUTORIZADO`**, pero con un mensaje específico (por ejemplo, `"No tenés permiso para cancelar este viaje."`). Ejemplo: otro pasajero que intenta cancelar un viaje ajeno.

La regla por recurso vive en la aplicación y no en Express para que valga igual desde HTTP, desde el canal de tiempo real o desde un test. Las rutas sin control por rol (`/usuarios/{id}`, `GET /viajes/{id}`) delegan **todo** el permiso al caso de uso. Cada endpoint nuevo declara sus roles en la ruta y, si toca un recurso con dueño, verifica la propiedad en su caso de uso.

Hoy los casos de uso buscan el recurso **antes** de verificar el permiso: un identificador inexistente responde `404` aunque el solicitante no tuviera permiso sobre él (§8, D16).

---

## 7. Límites

### 7.1 Límites de solicitudes vigentes

| Límite | Alcance | Valor por defecto | Configuración | Respuesta al superarlo |
|---|---|---|---|---|
| **Global** | Todas las rutas salvo `PUT /choferes/yo/ubicacion`, incluidas `/health` y `/ready`, por IP. | 300 solicitudes por minuto. | `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS` | `429 DEMASIADAS_SOLICITUDES` (`"Se superó el límite de solicitudes. Intente más tarde."`). |
| **Login** | `POST /auth/login`, por IP. Solo cuentan los intentos **fallidos** (respuesta 4xx o 5xx). | 5 fallos cada 15 minutos. | `LOGIN_RATE_LIMIT_MAX`, `LOGIN_RATE_LIMIT_WINDOW_MS` | `429 DEMASIADAS_SOLICITUDES` (`"Demasiados intentos de inicio de sesión. Intentá más tarde."`). |
| **Registro** | `POST /auth/registro`, por IP. | 10 solicitudes por minuto. | `REGISTRO_RATE_LIMIT_MAX`, `REGISTRO_RATE_LIMIT_WINDOW_MS` | `429 DEMASIADAS_SOLICITUDES` (`"Se superó el límite de registros. Intente más tarde."`). |
| **Viajes** | `POST /viajes`, `/aceptar`, `/en-camino`, `/iniciar`, `/finalizar`, `/cancelar`, `POST /cotizaciones`, `POST /cotizaciones/{id}/confirmar` y las escrituras de `/admin/configuracion`, por IP, con un contador **compartido** entre todas esas rutas. | 30 solicitudes por minuto. | `VIAJES_RATE_LIMIT_MAX`, `VIAJES_RATE_LIMIT_WINDOW_MS` | `429 DEMASIADAS_SOLICITUDES` (`"Se superó el límite de operaciones sobre viajes. Intente más tarde."`). |
| **Ubicación** | `PUT /choferes/yo/ubicacion`, **por chofer** (clave `usuarioId` del token, no la IP). Corre después de la autenticación. | 10 envíos cada 10 segundos (el cliente envía cada 2 s; el resto es margen para reintentos). | `UBICACION_RATE_LIMIT_MAX`, `UBICACION_RATE_LIMIT_WINDOW_MS` | `429 DEMASIADAS_SOLICITUDES` (`"Se superó el límite de envíos de ubicación. Intente más tarde."`). |
| **Reportes** | `GET /reportes/zonas/{zonaId}`, **por administrador** (clave `usuarioId`). Se suma al global. | 10 consultas por minuto. | — | `429 DEMASIADAS_SOLICITUDES` (`"Se superó el límite de consultas de reportes. Intente más tarde."`). |

- Todos devuelven las cabeceras `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` y `RateLimit-Policy` (borrador 6 del IETF), por ejemplo `RateLimit-Limit: 30`, `RateLimit-Remaining: 29`, `RateLimit-Reset: 60`, `RateLimit-Policy: 30;w=60`, y `Retry-After` en el 429. En las rutas con un límite propio, las cabeceras muestran ese límite y no el global.
- Los límites de registro y de viajes se suman al global: una solicitud cuenta para los dos.
- El contador del login es **por IP, no por email**: los fallos con distintos emails desde la misma IP se suman, y al superarlo también se rechaza un login correcto desde esa IP hasta que vence la ventana.
- Los contadores viven **en memoria del proceso**: con varias instancias cada una cuenta por separado (ADR-0003).
- `trust proxy` está en `1`: detrás de un proxy, la IP es la del primer salto de `X-Forwarded-For`.
- `PUT /choferes/yo/ubicacion` **no cuenta para el límite global**: muchos choferes detrás de una misma IP (una red móvil o el simulador de carga con 500 choferes cada 2 s, unos 15 000 envíos por minuto) se bloquearían entre sí. Lo cubre su límite por chofer. Un pedido sin token a esa ruta no consume ningún contador, pero se rechaza en la autenticación, que solo verifica una firma y no toca la base.
- El contador «de viajes» cubre también cotizar, confirmar y las escrituras de configuración; el mensaje de error conserva el texto histórico («operaciones sobre viajes»).

### 7.2 Límites propuestos para endpoints costosos

| Endpoint | Motivo | Propuesta | Tarjeta |
|---|---|---|---|
| `PUT /choferes/yo/ubicacion` | Alta frecuencia por diseño. | **Implementado** (§7.1): límite por chofer, fuera del global por IP. | E4 · simulador, carga y mediciones |
| `GET /reportes/zonas/{zonaId}` | Llama a otro servicio. | **Implementado** (§7.1): 10 por minuto por administrador (clave `usuarioId`). | E4 · parte Python |

Los límites por usuario usan el `usuarioId` del token como clave, no la IP. Si se pasa a varias instancias, los contadores se mueven a un almacén compartido.

### 7.3 Tamaño del cuerpo

- `BODY_LIMIT`: **100 kB** por defecto (formato `100kb` o `1mb`). Se aplica a JSON y a `application/x-www-form-urlencoded`.
- Al superarlo: `413 CUERPO_DEMASIADO_GRANDE`.
- Además, cada campo de texto tiene su propio máximo en el esquema (nombre 100, motivo 500, email 254, contraseña 72).

### 7.4 CORS y cabeceras de seguridad

- `CORS_ORIGIN`: `*` por defecto. Acepta una lista separada por comas (`https://a.ejemplo,https://b.ejemplo`). No se habilitan credenciales con cookies: la autenticación es por cabecera `Authorization`.
- Helmet agrega las cabeceras de seguridad estándar y se desactiva `X-Powered-By`.
- Para la entrega y el ataque cruzado se recomienda fijar `CORS_ORIGIN` a los orígenes reales en lugar de `*`.

---

## 8. Diferencias con el modelo

Cada fila es algo que el código hace distinto de `docs/modelo.md` o de los ADR, o una inconsistencia encontrada al probar la API. Las filas marcadas como resueltas reflejan el estado vigente; las demás quedan para la tarjeta indicada, que decide si se corrige el código o el documento.

| # | Diferencia | Modelo o ADR | Código hoy | Tarjeta que la resuelve |
|---|---|---|---|---|
| D1 | ~~El viaje se crea directo, sin cotización.~~ **Resuelto; queda una ruta legacy.** | El viaje nace al **confirmar una cotización** y guarda `cotizacionId` y `multiplicadorFijado` (§4.10, §6.1; ADR-0005). | Ya existe el flujo `POST /cotizaciones` → `POST /cotizaciones/{id}/confirmar`, que fija precio y multiplicador y guarda la trazabilidad. `POST /viajes` se conserva como ruta provisional con tarifa por distancia; los viajes confirmados no se recalculan. | Resuelto en E2 · RF-17 + RF-18 + RF-19; queda decidir cuándo retirar `POST /viajes` |
| D2 | ~~No hay ofertas.~~ **Resuelta.** | El viaje se **ofrece** a choferes elegibles y se acepta una oferta con vencimiento (§4.11, §6.2). | Implementado: búsqueda secuencial con una oferta `PENDIENTE` por viaje, barrido de vencimiento en el servidor y cierre `SIN_CHOFERES_DISPONIBLES` (RF-07/RF-22). El flujo directo `GET /viajes/disponibles` + `POST /viajes/{id}/aceptar` se conserva y es coherente con las ofertas. | Resuelta en E3 · RF-07 + RF-22 |
| D3 | ~~La elegibilidad no mira la ubicación.~~ **Resuelta.** | Chofer elegible = habilitado, disponible, libre **y con ubicación vigente reciente** (§2, I5). | Listar y aceptar viajes exigen una ubicación de menos de `UBICACION_VIGENCIA_MS` (60 s por defecto). | Resuelta en E2 · RF-02 + RF-03 |
| D4 | ~~Habilitar no exige vehículo.~~ **Resuelta.** | Habilitar exige un vehículo registrado (§6.4, Q11, propuesta). | Habilitar sin vehículo responde `409 CHOFER_SIN_VEHICULO`; el vehículo no se puede borrar. | Resuelta en E2 · RF-02 + RF-03 |
| D5 | ~~Faltan estados del viaje.~~ **Resuelta.** | Nueve estados con transición `ASIGNADO → CHOFER_EN_CAMINO → EN_CURSO → FINALIZADO`, `iniciadoEn` y cancelación por chofer (§6.1). | El dominio, la migración 013, el repositorio y las rutas `/en-camino` e `/iniciar` implementan la máquina. Excepción cerrada: `asignar()` sobre terminal devuelve `VIAJE_NO_DISPONIBLE` (ADR-0004), no `TRANSICION_INVALIDA`. | Resuelta en E3; integración con ofertas completada (D2) |
| D6 | ~~El pasajero no puede cancelar con el chofer en camino.~~ **Resuelta.** | El pasajero cancela en `SOLICITADO`, `ASIGNADO` y `CHOFER_EN_CAMINO` (§6.1). | Una sola ruta actor-aware: pasajero dueño o chofer asignado; el estado final lo decide el vínculo con el recurso, no el rol. Soporte se sumó en E5 (`CANCELADO_POR_SOPORTE`, también desde `EN_CURSO`). | Resuelta en E3 y E5 |
| D7 | ~~Atributos del viaje.~~ **Resuelta.** | `iniciadoEn`, `distanciaRealM`, `tiempoRealS`, `tarifaFinal` (§4.10). | Implementado: migración 017, entidad, repositorio y vista pública. `finalizar` persiste `distanciaRealM`, `tiempoRealS` y `tarifaFinalCentavos` y cobra la tarifa final. | Resuelta en E4 · RF-12 + RF-13 |
| D8 | Nombre del precio. | `precioFijado` (§4.10). | `precioFijadoCentavos`. Se propone adoptar el sufijo `Centavos` en todos los montos de la API (§1) y alinear el modelo. | E2 · cotizar y confirmar |
| D9 | ~~Tarifa provisional distinta de la del modelo.~~ **Resuelta para el flujo nuevo.** | `Tarifa` versionada con `base`, `porKm`, `porMinuto` y `precioMaximo`; sin mínimo (§4.7, §7.2). | La cotización usa la tarifa publicada en la base, con componente por minuto y sin mínimo. `POST /viajes` sigue usando las variables `TARIFA_*` y el mínimo histórico hasta que se retire. | Resuelta en E2 · RF-23 + RF-16 |
| D10 | Soporte no ve usuarios. | El operador ve los datos básicos de los participantes de los viajes que atiende (§3). | `GET /usuarios/{id}` solo admite al propio usuario y al administrador; soporte recibe 403. | E5 · historial y soporte |
| D11 | Soporte y administrador no ven el perfil de chofer. | Ambos pueden ver el chofer y su vehículo (§3). | Solo existen `GET /choferes/yo` y `GET /choferes/yo/vehiculo`, limitados a `CHOFER`, aunque los casos de uso ya admiten al administrador y a soporte. Se propone `GET /choferes/{usuarioId}` (§5.4). | E5 · historial y soporte |
| D12 | El chofer ve todos los viajes solicitados. | El chofer ve solo los viajes que se le **ofrecieron** o asignaron (§3). | **En parte resuelta:** las ofertas limitan la visibilidad al destinatario y ocultan los datos del pasajero; el flujo directo `GET /viajes/disponibles` se conserva por decisión de la entrega y sigue mostrando viajes cercanos con el `pasajeroId`. El buscador de choferes cercanos está implementado y medido. | Resuelta para el flujo de ofertas en E3 · RF-07 + RF-22; el flujo directo queda como compatibilidad |
| D13 | El administrador no crea cuentas del personal. | El administrador crea operadores y administradores (§3, Q7, propuesta). | Solo el seed las crea (ADR-0003 lo admite como estado actual). Se propone `POST /usuarios` (§5.1). | E1 · RF-01 y base transversal |
| D14 | Un único código para dos tipos de 403. | `TRANSICION_INVALIDA` cubre también «el actor no puede ejecutarlo» (§9.1). | El código usa `403 NO_AUTORIZADO` tanto para el rol como para el recurso. Se propone mantener `NO_AUTORIZADO` para permisos y reservar `TRANSICION_INVALIDA` para el estado, y actualizar §9.1 del modelo. | E1 · RF-01 y base transversal |
| D15 | Dos códigos para 404. | — | Recurso inexistente → `NO_ENCONTRADO`; ruta inexistente → `RECURSO_NO_ENCONTRADO`. Es intencional, pero el cliente debe conocer ambos. | E1 · RF-01 y base transversal (decidir si se unifican) |
| D16 | Existencia antes que permiso. | La autorización por recurso protege los datos ajenos (I10). | `obtener-viaje`, `cancelar-viaje` y `obtener-perfil-usuario` responden `404` antes de verificar el permiso, así que un tercero puede saber si un UUID existe. El riesgo es bajo (UUID aleatorios), pero conviene decidirlo antes del ataque cruzado. | E1 · RF-01 y base transversal |
| D17 | La respuesta repetida no refleja el estado actual. | La respuesta guardada se devuelve tal cual (§4.13). | Coincide con el modelo, pero el viaje repetido puede mostrar `SOLICITADO` aunque ya esté cancelado, y con las propiedades en otro orden (JSONB). Se documenta en §3.1; no requiere cambio. | — (documentado) |
| D18 | **Bug:** clave de idempotencia larga provoca 500. | Los errores técnicos no llegan al cliente; una entrada inválida es `400` (§9.1). | `claves_idempotencia.clave` es `VARCHAR(255)` y el caso de uso no valida la longitud: una `Idempotency-Key` de 300 caracteres responde `500 ERROR_INTERNO` (probado). Se propone validar longitud y caracteres y responder `400 DATOS_INVALIDOS`. | E1 · RF-01 y base transversal |
| D19 | El límite de login es por IP. | ADR-0003: «5 intentos cada 15 minutos». | Cuenta fallos por IP, no por cuenta. Desde una misma IP (por ejemplo, un laboratorio o el script de carga) unos pocos fallos bloquean el login de todos. Decidir si se agrega un contador por email. | E1 · RF-01 y base transversal |
| D20 | Mensaje de validación en inglés. | Mensajes en español. | Sin `motivo`, la cancelación responde `"Datos inválidos: motivo: Invalid input: expected string, received undefined"` (mensaje por defecto de Zod). Pasa con cualquier campo obligatorio sin mensaje propio. | E1 · RF-01 y base transversal |
| D21 | Errores del parser fuera del límite global. | — | `express.json()` se ejecuta antes del rate limit global: un JSON mal formado o demasiado grande se rechaza sin contar para el límite y sin cabeceras `RateLimit`. | E1 · RF-01 y base transversal |
| D22 | El límite global incluye `/health` y `/ready`. | — | El healthcheck de Docker y un monitor externo consumen cuota de la misma IP. Evaluar excluirlos del límite. | E1 · RF-01 y base transversal |
| D23 | `GET /viajes/disponibles` sin paginación. | — | Devuelve hasta 50 viajes fijos; el caso de uso admite `limite`, pero la ruta no lo expone. El flujo de ofertas usa `GET /ofertas` con límite de 50 (D2); la ruta legacy conserva el límite fijo. | Resuelta para ofertas en E3 · RF-07 + RF-22 |
| D24 | ~~Se finaliza sin pasar por `EN_CURSO`.~~ **Resuelta.** | `EN_CURSO` → `FINALIZADO`, con tarifa final calculada sobre el recorrido real; el cobro nace `PENDIENTE` y se ejecuta después (§4.12, §6.1, §7.3). | `POST /viajes/{id}/finalizar` exige `EN_CURSO` y responde `"Solo un viaje en curso puede finalizarse."`; desde `ASIGNADO` o `CHOFER_EN_CAMINO` da `409`. Desde E4 · RF-12 calcula la tarifa final con el recorrido y el tiempo reales, la persiste y cobra ese monto en la misma transacción; el cobro queda `COBRADO`. | Resuelta en E3 (estado) y E4 · RF-12 + RF-13 (monto) |
| D25 | Finalizar exige clave de idempotencia. | Q8 proponía que avanzar el viaje fuera idempotente solo por su clave natural. | Finalizar exige `Idempotency-Key`, porque además cobra. Se propone adoptarlo en el modelo y en la política de idempotencia (ya está en `docs/politica-de-idempotencia.md`). | E1 · RF-01 y base transversal |
| D26 | El límite de viajes se evalúa antes que el rol. | — | En `/viajes`, el limitador corre antes de `crearAutorizacionPorRol`: un pasajero que llama a `/aceptar` o `/finalizar` recibe 403, pero consume cupo del límite de viajes de su IP. | E1 · RF-01 y base transversal |
| D27 | `finalizar` sobre un viaje `SOLICITADO` responde 403. | Un estado que no admite la operación es `TRANSICION_INVALIDA` (§9.1). | Como el viaje no tiene chofer, el caso de uso responde `403 NO_AUTORIZADO` (`"Solo el chofer asignado puede finalizar este viaje."`) en lugar de `409`. | E3 · ofertas y asignación |
