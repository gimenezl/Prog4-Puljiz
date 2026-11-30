# Análisis y propuesta — E4 · RF-12 + RF-13: tarifa final y cobro simulado

- **Fecha:** 2026-11-30
- **Rama:** `E4-·-RF-12-+-RF-13-—-Tarifa-final-y-cobro-simulado`
- **HEAD analizado:** `10a9def` (igual a `origin/main` y a `origin/E4-·-RF-12-+-RF-13`)
- **Estado:** **implementado** en la rama E4 · RF-12 + RF-13. El análisis se conserva como registro; el código, los tests y la documentación ya reflejan la opción A. **No se commiteó nada todavía.**
- **Documento relacionado:** `docs/modelo.md` §7.3, §7.4 y Q18; `docs/api.md` D7 y D24.

---

## 1. Resumen ejecutivo

RF-13 (cobro simulado único, atómico e idempotente) **ya está implementado** y probado. RF-12 es lo
que falta: hoy `finalizar` cobra `precioFijadoCentavos` y no calcula ni persiste el recorrido real,
el tiempo real ni la tarifa final.

La propuesta es acotada y no requiere rediseñar el flujo de cobro:

1. Calcular la **distancia real** sumando los puntos `EN_CURSO` del recorrido.
2. Calcular el **tiempo real** como `cerradoEn − iniciadoEn`, en segundos.
3. Calcular la **tarifa final** con la misma función `calcularPrecio` de la estimación, usando la
   tarifa de la cotización y el `multiplicadorFijado`, y aplicando el tope `precioFijadoCentavos`
   (opción A, ya elegida en Q18).
4. Persistir `distanciaRealM`, `tiempoRealS` y `tarifaFinalCentavos` en el viaje y usar esa tarifa
   como monto del cobro.
5. La demanda posterior **no participa** del cálculo: al finalizar no se consulta el medidor de
   demanda, la regla vigente ni la tarifa vigente.

El cambio principal vive en un servicio de dominio puro, una migración, el caso de uso de
finalizar y el cableado. RF-13 se conserva tal cual: el cobro sigue siendo único por viaje y los
reintentos siguen devolviendo la respuesta original.

---

## 2. Requerimiento y lectura

Texto de la tarjeta:

> **E4 · RF-12 + RF-13 — Tarifa final y cobro simulado.**
> Calcular la tarifa final en el servidor con la misma función de la estimación, respetando el
> precio y el multiplicador fijados al confirmar; la demanda posterior no cambia el cobro.

Desglose:

| Punto | Lectura |
|---|---|
| Misma función de la estimación | Se reutiliza `calcularPrecio` (`src/domain/services/precio.js`), no una fórmula nueva. |
| Precio fijado al confirmar | El resultado nunca supera `viaje.precioFijadoCentavos`. |
| Multiplicador fijado al confirmar | Se usa `viaje.multiplicadorFijado`; no se recalcula con la demanda actual. |
| Demanda posterior no cambia el cobro | Finalizar no consulta el medidor de demanda, ni la regla/tarifa vigentes. |
| Cobro simulado | El monto del `CobroSimulado` es la tarifa final, no el precio fijado. |
| Servidor | El cliente no envía montos, distancias ni tiempos (I19). |

Dependencias ya cumplidas: RF-17/RF-18/RF-19 y la cotización de E2 (ADR-0005), el recorrido de
RF-20 (ADR-0009) y el cobro de E1/RF-13.

---

## 3. Estado actual verificado

### 3.1 Lo que ya funciona

| Pieza | Estado | Evidencia |
|---|---|---|
| Cobro único por viaje | Implementado | `db/migrations/003_cobros_simulados.sql` (`viaje_id UNIQUE`). |
| Cobro atómico con finalización | Implementado | `src/application/use-cases/viajes/finalizar-viaje.js`: viaje, chofer, cobro y clave en una transacción. |
| Idempotencia del cobro | Implementado | Clave `viaje:finalizar:<choferId>` + `respuestaReutilizada`; reintentos devuelven la respuesta guardada. |
| Bloqueo del viaje | Implementado | `buscarPorIdParaActualizar` con `SELECT ... FOR UPDATE`. |
| Recorrido con fases | Implementado | `puntos_recorrido` (`db/migrations/016_puntos_recorrido.sql`) y `faseDelRecorrido` (`src/domain/services/recorrido.js`). |
| Cotización con trazabilidad | Implementado | `Cotizacion` guarda `tarifaId`, `tarifaVersion`, `multiplicador` y `precioCentavos`. |
| Tarifa publicada inmutable | Implementado | I12 y `PostgresTarifaRepository`; se puede recuperar por `tarifaId` sin que cambie. |

### 3.2 Lo que falta para RF-12

| Brecha | Ubicación actual |
|---|---|
| El cobro usa `precioFijadoCentavos`, no una tarifa final calculada. | `finalizar-viaje.js:96-102`. |
| El viaje no tiene `distanciaRealM`, `tiempoRealS` ni `tarifaFinalCentavos`. | `src/domain/entities/viaje.js:101-136` y `db/migrations/002_viajes.sql:4-45`. |
| No se agrega el recorrido real. | `repositorioRecorridos.listarPorViaje` existe, pero nadie lo usa al finalizar. |
| No se recupera la tarifa usada al cotizar. | `Cotizacion` guarda `tarifaId`; `finalizar` no recibe `repositorioTarifas`. |
| El reporte usa el precio fijado como tarifa final. | `src/application/use-cases/integracion/listar-viajes-finalizados-por-zona.js:48-55`. |
| La API documenta la deuda. | `docs/api.md:874-884` (D7) y `:1730`, `:1747` (D24). |

### 3.3 Integridad comprobada antes de proponer

| Comprobación | Resultado |
|---|---|
| `pnpm test` | **342 pass / 0 fail** |
| `pnpm test:integration:db` (PostgreSQL real con `compose.test.yaml`) | **68 pass / 0 fail** |
| `pnpm lint` | OK |
| `pnpm format:check` | OK |
| Árbol de trabajo | limpio; rama sincronizada con `origin` |

---

## 4. Decisión de producto: opción A (ya registrada en Q18)

`docs/modelo.md` §7.3 plantea tres lecturas y `Q18` ya elige la **opción A**:

```text
tarifaFinal(viaje, cotizacion, distanciaRealM, tiempoRealS) =
    minimo(
        calcularPrecio(
            cotizacion.tarifa,          // la usada al cotizar, no la vigente hoy
            distanciaRealM,
            tiempoRealS,
            viaje.multiplicadorFijado   // el fijado al confirmar, no el actual
        ),
        viaje.precioFijadoCentavos      // el pasajero nunca paga más de lo que vio
    )
```

| Opción | Cobro | Por qué se elige o se descarta |
|---|---|---|
| **A (elegida)** | El menor entre el calculado con el recorrido real y el precio fijado. | Nunca cobra de más; un recorrido más corto cuesta menos; RF-12 tiene efecto real. |
| B | Siempre el precio fijado. | El recorrido real no influye: RF-12 quedaría sin implementar. |
| C | Siempre el calculado, sin tope. | Puede superar lo que el pasajero vio y contradice RF-18/RF-19. |

La demanda posterior no cambia el cobro en **ninguna** de las tres opciones. Con A, el cálculo
tampoco depende de la demanda: solo de la tarifa de la cotización, el multiplicador fijado y el
recorrido real.

---

## 5. Propuesta funcional

### 5.1 Distancia real

- Se toman los puntos del viaje con `fase = EN_CURSO` (los de `ACERCAMIENTO` no se cobran).
- Se ordenan por `secuencia` y se suman las distancias Haversine entre puntos consecutivos
  (`PuntoGeografico.distanciaA`).
- Se redondea una sola vez a metros enteros: `Math.round(total)`.
- **Fallback Q9 (propuesta):** si hay menos de dos puntos `EN_CURSO`, se usa
  `viaje.distanciaEstimadaM`. Sin ese fallback, un viaje sin reportes de ubicación cobraría solo la
  base y la tarifa final quedaría artificialmente baja.

> **Precisión:** el recorrido guarda un punto solo si se movió al menos
> `RECORRIDO_DISTANCIA_MINIMA_M` (20 m por defecto), así que la suma es una **aproximación por
> debajo** del recorrido real. Es aceptable para el trabajo y coherente con ADR-0009. Si se
> exigiera precisión geodésica exacta, se podría calcular `ST_Length` en SQL sobre los puntos
> ordenados; se descarta para mantener la lógica pura y testeable sin base.

### 5.2 Tiempo real

- `tiempoRealS = Math.max(0, Math.round((cerradoEn − iniciadoEn) / 1000))`.
- `cerradoEn` es el instante que fija `viaje.finalizar(ahora)`; `iniciadoEn` ya existe desde E3
  (migración 013). El reloj es el del servidor.
- Se usa `Math.round` por coherencia con `duracionS` del reporte
  (`listar-viajes-finalizados-por-zona.js:52`).

### 5.3 Tarifa final y cobro

Dentro de la transacción de finalizar, después de bloquear el viaje y validar estado/chofer:

1. Cargar la cotización: `repositorioCotizaciones.buscarPorId(viaje.cotizacionId, tx)`.
2. Cargar la tarifa usada: `repositorioTarifas.buscarPorId(cotizacion.tarifaId, tx)`.
3. Cargar el recorrido: `repositorioRecorridos.listarPorViaje(viaje.id, tx)`.
4. Calcular `distanciaRealM` y `tiempoRealS`.
5. Calcular `tarifaFinalCentavos` con la función pura de §4.
6. Crear el `CobroSimulado` con `montoCentavos = tarifaFinalCentavos`.
7. Persistir en el viaje los tres atributos junto con `FINALIZADO` y `cerradoEn`.

No se consulta el medidor de demanda, ni `reglaVigente`, ni `tarifaVigente`. Publicar una tarifa o
una regla nueva entre la confirmación y la finalización no cambia el cobro.

### 5.4 Compatibilidad con viajes legacy

`POST /viajes` sigue existiendo como ruta provisional (D1) y crea viajes con `cotizacionId = null`.
Para no romper esos viajes ni los tests existentes:

- Si `viaje.cotizacionId === null`, la tarifa final es `precioFijadoCentavos` (comportamiento
  actual) y `distanciaRealM`/`tiempoRealS` se calculan igual para dejarlos persistidos.
- Si `cotizacionId` existe pero falta la cotización o la tarifa, se responde
  `NO_ENCONTRADO`/`DATOS_INVALIDOS`: es un estado incoherente, no un caso de negocio.

Esta compatibilidad se documenta como deuda de D1 y se elimina cuando se retire `POST /viajes`.

### 5.5 Persistencia

Migración nueva `db/migrations/017_tarifa_final.sql` (idempotente):

```sql
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS distancia_real_m INTEGER;
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS tiempo_real_s INTEGER;
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS tarifa_final_centavos INTEGER;

-- Backfill de finalizados históricos: equivalen al comportamiento anterior.
UPDATE viajes
   SET distancia_real_m = COALESCE(distancia_real_m, distancia_estimada_m),
       tiempo_real_s = COALESCE(
         tiempo_real_s,
         GREATEST(0, ROUND(EXTRACT(EPOCH FROM (cerrado_en - iniciado_en)))::integer)
       ),
       tarifa_final_centavos = COALESCE(tarifa_final_centavos, precio_fijado_centavos)
 WHERE estado = 'FINALIZADO';

-- Coherencia: un viaje finalizado siempre tiene los tres valores.
ALTER TABLE viajes DROP CONSTRAINT IF EXISTS viajes_tarifa_final_check;
ALTER TABLE viajes ADD CONSTRAINT viajes_tarifa_final_check CHECK (
  estado <> 'FINALIZADO'
  OR (distancia_real_m IS NOT NULL
      AND tiempo_real_s IS NOT NULL
      AND tarifa_final_centavos IS NOT NULL)
);

ALTER TABLE viajes DROP CONSTRAINT IF EXISTS viajes_tarifa_final_valores_check;
ALTER TABLE viajes ADD CONSTRAINT viajes_tarifa_final_valores_check CHECK (
  (distancia_real_m IS NULL OR distancia_real_m >= 0)
  AND (tiempo_real_s IS NULL OR tiempo_real_s >= 0)
  AND (tarifa_final_centavos IS NULL OR tarifa_final_centavos >= 0)
);
```

El test de esquema de `tests/integration/postgres/postgres.test.js:157-185` no cambia: la migración
agrega columnas, no tablas.

### 5.6 Entidad `Viaje`

- Agregar tres campos privados opcionales (`null` por defecto) y sus getters.
- Extender `finalizar(ahora, { distanciaRealM, tiempoRealS, tarifaFinalCentavos })` para exigir y
  guardar los tres valores al pasar a `FINALIZADO`; las demás transiciones los dejan en `null`.
- Incluirlos en `#copia` y en `aVistaPublica()`.
- Validar enteros no negativos con el helper existente.

### 5.7 Repositorio PostgreSQL de viajes

- Agregar las tres columnas a `CAMPOS`, al `INSERT`, al `UPDATE` y a `mapearViaje`.
- `actualizar` ya escribe el viaje completo; solo suma los tres parámetros.
- El adaptador en memoria no necesita cambios: guarda la entidad tal cual.

### 5.8 Cableado y reportes

- `composition-root.js`: pasar `repositorioCotizaciones`, `repositorioTarifas` y
  `repositorioRecorridos` a `crearFinalizarViaje`.
- `tests/helpers/postgres-kit.js`: mismo cableado y repositorios nuevos en el kit.
- `listar-viajes-finalizados-por-zona.js`: usar
  `viaje.tarifaFinalCentavos ?? viaje.precioFijadoCentavos` y actualizar el comentario.
- `docs/python.md` y el ejemplo de reporte no cambian de contrato: ya esperan
  `tarifaFinalCentavos`.

---

## 6. Cambios concretos por archivo

| Archivo | Cambio |
|---|---|
| `src/domain/services/tarifa-final.js` | **Nuevo.** `calcularTarifaFinal` puro: `calcularPrecio` + tope en `precioFijadoCentavos`. |
| `src/domain/services/recorrido.js` | Agregar `distanciaRecorridaM(puntos)` puro (solo fase `EN_CURSO`, Haversine, redondeo final). |
| `src/domain/entities/viaje.js` | Tres atributos nuevos, getters, `finalizar` con contexto, `#copia` y vista pública. |
| `src/application/use-cases/viajes/finalizar-viaje.js` | Nuevas dependencias, cálculo dentro de la transacción y cobro con la tarifa final. |
| `db/migrations/017_tarifa_final.sql` | **Nueva.** Columnas, backfill y checks. |
| `src/infrastructure/adapters/out/persistence/postgres-viaje-repository.js` | Columnas en `CAMPOS`, `INSERT`, `UPDATE` y mapeo. |
| `src/composition-root.js` | Cableado de los tres repositorios en `crearFinalizarViaje`. |
| `src/application/use-cases/integracion/listar-viajes-finalizados-por-zona.js` | Proyección con la tarifa final persistida. |
| `tests/helpers/postgres-kit.js` | Cableado y helpers para crear un viaje desde cotización. |
| `tests/helpers/viajes-kit.js` | Ajuste del doble de `finalizar` si hace falta; casos legacy. |
| Tests nuevos | Ver §8. |
| Docs | Ver §9. |

No se toca `CobroSimulado`, `CobroSimuladoRepository`, la tabla `cobros_simulados`, el simulador ni
la política de idempotencia: RF-13 queda intacto.

---

## 7. Contrato HTTP resultante

`POST /viajes/{id}/finalizar` sigue sin cuerpo y con `Idempotency-Key` obligatoria. La respuesta
suma los tres atributos y el cobro pasa a tener el monto final:

```json
{
  "viaje": {
    "id": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "estado": "FINALIZADO",
    "precioFijadoCentavos": 338850,
    "multiplicadorFijado": "1.2500",
    "distanciaEstimadaM": 4777,
    "distanciaRealM": 4210,
    "tiempoRealS": 645,
    "tarifaFinalCentavos": 301200,
    "iniciadoEn": "2026-11-30T12:00:00.000Z",
    "cerradoEn": "2026-11-30T12:10:45.000Z"
  },
  "cobro": {
    "viajeId": "5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10",
    "montoCentavos": 301200,
    "estado": "COBRADO",
    "referencia": "SIM-5d2e8f14-6a3b-4c7d-9e1f-2a3b4c5d6e10"
  }
}
```

Propiedades que se mantienen:

- El monto siempre es `min(calculado, precioFijadoCentavos)`.
- Un recliente no puede enviar `distanciaRealM`, `tiempoRealS` ni `tarifaFinalCentavos`: el
  esquema HTTP no los acepta.
- Un reintento con la misma clave devuelve exactamente el mismo viaje y cobro, con
  `Idempotency-Replayed: true`.

---

## 8. Plan de pruebas

### 8.1 Unitarias del dominio

| Caso | Resultado esperado |
|---|---|
| Recorrido más corto que el estimado | Tarifa final menor que `precioFijadoCentavos`. |
| Recorrido más largo | Tarifa final igual a `precioFijadoCentavos` (tope). |
| Recorrido y tiempo iguales a la estimación | Coincide con el precio cotizado (misma función, mismo redondeo). |
| `calcularPrecio` devuelve el máximo de la tarifa | El tope final sigue siendo el menor entre ese máximo y el precio fijado. |
| Multiplicador fijado distinto del vigente | Se usa el fijado; el resultado no cambia si la regla actual cambia. |
| Distancia 0 / tiempo 0 | La función está definida: base con multiplicador y topes (modelo §7.4). |
| Valores inválidos | `DATOS_INVALIDOS`. |
| `distanciaRecorridaM` | Ignora `ACERCAMIENTO`, suma solo `EN_CURSO` y redondea una vez. |
| Menos de dos puntos `EN_CURSO` | Usa `distanciaEstimadaM` (Q9). |

### 8.2 Unitarias/integración de la aplicación

| Caso | Resultado esperado |
|---|---|
| Finalizar un viaje con cotización | Persiste los tres atributos y el cobro tiene la tarifa final. |
| Reintento con la misma clave | Devuelve la respuesta original sin recalcular ni cobrar otra vez. |
| Dos finalizaciones simultáneas con claves distintas | Un solo cobro; la segunda recibe `TRANSICION_INVALIDA`. |
| Finalizar un viaje legacy sin cotización | Cobra `precioFijadoCentavos` y persiste distancia/tiempo. |
| Publicar tarifa/regla nueva entre confirmar y finalizar | El cobro no cambia. |
| La demanda sube entre confirmar y finalizar | El cobro no cambia. |
| Viaje que no está `EN_CURSO` | Sin cobro y sin atributos nuevos. |

### 8.3 HTTP

| Caso | Resultado esperado |
|---|---|
| `POST /viajes/{id}/finalizar` | 200 con `distanciaRealM`, `tiempoRealS`, `tarifaFinalCentavos` y cobro con el mismo monto. |
| Rol distinto del chofer asignado | 403/404 según corresponda, sin cobro. |
| Reintento | 200 con `Idempotency-Replayed: true` y el mismo cuerpo. |
| Cliente intenta enviar montos | El esquema no los declara: no se usan. |

### 8.4 PostgreSQL real

| Caso | Resultado esperado |
|---|---|
| Viaje creado por cotizar/confirmar, puntos `EN_CURSO` conocidos, finalizar | Columnas persistidas con los valores calculados; un único cobro con el monto final. |
| Puntos `ACERCAMIENTO` y `EN_CURSO` mezclados | Solo cuentan los `EN_CURSO`. |
| Sin puntos `EN_CURSO` | Se usa la distancia estimada. |
| Cambio de tarifa/regla/demanda después de confirmar | El cobro conserva la tarifa de la cotización y el multiplicador fijado. |
| 8 finalizaciones concurrentes con la misma clave | Un viaje finalizado, un cobro, una ejecución del simulador. |
| Finalizaciones concurrentes con claves distintas | Un solo cobro; el resto `TRANSICION_INVALIDA`. |
| Migración 017 dos veces | Idempotente; columnas y checks presentes; backfill no pisa valores ya cargados. |
| Reporte por zona | `tarifaFinalCentavos` es la persistida, no el precio fijado. |

Los tests nuevos de PostgreSQL deben usar un viaje nacido de una cotización real (no el helper
legacy) para cubrir RF-12 de punta a punta. Hay que extender `tests/helpers/postgres-kit.js` con
`repositorioCotizaciones`, `repositorioTarifas`, `repositorioZonas`, `repositorioReglas` y un helper
`crearViajeDesdeCotizacionEnCurso`.

---

## 9. Documentación a actualizar al implementar

| Documento | Cambio |
|---|---|
| `docs/modelo.md` §7.3 | Quitar «decisión de producto a confirmar»: la opción A queda implementada. |
| `docs/modelo.md` §7.4 y Q9 | Cerrar el fallback: sin puntos `EN_CURSO`, distancia estimada. |
| `docs/modelo.md` Q18 | Marcar la decisión como implementada en E4. |
| `docs/modelo.md` §4.10 e I4/I18 | Confirmar que `distanciaRealM`, `tiempoRealS` y `tarifaFinal` se persisten al finalizar. |
| `docs/api.md` | Actualizar `POST /viajes/{id}/finalizar`, el ejemplo de respuesta y cerrar D7/D24. |
| `README.md` | Quitar «tarifa final: pendiente» y explicar el cálculo. |
| `docs/adr/0005-cotizacion-inmutable-para-precio-dinamico.md` | Ajustar la consecuencia de RF-12 a la opción A implementada. |
| `docs/adr/0009-tiempo-real-con-sse-y-recorrido-filtrado.md` | Registrar que la aproximación por agregación es la usada para la tarifa final. |
| `docs/python.md` | Verificar que la proyección sigue siendo la misma; el contrato no cambia. |
| `docs/politica-de-idempotencia.md` | Sin cambios: RF-13 no se modifica. |
| **Nuevo ADR-0010 (recomendado)** | «Tarifa final: opción A, recorrido real y fallback sin puntos», con la decisión y sus consecuencias. |

Este documento (`docs/analisis-rf12-rf13-tarifa-final-y-cobro-simulado.md`) queda como registro del
análisis y la propuesta. **Implementado:** los documentos de la tabla ya se actualizaron y la
decisión quedó registrada en ADR-0010 y enlazada desde `modelo.md`.

---

## 10. Riesgos y decisiones a confirmar

| # | Tema | Propuesta | Impacto si se decide distinto |
|---|---|---|---|
| 1 | Opción A vs B/C | A, ya elegida en Q18. | Cambia una línea de `calcularTarifaFinal` y varios tests. |
| 2 | Fallback sin puntos `EN_CURSO` | Usar `distanciaEstimadaM` (Q9). | Sin fallback, viajes sin tracking cobran solo la base. |
| 3 | Precisión del recorrido | Suma Haversine de puntos agregados cada 20 m. | Se acepta una subestimación; `ST_Length` en SQL sería más exacto pero acopla el cálculo a PostGIS. |
| 4 | Viajes legacy sin cotización | Cobrar `precioFijadoCentavos` y persistir distancia/tiempo. | Obligar a migrar los tests y el flujo legacy a cotizaciones. |
| 5 | Redondeo del tiempo | `Math.round` de segundos. | `floor` cambia el precio en casos límite de 1 segundo. |
| 6 | Tarifa por id vs snapshot | Recuperar por `cotizacion.tarifaId` (I12 la hace inmutable). | Un snapshot en la cotización agregaría una migración y más datos, sin beneficio práctico. |
| 7 | Backfill de reportes históricos | Igualar a `precioFijadoCentavos`. | Los reportes viejos no cambian de importe. |

Ninguna de estas decisiones requiere cambiar el contrato HTTP ni el de idempotencia.

---

## 11. Criterios de aceptación

- [x] `finalizar` calcula la tarifa final con `calcularPrecio` y la tarifa de la cotización.
- [x] Usa `multiplicadorFijado` y nunca la demanda, la regla ni la tarifa vigentes.
- [x] El monto del cobro es la tarifa final y nunca supera `precioFijadoCentavos`.
- [x] Se persisten `distanciaRealM`, `tiempoRealS` y `tarifaFinalCentavos`.
- [x] La distancia usa solo puntos `EN_CURSO` y tiene fallback a la estimada.
- [x] El tiempo sale de `iniciadoEn` y `cerradoEn` del servidor.
- [x] RF-13 sigue cumpliéndose: un cobro por viaje y reintentos idempotentes.
- [x] Viajes legacy siguen funcionando.
- [x] El reporte por zona usa la tarifa final persistida.
- [x] Suite completa, suite PostgreSQL real, lint y formato en verde.
- [x] Documentación y ADR actualizados.

---

## 12. Resultado de la implementación

La propuesta se implementó completa, sin tocar RF-13:

1. la opción A de §4 quedó en `src/domain/services/tarifa-final.js` y se usa desde
   `finalizar-viaje.js`;
2. el fallback Q9 de §5.1 quedó en `distanciaRecorridaM` (`src/domain/services/recorrido.js`);
3. los viajes legacy de §5.4 conservan `precioFijadoCentavos` y persisten igual la
   distancia y el tiempo reales.

Se agregaron la migración `017_tarifa_final.sql`, los campos y el `CHECK` de la entidad
`Viaje`, el adaptador PostgreSQL, la proyección de reportes y tests unitarios, HTTP y de
PostgreSQL real. Las suites `pnpm test`, `pnpm test:integration:db`, `pnpm lint` y
`pnpm format:check` quedaron en verde. La decisión quedó registrada en ADR-0010.

**No se commiteó nada;** queda pendiente la confirmación explícita del usuario.
