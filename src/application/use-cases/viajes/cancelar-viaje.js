import { ESTADOS_OFERTA } from '../../../domain/entities/oferta.js';
import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';

/**
 * Caso de uso: cancelar un viaje propio.
 *
 * El actor puede ser el pasajero dueño o el chofer asignado. El estado final y
 * los estados de origen válidos los decide el dominio según el vínculo con el
 * viaje, no el rol del token. Si el viaje tenía ofertas pendientes, se anulan
 * en la misma transacción antes de liberar al chofer (orden viaje → ofertas →
 * chofer).
 */
export function crearCancelarViaje({
  repositorioViajes,
  repositorioChoferes,
  repositorioOfertas = null,
  unidadDeTrabajo,
  reloj,
}) {
  return async function cancelarViaje({ viajeId, actor, motivo }) {
    return unidadDeTrabajo.ejecutar(async (tx) => {
      const viaje = await repositorioViajes.buscarPorIdParaActualizar(viajeId, tx);

      if (!viaje) {
        throw new ErrorDeDominio('NO_ENCONTRADO', 'El viaje no existe.');
      }

      const ahora = reloj.ahora();
      let cancelado;

      if (viaje.pasajeroId === actor.usuarioId) {
        cancelado = viaje.cancelarPorPasajero(ahora, motivo);
      } else if (viaje.choferId !== null && viaje.choferId === actor.usuarioId) {
        cancelado = viaje.cancelarPorChofer(ahora, motivo);
      } else {
        throw new ErrorDeDominio('NO_AUTORIZADO', 'No tenés permiso para cancelar este viaje.');
      }

      await repositorioViajes.actualizar(cancelado, tx);

      if (repositorioOfertas) {
        const pendientes = await repositorioOfertas.listarPendientesPorViaje(viaje.id, tx);

        for (const oferta of pendientes) {
          const actualizada =
            oferta.estadoEfectivo(ahora) === ESTADOS_OFERTA.VENCIDA
              ? oferta.vencer(ahora)
              : oferta.anular(ahora);

          await repositorioOfertas.actualizar(actualizada, tx);
        }
      }

      if (viaje.choferId !== null) {
        const chofer = await repositorioChoferes.buscarPorUsuarioIdParaActualizar(
          viaje.choferId,
          tx,
        );

        if (chofer) {
          await repositorioChoferes.actualizar(chofer.liberar(viaje.id), tx);
        }
      }

      return cancelado;
    });
  };
}
