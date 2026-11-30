import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';

/**
 * Caso de uso: viajes finalizados de una zona para el servicio de reportes
 * Python (docs/python.md §3.1, ADR-0007).
 *
 * Devuelve una proyección con lista blanca de campos: sin pasajero, chofer,
 * nombres, emails ni coordenadas. Solo lo que Python necesita para calcular
 * los indicadores.
 *
 * `tarifaFinalCentavos` es la tarifa calculada y persistida al finalizar
 * (RF-12); en viajes legacy sin ese atributo se usa el precio fijado.
 */
export function crearListarViajesFinalizadosPorZona({
  repositorioZonas,
  repositorioViajes,
  rangoMaximoMs,
}) {
  return async function listarViajesFinalizadosPorZona({ zonaId, desde, hasta }) {
    if (desde.getTime() >= hasta.getTime()) {
      throw new ErrorDeDominio('DATOS_INVALIDOS', '`desde` tiene que ser anterior a `hasta`.');
    }

    if (hasta.getTime() - desde.getTime() > rangoMaximoMs) {
      throw new ErrorDeDominio(
        'DATOS_INVALIDOS',
        `El rango no puede superar ${Math.round(rangoMaximoMs / 86_400_000)} días.`,
      );
    }

    const zona = await repositorioZonas.buscarPorId(zonaId);

    if (!zona) {
      throw new ErrorDeDominio('NO_ENCONTRADO', 'La zona no existe.');
    }

    const viajes = await repositorioViajes.listarFinalizadosPorZona(zonaId, { desde, hasta });

    return {
      zonaId,
      desde,
      hasta,
      viajes: viajes.map(aProyeccionDeReporte),
    };
  };
}

function aProyeccionDeReporte(viaje) {
  return {
    id: viaje.id,
    finalizadoEn: viaje.cerradoEn,
    duracionS: Math.round((viaje.cerradoEn.getTime() - viaje.iniciadoEn.getTime()) / 1000),
    tarifaFinalCentavos: viaje.tarifaFinalCentavos ?? viaje.precioFijadoCentavos,
    multiplicador: viaje.multiplicadorFijado,
  };
}
