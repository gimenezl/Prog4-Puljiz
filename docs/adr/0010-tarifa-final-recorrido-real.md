# ADR-0010: Tarifa final sobre el recorrido real, acotada por el precio fijado

- **Estado:** Aceptado (implementado en la rama E4 · RF-12 + RF-13)
- **Fecha:** 2026-11-30
- **Participantes:** Lucas Gimenez, Guido Ayala, Enzo Vernet
- **Tarjeta:** E4 · RF-12 + RF-13 — Tarifa final y cobro simulado

## Contexto

RF-12 pide calcular la tarifa final en el servidor con el precio y el multiplicador
fijados al confirmar, y RF-13 pide cobrarla una sola vez, de forma atómica e
idempotente. Antes de esta decisión, `finalizar` cobraba `precioFijadoCentavos` y no
persistía el recorrido real, el tiempo real ni la tarifa final.

Hay que decidir:

1. si la tarifa final usa el recorrido real, el precio fijado o ambos;
2. cómo se obtienen la distancia y el tiempo reales;
3. qué pasa si faltan puntos de recorrido o el viaje es legacy, sin cotización.

Restricciones: la cotización y las tarifas publicadas son inmutables (I12); el cliente
nunca envía importes (RF-17); el cobro de RF-13 no se modifica; el recorrido se guarda
agregado cada 20 m (ADR-0009).

## Alternativas consideradas

### Criterio de cobro

| Alternativa | Cobro | Ventajas | Desventajas |
|---|---|---|---|
| **A. Menor entre el calculado y el precio fijado** | `min(calcularPrecio(...), precioFijadoCentavos)` | Nunca se cobra más de lo mostrado; un recorrido más corto cuesta menos. | Un desvío largo no se cobra de más. |
| B. Siempre el precio fijado | `precioFijadoCentavos` | Es lo más literal de «el precio que vio es el que paga». | El recorrido real no influye; RF-12 pierde sentido. |
| C. Siempre el calculado con el recorrido real | `calcularPrecio(...)` sin tope | Refleja el recorrido real, incluso un desvío. | Puede superar lo que el pasajero vio (RF-18/RF-19). |

En las tres, la demanda posterior y la tarifa o regla vigentes al finalizar **no**
alteran el cobro: se usan la tarifa de la cotización y el multiplicador fijado.

### Distancia real

| Alternativa | Ventajas | Desventajas |
|---|---|---|
| **Suma Haversine de los puntos `EN_CURSO`** | Sin dependencia de PostGIS en el dominio; usa el recorrido ya persistido. | Subestima unos metros por curva por el filtro de 20 m. |
| `ST_Length` en SQL sobre los puntos | Más exacto. | Acopla el cálculo a PostgreSQL/PostGIS y separa la regla del dominio. |
| Volver a estimar con origen y destino | Trivial. | Ignora el recorrido real; no cumple RF-12. |

## Decisión

1. **Opción A de `docs/modelo.md` §7.3.** La tarifa final es el menor entre
   `calcularPrecio(tarifa de la cotización, distanciaRealM, tiempoRealS,
   multiplicadorFijado)` y `precioFijadoCentavos`.
2. **Distancia real:** suma Haversine de los puntos `EN_CURSO` ordenados por secuencia,
   redondeada una sola vez. Los puntos de `ACERCAMIENTO` no se cobran. Con menos de dos
   puntos `EN_CURSO` se usa `distanciaEstimadaM` (Q9).
3. **Tiempo real:** `cerradoEn − iniciadoEn` del servidor, en segundos redondeados y
   nunca negativo.
4. **Persistencia:** `finalizar` guarda `distanciaRealM`, `tiempoRealS` y
   `tarifaFinalCentavos` en `viajes` (migración 017). Un viaje `FINALIZADO` siempre los
   tiene; la base lo refuerza con un `CHECK`.
5. **Cobro:** el monto del cobro simulado es la tarifa final. RF-13 no cambia: sigue
   siendo un único cobro por viaje, atómico e idempotente, dentro de la misma
   transacción que finaliza y libera al chofer.
6. **Viajes legacy** (`cotizacionId = null`, ruta `POST /viajes`): no hay tarifa que
   reconstruir, se mantiene `precioFijadoCentavos`, pero igual se persisten la
   distancia y el tiempo reales.
7. Si el viaje tiene `cotizacionId` pero faltan la cotización o la tarifa, la operación
   falla con `NO_ENCONTRADO`: no se inventa un importe.

## Consecuencias

- La tarifa publicada es inmutable (I12), por eso se recupera por `cotizacion.tarifaId`
  en lugar de guardar un snapshot de la tarifa en la cotización.
- Los reportes por zona proyectan `tarifaFinalCentavos`; el backfill de la migración
  iguala los viajes históricos a `precioFijadoCentavos` para no cambiar importes viejos.
- El filtro de 20 m del recorrido (ADR-0009) hace que la distancia real sea una
  aproximación por debajo; se acepta porque el tope superior es el precio fijado.
- Cualquier escritura cruda de un viaje `FINALIZADO` debe incluir las tres columnas o
  la base la rechaza.
- Los tests unitarios, HTTP y de PostgreSQL real cubren recorrido corto, tope, fallback
  sin puntos, viaje legacy e idempotencia del cobro.

## Condición de revisión

- Si la aproximación por 20 m no alcanza para la tarifa final: calcular la longitud con
  `ST_Length` sobre los puntos guardados o bajar el umbral.
- Si el producto decide cobrar los desvíos por encima del precio mostrado: pasar a la
  opción C y revisar RF-18/RF-19.
- Si se retira la ruta legacy `POST /viajes`: eliminar el caso sin cotización y su test.
