import { PuntoRecorrido } from '../../../domain/entities/punto-recorrido.js';
import { UbicacionChofer } from '../../../domain/entities/ubicacion-chofer.js';
import { debeRegistrarPunto, faseDelRecorrido } from '../../../domain/services/recorrido.js';
import { ROLES } from '../../../domain/entities/usuario.js';
import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';

/**
 * Caso de uso: el chofer informa su posición actual (RF-03).
 *
 * Solo un chofer habilitado envía ubicación: disponible, para recibir viajes,
 * u ocupado, para el seguimiento del viaje en curso. La hora de la ubicación
 * es siempre la del servidor (puerto Reloj), nunca la del cliente.
 */
export function crearActualizarUbicacionChofer({
  repositorioChoferes,
  repositorioUbicaciones,
  reloj,
  repositorioViajes = null,
  repositorioRecorridos = null,
  distanciaMinimaM = 20,
  publicadorDeEventos = null,
}) {
  /**
   * Con un viaje en seguimiento (asignado, en camino o en curso):
   * - RF-11: los participantes reciben la posición en tiempo real, siempre;
   * - RF-20: se agrega al recorrido, salvo que esté a menos de
   *   `distanciaMinimaM` del punto anterior.
   */
  async function registrarEnViajeActivo(chofer, ubicacion) {
    if (!repositorioViajes || !chofer.viajeActivoId) return;

    const viaje = await repositorioViajes.buscarPorId(chofer.viajeActivoId);
    const fase = viaje ? faseDelRecorrido(viaje.estado) : null;
    if (!fase) return;

    publicadorDeEventos?.ubicacionDelChofer(viaje, ubicacion);

    if (!repositorioRecorridos) return;

    const anterior = await repositorioRecorridos.ultimoPunto(viaje.id);
    if (!debeRegistrarPunto({ anterior, fase, punto: ubicacion.punto, distanciaMinimaM })) return;

    await repositorioRecorridos.agregar(
      new PuntoRecorrido({
        viajeId: viaje.id,
        secuencia: (anterior?.secuencia ?? 0) + 1,
        fase,
        punto: ubicacion.punto,
        registradaEn: ubicacion.actualizadaEn,
      }),
    );
  }

  return async function actualizarUbicacionChofer({ choferId, solicitante, punto }) {
    if (solicitante?.rol !== ROLES.CHOFER || solicitante.usuarioId !== choferId) {
      throw new ErrorDeDominio(
        'NO_AUTORIZADO',
        'Solo el propio chofer puede informar su ubicación.',
      );
    }

    // Primero se validan los datos recibidos (coordenadas en rango) y después
    // el estado del chofer: una entrada inválida es 400 en cualquier estado.
    const ubicacion = new UbicacionChofer({ choferId, punto, actualizadaEn: reloj.ahora() });
    const chofer = await repositorioChoferes.buscarPorUsuarioId(choferId);

    if (!chofer) {
      throw new ErrorDeDominio('NO_ENCONTRADO', 'El perfil de chofer no existe.');
    }

    if (!chofer.habilitado) {
      throw new ErrorDeDominio(
        'CHOFER_NO_ELEGIBLE',
        'Un chofer inhabilitado no puede informar su ubicación.',
      );
    }

    await repositorioUbicaciones.guardar(ubicacion);
    await registrarEnViajeActivo(chofer, ubicacion);

    return ubicacion;
  };
}
