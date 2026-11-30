# PROPUESTA DE NUEVO REQUERIMIENTO — RF-10-BIS: cobertura determinista con PostgreSQL real de los dos resultados de aceptar contra cancelar

- **Fecha:** 2026-11-30.
- **Rama:** `E3-·-RF-09-+-RF-07-+-RF-22-+-RF-08-+-RF-10-—-Estados,-ofertas-y-asignación` (sin cambio de rama).
- **Commit base:** `1cc53c2`.
- **Estado:** **HECHA / IMPLEMENTADA. Aceptada por el usuario y ejecutada en esta misma rama. Sin commit: pendiente de confirmación final.**
- **Antecedente:** `docs/analisis-del-requerimiento-rf08-rf10.md` (análisis del requerimiento original).

---

## CIERRE DEL REQUERIMIENTO (RF-10-BIS) — Último ítem de la rama E3

**RF-10-BIS está implementado y cierra el requerimiento original RF-08/RF-10.** Se ejecutó íntegramente dentro de la rama `E3-·-RF-09-+-RF-07-+-RF-22-+-RF-08-+-RF-10-—-Estados,-ofertas-y-asignación`, sin cambiar de rama y sin crear commits. Es el **último trabajo pendiente de esta rama**: con él se da por cerrada la condición de terminación que faltaba y, por lo tanto, el requerimiento RF-08/RF-10 queda **completo** en su totalidad.

### Qué se implementó

En `tests/integration/postgres/postgres.test.js` se reemplazó el test no determinista único por tres tests contra PostgreSQL real:

| Test | Línea | Resultado que fija |
| --- | --- | --- |
| `RF-10 resultado 1: gana la cancelación y la aceptación recibe VIAJE_NO_DISPONIBLE` | `1010` | Cancelación `fulfilled`; aceptación rechazada con `VIAJE_NO_DISPONIBLE`; viaje `CANCELADO_POR_PASAJERO`; oferta `ANULADA`; chofer sin `viaje_activo_id`. |
| `RF-10 resultado 2: gana la aceptación y la cancelación libera al chofer` | `1076` | Ambas `fulfilled`; oferta `ACEPTADA`; chofer ocupado por la aceptación y liberado por la cancelación en la misma transacción; viaje final `CANCELADO_POR_PASAJERO`. |
| `RF-10 sin forzar el orden: cualquiera de los dos resultados es válido` | `1145` | 10 repeticiones sin orden forzado: el viaje siempre queda `CANCELADO_POR_PASAJERO`, el chofer libre y la oferta `ANULADA` o `ACEPTADA` según gane cada carrera. |

El orden se fuerza con el helper de test `pausarPrimerBloqueoDeViaje` (`postgres.test.js:36`), que envuelve `repositorioViajes.buscarPorIdParaActualizar` con `diferido()` sobre el `SELECT … FOR UPDATE` real. **No se tocó código de producción** (`src/**` intacto), ni migraciones, ni el ADR-0004, que sigue vigente y actualizado con las ofertas (orden viaje → oferta → chofer).

### Evidencia de verificación (ejecutada, no estimada)

| Comando | Resultado |
| --- | --- |
| `pnpm test:integration:db` (1.ª corrida) | **61 pass / 0 fail** (antes: 59). Contenedor de prueba levantado y eliminado por el runner. |
| `pnpm test:integration:db` (2.ª corrida) | **61 pass / 0 fail** — sin resultados intermitentes. |
| `pnpm test` (suite completa) | **290 pass / 0 fail**. |
| `pnpm lint` | OK, sin errores. |
| `pnpm format:check` | OK (`prettier --write` aplicado sólo a `tests/integration/postgres/postgres.test.js`). |

### Cierre formal

Con estos tres tests se satisface literalmente la condición de terminación «cada caso tiene test contra PostgreSQL real» y se completa el alcance del requerimiento original:

- **RF-08:** 50 aceptaciones simultáneas sobre el mismo viaje, con estado final de viaje y chofer → cubierto (`postgres.test.js:655-689`).
- **RF-10:** dos resultados válidos documentados y ahora probados por separado contra PostgreSQL real → cubierto (`postgres.test.js:1010`, `1076`, `1145`).
- **ADR-0004:** actualizado con las ofertas y sin cambios → vigente (`docs/adr/0004-bloqueo-de-filas-para-asignacion-y-cancelacion.md`).
- **Dependencias RF-06 y cotización E2:** presentes en la rama → sin cambios.

**Todo el trabajo queda sin commitear a la espera de la confirmación del usuario.**

---

## 1. ¿Es necesario un nuevo requerimiento?

**Conclusión: no hace falta un nuevo requerimiento funcional, pero sí conviene abrir uno pequeño de cierre/cobertura** para dejar constancia y cerrar la única condición de terminación que hoy no se cumple.

Lo que ya está implementado en la rama:

| Elemento del requerimiento original | Estado constatado |
| --- | --- |
| RF-08: 50 aceptaciones simultáneas sobre el mismo viaje, con estado final de viaje y chofer | Cumplido en memoria (`tests/unit/application/viajes/aceptar-viaje.test.js:42-68`) y contra PostgreSQL real (`tests/integration/postgres/postgres.test.js:655-689`). |
| Dependencias RF-06 y cotización E2 | Cumplidas y presentes en el historial de la rama. |
| RF-10: los dos resultados válidos están documentados | Cumplido (`docs/modelo.md:744-749`, ADR-0004 `:19,76-79`, `docs/rf09-…md:165`). |
| ADR-0004 actualizado con las ofertas | Cumplido (estado «Aceptado y actualizado», C4, orden viaje → oferta → chofer; commit `53beeab`). |
| RF-10: **cada caso tiene test contra PostgreSQL real** | **No cumplido estrictamente.** Los dos casos están separados solo en tests en memoria (`tests/unit/application/viajes/cancelar-viaje.test.js:217-261`). En PostgreSQL real hay un único test no determinista (`postgres.test.js:982-1017`) que acepta cualquiera de los dos desenlaces, sin forzar el orden ni verificar el estado de las ofertas. |

Por lo tanto, el trabajo pendiente era **solo de verificación automatizada**, no de producto: no hubo que cambiar la concurrencia, los estados, el ADR ni las dependencias. Se registró como requerimiento de cierre (RF-10-BIS) y ya fue ejecutado; la tarjeta original queda dada por terminada con evidencia (ver el apartado «CIERRE DEL REQUERIMIENTO»). La fila anterior sobre «cada caso tiene test contra PostgreSQL real» describía el estado **antes** de RF-10-BIS: hoy está **cumplida** por los tests de `postgres.test.js:1010` y `:1076`.

> **Nota histórica:** el análisis de esta sección se conserva tal cual para dejar trazable el motivo por el que se abrió RF-10-BIS; el estado vigente es el del apartado de cierre, al inicio del documento.

---

## 2. Propuesta de requerimiento

**Identificador sugerido:** RF-10-BIS  
**Título:** Cobertura determinista con PostgreSQL real de los dos resultados válidos de aceptar contra cancelar.  
**Tipo:** Cierre de cobertura / prueba (sin cambios funcionales).  
**Tamaño:** Pequeño (una sesión de trabajo).  
**Dependencias:** RF-06 y cotización E2 (ya implementadas en esta rama). No introduce dependencias nuevas.

### Enunciado propuesto

> Convertir la cobertura actual de la carrera aceptar vs cancelar en **dos casos deterministas contra PostgreSQL real**, uno por cada resultado válido documentado en `docs/modelo.md` §9.4, de modo que la condición de terminación «cada caso tiene test contra PostgreSQL real» quede satisfecha sin cambiar el comportamiento de la aplicación ni el ADR-0004.

### Casos a cubrir

| Caso | Orden forzado | Resultado esperado |
| --- | --- | --- |
| A — gana la cancelación | La cancelación del pasajero adquiere primero la fila del viaje (`FOR UPDATE`) y mantiene la transacción abierta; la aceptación queda esperando. | Cancelación `fulfilled`; aceptación rechazada con `VIAJE_NO_DISPONIBLE`; viaje `CANCELADO_POR_PASAJERO`; oferta `ANULADA`; chofer sin `viaje_activo_id`. |
| B — gana la aceptación | La aceptación adquiere primero la fila del viaje y la mantiene abierta; la cancelación queda esperando. | Ambas `fulfilled`; la aceptación asigna y ocupa al chofer; la cancelación se reevalúa desde `ASIGNADO`, deja el viaje `CANCELADO_POR_PASAJERO`, libera al chofer en la misma transacción; oferta `ACEPTADA` como registro histórico. |

En ambos casos se verifica, con consultas SQL a la base real: estado final del viaje, `chofer_id`, `viaje_activo_id` del chofer y `estado` de la oferta.

---

## 3. Enfoque técnico propuesto (sin tocar código de producción)

El branch ya tiene el mecanismo necesario y no requiere hooks nuevos:

1. `tests/integration/postgres/postgres.test.js:604-637` usa `diferido()` para retener una transacción después de `SELECT … FOR UPDATE` y comprobar que la otra espera. El mismo patrón se puede aplicar a la carrera.
2. `tests/helpers/postgres-kit.js:52-147` inyecta en los casos de uso los repositorios PostgreSQL reales (`repositorioViajes`, `repositorioOfertas`, `repositorioChoferes`, `unidadDeTrabajo`), por lo que un *wrapper de test* sobre `repositorioViajes.buscarPorIdParaActualizar` permite pausar justo después de adquirir el bloqueo.
3. La oferta `PENDIENTE` se prepara con los helpers existentes del kit (`iniciarBusquedaOferta` / `repositorioOfertas`) y su estado final se consulta con `kit.baseDeDatos.query('SELECT estado FROM ofertas …')`.

Esquema de cada caso:

```text
1. Preparar viaje SOLICITADO + oferta PENDIENTE del chofer C.
2. Decorar (solo en el test) buscarPorIdParaActualizar para resolver `bloqueoTomado`
   y esperar `liberarBloqueo` en la primera llamada.
3. Lanzar la operación que debe ganar; esperar `bloqueoTomado`.
4. Lanzar la operación perdedora; verificar que aún no terminó tras una espera corta.
5. En finally: resolver `liberarBloqueo` y esperar ambas promesas con Promise.allSettled.
6. Restaurar el repositorio original y consultar el estado final en la base.
```

La liberación del bloqueo debe ir siempre en `finally` para no dejar transacciones colgadas (el pool del kit es de 20 conexiones y el `statementTimeoutMs` es 15000 en `postgres-kit.js:59-64`).

### Archivos tocados en la implementación (ya ejecutada)

- `tests/integration/postgres/postgres.test.js`: se reemplazó el test de `:982-1017` por los dos casos deterministas (`RF-10 resultado 1` y `RF-10 resultado 2`) y se agregó la variante repetida sin forzar el orden (`RF-10 sin forzar el orden`), además del helper `pausarPrimerBloqueoDeViaje` y el import de `ESTADOS_OFERTA`.
- Este documento (`docs/propuesta-nuevo-requerimiento-rf10-cobertura-postgres.md`): actualizado con el estado HECHO y el apartado de cierre.
- **No se tocaron:** `src/**`, las migraciones, los estados de dominio ni la decisión del ADR-0004 (sigue vigente y con las ofertas). Referencias que quedaron como snapshot histórico y no se modificaron: `docs/verificacion-bloques-1-a-8.md:338-340` afirma que no existe la prueba de 50 contra PostgreSQL real (quedó obsoleta cuando se subió a 50), y `docs/rf09-…-cambios.md:298` cita la línea 634 en lugar de la 655.

---

## 4. Criterios de aceptación propuestos

1. Existen dos tests independientes en `tests/integration/postgres/` con `TEST_DATABASE_URL`, uno por cada resultado válido, con el orden forzado mediante el patrón `diferido()` ya usado en el branch.
2. Cada test asevera: estado final del viaje, chofer ganador/ocupado o liberado según corresponda, ausencia de choferes ocupados residuales y estado final de la oferta (`ANULADA` / `ACEPTADA`).
3. El caso «gana la cancelación» adicionalmente verifica el error `VIAJE_NO_DISPONIBLE` en la aceptación perdedora; el caso «gana la aceptación» verifica que ambas operaciones terminan `fulfilled` y que la cancelación libera al chofer en la misma transacción.
4. `pnpm test:integration:db` pasa con los nuevos casos (0 fail, 0 skipped) y la suite se ejecuta varias veces seguidas sin resultados intermitentes.
5. El comportamiento de producción y el ADR-0004 no cambian: el ADR sigue vigente y con las ofertas documentadas; no hace falta un ADR nuevo.
6. La documentación de referencia de tests queda coherente con los casos reales (si se decide actualizar las referencias señaladas en el punto 3).

---

## 5. Impacto, riesgos y límites

- **Impacto:** bajo. Sólo aumenta la confianza en una carrera ya implementada; no modifica endpoints, esquema ni reglas de negocio.
- **Riesgo principal:** intermitencia (*flakiness*) si el orden se fuerza con esperas temporales en vez de un bloqueo real. Mitigación: usar `FOR UPDATE` + `diferido()` como en `postgres.test.js:604-637`, nunca `setTimeout` como única sincronización.
- **Riesgo secundario:** dejar una transacción retenida si falla una aserción. Mitigación: liberar el deferred en `finally`.
- **Fuera de alcance:** llevar a 50 las aceptaciones por HTTP (RF-08 ya tiene 50 contra PostgreSQL real), agregar un ADR nuevo, reescribir el ADR-0004, o cambiar el orden de bloqueo viaje → oferta → chofer.
- **Ejecutado y verificado:** los tres tests nuevos corrieron contra PostgreSQL real dos veces seguidas (61/61 en cada corrida), junto con la suite completa (290/290), lint y `format:check` (ver evidencia en el apartado de cierre). **No se hizo commit:** todos los cambios siguen sin commitear a la espera de la confirmación del usuario.

---

## 6. Recomendación final (estado: cumplida)

Se abrió y ejecutó **RF-10-BIS** como requerimiento de cierre, con los dos casos deterministas contra PostgreSQL real y los criterios de aceptación anteriores. Fue la forma más pequeña y trazable de cumplir literalmente la condición «cada caso tiene test contra PostgreSQL real» sin reabrir decisiones ya cerradas (RF-08, ADR-0004, dependencias RF-06/E2).

**RF-10-BIS es el último ítem de la rama E3 y con él se cierra el requerimiento RF-08/RF-10 en su totalidad.** Los cambios están listos pero **sin commit**, pendientes únicamente de la confirmación final del usuario.
