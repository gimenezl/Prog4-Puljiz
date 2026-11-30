/**
 * Puerto de salida: datos históricos para simular una regla de multiplicador.
 *
 * Contrato:
 *   recorrerFinalizados({ desde, hasta, tamanoPagina }): AsyncIterable<RegistroDeSimulacion[]>
 *
 * Entrega los registros por páginas de hasta `tamanoPagina`. No se devuelve
 * todo junto a propósito: con 200 000 viajes, una sola consulta crea cientos
 * de miles de objetos a la vez y las pausas del recolector de basura bloquean
 * el hilo principal (ADR-0008, medición bajo carga).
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
