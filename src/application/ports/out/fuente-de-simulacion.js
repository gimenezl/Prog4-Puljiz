/**
 * Puerto de salida: datos históricos para simular una regla de multiplicador.
 *
 * Contrato:
 *   listarFinalizados({ desde, hasta }): Promise<RegistroDeSimulacion[]>
 *
 * Un registro por viaje FINALIZADO con cotización cuyo `cerradoEn` esté en
 * `[desde, hasta)`. Trae las entradas guardadas en la cotización (demanda,
 * distancia, tiempo y tarifa usada) para recalcular exactamente lo que habría
 * cobrado otra regla:
 *
 *   { zonaId, solicitudes, choferesDisponibles, distanciaM, tiempoS,
 *     tarifa: { id, baseCentavos, porKmCentavos, porMinutoCentavos,
 *               precioMaximoCentavos },
 *     precioActualCentavos, multiplicadorActual }
 *
 * Adaptadores:
 * - real:  src/infrastructure/adapters/out/simulacion/postgres-fuente-de-simulacion.js
 * - falso: src/infrastructure/adapters/out/simulacion/in-memory-fuente-de-simulacion.js
 */
export {};
