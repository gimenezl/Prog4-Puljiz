import { ESTADOS_OFERTA } from '../../../domain/entities/oferta.js';
import { ESTADOS_VIAJE } from '../../../domain/entities/viaje.js';
import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';
import { exigirUbicacionVigente } from '../../services/ubicacion-vigente.js';

/**
 * Caso de uso: aceptar un viaje por la ruta directa.
 *
 * Se conserva el flujo `POST /viajes/:id/aceptar`. Si el chofer tiene una
 * oferta para ese viaje, se exige que siga pendiente y vigente y se marca
 * ACEPTADA; si no tiene oferta, la aceptación directa sigue permitida. La
 * oferta se bloquea después del viaje y antes del chofer (ADR-0004).
 */
export function crearAceptarViaje({
  repositorioViajes,
  repositorioChoferes,
  repositorioUbicaciones,
  repositorioOfertas = null,
  unidadDeTrabajo,
  reloj,
  vigenciaUbicacionMs,
  motorOfertas = null,
}) {
  return async function aceptarViaje({ viajeId, choferId }) {
    const resultado = await unidadDeTrabajo.ejecutar(async (tx) => {
      const viaje = await repositorioViajes.buscarPorIdParaActualizar(viajeId, tx);

      if (!viaje) {
        throw new ErrorDeDominio('NO_ENCONTRADO', 'El viaje no existe.');
      }

      if (viaje.estado !== ESTADOS_VIAJE.SOLICITADO) {
        throw new ErrorDeDominio(
          'VIAJE_NO_DISPONIBLE',
          'El viaje ya no está disponible para ser aceptado.',
        );
      }

      const ahora = reloj.ahora();
      let oferta = null;

      if (repositorioOfertas) {
        oferta = await repositorioOfertas.buscarPorViajeYChoferParaActualizar(
          viajeId,
          choferId,
          tx,
        );

        if (oferta) {
          if (oferta.estado !== ESTADOS_OFERTA.PENDIENTE) {
            return { noPendiente: true };
          }

          if (oferta.estadoEfectivo(ahora) === ESTADOS_OFERTA.VENCIDA) {
            await repositorioOfertas.actualizar(oferta.vencer(ahora), tx);

            if (motorOfertas) {
              await motorOfertas.avanzarEnTransaccion(tx, viaje, ahora);
            }

            return { vencida: true };
          }
        }
      }

      const chofer = await repositorioChoferes.buscarPorUsuarioIdParaActualizar(choferId, tx);

      if (!chofer) {
        throw new ErrorDeDominio(
          'CHOFER_NO_ELEGIBLE',
          'El chofer no tiene un perfil operativo habilitado.',
        );
      }

      if (chofer.viajeActivoId !== null) {
        throw new ErrorDeDominio('CHOFER_OCUPADO', 'El chofer ya tiene un viaje activo.');
      }

      if (!chofer.habilitado || !chofer.disponible) {
        throw new ErrorDeDominio(
          'CHOFER_NO_ELEGIBLE',
          'El chofer no está habilitado y disponible para aceptar viajes.',
        );
      }

      await exigirUbicacionVigente({
        repositorioUbicaciones,
        choferId,
        ahora,
        vigenciaMs: vigenciaUbicacionMs,
        ejecutor: tx,
      });

      const asignado = viaje.asignar(choferId, ahora);
      const ocupado = chofer.ocupar(viajeId);

      await repositorioViajes.actualizar(asignado, tx);
      await repositorioChoferes.actualizar(ocupado, tx);

      if (oferta) {
        await repositorioOfertas.actualizar(oferta.aceptar(ahora), tx);
      }

      // La asignación cierra la búsqueda: cualquier otra oferta pendiente del
      // viaje queda anulada (o vencida si su plazo ya había terminado).
      const pendientes = await repositorioOfertas.listarPendientesPorViaje(viajeId, tx);

      for (const pendiente of pendientes) {
        const actualizada =
          pendiente.estadoEfectivo(ahora) === ESTADOS_OFERTA.VENCIDA
            ? pendiente.vencer(ahora)
            : pendiente.anular(ahora);

        await repositorioOfertas.actualizar(actualizada, tx);
      }

      return { viaje: asignado };
    });

    if (resultado.vencida) {
      throw new ErrorDeDominio('OFERTA_VENCIDA', 'La oferta ya venció.');
    }

    if (resultado.noPendiente) {
      throw new ErrorDeDominio('OFERTA_NO_PENDIENTE', 'La oferta ya no está pendiente.');
    }

    return resultado.viaje;
  };
}
