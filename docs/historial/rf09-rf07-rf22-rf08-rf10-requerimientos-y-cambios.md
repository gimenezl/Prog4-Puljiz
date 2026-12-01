# RF-09 + RF-07 + RF-22 + RF-08 + RF-10: requerimientos, implementación y verificación

- **Estado:** requerimiento **implementado y verificado** en el árbol de trabajo.
  RF-07 y RF-22 siguen pendientes por decisión D4.
- **Fecha:** 2026-11-27.
- **Tarjeta:** E3 · Estados, ofertas y asignación.
- **Diseño de referencia:** `docs/modelo.md` §4.10, §4.11, §6.1, §6.2 y
  §9.1–§9.5; `docs/api.md` §4.4, §5.5 y §5.6;
  `docs/adr/0004-bloqueo-de-filas-para-asignacion-y-cancelacion.md`.

> **Actualización 2026-11-29.** RF-07 (ofertas con vencimiento) y RF-22
> (`SIN_CHOFERES_DISPONIBLES`) quedaron implementados y verificados en esta
> misma rama. El detalle está en **§12**. Las referencias a «pendiente por D4»
> de §1, §2, §3 y §6 se conservan como registro histórico de la decisión
> original; §12 la reemplaza.

Este documento consolida los requerimientos de la tarjeta y registra cómo quedó
implementada la máquina de estados del viaje (RF-09) y la cancelación
actor-aware (RF-10):

```text
SOLICITADO --aceptar--> ASIGNADO
ASIGNADO --en-camino--> CHOFER_EN_CAMINO
CHOFER_EN_CAMINO --iniciar--> EN_CURSO
EN_CURSO --finalizar--> FINALIZADO
```

Las ofertas con vencimiento (RF-07) y el cierre por falta de candidatos
(RF-22) forman parte de la tarjeta, pero **no están implementados** por decisión
D4. Quedan especificados en §6 como alcance pendiente; no se los presenta como
entregados.

## 1. Resumen ejecutivo

- La base ya tenía los nueve estados y el bloqueo de filas viaje → chofer para
  aceptar y cancelar (RF-08).
- RF-09 quedó completo: `CHOFER_EN_CAMINO` y `EN_CURSO` son estados de primera
  clase en el dominio, la migración `013_viaje_iniciado_en.sql` persiste
  `iniciado_en`, el repositorio y la vista pública lo exponen, y las rutas
  `POST /viajes/:id/en-camino` y `POST /viajes/:id/iniciar` están implementadas.
- `finalizar` exige `EN_CURSO` y devuelve
  `"Solo un viaje en curso puede finalizarse."` desde `ASIGNADO` o
  `CHOFER_EN_CAMINO`. No se acepta el origen `ASIGNADO` legacy.
- RF-10 quedó completo: una sola ruta `POST /viajes/:id/cancelar`, actor-aware.
  La decision la toma el **vínculo con el recurso**, no el rol: pasajero dueño
  (`SOLICITADO`, `ASIGNADO`, `CHOFER_EN_CAMINO`) o chofer asignado (`ASIGNADO`,
  `CHOFER_EN_CAMINO`). No hay cancelación por soporte (D8 sigue vigente).
- El `motivo` de cancelación se valida en HTTP (Zod) y en el dominio
  (`validarMotivo`: obligatorio, no vacío, hasta 500 caracteres); en la base la
  columna es `VARCHAR(500)` con check de no nulo para estados cancelados, pero
  **sin check de no vacío**. `>500` lo rechazan dominio y base (`22001`).
- La «escritura condicional» del REQ §5.5 se implementó como
  **`SELECT ... FOR UPDATE` + validación de dominio antes del `UPDATE`**; no hay
  `UPDATE ... WHERE estado = origen`. La fila bloqueada garantiza la
  serialización y el dominio decide si la transición es válida.
- Los perdedores de una carrera reciben errores de dominio claros. La excepción
  deliberada es R09-05: desde un estado terminal, `asignar()` responde
  `VIAJE_NO_DISPONIBLE` y no `TRANSICION_INVALIDA` (ADR-0004, carrera
  aceptación-vs-cancelación). Es una decisión cerrada, no un bug.
- RF-07 y RF-22 siguen pendientes (D4); la integración de RF-08 con ofertas
  también.

## 2. Cobertura de la tarjeta

| RF / ADR | Qué exige | Estado en la implementación actual | Conclusión |
|---|---|---|---|
| **RF-09** | Máquina de estados del viaje con transiciones válidas y rechazo de las inválidas. | Nueve estados en el dominio y en la base; `en-camino`, `iniciar` y `finalizar` desde `EN_CURSO`, con `iniciadoEn` persistido y expuesto. | **Implementado y verificado.** |
| **RF-07** | Ofertas con vencimiento, aceptación/rechazo y expiración. | No hay tabla `ofertas`, entidad, repositorio, caso de uso ni rutas. Solo están los códigos de error en `error-mapping.js`. | **Pendiente por D4.** Especificado en §6.1. |
| **RF-22** | Viaje sin candidatos termina en `SIN_CHOFERES_DISPONIBLES`. | El estado existe, pero ninguna operación lo alcanza. | **Pendiente por D4.** Especificado en §6.2. |
| **RF-08** | Aceptación exclusiva: un solo ganador y un chofer como máximo en un viaje activo. | Bloqueo viaje → chofer, `viajeActivoId` UNIQUE e índice parcial. Tests: 50 aceptaciones unitarias y 50 contra PostgreSQL real. | **Cubierto para el flujo directo.** Falta la integración con ofertas. |
| **RF-10** | Cancelación concurrente sin viaje cancelado con chofer ocupado. | Cancelación actor-aware por vínculo con el recurso, desde los estados permitidos, con liberación del chofer en la misma transacción. | **Implementado y verificado.** Sin cancelación por soporte (D8). |
| **ADR-0004** | Bloqueo pesimista en orden fijo, transacciones cortas y rechazos claros. | Vigente para viaje → chofer, incluidas las transiciones y la cancelación por chofer. Test de 50 aceptaciones en PostgreSQL resuelto (D5). | **Vigente y actualizado (D9).** Sigue pendiente el orden viaje → oferta → chofer cuando existan ofertas. |

## 3. Implementación actual

### 3.1 Estados y restricciones en la base

`db/migrations/002_viajes.sql` declara los nueve estados (`SOLICITADO`,
`ASIGNADO`, `CHOFER_EN_CAMINO`, `EN_CURSO`, `FINALIZADO`,
`CANCELADO_POR_PASAJERO`, `CANCELADO_POR_CHOFER`, `CANCELADO_POR_SOPORTE` y
`SIN_CHOFERES_DISPONIBLES`), la coherencia estado/chofer, el requisito de motivo
y cierre para los cancelados, el índice parcial `viajes_chofer_activo_idx` y
`choferes.viaje_activo_id` UNIQUE.

`db/migrations/013_viaje_iniciado_en.sql` agrega `iniciado_en` con backfill de
filas históricas, y los checks `viajes_iniciado_check`,
`viajes_cierre_check`, `viajes_cancelacion_autor_check` y
`viajes_cancelado_por_chofer_check`. Es idempotente y se aplica con
`pnpm db:migrate` (o automáticamente en el arranque con Docker).

`iniciadoEn` está en el repositorio PostgreSQL (`CAMPOS`, `INSERT`, `UPDATE` y
`mapearViaje`) y en `aVistaPublica()` como ISO o `null`.

### 3.2 Transiciones y concurrencia

- `en-camino` e `iniciar` bloquean solo la fila del viaje, validan al chofer
  asignado y el origen en el dominio, y recién entonces persisten. No usan
  `UPDATE ... WHERE estado = origen`.
- `finalizar` bloquea viaje → chofer, valida chofer asignado y `EN_CURSO`, crea
  y ejecuta el cobro, actualiza el viaje, libera al chofer y registra la clave
  de idempotencia en una sola transacción. Conserva `precioFijadoCentavos`
  mientras E4 no calcule la tarifa final (D7).
- `cancelar` bloquea el viaje, decide por vínculo (`pasajeroId` o `choferId`
  igual al `usuarioId` del actor), aplica la transición de dominio y, si había
  chofer, bloquea su perfil y lo libera en la misma transacción.
- `PostgresDatabase.transaccion()` revierte completo y reintenta errores de
  serialización (`40001`) o interbloqueo (`40P01`) hasta dos veces.
- Ninguna operación toma el chofer antes que el viaje (ADR-0004).

### 3.3 Pruebas que cubren el cambio

| Archivo | Cobertura |
|---|---|
| `tests/unit/domain/viaje.test.js` | Matriz de transiciones válidas e inválidas, `iniciadoEn`, motivo de cancelación y estados terminales. |
| `tests/unit/application/viajes/marcar-en-camino.test.js`, `iniciar-viaje.test.js` | Éxito, chofer ajeno, viaje inexistente, origen inválido y transición repetida. |
| `tests/unit/application/viajes/finalizar-viaje.test.js` | Finalización desde `EN_CURSO`, rechazo desde `ASIGNADO`, idempotencia, cobro único y liberación. |
| `tests/unit/application/viajes/cancelar-viaje.test.js` | Cancelación del pasajero y del chofer, liberación, motivo inválido y carreras. |
| `tests/integration/authorization.test.js` | Matriz de roles y recursos: chofer asignado cancela `200`; chofer ajeno `403`. |
| `tests/integration/cobros.test.js` | Llega a `EN_CURSO` antes de finalizar; cobro único e idempotencia. |
| `tests/integration/postgres/postgres.test.js` | 50 aceptaciones concurrentes, chofer ocupado, aceptación contra cancelación, `iniciado_en`, transiciones, carreras nuevas, motivo 500/501 y cobro idempotente. |

### 3.4 Estado de la verificación local

| Comando | Resultado observado |
|---|---|
| `pnpm format:check` | OK. |
| `pnpm lint` | OK. |
| `pnpm test:unit` | 189 tests, 189 pass, 0 fail. |
| `pnpm test:integration` | 58 tests, 58 pass, 0 fail; 4 suites PostgreSQL omitidas en este comando (se ejecutan en el siguiente). |
| `pnpm test:db:up` → `pnpm test:integration:db` → `pnpm test:db:down` | 48 tests PostgreSQL reales, 48 pass, 0 fail, 0 skipped. Incluye 50 aceptaciones concurrentes, las carreras nuevas y motivo 500/501. |
| `pnpm verificar` | 15 OK, 0 fail, 3 omitidos (PM-10, PM-17, PM-18). |
| `pnpm test:db:up` → `pnpm verificar:postgres` | 16 OK, 0 fail, 2 omitidos (PM-17 requiere `--auditoria`, PM-18 requiere `--suite`). |

PostgreSQL **sí se ejecutó en vivo**: se levantó `compose.test.yaml` con
`pnpm test:db:up`, se corrieron las suites reales y se bajó con
`pnpm test:db:down`. `TEST_DATABASE_URL` no es un bloqueo: el runner efímero
configura la conexión. El orden exacto está en §10.1.

## 4. Requerimientos implementados

### 4.1 RF-09 — Transiciones del chofer

| ID | Requerimiento | Criterio verificado |
|---|---|---|
| R09-01 | El chofer asignado marca el viaje en camino. | `POST /viajes/:id/en-camino` sobre `ASIGNADO` responde `200` y deja `CHOFER_EN_CAMINO`. No cambia `asignadoEn`, `iniciadoEn` ni `cerradoEn`. |
| R09-02 | El chofer asignado inicia el viaje. | `POST /viajes/:id/iniciar` sobre `CHOFER_EN_CAMINO` responde `200`, deja `EN_CURSO` y fija `iniciadoEn` con el reloj del servidor. |
| R09-03 | El chofer asignado finaliza el viaje. | `POST /viajes/:id/finalizar` sobre `EN_CURSO` responde `200`, deja `FINALIZADO`, fija `cerradoEn`, libera al chofer y registra un único cobro. Conserva `Idempotency-Key` y el replay. |
| R09-04 | Rechazar toda transición no listada. | Otros orígenes responden `409 TRANSICION_INVALIDA` y no modifican viaje, chofer, cobro ni claves. Ejemplos: `en-camino` desde `SOLICITADO` o `EN_CURSO`; `iniciar` desde `ASIGNADO`; `finalizar` desde `ASIGNADO` o `CHOFER_EN_CAMINO`. |
| R09-05 | Los estados terminales son inmutables. | `FINALIZADO` y los cancelados no admiten transiciones. **Decisión cerrada:** desde un estado terminal `asignar()` responde `409 VIAJE_NO_DISPONIBLE`, no `TRANSICION_INVALIDA`, por ADR-0004 (carrera aceptación-vs-cancelación). No es un bug. |
| R09-06 | Coherencia entre estado y chofer. | `CHOFER_EN_CAMINO` y `EN_CURSO` exigen `choferId`; el dominio los acepta y `esParticipante()` autoriza al chofer asignado. `ESTADOS_DEMANDA_ACTIVA` los incluye. |
| R09-07 | Persistir y exponer `iniciadoEn`. | Migración 013, repositorio y `aVistaPublica()` (ISO o `null`). |
| R09-08 | Serializar transiciones concurrentes. | `SELECT ... FOR UPDATE` sobre el viaje + validación de dominio; el orden lo decide la fila bloqueada. No se usa `UPDATE ... WHERE estado = origen`. La excepción es `en-camino` contra cancelación del pasajero: no es un solo ganador (R10-07). |
| R09-09 | Autorización por rol y por recurso. | Solo `CHOFER` llega a las rutas; solo el chofer asignado las ejecuta. Otro chofer: `403`; pasajero, administrador y soporte: `403` por rol; viaje inexistente: `404`. |
| R09-10 | No introducir dependencias externas en la transacción. | Solo viaje, chofer, cobro y claves; sin mapas, notificaciones ni servicios externos con filas bloqueadas (ADR-0004). |

### 4.2 RF-10 — Cancelación actor-aware

| ID | Requerimiento | Criterio verificado |
|---|---|---|
| R10-01 | El pasajero dueño cancela en `SOLICITADO`, `ASIGNADO` o `CHOFER_EN_CAMINO`. | Responde `200`, deja `CANCELADO_POR_PASAJERO`, registra autor, `cerradoEn` y motivo; libera al chofer si lo había. |
| R10-02 | El chofer asignado cancela en `ASIGNADO` o `CHOFER_EN_CAMINO`. | Responde `200`, deja `CANCELADO_POR_CHOFER`, `canceladoPorId = choferId`, conserva `choferId` como historial y libera al chofer. |
| R10-03 | El chofer no puede cancelar en estados inválidos. | `EN_CURSO` y terminales: `409 TRANSICION_INVALIDA`. En `SOLICITADO` no hay chofer asignado: `403 NO_AUTORIZADO` por recurso. |
| R10-04 | El chofer (y el pasajero) no puede cancelar `EN_CURSO`. | `409 TRANSICION_INVALIDA`. Como el chofer no puede cancelar en ese estado, `finalizar` gana siempre contra la cancelación del chofer: no hay doble cobro y el chofer queda libre; la rama «gana la cancelación» no es alcanzable. La cancelación por soporte queda fuera de alcance (D8). |
| R10-05 | Cancelaciones simultáneas. | Gana una sola: un estado terminal, un autor y una liberación. La otra recibe `409`. |
| R10-06 | Cancelación contra aceptación. | Si gana la cancelación, la aceptación recibe `VIAJE_NO_DISPONIBLE`; si gana la aceptación, la cancelación libera al chofer. Nunca queda cancelado con chofer ocupado. |
| R10-07 | Cancelación contra transición. | Se serializan por la fila del viaje. `marcarEnCamino` contra cancelación del pasajero **no** es un solo ganador: por D3 el pasajero puede cancelar desde `CHOFER_EN_CAMINO`, así que si el chofer marca en camino primero la cancelación también puede completarse después. El invariante es de **coherencia**: `CHOFER_EN_CAMINO` con chofer ocupado o `CANCELADO_POR_PASAJERO` con chofer libre, nunca cancelado con chofer ocupado. `finalizar` gana siempre contra la cancelación del chofer (R10-04); `iniciar` solo compite con la cancelación del pasajero desde `CHOFER_EN_CAMINO`. No hay doble cobro. |
| R10-08 | Motivo obligatorio y acotado. | HTTP (Zod) y dominio (`validarMotivo`): obligatorio, no vacío y hasta 500 caracteres (`DATOS_INVALIDOS`). En la base: `VARCHAR(500)` y check de no nulo para cancelados, **sin check de no vacío**; `>500` lo rechaza también la base con `22001`. |
| R10-09 | Autorización por recurso. | Solo pasajero dueño o chofer asignado. Otro pasajero/chofer: `403`. Administrador y soporte: `403` por rol (D8). |
| R10-10 | La cancelación no genera cobro. | Ningún cancelado crea `CobroSimulado`. |

### 4.3 Contrato HTTP implementado

| Método y ruta | Rol | Transición | Errores principales |
|---|---|---|---|
| `POST /viajes/:id/en-camino` | `CHOFER` asignado | `ASIGNADO → CHOFER_EN_CAMINO` | `400`, `403`, `404`, `409 TRANSICION_INVALIDA` |
| `POST /viajes/:id/iniciar` | `CHOFER` asignado | `CHOFER_EN_CAMINO → EN_CURSO` | `400`, `403`, `404`, `409 TRANSICION_INVALIDA` |
| `POST /viajes/:id/finalizar` | `CHOFER` asignado | `EN_CURSO → FINALIZADO` | `400 CLAVE_DE_IDEMPOTENCIA_REQUERIDA`, `403`, `404`, `409 TRANSICION_INVALIDA` |
| `POST /viajes/:id/cancelar` | `PASAJERO` dueño o `CHOFER` asignado | Según actor y estado | `400 DATOS_INVALIDOS`, `403`, `404`, `409 TRANSICION_INVALIDA` |

Las tres primeras rutas tienen cuerpo vacío y responden `{ "viaje": { … } }`
con `iniciadoEn` en la vista. `finalizar` responde `{ "viaje", "cobro" }` y
conserva `Idempotency-Key`. `cancelar` exige `{ "motivo" }`. Las cuatro comparten
el contador de rate limit «de viajes» con crear, aceptar, cotizar, confirmar y
las escrituras administrativas (`docs/api.md` §7.1).

### 4.4 Persistencia y decisión D27

La migración 013 es idempotente y agrega los checks de `iniciado_en`, cierre y
autor de cancelación; el repositorio PostgreSQL lee y escribe la columna nueva.

**D27 sigue abierta:** `finalizar` sobre un viaje `SOLICITADO` responde
`403 NO_AUTORIZADO` (`"Solo el chofer asignado puede finalizar este viaje."`) y
no `409 TRANSICION_INVALIDA`, porque se valida al chofer antes que el estado.
Se documenta como comportamiento actual, no como cierre de la decisión.

## 5. Decisiones cerradas de la entrega

| # | Decisión | Estado |
|---|---|---|
| D1 | `finalizar` exige `EN_CURSO`; se descarta el origen `ASIGNADO` legacy. | Cerrado. Tests y flujos actualizados. |
| D2 | `iniciado_en` se agrega en esta entrega (migración 013). | Cerrado. |
| D3 | El pasajero cancela también desde `CHOFER_EN_CAMINO`. | Cerrado. |
| D4 | RF-07 y RF-22 no se implementan en esta rama. | Cerrado: siguen pendientes y especificados en §6. |
| D5 | Test de 50 aceptaciones contra PostgreSQL. | Cerrado: 50 casos en `tests/integration/postgres/postgres.test.js:634`, ejecutados en vivo en la suite de 48 tests PostgreSQL reales. |
| D6 | Una sola ruta `/cancelar` actor-aware; el caso de uso decide por vínculo con el recurso, no por rol. | Cerrado. |
| D7 | `finalizar` sigue cobrando `precioFijadoCentavos`; la tarifa final es E4. | Cerrado. |
| D8 | Sin cancelación por soporte: queda para E5/RF-15. | Cerrado y vigente. |
| D9 | Actualizar el ADR-0004 al cerrar. | Cerrado: el ADR refleja transiciones implementadas, test de 50 resuelto y ofertas pendientes. |

## 6. Alcance pendiente por D4

> RF-07, RF-22 y la integración de RF-08 con ofertas **no están implementados**.
> Se dejan especificados para la tarjeta que los retome.

### 6.1 RF-07 — Ofertas con vencimiento

| ID | Requerimiento | Criterio de aceptación |
|---|---|---|
| R07-01 | Persistir ofertas. | Tabla `ofertas` con `id`, `viaje_id`, `chofer_id`, `orden`, `estado`, `creada_en`, `vence_en`, `respondida_en`; único `(viaje_id, chofer_id)`; estados `PENDIENTE`, `ACEPTADA`, `RECHAZADA`, `VENCIDA`, `ANULADA`. |
| R07-02 | Vencimiento exclusivo. | Solo se acepta si `ahora < vence_en` y está `PENDIENTE`; si no, `410 OFERTA_VENCIDA` o `409 OFERTA_NO_PENDIENTE`. |
| R07-03 | Expiración sin cliente. | La validez no depende de que corra un proceso de vencimiento (I6). |
| R07-04 | Carrera aceptación/vencimiento. | Escritura condicional sobre la oferta: gana una sola. |
| R07-05 | API de ofertas. | `GET /ofertas`, `POST /ofertas/:id/aceptar`, `POST /ofertas/:id/rechazar` (`docs/api.md` §5.5). |

### 6.2 RF-22 — Viaje sin candidatos

| ID | Requerimiento | Criterio de aceptación |
|---|---|---|
| R22-01 | Cerrar un viaje sin candidatos. | `SOLICITADO` sin elegibles ni ofertas `PENDIENTE` pasa a `SIN_CHOFERES_DISPONIBLES`, sin chofer ni cobro. |
| R22-02 | Plazo total de búsqueda. | Al cumplirse, el viaje cierra y las ofertas `PENDIENTE` pasan a `ANULADA`. |
| R22-03 | Concurrencia. | Bloqueo viaje → ofertas; compite con aceptación y cancelación. |
| R22-04 | Sin reapertura. | Desde `SIN_CHOFERES_DISPONIBLES` no sale ninguna transición. |

### 6.3 RF-08 — Integración con ofertas

Cuando existan ofertas, la aceptación bloqueará **viaje → oferta → chofer**,
marcará la oferta `ACEPTADA`, anulará las demás `PENDIENTE` y recién entonces
ocupará al chofer. La aceptación directa ya garantiza un solo ganador y un chofer
como máximo en un viaje activo.

## 7. Verificación de la máquina de estados

- Constructor y `aVistaPublica()` aceptan los nueve estados y exponen
  `iniciadoEn`.
- Matriz válida: `ASIGNADO → CHOFER_EN_CAMINO`,
  `CHOFER_EN_CAMINO → EN_CURSO` (con `iniciadoEn`), `EN_CURSO → FINALIZADO`
  (con `cerradoEn`), cancelación del pasajero desde `SOLICITADO`/`ASIGNADO`/
  `CHOFER_EN_CAMINO` y del chofer desde `ASIGNADO`/`CHOFER_EN_CAMINO`.
- Matriz inválida: cualquier otro origen lanza `TRANSICION_INVALIDA` y no muta
  la entidad. Excepción deliberada documentada en R09-05.
- Aplicación: éxito, actor ajeno, viaje inexistente, origen inválido,
  idempotencia, cobro único, liberación única y carreras
  (`en-camino`/`iniciar`/`finalizar` contra cancelación, dos cancelaciones y dos
  transiciones simultáneas). En `en-camino` contra cancelación del pasajero se
  verifica la **coherencia**, no un único ganador: si gana `en-camino`, la
  cancelación posterior también puede completarse (D3). En `finalizar` contra
  cancelación del chofer gana siempre la finalización (R10-04), sin doble cobro.
- HTTP: flujo completo con los cuatro estados intermedios, `iniciadoEn`,
  `cerradoEn`, cobro y perfil del chofer; matriz de roles; `409` en transiciones
  inválidas; `404` para viaje inexistente; replay de finalización con
  `Idempotency-Replayed: true`.
- PostgreSQL: migración 013 idempotente, lectura/escritura de `iniciado_en`,
  checks de tiempos y autor, 50 aceptaciones concurrentes, chofer ocupado,
  aceptación contra cancelación, transiciones, carreras nuevas, motivo 500/501 y
  cancelación por chofer.

## 8. Detalle de concurrencia y orden de bloqueo

La escritura condicional del REQ §5.5 se implementa como
`SELECT ... FOR UPDATE` sobre la fila del viaje más validación de dominio antes
del `UPDATE`, no como `UPDATE ... WHERE estado = origen`:

- `en-camino` e `iniciar`: bloquean solo el viaje; verifican chofer asignado y
  estado de origen en el dominio; persisten la copia resultante.
- `finalizar`: viaje → chofer, cobro y clave en la misma transacción.
- `cancelar`: viaje → chofer (si hay) y liberación solo si
  `chofer.viajeActivoId === viaje.id`.
- Nadie toma el chofer antes que el viaje. Los reintentos por `40001`/`40P01`
  siguen en `PostgresDatabase.transaccion()`.
- Carrera `marcarEnCamino` vs cancelación del pasajero: **no** es de un solo
  ganador. Por D3 el pasajero puede cancelar desde `CHOFER_EN_CAMINO`, así que si
  el chofer marca en camino primero, la cancelación también puede completarse
  después. El invariante es de coherencia: el estado final es
  `CHOFER_EN_CAMINO` con chofer ocupado o `CANCELADO_POR_PASAJERO` con chofer
  libre; nunca un viaje cancelado con chofer ocupado.
- Carrera `finalizar` vs cancelación del chofer: por R10-04 el chofer no puede
  cancelar desde `EN_CURSO`, así que `finalizar` gana siempre; no hay doble cobro
  y el chofer queda libre. La rama «gana la cancelación» no es alcanzable hoy.
  `iniciar` solo compite con la cancelación del pasajero desde
  `CHOFER_EN_CAMINO`.
- El perdedor recibe un error de dominio: `TRANSICION_INVALIDA`,
  `VIAJE_NO_DISPONIBLE`, `CHOFER_OCUPADO` o `NO_AUTORIZADO` según el caso.
  R09-05 documenta la excepción de estados terminales en `asignar()`.

## 9. Verificación PostgreSQL y decisiones

- **D5 resuelta:** el test `50 aceptaciones concurrentes: exactamente un chofer
  gana` está en `tests/integration/postgres/postgres.test.js:634` y pasó en vivo
  dentro de los 48 tests PostgreSQL reales. Ya no hay pendiente de subir de 20 a
  50.
- **D9 cerrada:** el ADR-0004 refleja el test de 50, la idempotencia del cobro y
  las transiciones implementadas; solo queda pendiente el orden
  viaje → oferta → chofer cuando existan ofertas (RF-07).
- La verificación PostgreSQL se ejecutó con Docker: `pnpm test:db:up`,
  `pnpm test:integration:db` (48/48) y `pnpm test:db:down`; además
  `pnpm verificar:postgres` dio 16 OK / 0 fail / 2 omitidos. Ver §10.1.

## 10. Ejecución manual

### 10.1 Comandos

Orden ejecutado con Docker disponible (resultados en §3.4):

```bash
pnpm format:check          # OK
pnpm lint                  # OK
pnpm test:unit             # 189 tests, 189 pass, 0 fail
pnpm test:integration      # 58 tests, 58 pass, 0 fail; 4 suites PG omitidas aquí

pnpm test:db:up             # levanta compose.test.yaml y migra la base de test
pnpm test:integration:db    # 48 tests PostgreSQL reales, 48 pass, 0 fail, 0 skipped
pnpm test:db:down           # baja la base de test

pnpm verificar             # 15 OK, 0 fail, 3 omitidos (PM-10, PM-17, PM-18)

pnpm test:db:up             # requerido por verificar:postgres
pnpm verificar:postgres     # 16 OK, 0 fail, 2 omitidos (PM-17, PM-18)
pnpm test:db:down           # baja la base de test
```

`pnpm test:integration:db` incluye las 50 aceptaciones concurrentes, las carreras
nuevas y el caso de motivo 500/501. Las 4 suites omitidas en
`pnpm test:integration` son justamente las que corren en
`pnpm test:integration:db`. `TEST_DATABASE_URL` solo permite apuntar a una base
externa; no fue necesaria para esta ejecución.

### 10.2 Levantar la app para el flujo HTTP

```bash
pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm dev
```

Credenciales sembradas (ver `docs/guia-de-prueba-y-rutas.md` §3):
`pasajero@prog4.test` / `Pasajero1234!` y `chofer1@prog4.test` /
`Chofer1234!`. El chofer debe haber informado ubicación reciente
(`PUT /choferes/yo/ubicacion`) para aceptar.

### 10.3 Flujo completo: aceptar → en camino → iniciar → finalizar

```bash
BASE=http://localhost:3000

TOKEN_PASAJERO=$(curl -s -X POST "$BASE/auth/login" \
  -H 'content-type: application/json' \
  -d '{"email":"pasajero@prog4.test","contrasena":"Pasajero1234!"}' | jq -r '.token')

TOKEN_CHOFER=$(curl -s -X POST "$BASE/auth/login" \
  -H 'content-type: application/json' \
  -d '{"email":"chofer1@prog4.test","contrasena":"Chofer1234!"}' | jq -r '.token')

CLAVE_VIAJE="req09-$(date +%s)"

VIAJE_JSON=$(curl -s -X POST "$BASE/viajes" \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN_PASAJERO" \
  -H "Idempotency-Key: $CLAVE_VIAJE" \
  -d '{"origen":{"lat":-34.6037,"lng":-58.3816},"destino":{"lat":-34.6083,"lng":-58.3712}}')
VIAJE_ID=$(echo "$VIAJE_JSON" | jq -r '.viaje.id')
echo "$VIAJE_JSON" | jq '.viaje | {id, estado, iniciadoEn}'

# ASIGNADO
curl -s -X POST "$BASE/viajes/$VIAJE_ID/aceptar" \
  -H "authorization: Bearer $TOKEN_CHOFER" \
  | jq '.viaje | {estado, choferId, iniciadoEn}'

# CHOFER_EN_CAMINO
curl -s -X POST "$BASE/viajes/$VIAJE_ID/en-camino" \
  -H "authorization: Bearer $TOKEN_CHOFER" \
  | jq '.viaje | {estado, iniciadoEn}'

# EN_CURSO: el servidor fija iniciadoEn
curl -s -X POST "$BASE/viajes/$VIAJE_ID/iniciar" \
  -H "authorization: Bearer $TOKEN_CHOFER" \
  | jq '.viaje | {estado, iniciadoEn}'

# FINALIZADO + cobro
CLAVE_FINAL="req09-final-$(date +%s)"
curl -s -X POST "$BASE/viajes/$VIAJE_ID/finalizar" \
  -H "authorization: Bearer $TOKEN_CHOFER" \
  -H "Idempotency-Key: $CLAVE_FINAL" | jq '{estado: .viaje.estado, cerradoEn: .viaje.cerradoEn, cobro}'

# Replay: 200 con Idempotency-Replayed: true y el mismo cobro
curl -s -i -X POST "$BASE/viajes/$VIAJE_ID/finalizar" \
  -H "authorization: Bearer $TOKEN_CHOFER" \
  -H "Idempotency-Key: $CLAVE_FINAL" | sed -n '1,15p'

curl -s "$BASE/viajes/$VIAJE_ID/cobro" \
  -H "authorization: Bearer $TOKEN_PASAJERO" | jq
```

Si se intenta `finalizar` antes de `iniciar`, la respuesta es
`409 TRANSICION_INVALIDA` con
`"Solo un viaje en curso puede finalizarse."`.

### 10.4 Flujo alternativo: cancelación por el chofer desde CHOFER_EN_CAMINO

```bash
CLAVE_CANCEL="req10-$(date +%s)"
CANCEL_JSON=$(curl -s -X POST "$BASE/viajes" \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN_PASAJERO" \
  -H "Idempotency-Key: $CLAVE_CANCEL" \
  -d '{"origen":{"lat":-34.6037,"lng":-58.3816},"destino":{"lat":-34.6083,"lng":-58.3712}}')
CANCEL_ID=$(echo "$CANCEL_JSON" | jq -r '.viaje.id')

curl -s -X POST "$BASE/viajes/$CANCEL_ID/aceptar" \
  -H "authorization: Bearer $TOKEN_CHOFER" | jq -r '.viaje.estado'
curl -s -X POST "$BASE/viajes/$CANCEL_ID/en-camino" \
  -H "authorization: Bearer $TOKEN_CHOFER" | jq -r '.viaje.estado'

curl -s -X POST "$BASE/viajes/$CANCEL_ID/cancelar" \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN_CHOFER" \
  -d '{"motivo":"Cancelado por el chofer antes de iniciar"}' \
  | jq '.viaje | {estado, canceladoPorId, motivoCancelacion, choferId}'

# El chofer queda libre
curl -s "$BASE/choferes/yo" -H "authorization: Bearer $TOKEN_CHOFER" \
  | jq '{estado, viajeActivoId}'
```

Esperado: `CANCELADO_POR_CHOFER`, `canceladoPorId` igual al `userId` del chofer,
`choferId` conservado como historial y `viajeActivoId: null`. El pasajero dueño
puede cancelar en los mismos estados y obtiene `CANCELADO_POR_PASAJERO`; soporte
y administrador reciben `403` por rol (D8).

## 11. Referencias

- `docs/modelo.md` §4.10 (Viaje), §4.11 (Oferta), §6.1 (estados del viaje),
  §6.2 (estados de la oferta), §9.1 (orden de bloqueo), §9.2–§9.5 (carreras).
- `docs/api.md` §4.4 (viajes implementados), §5.5 (ofertas pendientes),
  §5.6 (transiciones), §7.1 (límites) y §8 (D5, D6, D7, D24, D27).
- `docs/adr/0004-bloqueo-de-filas-para-asignacion-y-cancelacion.md`.
- `db/migrations/002_viajes.sql` y `db/migrations/013_viaje_iniciado_en.sql`.
- `src/domain/entities/viaje.js`;
  `src/application/use-cases/viajes/{aceptar,marcar-en-camino,iniciar,finalizar,cancelar}-viaje.js`.
- `src/infrastructure/adapters/out/persistence/postgres-viaje-repository.js` y
  `postgres-chofer-repository.js`.
- `tests/unit/application/viajes/`, `tests/integration/cobros.test.js` y
  `tests/integration/postgres/postgres.test.js`.
- `docs/guia-de-prueba-y-rutas.md` y `docs/prueba-manual-requerimientos.md`.

## 12. RF-07 y RF-22: ofertas con vencimiento y cierre sin candidatos

> Esta sección se agregó el 2026-11-29 y **reemplaza** el alcance pendiente de
> §6. El contenido anterior se conserva como registro de la decisión D4.

### 12.1 Requerimiento y decisión

- **RF-07:** el viaje se ofrece a choferes elegibles. La oferta vence en el
  servidor aunque el cliente esté cerrado. Al vencer, la búsqueda continúa con
  el siguiente candidato.
- **RF-22:** si no quedan candidatos o vencen todas las ofertas, el viaje se
  cierra en `SIN_CHOFERES_DISPONIBLES`.
- **Decisión:** la búsqueda es **secuencial**: como máximo hay **una oferta
  `PENDIENTE` por viaje**. Esto coincide con «pasando al siguiente» y evita
  carreras entre ofertas paralelas. La garantía se refuerza con un índice único
  parcial en la base.
- El flujo directo anterior (`GET /viajes/disponibles` +
  `POST /viajes/:id/aceptar`) **se conserva**. Las ofertas conviven con él: un
  chofer con oferta pendiente la acepta por cualquiera de las dos rutas; un
  chofer sin oferta puede seguir aceptando directamente.

### 12.2 Modelo de la oferta

La entidad `Oferta` es inmutable y vive en `src/domain/entities/oferta.js`.

| Estado | Significado |
|---|---|
| `PENDIENTE` | Esperando respuesta; solo se puede aceptar/rechazar antes de `venceEn`. |
| `ACEPTADA` | El chofer la aceptó y el viaje se asignó. |
| `RECHAZADA` | El chofer la rechazó; la búsqueda siguió. |
| `VENCIDA` | El plazo terminó; la búsqueda siguió. |
| `ANULADA` | El viaje se asignó a otro, se canceló o se cerró sin choferes. |

Reglas:

- `estadoEfectivo(ahora)` informa `VENCIDA` si la oferta está `PENDIENTE` y
  `ahora >= venceEn`, **aunque el barrido todavía no haya persistido** el
  cambio. Así una oferta vencida nunca se puede aceptar (I6).
- `aceptar`/`rechazar` exigen estado `PENDIENTE` y `ahora < venceEn`.
- `vencer` exige estado `PENDIENTE` y `ahora >= venceEn`.
- `anular` exige estado `PENDIENTE`; no exige que haya vencido.
- `orden` es correlativo por viaje: 1, 2, 3… y no se repite.
- Un mismo par `(viaje, chofer)` recibe como máximo una oferta.

### 12.3 Búsqueda secuencial y vencimiento del lado del servidor

El motor está en `src/application/services/motor-de-ofertas.js`.

1. Al crear o confirmar un viaje, el composition root dispara
   `iniciarBusquedaOferta` **después** de confirmar la transacción del viaje.
   Es *best-effort*: si falla, el viaje queda creado y el barrido lo retoma.
2. `avanzar` bloquea el viaje (`viaje → ofertas → chofer`, ADR-0004), busca el
   candidato más cercano con `BuscadorDeChoferesCercanos` (RF-06), descarta a
   los choferes que ya recibieron una oferta para ese viaje y crea la siguiente
   oferta con `venceEn = ahora + OFERTA_VIGENCIA_MS`.
3. El barrido periódico (`OFERTA_BARRIDO_MS`) lista las ofertas `PENDIENTE`
   vencidas, las pasa a `VENCIDA` y vuelve a avanzar cada viaje afectado. Corre
   en el servidor, iniciado por `main.js`, sin depender de que el cliente esté
   abierto. Los tests lo invocan a mano con `composicion.barridoOfertas()`.
4. Si el viaje **nunca tuvo ofertas** y no hay candidatos, se reintenta en cada
   barrido hasta `OFERTA_BUSQUEDA_TOTAL_MS`; recién ahí se cierra. Esto permite
   que un chofer aparezca unos segundos después de creado el viaje.
5. Si el viaje **ya tuvo al menos una oferta** y no quedan candidatos, se cierra
   de inmediato, sin esperar el plazo total.
6. Al asignar o cancelar, las ofertas pendientes restantes pasan a `ANULADA`
   (o a `VENCIDA` si su plazo ya había terminado).

La transacción de aceptación de una oferta usa el orden global de bloqueo
**viaje → oferta → chofer**. La de rechazo usa **viaje → oferta**. El barrido
vence ofertas en una transacción propia y luego avanza cada viaje en otra, para
no ampliar el rango de bloqueo.

### 12.4 RF-22: cierre sin choferes disponibles

`Viaje.marcarSinChoferesDisponibles(ahora)` solo aplica a un viaje `SOLICITADO`
sin chofer y fija `cerradoEn`. El viaje queda terminal, sin `choferId`, y la
migración 015 exige `cerrado_en` para ese estado. Los caminos que lo producen:

- el barrido agota los candidatos después de haber ofrecido;
- vence la última oferta y no hay siguiente candidato;
- se cumple `OFERTA_BUSQUEDA_TOTAL_MS` sin haber conseguido candidatos.

Las ofertas que quedaran `PENDIENTE` se anulan (o vencen) en la misma
transacción.

### 12.5 Contrato HTTP

Todas las rutas de ofertas exigen rol `CHOFER` y token válido. El destinatario
solo puede responder **sus propias** ofertas.

| Método y ruta | Descripción |
|---|---|
| `GET /ofertas?estado=PENDIENTE` | Lista las ofertas del chofer autenticado. Sin `estado`, solo `PENDIENTE`. Las vencidas se informan como `VENCIDA` aunque el barrido no haya corrido. |
| `POST /ofertas/{id}/aceptar` | Acepta la oferta y asigna el viaje. Responde `{ oferta, viaje }`. |
| `POST /ofertas/{id}/rechazar` | Rechaza la oferta y avanza al siguiente candidato. Responde `{ oferta }`. |

Cada oferta incluye el resumen del viaje (`origen`, `destino`,
`distanciaEstimadaM`, `precioFijadoCentavos`, `multiplicadorFijado`), sin datos
personales del pasajero.

Errores relevantes:

| HTTP | Código | Cuándo |
|---|---|---|
| `400` | `DATOS_INVALIDOS` | `estado` de consulta inválido o identificador mal formado. |
| `403` | `NO_AUTORIZADO` | La oferta pertenece a otro chofer. |
| `404` | `NO_ENCONTRADO` | La oferta o el viaje no existen. |
| `409` | `OFERTA_NO_PENDIENTE` | La oferta ya fue aceptada, rechazada, vencida o anulada. |
| `409` | `VIAJE_NO_DISPONIBLE` | El viaje ya no está `SOLICITADO`. |
| `409` | `CHOFER_NO_ELEGIBLE` / `CHOFER_OCUPADO` | El chofer dejó de ser elegible o ya tiene un viaje. |
| `410` | `OFERTA_VENCIDA` | La oferta venció; el servidor la marca `VENCIDA` y avanza. |

La aceptación directa `POST /viajes/{id}/aceptar` mantiene su contrato, pero
ahora es coherente con las ofertas:

- si el chofer tiene una oferta `PENDIENTE` y vigente, se marca `ACEPTADA`;
- si tiene una oferta vencida, responde `410 OFERTA_VENCIDA`, la marca
  `VENCIDA` y avanza al siguiente;
- si tiene una oferta ya respondida o anulada, responde
  `409 OFERTA_NO_PENDIENTE`;
- si no tiene oferta, la aceptación directa sigue permitida y anula las
  ofertas pendientes de otros choferes.

### 12.6 Persistencia y migración

`db/migrations/015_ofertas.sql` crea la tabla `ofertas` y es idempotente:

- columnas: `id`, `viaje_id`, `chofer_id`, `orden`, `estado`, `creada_en`,
  `vence_en`, `respondida_en`;
- FKs a `viajes` y `usuarios` con `ON DELETE CASCADE`;
- checks de estado, vigencia (`vence_en > creada_en`) y coherencia de
  `respondida_en` (nula solo en `PENDIENTE`);
- índices únicos `(viaje_id, chofer_id)` y `(viaje_id, orden)`;
- índice único parcial `(viaje_id) WHERE estado = 'PENDIENTE'`: una sola oferta
  pendiente por viaje;
- índices para `(chofer_id, estado)` y para el barrido
  `(estado, vence_en) WHERE estado = 'PENDIENTE'`;
- backfill de `cerrado_en` para viajes históricos
  `SIN_CHOFERES_DISPONIBLES` y endurecimiento de `viajes_cierre_check`.

La tabla se agregó a la lista esperada del test de migraciones y al `TRUNCATE`
del kit PostgreSQL.

### 12.7 Configuración

| Variable | Default | Uso |
|---|---|---|
| `OFERTA_VIGENCIA_MS` | `30000` | Plazo de cada oferta. |
| `OFERTA_BUSQUEDA_TOTAL_MS` | `120000` | Plazo total de búsqueda antes de cerrar un viaje sin candidatos. Debe ser `>= OFERTA_VIGENCIA_MS`. |
| `OFERTA_BARRIDO_MS` | `5000` | Período del barrido que vence ofertas y avanza. |

El barrido se inicia en `main.js` y se detiene en el `shutdown`. No mantiene
vivo el proceso por sí solo (`unref`).

### 12.8 Pruebas agregadas

- `tests/unit/domain/oferta.test.js`: máquina de estados, vencimiento efectivo,
  inmutabilidad y validaciones.
- `tests/unit/domain/viaje.test.js`: `marcarSinChoferesDisponibles` y sus
  transiciones inválidas.
- `tests/unit/application/ofertas/ofertas.test.js`: búsqueda secuencial,
  rechazo, aceptación, vencimiento por barrido, reintento sin candidatos,
  cierre RF-22, coherencia con el flujo directo, anulación al cancelar,
  listado con vencimiento efectivo y autorización.
- `tests/integration/ofertas.test.js`: `GET /ofertas`, aceptar/rechazar,
  avance, barrido, cierre RF-22, flujo directo, `410 OFERTA_VENCIDA`,
  autorización y validación por HTTP.
- `tests/integration/postgres/ofertas.test.js`: persistencia, avance
  secuencial, vencimiento, cierre por plazo total, constraints e índices,
  carrera aceptar/rechazar y 50 aceptaciones concurrentes de ofertas.
- `tests/integration/postgres/postgres.test.js`: tabla, índices y checks de
  `ofertas` en el esquema esperado.

### 12.9 Verificación local observada

| Comando | Resultado |
|---|---|
| `pnpm format:check` | OK. |
| `pnpm lint` | OK. |
| `pnpm test:unit` | 214 tests, 214 pass, 0 fail. |
| `pnpm test:integration` | 65 tests, 65 pass, 0 fail; las suites PostgreSQL se omiten en este comando. |
| `pnpm test:db:up` → `pnpm test:integration:db` → `pnpm test:db:down` | 55 tests PostgreSQL reales, 55 pass, 0 fail, 0 skipped. |
| `pnpm verificar` | 15 OK, 0 fail, 3 omitidos (PM-10, PM-17, PM-18). |
| `pnpm test:db:up` → `pnpm verificar:postgres` | 16 OK, 0 fail, 2 omitidos (PM-17 y PM-18). |

### 12.10 Prueba manual

La guía completa está en `docs/guia-de-prueba-y-rutas.md` §6.10. Para ver el
vencimiento sin esperar 30 segundos, levantá la app con plazos cortos:

```bash
ADAPTERS_MODE=fake \
OFERTA_VIGENCIA_MS=3000 \
OFERTA_BUSQUEDA_TOTAL_MS=12000 \
OFERTA_BARRIDO_MS=500 \
pnpm start
```

Con dos choferes habilitados, disponibles y con ubicación vigente:

```bash
# El pasajero crea el viaje; el servidor ofrece al primer candidato.
curl -s -X POST http://localhost:3000/viajes \
  -H "Authorization: Bearer $TOKEN_PASAJERO" \
  -H "Idempotency-Key: oferta-manual-1" \
  -H "Content-Type: application/json" \
  -d '{"origen":{"lat":-34.6037,"lng":-58.3816},"destino":{"lat":-34.6083,"lng":-58.3712}}'

# El primer chofer ve su oferta.
curl -s http://localhost:3000/ofertas \
  -H "Authorization: Bearer $TOKEN_CHOFER_1" | jq

# Pasados OFERTA_VIGENCIA_MS, la oferta figura VENCIDA y el segundo chofer
# recibe la siguiente, sin que el cliente haya hecho nada.
curl -s "http://localhost:3000/ofertas?estado=VENCIDA" \
  -H "Authorization: Bearer $TOKEN_CHOFER_1" | jq
curl -s http://localhost:3000/ofertas \
  -H "Authorization: Bearer $TOKEN_CHOFER_2" | jq

# Pasado OFERTA_BUSQUEDA_TOTAL_MS sin respuesta, el viaje queda cerrado.
curl -s http://localhost:3000/viajes/$VIAJE_ID \
  -H "Authorization: Bearer $TOKEN_PASAJERO" | jq '.viaje.estado'
```

Para PostgreSQL real, ejecutá `pnpm test:db:up`, `pnpm test:integration:db` y
`pnpm test:db:down`; el runner configura `TEST_DATABASE_URL` y limpia la base
de prueba. No hace falta configurar nada a mano.

### 12.11 Archivos principales

- Dominio: `src/domain/entities/oferta.js`, `src/domain/entities/viaje.js`.
- Aplicación: `src/application/services/motor-de-ofertas.js`,
  `src/application/services/vista-oferta.js`,
  `src/application/use-cases/ofertas/`.
- Adaptadores: `in-memory-oferta-repository.js`,
  `postgres-oferta-repository.js`, `ofertas.routes.js`,
  `ofertas.schemas.js`.
- Composición: `src/composition-root.js`, `src/main.js`,
  `src/infrastructure/config/env.js`, `.env.example`.
- Base: `db/migrations/015_ofertas.sql`.
- Pruebas: las listadas en §12.8 y los kits
  `tests/helpers/{viajes,postgres}-kit.js`.

### 12.12 Límites y decisiones

- **Sin notificaciones push:** el chofer consulta `GET /ofertas`; la oferta
  igual vence en el servidor.
- **Una oferta por vez:** si se quisiera ofrecer en paralelo, hay que cambiar
  el índice parcial y el motor; las garantías de aceptación seguirían valiendo.
- **Flujo directo conservado:** no se eliminaron `GET /viajes/disponibles` ni
  `POST /viajes/:id/aceptar`.
- **Sin cancelación por soporte:** se mantiene la decisión previa; solo
  pasajero y chofer cancelan.
- **Plazo de gracia:** un viaje sin ninguna oferta espera
  `OFERTA_BUSQUEDA_TOTAL_MS`; uno que ya ofreció y agotó candidatos cierra de
  inmediato.
- **Listado acotado:** `GET /ofertas` devuelve hasta 50 ofertas del estado
  pedido; no hay paginación todavía.
- **Vencimiento perezoso:** aunque el barrido se retrase, `estadoEfectivo`
  impide aceptar una oferta vencida; el barrido solo persiste el estado y
  dispara el avance.

## 13. Re-análisis del requerimiento (2026-11-29)

> Esta sección se agregó tras una revisión nueva y completa del requerimiento
> sobre el estado ya commiteado (`53beeab`). **No se modificó código** y **no se
> hizo ningún commit**. El contenido de §1–§12 se conserva íntegramente.

### 13.1 Alcance de la revisión

Se volvieron a leer, contra RF-07 y RF-22, el motor de ofertas, la entidad
`Oferta`, los cinco casos de uso de ofertas, la coherencia de la aceptación
directa y de la cancelación, ambos repositorios, la migración 015, el arranque
del servidor y el ciclo de vida del barrido. Se reproducen además todas las
verificaciones locales (§13.4).

### 13.2 Puntos verificados especialmente

| Punto | Resultado |
|---|---|
| Arranque del barrido en el servidor | Confirmado: `src/main.js` llama a `composicion.iniciarBarridoOfertas()` justo después de `startHttpServer`. El temporizador usa `unref()` y se detiene en `composicion.shutdown`, registrado como `cerrarRecursos` del handler de señales. |
| Lote del barrido (`lote = 100`) | No es pérdida de vencimientos: si hay más de 100 ofertas o viajes en una pasada, los restantes se procesan en la siguiente (5 s por defecto). Es consistencia eventual, no una brecha de RF-07/RF-22. |
| Tope de candidatos (`BUSQUEDA_MAX_CANDIDATOS = 10`) | El conjunto de candidatos está definido por el contrato de `BuscadorDeChoferesCercanos` (RF-06/ADR-0006): hasta 10 elegibles dentro de `BUSQUEDA_RADIO_M`, del más cercano al más lejano (`docs/api.md` §5.5). RF-22 cierra cuando se agota **ese** conjunto. Choferes elegibles fuera del top-10 quedan fuera del alcance documentado; atenderlos exigiría cambiar el puerto para excluir/paginar los ya ofertados. |
| Filtro `GET /ofertas?estado=VENCIDA` | El filtro se aplica al estado **persistido**; el campo `estado` de cada oferta devuelta sí es el **efectivo**. Por eso `?estado=PENDIENTE` (default) incluye ofertas vencidas informadas como `VENCIDA` antes de que corra el barrido, mientras que `?estado=VENCIDA` solo las muestra después de persistidas. Es una distinción de consulta, no de validez: una oferta vencida nunca es aceptable. |
| Orden de bloqueo | `viaje → oferta → chofer` se respeta al aceptar oferta y en la aceptación directa; rechazo y cierre usan `viaje → oferta`. El barrido persiste vencimientos en una transacción y avanza cada viaje en otra. |
| RF-22 sin chofer | `Viaje.marcarSinChoferesDisponibles` solo desde `SOLICITADO` sin chofer, fija `cerradoEn`, no genera cobro y la migración 015 lo exige. Sin reapertura. |

### 13.3 Propuesta resultante

La propuesta sigue siendo la implementada y commiteada: búsqueda secuencial,
una oferta `PENDIENTE` por viaje, vencimiento calculado en el servidor con
`estadoEfectivo` y persistido por un barrido en segundo plano, avance al
siguiente candidato y cierre `SIN_CHOFERES_DISPONIBLES` al agotarse los
candidatos o el plazo total. **No se propone ningún cambio de código** porque la
revisión no encontró una inconsistencia con el requerimiento. Los límites
anteriores quedan registrados como decisiones/alcance documentado; si se quiere
que RF-22 agote *todos* los choferes elegibles del radio (no solo los 10 más
cercanos), hay que aprobar antes un cambio del puerto
`BuscadorDeChoferesCercanos` y de sus dos adaptadores.

### 13.4 Verificación reproducida

| Comando | Resultado observado el 2026-11-29 |
|---|---|
| `pnpm format:check` | OK. |
| `pnpm lint` | OK. |
| `pnpm test:unit` | 214/214. |
| `pnpm test:integration` | 65/65; 5 suites PostgreSQL omitidas aquí. |
| `pnpm test:db:up` → `pnpm test:integration:db` → `pnpm test:db:down` | 55/55 PostgreSQL reales, 0 fallos. |
| `pnpm verificar` | 15 OK, 0 fallos, 3 omitidos (PM-10, PM-17, PM-18). |
| `pnpm test:db:up` → `pnpm verificar:postgres` → `pnpm test:db:down` | 16 OK, 0 fallos, 2 omitidos (PM-17, PM-18). |

El árbol de trabajo estaba limpio antes de esta sección; el único cambio de
esta revisión es documental (esta sección y la precisión en `docs/api.md` §5.5).
Queda pendiente la confirmación explícita para cualquier commit.
