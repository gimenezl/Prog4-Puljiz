import { ESTADOS_VIAJE } from '../../../domain/entities/viaje.js';
import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';

const ESTADOS_CON_SEGUIMIENTO = new Set([
  ESTADOS_VIAJE.ASIGNADO,
  ESTADOS_VIAJE.CHOFER_EN_CAMINO,
  ESTADOS_VIAJE.EN_CURSO,
]);

/**
 * Busca el viaje y exige que el solicitante sea participante (RF-21, I10): el
 * pasajero que lo pidió o el chofer asignado. A diferencia de `obtenerViaje`,
 * soporte y administración NO pasan: las ubicaciones son de los participantes.
 */
async function viajeDeParticipante(repositorioViajes, viajeId, solicitante) {
  const viaje = await repositorioViajes.buscarPorId(viajeId);

  if (!viaje) {
    throw new ErrorDeDominio('NO_ENCONTRADO', 'El viaje no existe.');
  }

  if (!viaje.esParticipante(solicitante?.usuarioId)) {
    throw new ErrorDeDominio(
      'NO_AUTORIZADO',
      'Solo el pasajero y el chofer del viaje ven sus ubicaciones.',
    );
  }

  return viaje;
}

/**
 * Caso de uso: dónde está ahora el chofer del viaje (RF-21). Solo mientras el
 * viaje está activo; después la ubicación vigente del chofer ya no es de este
 * viaje y mostrarla expondría dónde anda.
 */
export function crearObtenerUbicacionDelViaje({ repositorioViajes, repositorioUbicaciones }) {
  return async function obtenerUbicacionDelViaje({ viajeId, solicitante }) {
    const viaje = await viajeDeParticipante(repositorioViajes, viajeId, solicitante);

    if (!ESTADOS_CON_SEGUIMIENTO.has(viaje.estado)) {
      throw new ErrorDeDominio(
        'NO_AUTORIZADO',
        'La ubicación solo se ve mientras el viaje está activo.',
      );
    }

    const ubicacion = await repositorioUbicaciones.buscarPorChoferId(viaje.choferId);

    if (!ubicacion) {
      throw new ErrorDeDominio(
        'UBICACION_NO_DISPONIBLE',
        'El chofer todavía no informó su ubicación.',
      );
    }

    return ubicacion;
  };
}

/**
 * Caso de uso: recorrido histórico del viaje (RF-20 + RF-21). Los
 * participantes lo ven también después de terminado, hasta que la retención lo
 * borra.
 */
export function crearObtenerRecorridoDelViaje({ repositorioViajes, repositorioRecorridos }) {
  return async function obtenerRecorridoDelViaje({ viajeId, solicitante }) {
    const viaje = await viajeDeParticipante(repositorioViajes, viajeId, solicitante);
    return repositorioRecorridos.listarPorViaje(viaje.id);
  };
}
