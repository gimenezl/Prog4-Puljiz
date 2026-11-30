import { ESTADOS_DEMANDA_ACTIVA } from '../../../domain/entities/viaje.js';
import { ROLES } from '../../../domain/entities/usuario.js';

/**
 * Caso de uso: el estado actual de un usuario para el canal de tiempo real
 * (RF-11). Se manda al conectar y al reconectar, así un cliente que se perdió
 * eventos igual queda con el estado correcto.
 *
 * - Viajes activos donde participa (como pasajero o como chofer).
 * - Para cada viaje con chofer, su ubicación vigente si la hay.
 * - Si es chofer, sus ofertas pendientes.
 *
 * Usa los mismos casos de uso que la API HTTP, así que valen las mismas reglas
 * de autorización.
 */
export function crearObtenerEstadoActual({
  repositorioViajes,
  obtenerUbicacionDelViaje,
  listarOfertas,
}) {
  return async function obtenerEstadoActual({ solicitante }) {
    const activos = await repositorioViajes.listarPorParticipante(solicitante.usuarioId, {
      estados: [...ESTADOS_DEMANDA_ACTIVA],
      antesDe: null,
      limite: 10,
    });

    const viajes = await Promise.all(
      activos.map(async (viaje) => {
        let ubicacionChofer = null;

        if (viaje.choferId) {
          try {
            const ubicacion = await obtenerUbicacionDelViaje({ viajeId: viaje.id, solicitante });
            ubicacionChofer = {
              punto: ubicacion.punto.aJSON(),
              actualizadaEn: ubicacion.actualizadaEn.toISOString(),
            };
          } catch {
            // Todavía sin ubicación informada: el snapshot sigue igual.
          }
        }

        return { viaje: viaje.aVistaPublica(), ubicacionChofer };
      }),
    );

    const ofertas =
      solicitante.rol === ROLES.CHOFER
        ? await listarOfertas({ choferId: solicitante.usuarioId })
        : [];

    return { viajes, ofertas };
  };
}
