# ADR-0008: La simulación de reglas de multiplicador corre en un worker thread

- **Estado:** Aceptado (2026-11-30, con la medición aislada de este ADR; la medición bajo carga queda en `docs/mediciones.md`)
- **Fecha:** 2026-11-30
- **Participantes:** Lucas Gimenez, Guido Ayala, Enzo Vernet
- **Tarjeta:** E4 · Simulador, carga y mediciones

## Contexto

El administrador quiere saber, antes de publicar una regla de multiplicador, cuánto
se hubiera cobrado con ella: `POST /admin/simulaciones/regla-multiplicador`. Para
responder hay que **recalcular cada viaje finalizado** del rango con las mismas
funciones de la cotización (`calcularMultiplicador` y `calcularPrecio`), que
trabajan con `BigInt` para no perder centavos.

Es CPU pura: unos 2 µs por viaje. Con 200 000 viajes son casi medio segundo de
cálculo. Node atiende todos los pedidos en **un solo hilo** (el event loop): si ese
medio segundo corre ahí, durante ese tiempo no responde nada más, ni `/health`, ni
los envíos de ubicación de los choferes, ni las aceptaciones de viajes.

Restricciones:

- El resultado tiene que ser **idéntico** al de la cotización (mismas funciones de
  dominio).
- Un endpoint liviano tiene que seguir respondiendo mientras corre la simulación.
- Se necesita una versión ingenua para medir la diferencia.

## Alternativas consideradas

| Alternativa | Ventajas | Desventajas | Veredicto |
|---|---|---|---|
| A. Calcular en el hilo principal (versión ingenua) | Lo más simple. Sin costo de arranque. | Bloquea el event loop todo el cálculo (481 ms con 200 000 viajes). Un solo admin frena a todos los usuarios. | Se conserva **solo para medir**, detrás de `SIMULACION_PERMITIR_BLOQUEANTE`. |
| B. Partir el cálculo en tandas con `setImmediate` (chunking) | Sin hilos extra; el event loop atiende entre tandas. | Usa el mismo núcleo: el cálculo tarda más y le quita CPU a los pedidos. El tamaño de tanda es un ajuste fino que depende de la máquina. | Descartada. |
| C. Un `worker_thread` por simulación, con los datos transferidos | El cálculo corre en otro núcleo; el event loop queda libre. El código de dominio es el mismo. | Arrancar el worker cuesta unos 80 ms. Hay que acotar cuántos corren a la vez. | **Elegida.** |
| D. Pool de workers ya creados (por ejemplo, `piscina`) | Ahorra el arranque en cada pedido. | Agrega una dependencia y workers ociosos ocupando memoria, para un endpoint que usa un solo administrador de vez en cuando. | Descartada por ahora (ver condición de revisión). |
| E. Hacerlo en SQL o en el servicio Python | Saca el trabajo de Node. | Duplica la fórmula del multiplicador en otro lenguaje: dos implementaciones que pueden dar centavos distintos. | Descartada. |

## Decisión

1. **El cálculo vive en la capa de aplicación** (`application/services/simulacion-de-regla.js`)
   y llama a las funciones de dominio de la cotización. No sabe en qué hilo corre.
2. **El puerto `EjecutorDeSimulacion` tiene dos adaptadores**: `EjecutorEnHiloPrincipal`
   (ingenuo) y `EjecutorEnWorker` (final). El composition root los arma; el caso de uso
   elige según `estrategia` (`WORKER` por defecto).
3. **Los datos viajan en columnas de typed arrays transferidas, no copiadas.** Con
   `postMessage`, un arreglo de 200 000 objetos se clona con *structured clone*, y ese
   clonado corre en el hilo principal: volvería a bloquearlo. Un `ArrayBuffer`
   transferido cambia de dueño sin copiarse. Después de transferirlo, el hilo principal
   ya no lo puede leer (está probado).
4. **Se acotan las simulaciones simultáneas** (`SIMULACION_MAX_CONCURRENTES`, 2 por
   defecto): más workers que núcleos solo reparten la misma CPU y le quitan tiempo al
   hilo principal. Si se supera, `503 SIMULACION_OCUPADA`.
5. **Tiempo máximo** (`SIMULACION_TIMEOUT_MS`, 30 s): si se supera, el worker se termina
   y responde `503 SIMULACION_TIEMPO_AGOTADO`.
6. **La versión ingenua está deshabilitada por defecto** (`SIMULACION_PERMITIR_BLOQUEANTE=false`):
   habilitarla en producción permitiría que un solo pedido congele el servidor.

## Medición (aislada)

Misma máquina, mismos datos (200 000 viajes sintéticos, 4 zonas, una tarifa), sin
carga concurrente. El «mayor bloqueo» es el máximo de `monitorEventLoopDelay` mientras
corre la simulación. Se reproduce con `tests/unit/simulacion/ejecutores.test.js`.

- Máquina: Intel Core i5-14400F (16 hilos), 32 GiB, Windows 10 (19045), Node.js 24.19.0.

| Versión | Tiempo total | Mayor bloqueo del event loop |
|---|---|---|
| A. Hilo principal | 466 ms | **481 ms** |
| C. Worker | 552 ms | **22 ms** |

El worker tarda **más en total** (arranque del hilo), pero el event loop queda libre:
el bloqueo baja un 95 %. Antes y después del cálculo quedan pasos en el hilo principal
que también se midieron:

- empaquetar 200 000 viajes en columnas: unos 17 ms (bajó de unos 60 ms al comparar el
  multiplicador con `Number` en vez de `BigInt`);
- leer las filas de PostgreSQL: se mide bajo carga en `docs/mediciones.md`.

## Consecuencias

- Un administrador simulando no frena a pasajeros ni choferes.
- La fórmula sigue teniendo una sola implementación.
- Cada simulación paga unos 80 ms de arranque de worker; para un endpoint de uso
  ocasional es aceptable.
- La lectura de la base y el empaquetado siguen en el hilo principal. Si el historial
  crece mucho, son lo próximo a optimizar (paginando la lectura o moviéndola al worker).

## Condición de revisión

- Si la simulación se usa con frecuencia (varias por minuto) o el arranque del worker
  pasa a dominar el tiempo total: pasar a un pool de workers (alternativa D).
- Si el rango típico supera el millón de viajes: leer por páginas o con un cursor de
  PostgreSQL para no cargar todo en memoria.
