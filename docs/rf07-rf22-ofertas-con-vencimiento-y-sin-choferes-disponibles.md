# RF-07 y RF-22 — Ofertas a choferes elegibles con vencimiento en el servidor y estado «sin choferes disponibles»

- **Estado:** implementado y verificado en la rama
  `E3-·-RF-09-+-RF-07-+-RF-22-+-RF-08-+-RF-10-—-Estados,-ofertas-y-asignación`.
- **Fecha:** 2026-11-29.
- **Commits:** `53beeab` (implementación) y `29f0702` (documentación del
  re-análisis).
- **Carácter:** documento específico de RF-07/RF-22. Complementa, y no reemplaza,
  `docs/rf09-rf07-rf22-rf08-rf10-requerimientos-y-cambios.md` (§12 y §13),
  `docs/api.md` (§5.5) y `docs/modelo.md` (§4.11, §6.2, §9.5).

## 1. Requerimiento

**RF-07.** El viaje se ofrece a choferes elegibles. Cada oferta tiene un plazo que
vence **en el servidor**, aunque el cliente esté cerrado. Al vencer, la búsqueda
pasa al siguiente candidato.

**RF-22.** Si no quedan candidatos o vencen todas las ofertas, el viaje se cierra
en `SIN_CHOFERES_DISPONIBLES`.

## 2. Propuesta implementada

- **Búsqueda secuencial:** como máximo **una oferta `PENDIENTE` por viaje**. Eso
  materializa «pasando al siguiente» y evita carreras entre ofertas paralelas.
  Se refuerza con el índice único parcial
  `ofertas_viaje_pendiente_uq (viaje_id) WHERE estado = 'PENDIENTE'`.
- **Vencimiento del lado del servidor:** `Oferta.estadoEfectivo(ahora)` informa
  `VENCIDA` cuando `ahora >= venceEn`, aunque el barrido todavía no haya
  persistido el cambio. Una oferta vencida nunca puede aceptarse.
- **Barrido en segundo plano:** el servidor persiste los vencimientos y avanza
  los viajes afectados cada `OFERTA_BARRIDO_MS`. No depende de que haya un
  cliente abierto.
- **Cierre RF-22:** `Viaje.marcarSinChoferesDisponibles(ahora)` solo desde
  `SOLICITADO` sin chofer; fija `cerradoEn`, no genera cobro y es terminal.
- **Flujo directo conservado:** `GET /viajes/disponibles` y
  `POST /viajes/:id/aceptar` siguen vigentes y son coherentes con las ofertas.

## 3. Cómo funciona el flujo

1. Al crear o confirmar un viaje, el composition root dispara
   `iniciarBusquedaOferta` **después** de confirmar la transacción. Es
   *best-effort*: si falla, el barrido lo retoma.
2. `motor-de-ofertas.js` bloquea la fila del viaje, pide a
   `BuscadorDeChoferesCercanos` los elegibles más cercanos, descarta los que ya
   recibieron una oferta en ese viaje y crea la siguiente con
   `venceEn = ahora + OFERTA_VIGENCIA_MS`.
3. El chofer acepta o rechaza su oferta; si no responde, el barrido la vence. En
   los tres casos se busca al siguiente candidato dentro de la misma
   transacción (o en la siguiente pasada del barrido).
4. Si ya hubo ofertas y no quedan candidatos, el viaje cierra de inmediato. Si
   nunca hubo ofertas, se reintenta hasta `OFERTA_BUSQUEDA_TOTAL_MS` y recién
   entonces cierra.
5. Al asignar o cancelar, las ofertas pendientes restantes pasan a `ANULADA` (o
   a `VENCIDA` si su plazo ya había terminado).

Archivos principales:

| Capa | Archivo |
|---|---|
| Dominio | `src/domain/entities/oferta.js`, `src/domain/entities/viaje.js` |
| Aplicación | `src/application/services/motor-de-ofertas.js`, `src/application/services/vista-oferta.js` |
| Casos de uso | `src/application/use-cases/ofertas/{iniciar-busqueda-oferta,barrido-ofertas,aceptar-oferta,rechazar-oferta,listar-ofertas}.js` |
| Adaptadores | `src/infrastructure/adapters/out/persistence/{in-memory,postgres}-oferta-repository.js`, `ofertas.routes.js`, `ofertas.schemas.js` |
| Composición | `src/composition-root.js`, `src/main.js`, `src/infrastructure/config/env.js` |
| Base | `db/migrations/014_ofertas.sql` |

### Estados de la oferta

| Estado | Significado |
|---|---|
| `PENDIENTE` | Esperando respuesta; solo se puede aceptar/rechazar antes de `venceEn`. |
| `ACEPTADA` | El chofer la aceptó y el viaje quedó `ASIGNADO`. |
| `RECHAZADA` | El chofer la rechazó; la búsqueda siguió. |
| `VENCIDA` | Terminó el plazo; la búsqueda siguió. |
| `ANULADA` | El viaje se asignó a otro, se canceló o se cerró sin choferes. |

`aceptar`/`rechazar` exigen `PENDIENTE` y `ahora < venceEn`. `vencer` exige
`PENDIENTE` y `ahora >= venceEn`. `anular` exige `PENDIENTE`. La entidad es
inmutable: cada transición devuelve una copia.

## 4. API HTTP

Todas exigen rol `CHOFER` y token válido; el destinatario solo puede responder
**sus propias** ofertas.

| Método y ruta | Descripción |
|---|---|
| `GET /ofertas?estado=PENDIENTE` | Lista hasta 50 ofertas del chofer. Sin `estado`, solo `PENDIENTE`. |
| `POST /ofertas/{id}/aceptar` | Acepta y asigna el viaje. Responde `{ oferta, viaje }`. |
| `POST /ofertas/{id}/rechazar` | Rechaza y avanza al siguiente. Responde `{ oferta }`. |

Cada oferta incluye el resumen del viaje (`origen`, `destino`,
`distanciaEstimadaM`, `precioFijadoCentavos`, `multiplicadorFijado`), sin datos
personales del pasajero.

- El parámetro `estado` filtra por el estado **persistido**; el campo `estado` de
  la respuesta es el **efectivo**. Por eso `?estado=PENDIENTE` (default) incluye
  ofertas vencidas informadas como `VENCIDA` antes del barrido, mientras que
  `?estado=VENCIDA` solo devuelve las ya persistidas. En ambos casos una oferta
  vencida es inaceptable.
- Errores: `400 DATOS_INVALIDOS`, `403 NO_AUTORIZADO`, `404 NO_ENCONTRADO`,
  `409 OFERTA_NO_PENDIENTE`, `409 VIAJE_NO_DISPONIBLE`,
  `409 CHOFER_NO_ELEGIBLE`/`CHOFER_OCUPADO` y `410 OFERTA_VENCIDA`.
- La aceptación directa `POST /viajes/{id}/aceptar`: con oferta vigente la marca
  `ACEPTADA`; con oferta vencida responde `410` y avanza; con oferta respondida
  responde `409 OFERTA_NO_PENDIENTE`; sin oferta, acepta y anula las pendientes
  de otros choferes.

## 5. Configuración y persistencia

| Variable | Default | Uso |
|---|---|---|
| `OFERTA_VIGENCIA_MS` | `30000` | Plazo de cada oferta. |
| `OFERTA_BUSQUEDA_TOTAL_MS` | `120000` | Plazo total antes de cerrar el viaje; debe ser `>= OFERTA_VIGENCIA_MS`. |
| `OFERTA_BARRIDO_MS` | `5000` | Período del barrido. |
| `BUSQUEDA_MAX_CANDIDATOS` | `10` | Tope de elegibles devueltos por el buscador (RF-06). |
| `BUSQUEDA_RADIO_M` | `5000` | Radio de búsqueda. |

`db/migrations/014_ofertas.sql` crea la tabla `ofertas` (idempotente) con FKs,
checks de estado/vigencia/respuesta, unicidad `(viaje_id, chofer_id)` y
`(viaje_id, orden)`, el índice parcial de `PENDIENTE`, índices para el listado y
el barrido, y exige `cerrado_en` para `SIN_CHOFERES_DISPONIBLES`.

Orden de bloqueo (ADR-0004): **viaje → oferta → chofer** al aceptar;
**viaje → oferta** al rechazar, cerrar, asignar directamente o cancelar. El
barrido persiste vencimientos en una transacción propia y luego avanza cada
viaje en otra. El temporizador se inicia en `src/main.js:24`, usa `unref()` y se
detiene en `shutdown`.

## 6. Pruebas

### 6.1 Cobertura agregada

| Archivo | Qué cubre |
|---|---|
| `tests/unit/domain/oferta.test.js` | Máquina de estados, vencimiento efectivo, inmutabilidad y validaciones. |
| `tests/unit/domain/viaje.test.js` | `marcarSinChoferesDisponibles` y transiciones inválidas. |
| `tests/unit/application/ofertas/ofertas.test.js` | Búsqueda secuencial, rechazo, aceptación, vencimiento por barrido, reintento sin candidatos, cierre RF-22, coherencia con el flujo directo, anulación al cancelar, listado efectivo y autorización. |
| `tests/integration/ofertas.test.js` | `GET /ofertas`, aceptar/rechazar por HTTP, avance, barrido, cierre RF-22, flujo directo, `410` y validación. |
| `tests/integration/postgres/ofertas.test.js` | Persistencia, avance secuencial, vencimiento, cierre por plazo total, constraints, carrera aceptar/rechazar y 50 aceptaciones concurrentes. |
| `tests/integration/postgres/postgres.test.js` | Tabla, índices y checks de `ofertas` en el esquema esperado. |

### 6.2 Comandos y resultados observados (2026-11-29)

```bash
cd Prog4-Puljiz

pnpm format:check                      # OK
pnpm lint                              # OK
pnpm test:unit                         # 214 tests, 214 pass, 0 fail
pnpm test:integration                  # 65 tests, 65 pass, 0 fail; 5 suites PG omitidas

pnpm test:db:up                        # levanta y migra la base de test
pnpm test:integration:db               # 55 tests PostgreSQL reales, 0 fail
pnpm test:db:down                      # baja la base de test

pnpm verificar                         # 15 OK, 0 fail, 3 omitidos (PM-10, PM-17, PM-18)

pnpm test:db:up
pnpm verificar:postgres                # 16 OK, 0 fail, 2 omitidos (PM-17, PM-18)
pnpm test:db:down
```

`pnpm test:integration` omite las suites PostgreSQL por diseño; se ejecutan con
`pnpm test:integration:db`. Para PostgreSQL real el runner configura
`TEST_DATABASE_URL` y limpia la base; no hay que configurar nada a mano.

## 7. Ejecución manual

### 7.1 Arrancar con plazos cortos

Para ver el vencimiento sin esperar 30 segundos:

```bash
cd Prog4-Puljiz
pnpm db:up && pnpm db:migrate && pnpm db:seed

ADAPTERS_MODE=fake \
OFERTA_VIGENCIA_MS=3000 \
OFERTA_BUSQUEDA_TOTAL_MS=12000 \
OFERTA_BARRIDO_MS=500 \
pnpm dev
```

Si usás Docker, agregá esas tres variables al `.env` y reiniciá el contenedor.
Credenciales del seed: `pasajero@prog4.test` / `Pasajero1234!`,
`chofer1@prog4.test` / `Chofer1234!` y `chofer2@prog4.test` / `Chofer1234!`.
Ambos choferes quedan habilitados, disponibles y con ubicación vigente.

```bash
BASE=http://localhost:3000

TOKEN_PASAJERO=$(curl -s -X POST "$BASE/auth/login" \
  -H 'content-type: application/json' \
  -d '{"email":"pasajero@prog4.test","contrasena":"Pasajero1234!"}' | jq -r '.token')

TOKEN_CHOFER1=$(curl -s -X POST "$BASE/auth/login" \
  -H 'content-type: application/json' \
  -d '{"email":"chofer1@prog4.test","contrasena":"Chofer1234!"}' | jq -r '.token')

TOKEN_CHOFER2=$(curl -s -X POST "$BASE/auth/login" \
  -H 'content-type: application/json' \
  -d '{"email":"chofer2@prog4.test","contrasena":"Chofer1234!"}' | jq -r '.token')
```

### 7.2 Camino A: el chofer acepta

```bash
VIAJE=$(curl -s -X POST "$BASE/viajes" \
  -H "authorization: Bearer $TOKEN_PASAJERO" \
  -H 'content-type: application/json' \
  -H 'Idempotency-Key: oferta-manual-1' \
  -d '{"origen":{"lat":-34.6037,"lng":-58.3816},"destino":{"lat":-34.6083,"lng":-58.3712}}')
VIAJE_ID=$(echo "$VIAJE" | jq -r '.viaje.id')

# El primer chofer ve una PENDIENTE; el segundo todavía no ve nada.
curl -s "$BASE/ofertas" -H "authorization: Bearer $TOKEN_CHOFER1" | jq
curl -s "$BASE/ofertas" -H "authorization: Bearer $TOKEN_CHOFER2" | jq

OFERTA_ID=$(curl -s "$BASE/ofertas" -H "authorization: Bearer $TOKEN_CHOFER1" \
  | jq -r '.ofertas[0].id')

curl -s -X POST "$BASE/ofertas/$OFERTA_ID/aceptar" \
  -H "authorization: Bearer $TOKEN_CHOFER1" | jq

curl -s "$BASE/viajes/$VIAJE_ID" -H "authorization: Bearer $TOKEN_PASAJERO" | jq
curl -s "$BASE/choferes/yo" -H "authorization: Bearer $TOKEN_CHOFER1" | jq
```

Esperado: oferta `ACEPTADA`, viaje `ASIGNADO` y chofer con `viajeActivoId` igual
al viaje.

### 7.3 Camino B: nadie responde; el servidor vence y pasa al siguiente

```bash
VIAJE2=$(curl -s -X POST "$BASE/viajes" \
  -H "authorization: Bearer $TOKEN_PASAJERO" \
  -H 'content-type: application/json' \
  -H 'Idempotency-Key: oferta-manual-2' \
  -d '{"origen":{"lat":-34.6037,"lng":-58.3816},"destino":{"lat":-34.6083,"lng":-58.3712}}')
VIAJE2_ID=$(echo "$VIAJE2" | jq -r '.viaje.id')

sleep 4

curl -s "$BASE/ofertas?estado=VENCIDA" \
  -H "authorization: Bearer $TOKEN_CHOFER1" | jq
curl -s "$BASE/ofertas" -H "authorization: Bearer $TOKEN_CHOFER2" | jq
```

Esperado: la oferta de `chofer1` figura `VENCIDA` y `chofer2` tiene una nueva
`PENDIENTE`, sin que ningún cliente haya hecho nada. Probar también
`POST /ofertas/{id}/rechazar` con el token de `chofer2`: debe avanzar al
siguiente candidato o cerrar el viaje si no quedan.

### 7.4 Camino C: cierre sin choferes (RF-22)

```bash
sleep 12
curl -s "$BASE/viajes/$VIAJE2_ID" \
  -H "authorization: Bearer $TOKEN_PASAJERO" \
  | jq '.viaje | {estado, cerradoEn, choferId}'
```

Esperado: `estado: "SIN_CHOFERES_DISPONIBLES"`, `cerradoEn` no nulo y
`choferId: null`. Si el viaje ya había ofrecido y se agotaron los candidatos, el
cierre es inmediato, sin esperar el plazo total.

### 7.5 Flujo directo coherente con ofertas

```bash
VIAJE3=$(curl -s -X POST "$BASE/viajes" \
  -H "authorization: Bearer $TOKEN_PASAJERO" \
  -H 'content-type: application/json' \
  -H 'Idempotency-Key: oferta-manual-3' \
  -d '{"origen":{"lat":-34.6037,"lng":-58.3816},"destino":{"lat":-34.6083,"lng":-58.3712}}')
VIAJE3_ID=$(echo "$VIAJE3" | jq -r '.viaje.id')

curl -s -X POST "$BASE/viajes/$VIAJE3_ID/aceptar" \
  -H "authorization: Bearer $TOKEN_CHOFER2" | jq
```

Como `chofer1` está ocupado, la oferta va a `chofer2`; la aceptación directa la
marca `ACEPTADA`. Si su oferta hubiera vencido, la misma ruta respondería
`410 OFERTA_VENCIDA` y el servidor avanzaría al siguiente.

### 7.6 Con PostgreSQL real

El flujo es idéntico. Levantá la base de test y arrancá la app en modo real:

```bash
pnpm test:db:up
ADAPTERS_MODE=postgres pnpm db:seed
ADAPTERS_MODE=postgres pnpm dev
# repetir los curl de §7.2 a §7.5
pnpm test:db:down
```

## 8. Límites documentados

- **Sin notificaciones push:** el chofer consulta `GET /ofertas`; el vencimiento
  ocurre en el servidor de todos modos.
- **Una oferta por vez:** el paralelismo exigiría cambiar el índice parcial y el
  motor; las garantías de aceptación seguirían valiendo.
- **Candidatos acotados:** el buscador devuelve hasta
  `BUSQUEDA_MAX_CANDIDATOS` (10) elegibles del radio, del más cercano al más
  lejano. RF-22 cierra al agotar ese conjunto; atender choferes fuera del
  top-10 requeriría cambiar el puerto `BuscadorDeChoferesCercanos` y sus dos
  adaptadores.
- **Barrido por lotes:** procesa hasta 100 ofertas/viajes por pasada; el resto se
  atiende en la siguiente. Es consistencia eventual, no pérdida de vencimientos.
- **Sin cancelación por soporte:** se mantiene la decisión D8.
