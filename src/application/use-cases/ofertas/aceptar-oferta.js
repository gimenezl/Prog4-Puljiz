import { ESTADOS_OFERTA } from '../../../domain/entities/oferta.js';
import { ESTADOS_VIAJE } from '../../../domain/entities/viaje.js';
import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';
import { exigirUbicacionVigente } from '../../services/ubicacion-vigente.js';

/**
 * Caso de uso: aceptar una oferta (RF-07).
 *
 * Orden de bloqueo: viaje → oferta → chofer (ADR-0004). La oferta se revalida
 * dentro de la transacción porque pudo vencer o ser respondida mientras el
 * chofer abría la notificación. Si venció, se persiste el vencimiento y se
 * avanza al siguiente candidato antes de devolver `OFERTA_VENCIDA`.
 */
export function crearAceptarOferta({
  repositorioViajes,
  repositorioOfertas,
  repositorioChoferes,
  repositorioUbicaciones,
  unidadDeTrabajo,
  reloj,
  motorOfertas,
  vigenciaUbicacionMs,
}) {
  return async function aceptarOferta({ ofertaId, choferId }) {
    const resultado = await unidadDeTrabajo.ejecutar(async (tx) => {
      const referencia = await repositorioOfertas.buscarPorId(ofertaId, tx);

      if (!referencia) {
        throw new ErrorDeDominio('NO_ENCONTRADO', 'La oferta no existe.');
      }

      if (referencia.choferId !== choferId) {
        throw new ErrorDeDominio('NO_AUTORIZADO', 'No tenés permiso para responder esta oferta.');
      }

      const viaje = await repositorioViajes.buscarPorIdParaActualizar(referencia.viajeId, tx);

      if (!viaje) {
        throw new ErrorDeDominio('NO_ENCONTRADO', 'El viaje no existe.');
      }

      const oferta = await repositorioOfertas.buscarPorIdParaActualizar(ofertaId, tx);

      if (!oferta) {
        throw new ErrorDeDominio('NO_ENCONTRADO', 'La oferta no existe.');
      }

      if (oferta.choferId !== choferId) {
        throw new ErrorDeDominio('NO_AUTORIZADO', 'No tenés permiso para responder esta oferta.');
      }

      if (oferta.estado !== ESTADOS_OFERTA.PENDIENTE) {
        throw new ErrorDeDominio('OFERTA_NO_PENDIENTE', 'La oferta ya no está pendiente.');
      }

      const ahora = reloj.ahora();

      if (oferta.estadoEfectivo(ahora) === ESTADOS_OFERTA.VENCIDA) {
        await repositorioOfertas.actualizar(oferta.vencer(ahora), tx);

        if (viaje.estado === ESTADOS_VIAJE.SOLICITADO) {
          await motorOfertas.avanzarEnTransaccion(tx, viaje, ahora);
        }

        return { vencida: true };
      }

      if (viaje.estado !== ESTADOS_VIAJE.SOLICITADO) {
        throw new ErrorDeDominio(
          'VIAJE_NO_DISPONIBLE',
          'El viaje ya no está disponible para ser aceptado.',
        );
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
      const ocupado = chofer.ocupar(viaje.id);
      const aceptada = oferta.aceptar(ahora);

      await repositorioViajes.actualizar(asignado, tx);
      await repositorioChoferes.actualizar(ocupado, tx);
      await repositorioOfertas.actualizar(aceptada, tx);
      await motorOfertas.anularPendientes(tx, viaje.id, ahora);

      return { oferta: aceptada, viaje: asignado };
    });

    if (resultado.vencida) {
      throw new ErrorDeDominio('OFERTA_VENCIDA', 'La oferta ya venció.');
    }

    return resultado;
  };
}
