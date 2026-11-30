import { ESTADOS_VIAJE } from '../../../../domain/entities/viaje.js';

/**
 * Adaptador falso del puerto FuenteDeSimulacion: hace en JavaScript el JOIN
 * que en PostgreSQL resuelve la consulta (viaje → cotización → tarifa).
 */
export class InMemoryFuenteDeSimulacion {
  #repositorioViajes;
  #repositorioCotizaciones;
  #repositorioTarifas;

  constructor({ repositorioViajes, repositorioCotizaciones, repositorioTarifas }) {
    this.#repositorioViajes = repositorioViajes;
    this.#repositorioCotizaciones = repositorioCotizaciones;
    this.#repositorioTarifas = repositorioTarifas;
  }

  async *recorrerFinalizados({ desde, hasta, tamanoPagina = 5000 }) {
    let pagina = [];

    for (const viaje of this.#repositorioViajes.instantaneaMemoria().values()) {
      if (
        viaje.estado !== ESTADOS_VIAJE.FINALIZADO ||
        viaje.cotizacionId === null ||
        viaje.cerradoEn < desde ||
        viaje.cerradoEn >= hasta
      ) {
        continue;
      }

      const cotizacion = await this.#repositorioCotizaciones.buscarPorId(viaje.cotizacionId);
      const tarifa =
        cotizacion && (await this.#repositorioTarifas.buscarPorId(cotizacion.tarifaId));
      if (!tarifa) continue;

      pagina.push({
        zonaId: cotizacion.zonaId,
        solicitudes: cotizacion.solicitudesUsadas,
        choferesDisponibles: cotizacion.choferesDisponiblesUsados,
        distanciaM: cotizacion.distanciaEstimadaM,
        tiempoS: cotizacion.tiempoEstimadoS,
        tarifa: {
          id: tarifa.id,
          baseCentavos: tarifa.baseCentavos,
          porKmCentavos: tarifa.porKmCentavos,
          porMinutoCentavos: tarifa.porMinutoCentavos,
          precioMaximoCentavos: tarifa.precioMaximoCentavos,
        },
        precioActualCentavos: viaje.precioFijadoCentavos,
        multiplicadorActual: viaje.multiplicadorFijado,
      });

      if (pagina.length === tamanoPagina) {
        yield pagina;
        pagina = [];
      }
    }

    if (pagina.length > 0) yield pagina;
  }
}
