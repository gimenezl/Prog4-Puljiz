/**
 * Puerto de salida: servicio de reportes por zona (Python, ADR-0007).
 *
 * Contrato:
 *   obtenerReporteDeZona(zonaId): Promise<ReporteDeZona | null>
 *
 * Devuelve el último reporte guardado o `null` si nunca se calculó. Si el
 * servicio no responde a tiempo, está caído o responde algo que no respeta el
 * contrato, lanza `ErrorDeDominio('SERVICIO_NO_DISPONIBLE')`. Nunca deja que
 * una falla de Python se propague como error interno: el resto de la API
 * sigue funcionando.
 *
 * ReporteDeZona: { zonaId, desde, hasta, viajesFinalizados, sumaTarifasCentavos,
 *   duracionPromedioS, multiplicadorPromedio, porcentajeConMultiplicador,
 *   calculadoEn } (docs/python.md §3.2).
 *
 * Adaptadores:
 * - real:  src/infrastructure/adapters/out/reportes/http-servicio-de-reportes.js
 * - falso: src/infrastructure/adapters/out/reportes/in-memory-servicio-de-reportes.js
 */
export {};
