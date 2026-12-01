# Mediciones

Registro de las mediciones del proyecto. Cada sección indica qué se midió, con qué entorno, cómo repetirlo y qué se concluye.

---

## 1. RF-06 — Búsqueda de choferes cercanos (ADR-0006)

### 1.1 Qué se midió

El tiempo de responder «¿cuáles son los 10 choferes elegibles más cercanos a este punto, dentro de 5 km?», con dos mecanismos que implementan el mismo puerto (`BuscadorDeChoferesCercanos`):

| Mecanismo | Implementación | Cómo funciona |
|---|---|---|
| **A. PostGIS** | `src/infrastructure/adapters/out/geografia/postgis-buscador-de-choferes.js` | La base filtra con `ST_DWithin` usando el índice GiST de `ubicaciones_vigentes.posicion`, ordena con `<->` y corta con `LIMIT`. A Node llegan como máximo 10 filas. |
| **D. Filtrar en JavaScript** | `src/infrastructure/adapters/out/geografia/javascript-buscador-de-choferes.js` | Node trae **todos** los choferes elegibles y **todas** las ubicaciones, calcula la distancia de cada uno con Haversine, ordena y corta. Es lo que hace hoy el medidor de demanda de las cotizaciones. |

Los dos devuelven los mismos choferes; lo comprueba el test de paridad en `tests/integration/postgres/busqueda-cercanos.test.js`.

**Hipótesis** (ADR-0006, escrita antes de medir): con un índice espacial, la base descarta casi todos los choferes sin leerlos, así que el tiempo de A no debería crecer en proporción a la cantidad de choferes, mientras que el de D sí.

### 1.2 Entorno

| Dato | Valor |
|---|---|
| Fecha | 2026-11-23 |
| Máquina | Intel Core i5-14400F (16 núcleos), 12 GB asignados a WSL2 |
| SO del contenedor | Linux 6.18 (WSL2), x64 |
| Node.js | 22.23.4 (`node:22-alpine`) |
| Base | PostgreSQL 15.8 + PostGIS 3.4.3 (`postgis/postgis:15-3.4-alpine`, servicio `db-test` de `compose.test.yaml`) |
| Conexión | Node en un contenedor Docker → base de pruebas por `host.docker.internal:5433`. La latencia de red afecta a los dos mecanismos por igual. |

### 1.3 Datos y procedimiento

- Choferes habilitados, disponibles y libres, con ubicaciones al azar dentro de una caja de la Ciudad de Buenos Aires (lat −34,70 a −34,53; lng −58,53 a −58,34). Las coordenadas salen de un generador con semilla fija, así que **cada corrida usa exactamente los mismos puntos**.
- 300 búsquedas por corrida desde 300 orígenes al azar (también con semilla fija), radio de 5000 m y hasta 10 candidatos.
- **3 corridas por mecanismo** para cada tamaño (500 y 5000 choferes), después de 20 búsquedas de calentamiento.
- Antes de cada corrida se renuevan las ubicaciones (`actualizada_en = now()`), como hace un chofer real; si no, vencen a mitad de la medición (vigencia de 60 s).
- Se mide el tiempo de punta a punta de `buscar(...)` desde Node: consulta, transferencia y, en D, el cálculo en JavaScript.
- Los datos de la medición usan un prefijo propio en el email y se borran al terminar.

**Para repetirla:**

```bash
pnpm test:db:up
```

```bash
TEST_DATABASE_URL=postgresql://admin:password@127.0.0.1:5433/proy_db_test pnpm medir:busqueda
```

Opciones: `--choferes 500,5000`, `--busquedas 300` y `--repeticiones 3`. El script se niega a correr sin `TEST_DATABASE_URL`, para no tocar la base de desarrollo.

### 1.4 Resultados

Tiempos en milisegundos, desde Node.

**500 choferes**

| Mecanismo | Corrida | p50 | p95 | p99 | máx |
|---|---:|---:|---:|---:|---:|
| A. PostGIS | 1 | 1,59 | 1,91 | 2,15 | 5,29 |
| A. PostGIS | 2 | 1,59 | 1,98 | 2,50 | 4,83 |
| A. PostGIS | 3 | 1,70 | 2,01 | 2,21 | 2,34 |
| D. JavaScript | 1 | 5,37 | 7,02 | 8,12 | 10,46 |
| D. JavaScript | 2 | 5,84 | 8,18 | 9,13 | 9,54 |
| D. JavaScript | 3 | 5,73 | 8,64 | 9,81 | 14,68 |

**5000 choferes**

| Mecanismo | Corrida | p50 | p95 | p99 | máx |
|---|---:|---:|---:|---:|---:|
| A. PostGIS | 1 | 4,72 | 6,42 | 8,09 | 9,44 |
| A. PostGIS | 2 | 4,42 | 5,85 | 6,73 | 7,61 |
| A. PostGIS | 3 | 4,41 | 13,45 | 14,56 | 27,23 |
| D. JavaScript | 1 | 58,30 | 68,90 | 75,59 | 87,44 |
| D. JavaScript | 2 | 58,52 | 67,28 | 73,76 | 86,53 |
| D. JavaScript | 3 | 58,95 | 69,65 | 79,96 | 83,88 |

Todas las búsquedas encontraron 10 candidatos.

**Resumen** (mediana de las tres corridas):

| Choferes | A. PostGIS p50 / p95 | D. JavaScript p50 / p95 | D / A en p50 |
|---:|---:|---:|---:|
| 500 | 1,59 / 1,98 | 5,73 / 8,18 | 3,6 veces |
| 5000 | 4,42 / 6,42 | 58,52 / 68,90 | 13,2 veces |

Al multiplicar los choferes por 10, el p50 de **PostGIS crece unas 2,8 veces** y el de **JavaScript, unas 10,2 veces**: D es lineal en la cantidad de choferes y A no.

**Plan de ejecución** (`EXPLAIN (ANALYZE, BUFFERS)` de la consulta real, con 5000 choferes):

```text
Limit (actual time=2.565..2.576 rows=10)
  ->  Sort  Sort Key: (u.posicion <-> origen), u.chofer_id   Sort Method: top-N heapsort
        ->  Bitmap Heap Scan on ubicaciones_vigentes u (actual rows=792)
              Filter: (actualizada_en > ...) AND (SubPlan 1) AND st_dwithin(posicion, origen, 5000)
              Rows Removed by Filter: 334
              ->  Bitmap Index Scan on ubicaciones_vigentes_posicion_idx (actual rows=2220)
                    Index Cond: (posicion && _st_expand(origen, 5000))
              SubPlan 1
                ->  Index Scan using choferes_pkey on choferes c (loops=1126)
Execution Time: 2.631 ms
```

Se lee así: el índice GiST devuelve solo las ~2200 ubicaciones de la caja que rodea al círculo de 5 km (de 5000), el filtro exacto deja 792 y, por cada una, se valida al chofer con su clave primaria. En ningún momento se leen todos los choferes.

### 1.5 Hallazgo: la primera versión de la consulta era cuadrática

La primera versión del adaptador unía `ubicaciones_vigentes` con `choferes` mediante un `JOIN`. Con 500 choferes no se notaba, pero con 5000 **era más lenta que filtrar en JavaScript**:

| Versión de la consulta | 5000 choferes, p50 | Tiempo en la base (`EXPLAIN`) |
|---|---:|---:|
| `JOIN choferes` (primera versión) | 71,8 ms | 233 ms |
| `IN (subconsulta)` | ~100 ms en 26 de 40 puntos | ~294 ms en esos puntos |
| Subconsulta escalar (versión final) | **4,4 ms** | **2,6 ms** |

**Causa:** PostGIS subestima cuántas filas deja pasar `ST_DWithin` (estimaba 1 fila cuando eran 792). Con esa estimación, el planificador elegía cruzar los 5000 choferes contra las ubicaciones cercanas fila por fila: `Rows Removed by Join Filter: 3646764`. `IN (subconsulta)` no lo resolvía, porque PostgreSQL lo convierte en un join, y el plan malo aparecía o no **según el punto de la ciudad**: un rendimiento impredecible.

**Solución:** la elegibilidad del chofer pasó a ser una **subconsulta escalar** en el `WHERE`. PostgreSQL nunca la convierte en join: la evalúa una vez por ubicación cercana con la clave primaria, así que el costo queda lineal en los vecinos, sin importar la estimación. Con el diagnóstico de 40 orígenes al azar, 40 de 40 usaron el plan bueno (3,5 ms de promedio en la base con 5000 choferes).

**Lección:** que la consulta «use el índice» no alcanza. Hay que mirar el plan completo con datos de volumen realista.

### 1.6 Limitaciones y pendientes

- **El valor aislado de la corrida 3 de PostGIS con 5000 choferes** (p95 13,5 ms y máximo 27 ms, frente a ~6 ms en las otras) coincide con el `UPDATE` de 5000 ubicaciones antes de esa corrida. Probablemente sea el autovacuum limpiando esas filas, pero **no se verificó**.
- **No es una medición con carga concurrente.** Las búsquedas son secuenciales y no hay escrituras de ubicación en simultáneo. La medición con **500 choferes actualizando cada 2 segundos** que pide el ADR-0006 está en la §2.
- **Una sola máquina, dentro de Docker en WSL2.** Los valores absolutos dependen del entorno. La comparación entre mecanismos es válida porque los dos corrieron en las mismas condiciones.
- **El medidor de demanda de las cotizaciones todavía filtra en JavaScript** (mecanismo D). Según esta medición, con 5000 choferes cuesta ~13 veces más que PostGIS por cada cotización. Se recomienda migrarlo a una consulta con `ST_Covers` y el mismo patrón de subconsulta escalar.

---

## 2. Carga con 500 choferes y tarea pesada (ADR-0008)

Tarjeta: E4 · Simulador, carga y mediciones.

### 2.1 Hipótesis (escrita antes de medir)

Esta sección se commiteó **antes** de correr la primera medición. Los resultados de §2.4 se comparan contra estos números sin ajustarlos.

Escenario de carga: 500 choferes envían su ubicación cada 2 segundos y consultan sus ofertas; 20 pasajeros piden viajes de forma continua; un sondeo pide `GET /health` cada 50 ms. Sobre esa carga se comparan tres variantes:

- **base:** solo la carga;
- **ingenua:** la carga más una simulación de regla sobre 200 000 viajes cada 5 segundos, en el hilo principal (`estrategia=BLOQUEANTE`);
- **final:** lo mismo, con la simulación en un worker thread (`estrategia=WORKER`).

| # | Hipótesis | Umbral |
|---|---|---|
| H1 | Event loop del servidor: con la versión ingenua, el máximo atraso supera los 300 ms; con la final queda por debajo de 100 ms. | ingenua > 300 ms; final < 100 ms |
| H2 | El endpoint liviano (`GET /health`) sigue respondiendo con la versión final y no con la ingenua. | p99 < 50 ms en base y final; p99 > 300 ms en ingenua |
| H3 | **Tiempo máximo de asignación** (desde que se confirma hasta que el viaje está `ASIGNADO`): como los choferes consultan cada 2 s, debería alcanzar con un ciclo y medio. | p95 ≤ 3 s y p99 ≤ 5 s en base y final |
| H4 | Los envíos de ubicación no se degradan con la versión final. | p95 < 100 ms en base y final |

### 2.2 Entorno

- **Máquina:** Intel Core i5-14400F (10 núcleos, 16 hilos), 32 GiB de RAM.
- **Sistema:** Windows 10 Pro 22H2 (build 19045).
- **Node.js:** 24.19.0, para el servidor y para el generador de carga.
- **Base:** PostgreSQL 15.8 + PostGIS 3.4.3 en Docker 29.7.2, imagen `postgis/postgis:15-3.4-alpine` (servicio `db-test` de `compose.test.yaml`, puerto 5433).
- **Servidor:** `node src/main.js` con `ADAPTERS_MODE=real`, `NODE_ENV=production`, `LOG_LEVEL=warn` y un pool de 20 conexiones, en un **proceso aparte** del generador de carga. Los dos comparten la máquina: la CPU que usa el generador también cuenta.
- **Límites por IP:** todos los clientes simulados salen de `127.0.0.1`. Para que no se bloqueen entre sí, `RATE_LIMIT_MAX` y `VIAJES_RATE_LIMIT_MAX` se suben solo para esta medición. El límite de ubicación por chofer (10 cada 10 s) queda activo.

### 2.3 Datos y procedimiento

Datos (`scripts/carga/preparar-datos.js`, con SQL `generate_series`; tarda unos 30 s):

- 500 choferes habilitados y disponibles, cada uno con su vehículo;
- 20 pasajeros y un administrador;
- una zona de unos 8 × 8 km sobre el centro, una tarifa y una regla publicadas;
- **200 000 viajes finalizados** con su cotización, repartidos en los últimos 30 días, para la simulación.

Carga (`scripts/carga/medir-carga.js`), en cada corrida:

1. Borra lo que dejaron las corridas anteriores (viajes nuevos, ofertas, claves de idempotencia y ubicaciones) y arranca un servidor nuevo.
2. Lanza a la vez:
   - 500 choferes que, cada 2 s, envían su ubicación (`PUT /choferes/yo/ubicacion`) y consultan sus ofertas (`GET /ofertas`). Si tienen una, la aceptan y hacen en camino, iniciar y finalizar.
   - 20 pasajeros que cotizan, confirman y consultan su viaje cada 100 ms hasta verlo asignado. El **tiempo hasta asignación** va de la respuesta de la confirmación hasta la primera consulta que no lo ve `SOLICITADO`; la consulta cada 100 ms agrega hasta 100 ms de error.
   - Un sondeo de `GET /health` cada 50 ms: el endpoint liviano.
   - En `ingenua` y `final`, el administrador simula una regla sobre los 200 000 viajes cada 5 s.
3. Descarta 5 s de calentamiento, reinicia las métricas del servidor (`POST /admin/metricas/reiniciar`) y mide **40 s**.
4. Lee el event loop y la memoria del servidor (`GET /admin/metricas`) y guarda todo en `docs/mediciones-carga.json`.

Orden: las tres variantes una vez y después las repeticiones (base, ingenua, final, base, …), para que una deriva de la máquina no caiga toda sobre una sola variante.

Comandos (desde la raíz, con Docker andando):

```powershell
pnpm test:db:up
$env:TEST_DATABASE_URL = "postgresql://admin:password@127.0.0.1:5433/proy_db_test"
pnpm carga:preparar
pnpm carga:medir -- --escenarios base,ingenua,final --repeticiones 3 --duracion 40
```

Unidades: latencias y tiempos en **milisegundos**, throughput en **pedidos por segundo** (todos los pedidos completados en la ventana, de todos los tipos), memoria en **MiB**.

### 2.4 Resultados

Medido el 2026-11-30. Son 9 corridas de 40 s (3 variantes × 3 repeticiones), sin ningún error HTTP en ninguna. Los datos crudos están en `docs/mediciones-carga.json`.

**Endpoint liviano y event loop**, por corrida (1 / 2 / 3):

| Variante | `GET /health` p50 | `GET /health` p99 | `GET /health` máx | Event loop máx (servidor) | Event loop p99 (servidor) |
|---|---|---|---|---|---|
| base | 4,3 / 4,1 / 4,5 | 18,7 / 19,6 / 18,3 | 24,6 / 24,6 / 30,0 | 26,2 / 26,0 / 25,1 | 22,0 / 22,3 / 22,0 |
| ingenua | 4,5 / 4,6 / 4,3 | **410,0 / 432,4 / 474,1** | 499,4 / 513,5 / 557,8 | **529,0 / 541,6 / 582,0** | 22,2 / 22,6 / 23,7 |
| final | 4,1 / 4,3 / 4,5 | **19,2 / 19,7 / 19,4** | 23,9 / 24,9 / 24,4 | **27,6 / 36,2 / 28,6** | 22,3 / 22,0 / 23,2 |

El p99 del event loop es casi igual en las tres variantes porque el monitor toma una muestra cada 10 ms, y en 40 s los bloqueos de la ingenua son solo 8: no llegan al 1 % de las muestras. El **máximo** es el que los muestra.

**Pedidos de la carga** (p95 en ms, corridas 1 / 2 / 3):

| Variante | Ubicación | Ofertas | Cotizar | Confirmar | req/s |
|---|---|---|---|---|---|
| base | 24,2 / 27,1 / 25,3 | 12,8 / 13,0 / 13,1 | 34,8 / 39,5 / 35,9 | 32,0 / 29,7 / 30,5 | 710 / 710 / 711 |
| ingenua | **322,0 / 317,1 / 333,1** | 37,1 / 37,2 / 41,6 | **397,8 / 449,7 / 360,6** | 48,5 / 54,7 / 60,0 | 691 / 691 / 690 |
| final | 26,5 / 28,0 / 28,5 | 16,3 / 15,7 / 15,8 | 43,5 / 40,8 / 41,9 | 48,5 / 49,6 / 57,6 | 708 / 710 / 709 |

**Tiempo hasta asignación** (ms, corridas 1 / 2 / 3):

| Variante | p50 | p95 | p99 | máx | viajes | sin asignar |
|---|---|---|---|---|---|---|
| base | 1081 / 1081 / 1086 | 2005 / 1992 / 1984 | 2080 / 2071 / 2082 | 2165 / 2133 / 2156 | 495 / 495 / 495 | 0 |
| ingenua | 1174 / 1200 / 1226 | 2018 / 2040 / 2098 | 2251 / 2311 / 2491 | 2573 / 2613 / 2684 | 464 / 453 / 451 | 0 |
| final | 1152 / 1068 / 1110 | 1999 / 1957 / 2018 | 2081 / 2081 / 2113 | 2136 / 2111 / 2254 | 476 / 498 / 481 | 0 |

**Simulación y memoria:**

| Variante | Simulaciones por corrida | Cálculo (`duracionMs`) | Pedido completo p50 | RSS del servidor | Heap usado |
|---|---|---|---|---|---|
| base | — | — | — | 138 / 142 / 146 MiB | 41 / 36 / 25 MiB |
| ingenua | 10 / 10 / 9 | 442–578 ms | 2008 / 1953 / 2071 ms | 280 / 279 / 277 MiB | 43 / 43 / 55 MiB |
| final | 10 / 10 / 9 | 555–789 ms | 2082 / 2056 / 2079 ms | 275 / 266 / 278 MiB | 63 / 76 / 74 MiB |

El pedido de simulación tarda unos 2 s en total: casi todo es leer las 200 000 filas en 40 páginas mientras la base atiende la carga. El cálculo en sí es la cuarta parte. En la final el cálculo tarda unos 100 ms más que en la ingenua, porque se suma el arranque del worker.

### 2.5 Comparación con la hipótesis

| # | Umbral | Resultado (peor de las 3 corridas) | Veredicto |
|---|---|---|---|
| H1 | ingenua > 300 ms; final < 100 ms | ingenua 529 ms; final 36 ms | **Se cumple** |
| H2 | p99 de `/health` < 50 ms en base y final; > 300 ms en ingenua | base 19,6 ms; final 19,7 ms; ingenua 410 ms | **Se cumple** |
| H3 | asignación p95 ≤ 3 s y p99 ≤ 5 s en base y final | base 2005 / 2082 ms; final 2018 / 2113 ms | **Se cumple** |
| H4 | ubicación p95 < 100 ms en base y final | base 27,1 ms; final 28,5 ms | **Se cumple** |

### 2.6 Hallazgo: con la primera versión, el worker no alcanzaba

La primera prueba de este escenario (una sola corrida de 10 s, antes de las oficiales) usaba la primera versión de la simulación, que leía las 200 000 filas **en una sola consulta**. Con el cálculo ya en el worker, la variante final dio un **máximo de 244 ms** en el event loop y **151 ms** de p99 en `/health`: **no cumplía H1 ni H2**.

El cálculo no era el problema. Medido por separado, el hilo principal hacía dos cosas más:

- leer las filas y convertirlas en registros: unos 600 ms en total, con bloqueos de hasta 55 ms;
- empaquetarlas: unos 50 ms;
- y sobre todo, generar unos 400 000 objetos de una vez, que después el recolector de basura libera **con el hilo detenido**.

**Corrección** (commit `perf: leer y empaquetar la simulación por páginas…`): la fuente entrega páginas de 5000 filas, paginando por clave (`v.id > último`), y cada página se empaqueta apenas llega. Entre página y página el event loop atiende otros pedidos, y nunca hay más de 5000 objetos vivos a la vez. Después de la corrección, la misma prueba dio un máximo de 35 ms y un p99 de 33 ms, y las corridas oficiales de §2.4 ya son con esta versión.

La hipótesis no se tocó: se corrigió el código y se volvió a medir.

### 2.7 La carrera principal bajo carga

La carrera principal del sistema es **varios choferes intentando quedarse con el mismo viaje** (RF-08, ADR-0004). Tiene sus tests propios contra PostgreSQL: 50 aceptaciones simultáneas sobre el mismo viaje, aceptar contra cancelar y finalizaciones simultáneas (`tests/integration/postgres/`). Al final de la última corrida de carga se verificó en la base:

| Invariante | Resultado |
|---|---|
| Ofertas aceptadas en la corrida | 525 |
| Viajes con más de una oferta aceptada | 0 |
| Viajes cuyo chofer no es el de la oferta aceptada | 0 |
| Choferes con dos viajes activos | 0 |
| Viajes con más de un cobro | 0 |

### 2.8 Conclusión

- **La versión ingenua rompe al servidor para todos:** cada simulación congela el event loop medio segundo. En ese tiempo el endpoint liviano pasa de 19 ms a más de 400 ms de p99, y los envíos de ubicación y las cotizaciones, de 25–40 ms a más de 300 ms de p95.
- **La versión final deja al servidor como si no hubiera simulación:** `/health`, la ubicación, las ofertas y el throughput quedan dentro del ruido de la variante base. El costo es memoria: unos 130 MiB más de RSS mientras hay simulaciones, por las columnas y el heap del worker.
- **La asignación no depende de la simulación**, sino de cada cuánto consultan los choferes (2 s): p50 de unos 1,1 s y p95 de unos 2 s en las tres variantes. Para bajarla, el chofer tiene que enterarse de la oferta sin consultar: desde la tarjeta de tiempo real (ADR-0009) la oferta también le llega por SSE en el momento, y el polling queda para clientes sin SSE. Esta medición se hizo antes de eso, con polling.
- **Sacar el cálculo a un worker no alcanza** si el hilo principal igual maneja todos los datos (§2.6).

### 2.9 Limitaciones

- El generador de carga y el servidor comparten la máquina: el servidor no tiene la CPU para él solo.
- Todo sale de una sola IP: los límites por IP se subieron solo para medir (§2.2).
- La distancia y la demanda de los 200 000 viajes son sintéticas (`generate_series`). El costo del cálculo por viaje no depende de esos valores.
- Son 40 s por corrida, que alcanzan para 9 o 10 simulaciones. No se midió una carga sostenida de horas ni el efecto de varias simulaciones a la vez (el límite es 2, `SIMULACION_MAX_CONCURRENTES`).
