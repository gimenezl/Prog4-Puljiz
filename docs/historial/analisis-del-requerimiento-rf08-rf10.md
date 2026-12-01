# ANALISIS DEL REQUERIMIENTO — RF-08 y RF-10: 50 aceptaciones simultáneas, dos resultados válidos de aceptar contra cancelar y ADR-0004 con ofertas

- **Fecha del análisis:** 2026-11-30.
- **Rama analizada:** `E3-·-RF-09-+-RF-07-+-RF-22-+-RF-08-+-RF-10-—-Estados,-ofertas-y-asignación`.
- **Commit analizado:** `1cc53c2` (`chore: renumerar la migración de ofertas a 015...`).
- **Upstream:** `origin/E3-·-RF-09…`; al inicio de la pasada, rama y upstream estaban sincronizados (0 commits adelante / 0 atrás).
- **Alcance:** análisis estático de todo el branch (código, tests, migraciones, ADR y documentación). **No se cambió de rama, no se modificó código, no se hicieron commits y no se ejecutaron tests en esta pasada.** El único artefacto nuevo es este documento.
- **Requerimiento analizado:** «Subir el test a al menos 50 aceptaciones simultáneas sobre el mismo viaje, verificando el estado final de viaje y chofer (RF-08). Documentar y probar los dos resultados válidos de aceptar contra cancelar (RF-10). Terminado cuando: cada caso tiene test contra PostgreSQL real y el ADR 0004 queda actualizado con las ofertas. Depende de: RF-06 y la cotización (E2).»

---

## 1. Verificación de la rama completa

| Comprobación | Resultado |
| --- | --- |
| Rama activa | `E3-·-RF-09-+-RF-07-+-RF-22-+-RF-08-+-RF-10-—-Estados,-ofertas-y-asignación` (sin cambio de rama durante el análisis). |
| Sincronización con su remoto | `git status -sb`: sin adelante/atrás respecto de `origin/E3-·-RF-09…`. |
| Estado del working tree | Limpio al inicio y al final de la pasada (`git status --porcelain` sin salida). |
| Historial revisado | Desde la base `aed5e19`: 60 commits (44 sin merges), incluidos E2, RF-06, RF-09/RF-10, RF-07/RF-22 y la renumeración de la migración 015. |
| Ancestros verificados | `9df9cf6` (cotización E2) y `879e613` (configuración de búsqueda RF-06) son ancestros de HEAD (`git merge-base --is-ancestor` → 0 en ambos casos). |
| Otras ramas | No se consultaron otras ramas como fuente de implementación. `origin/main` contiene un commit de merge (`5e60607`) con el mismo árbol de archivos que HEAD (sin diferencias de contenido). |

Conclusión de este apartado: el análisis se hizo sobre el estado íntegro y actualizado de la rama indicada, no sobre un commit parcial ni sobre otra rama.

---

## 2. Dependencias: verificación de implementación

### 2.1 RF-06 — búsqueda de choferes cercanos

| Evidencia | Ubicación / dato |
| --- | --- |
| Adaptador real | `src/infrastructure/adapters/out/geografia/postgis-buscador-de-choferes.js`: exporta `CONSULTA_CHOFERES_CERCANOS` con `ST_DWithin`, `ST_Distance`, orden por distancia y `LIMIT`; la clase `PostgisBuscadorDeChoferes` implementa el puerto. |
| Esquema | Migraciones `004_postgis.sql`, `006_ubicaciones_vigentes.sql` y `012_viajes_origen_geografico.sql` (índices GiST). |
| Decisión | `docs/adr/0006-postgis-para-busqueda-geografica.md`: estado «Aceptado (2026-11-23, con la medición de `docs/mediciones.md` §1)». |
| Tests reales | `tests/integration/postgres/busqueda-cercanos.test.js` (5 casos: candidatos dentro del radio, comparación con JavaScript, viajes cercanos, uso del índice GiST y plan con 500 viajes). |
| Commits en la rama | `f88646f`, `73b7fdc`, `a094a5d`, `5d72dc3`, `879e613`. |

**Veredicto:** dependencia **implementada** y presente en la rama. No es un bloqueante del requerimiento analizado.

### 2.2 Cotización (E2 — RF-23/RF-16/RF-19)

| Evidencia | Ubicación / dato |
| --- | --- |
| Casos de uso | `src/application/use-cases/cotizaciones/cotizar.js`, `confirmar-cotizacion.js` y `consultar-cotizaciones.js`. |
| Esquema | Migraciones `008_zonas_de_demanda.sql`, `009_tarifas.sql`, `010_reglas_multiplicador.sql` y `011_cotizaciones.sql`. |
| Decisión | `docs/adr/0005-cotizacion-inmutable-para-precio-dinamico.md`: «Aceptado (implementado en la rama E2 · RF-23 + RF-16)». |
| Tests reales | `tests/integration/postgres/cotizaciones.test.js` (423 líneas; incluye carrera RF-19 de recálculo contra confirmación en ambos órdenes e idempotencia). |
| Commits en la rama | `786debb`, `9df9cf6` (ancestro confirmado de HEAD), `561f4ee`, `5c9aedc`. |

**Veredicto:** dependencia **implementada** y presente en la rama. No es un bloqueante del requerimiento analizado.

---

## 3. Análisis del requerimiento, punto por punto

### 3.1 RF-08 — al menos 50 aceptaciones simultáneas sobre el mismo viaje, con estado final de viaje y chofer

**Veredicto: CUMPLIDO en su núcleo**, con salvedades de cobertura detalladas más abajo.

Existen exactamente dos pruebas de 50 aceptaciones lanzadas en paralelo (`Promise.allSettled`) sobre **un mismo viaje**:

| Suite | Ubicación | Verificación final |
| --- | --- | --- |
| Unitaria (memoria) | `tests/unit/application/viajes/aceptar-viaje.test.js:42-68` — «cincuenta aceptaciones simultáneas del mismo viaje dejan exactamente un ganador»; 50 choferes en `:45`. | `:54-59` → 1 éxito, 49 rechazos `VIAJE_NO_DISPONIBLE`; `:62` → `guardado.estado === 'ASIGNADO'`; `:67` → exactamente 1 chofer con `viajeActivoId !== null`. |
| PostgreSQL real | `tests/integration/postgres/postgres.test.js:655-689` — «50 aceptaciones concurrentes: exactamente un chofer gana»; 50 choferes en `:657`. | `:666-672` → 1 éxito, 49 rechazos `VIAJE_NO_DISPONIBLE`; `:678-679` → `estado === 'ASIGNADO'` y `chofer_id === ganadorId`; `:681-688` → la única fila de `choferes` con `viaje_activo_id = $1` es el ganador. |

La prueba real usa transacción y bloqueo de filas auténticos: `PostgresUnitOfWork.ejecutar()` (`src/infrastructure/adapters/out/persistence/postgres-unit-of-work.js:12-14`), `SELECT … FROM viajes WHERE id = $1 FOR UPDATE` (`postgres-viaje-repository.js:67-71`) y `SELECT … FROM choferes … FOR UPDATE` (`postgres-chofer-repository.js:36-40`). El runner `scripts/test-database.js` levanta `compose.test.yaml`, recrea el esquema, aplica migraciones y ejecuta `tests/integration/postgres/**/*.test.js` (`package.json:18`).

Salvedades constatadas (no implican incumplimiento del mínimo pedido):

1. El estado `OCUPADO` del chofer es **derivado**, no una columna: `src/domain/entities/chofer.js:77-82` lo calcula desde `viajeActivoId`, que es «la única fuente de verdad» (`:30`). Los tests verifican `viajeActivoId`/`chofer_id`, no la cadena literal `'OCUPADO'`.
2. El test unitario cuenta un chofer ocupado (`:67`) pero no compara su identidad con `exitosos[0].value.choferId`; la prueba PostgreSQL sí hace esa comparación (`:679`, `:685-688`).
3. No hay versión HTTP de 50: `tests/integration/viajes.test.js:376-413` lanza 2 aceptaciones y no verifica el estado final de los choferes.
4. El pad pool del kit PostgreSQL es 20 conexiones (`tests/helpers/postgres-kit.js:52-64`), por lo que las 50 promesas se atienden en tandas; no hay barrera explícita de sincronización ni repeticiones del caso.
5. `tests/integration/postgres/ofertas.test.js:339-375` («50 aceptaciones de ofertas concurrentes asignan los 50 viajes») **no** es RF-08: son 50 viajes distintos.
6. `docs/modelo.md:684,719` describe una variante con ofertas `PENDIENTE` de los 50 competidores y un «verificador de consistencia»; no existe un test con ese nombre en el branch.
7. Documentación desactualizada: `docs/verificacion-bloques-1-a-8.md:338-340` afirma que la prueba real de 50 «no existe» (se contradice con `:326-327`), y `docs/rf09-…-cambios.md:298` cita la línea 634 cuando el test está en la 655.

### 3.2 RF-10 — documentar y probar los dos resultados válidos de aceptar contra cancelar

#### 3.2.1 Los dos resultados están documentados

Fuente canónica `docs/modelo.md:740-749` (§9.4), reforzada por ADR-0004 `:19,76-79` y `docs/rf09-rf07-rf22-rf08-rf10-requerimientos-y-cambios.md:165` (R10-06):

| Orden | Resultado válido |
| --- | --- |
| **Gana la cancelación** | Viaje `CANCELADO_POR_PASAJERO`; ofertas `ANULADA`; la aceptación recibe `VIAJE_NO_DISPONIBLE`; el chofer sigue libre. |
| **Gana la aceptación** | Viaje `ASIGNADO` con el chofer ocupado; la cancelación se reevalúa desde `ASIGNADO` (permitido), queda `CANCELADO_POR_PASAJERO` y libera al chofer en la misma transacción; la oferta queda `ACEPTADA` como registro histórico. Ambas operaciones tienen éxito, en ese orden. |

Invariantes (`docs/modelo.md:751-758`): nunca viaje cancelado con chofer ocupado, nunca oferta `PENDIENTE` de viaje cancelado, cancelación siempre con motivo, liberación exactamente una vez.

La implementación coincide con lo documentado: `aceptar-viaje.js:25-26,32-37` bloquea el viaje y valida `SOLICITADO` antes de asignar; `cancelar-viaje.js:24-25,34-42,46-68` bloquea el mismo viaje, decide al actor, anula ofertas pendientes y libera al chofer en la misma transacción; `viaje.js:321-337` devuelve `VIAJE_NO_DISPONIBLE` (no `TRANSICION_INVALIDA`) cuando `asignar()` llega tarde, y `viaje.js:398-416` admite cancelar desde `ASIGNADO`.

#### 3.2.2 Cobertura de tests: no cumple estrictamente «cada caso contra PostgreSQL real»

| Prueba | Tipo | Qué cubre |
| --- | --- | --- |
| `tests/integration/postgres/postgres.test.js:982-1017` — «aceptación y cancelación simultáneas dejan el viaje cancelado y al chofer libre» | **PostgreSQL real** | Un único test no determinista: `Promise.allSettled` (`:986-993`), exige cancelación `fulfilled` (`:995`), acepta que la aceptación falle con `VIAJE_NO_DISPONIBLE` **o** tenga éxito (`:997-999`), y verifica viaje `CANCELADO_POR_PASAJERO` (`:1007`), chofer libre (`:1011`) y ningún chofer ocupado (`:1016`). No fuerza los dos órdenes, no exige observar ambos resultados, no los separa en dos casos y **no consulta la tabla `ofertas`**. |
| `tests/unit/application/viajes/cancelar-viaje.test.js:217-239` | Memoria | Resultado «gana la aceptación»: ambas promesas `fulfilled`, viaje cancelado y chofer liberado. |
| `tests/unit/application/viajes/cancelar-viaje.test.js:241-261` | Memoria | Resultado «gana la cancelación»: aceptación rechazada con `VIAJE_NO_DISPONIBLE`, chofer libre. |
| `postgres.test.js:1019-1053` y `:1055-1090` | PostgreSQL real | Carreras vecinas (cancelación por chofer no asignado; cancelación del chofer asignado desde un viaje ya `ASIGNADO`). No son los dos resultados canónicos desde `SOLICITADO` con oferta. |

Además, `docs/modelo.md:777` pide un test `aceptar-contra-cancelar` con decorador de pausa para ambos órdenes, repetición sin forzar el orden, verificación del estado de viaje, ofertas y chofer, y verificador de consistencia. En el branch **no existen** ese test, ese decorador para esta carrera ni ese verificador en `tests/`.

**Veredicto:** la documentación de los dos resultados **sí está**; la condición «cada caso tiene test contra PostgreSQL real» **no se cumple estrictamente**: los dos casos están separados solo en tests en memoria, y en PostgreSQL hay un test único que tolera cualquiera de los dos desenlaces sin forzarlos ni verificar el estado de las ofertas.

### 3.3 Condición de terminación: ADR-0004 actualizado con las ofertas

**Veredicto: CUMPLIDO.**

- Archivo: `docs/adr/0004-bloqueo-de-filas-para-asignacion-y-cancelacion.md` (título en `:1`).
- Estado (`:3-5`): «Aceptado y actualizado: el test de 50 aceptaciones contra PostgreSQL está resuelto y las ofertas con vencimiento (RF-07/RF-22) están implementadas con orden de bloqueo viaje → oferta → chofer.»
- C4 en `:20` y desarrollo en `:80-84`: la oferta se bloquea después del viaje y antes del chofer; `ahora < venceEn` se revalida dentro de la transacción; la oferta vencida nunca queda `ACEPTADA`.
- Orden de bloqueo en `:56-68` y consecuencias en `:110-123` (incluye el test de 50 y la resolución RF-07/RF-22).
- Historial (`git log --oneline -- docs/adr/0004-…`): `17ea4b5` (creación), `73e599f` (RF-09/RF-10) y `53beeab` (2026-11-29, RF-07/RF-22: incorporación de las ofertas). El ADR sigue vigente: `docs/adr/README.md:14` lo marca «Aceptado» y ningún ADR lo reemplaza.

Matices no bloqueantes: la fecha del encabezado sigue siendo `2026-11-11` (la actualización se registró el 2026-11-29 sin cambiarla); el ADR menciona los estados de oferta relevantes para la carrera (`PENDIENTE`, `ACEPTADA`, `VENCIDA`) pero no enumera `RECHAZADA`/`ANULADA`, que sí están documentados en `docs/rf07-rf22-ofertas-con-vencimiento-y-sin-choferes-disponibles.md`.

---

## 4. Matriz final de veredicto

| Criterio | Estado | Base de la constatación |
| --- | --- | --- |
| Dependencia RF-06 implementada en la rama | **Sí** | Adaptador PostGIS, migraciones, ADR-0006, 5 tests PostgreSQL reales, commits ancestrales de HEAD. |
| Dependencia cotización E2 implementada en la rama | **Sí** | Casos de uso, migraciones, ADR-0005, tests PostgreSQL reales incluida RF-19, commits ancestrales de HEAD. |
| RF-08: ≥50 aceptaciones simultáneas sobre el mismo viaje | **Sí** | Unitario `aceptar-viaje.test.js:42-68` y real `postgres.test.js:655-689`. |
| RF-08: verificar estado final de viaje y chofer | **Sí** (con la salvedad de que `OCUPADO` se deriva de `viajeActivoId`) | `ASIGNADO`, ganador vinculado al viaje, único chofer con `viaje_activo_id`. |
| RF-10: dos resultados válidos documentados | **Sí** | `modelo.md:744-749`, ADR-0004 `:19,76-79`, `docs/rf09-…md:165`. |
| RF-10: cada caso con test contra PostgreSQL real | **No** | Un único test real que tolera ambos; los dos casos separados existen solo en memoria; sin verificación de ofertas en la carrera real. |
| ADR-0004 actualizado con ofertas | **Sí** | Estado actualizado, C4, orden viaje → oferta → chofer, commit `53beeab`. |

**Conclusión general:** el requerimiento está **parcialmente completo**. Las dependencias están implementadas, RF-08 está cubierto incluso contra PostgreSQL real, los dos resultados de RF-10 están documentados y el ADR-0004 incorpora las ofertas. La única condición de terminación que no se satisface estrictamente en este branch es **«cada caso tiene test contra PostgreSQL real»** para los dos desenlaces de aceptar contra cancelar: la cobertura real existe como un test único no determinista, mientras que la separación explícita en dos casos está solo en tests en memoria.

---

## 5. Notas de alcance

Este documento es sólo un análisis. No se corrigió código, no se agregaron tests, no se editaron documentos preexistentes, no se cambió de rama y no se generaron commits. Las ejecuciones de suites mencionadas en la documentación del branch (por ejemplo, los recuentos en ADR-0004 y en `docs/rf09-…md`) se citan como documentación existente, no como una ejecución realizada en esta pasada.
