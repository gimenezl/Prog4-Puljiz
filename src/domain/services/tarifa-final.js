import { ErrorDeDominio } from '../errors/error-de-dominio.js';
import { calcularPrecio } from './precio.js';

/**
 * Tarifa final de un viaje (RF-12, docs/modelo.md §7.3, opción A de Q18).
 *
 * Reutiliza la misma función de la estimación (`calcularPrecio`) con la tarifa
 * que se usó al cotizar y el multiplicador fijado al confirmar. El resultado
 * nunca supera el precio que el pasajero vio (RF-18/RF-19): si el recorrido
 * real es más caro, se cobra el precio fijado; si es más barato, se cobra menos.
 *
 * La demanda posterior no participa: esta función no consulta el medidor, la
 * regla ni la tarifa vigentes.
 */
export function calcularTarifaFinal({
  tarifa,
  distanciaRealM,
  tiempoRealS,
  multiplicadorFijado,
  precioFijadoCentavos,
}) {
  if (!Number.isInteger(precioFijadoCentavos) || precioFijadoCentavos < 0) {
    throw new ErrorDeDominio('DATOS_INVALIDOS', 'El precio fijado no es válido.');
  }

  const calculado = calcularPrecio({
    tarifa,
    distanciaM: distanciaRealM,
    tiempoS: tiempoRealS,
    multiplicador: multiplicadorFijado,
  });

  return Math.min(calculado, precioFijadoCentavos);
}
