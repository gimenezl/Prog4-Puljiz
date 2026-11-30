import { ESTADOS_OFERTA } from '../../../domain/entities/oferta.js';
import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';
import { vistaOferta } from '../../services/vista-oferta.js';

/**
 * Caso de uso: listar las ofertas de un chofer.
 *
 * Por defecto solo devuelve las PENDIENTE. Una oferta pendiente cuyo plazo ya
 * venció se informa como VENCIDA aunque el barrido todavía no la haya
 * persistido (RF-07, I6).
 */
export function crearListarOfertas({ repositorioOfertas, repositorioViajes, reloj }) {
  return async function listarOfertas({ choferId, estado = ESTADOS_OFERTA.PENDIENTE }) {
    if (!Object.values(ESTADOS_OFERTA).includes(estado)) {
      throw new ErrorDeDominio('DATOS_INVALIDOS', 'El estado de la oferta no es válido.');
    }

    const ahora = reloj.ahora();
    const ofertas = await repositorioOfertas.listarPorChofer(choferId, estado);
    const viajes = await Promise.all(
      ofertas.map((oferta) => repositorioViajes.buscarPorId(oferta.viajeId)),
    );

    return ofertas.map((oferta, indice) => vistaOferta(oferta, viajes[indice], ahora));
  };
}
