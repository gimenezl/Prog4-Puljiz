import { ESTADOS_OFERTA } from '../../../domain/entities/oferta.js';
import { ESTADOS_VIAJE } from '../../../domain/entities/viaje.js';
import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';

/**
 * Caso de uso: rechazar una oferta (RF-07).
 *
 * La búsqueda sigue inmediatamente con el próximo candidato dentro de la misma
 * transacción. Si no quedan candidatos, el viaje se cierra en
 * `SIN_CHOFERES_DISPONIBLES` (RF-22). Orden de bloqueo: viaje → oferta.
 */
export function crearRechazarOferta({
  repositorioViajes,
  repositorioOfertas,
  unidadDeTrabajo,
  reloj,
  motorOfertas,
}) {
  return async function rechazarOferta({ ofertaId, choferId }) {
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
        throw new ErrorDeDominio('OFERTA_NO_PENDIENTE', 'La oferta ya no está pendiente.');
      }

      const rechazada = oferta.rechazar(ahora);
      await repositorioOfertas.actualizar(rechazada, tx);
      const avance = await motorOfertas.avanzarEnTransaccion(tx, viaje, ahora);

      return { oferta: rechazada, viaje: avance.viaje };
    });

    if (resultado.vencida) {
      throw new ErrorDeDominio('OFERTA_VENCIDA', 'La oferta ya venció.');
    }

    return resultado;
  };
}
