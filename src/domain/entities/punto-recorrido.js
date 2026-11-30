import { ErrorDeDominio } from '../errors/error-de-dominio.js';
import { PuntoGeografico } from '../value-objects/punto-geografico.js';

export const FASES_RECORRIDO = Object.freeze({
  ACERCAMIENTO: 'ACERCAMIENTO', // el chofer va a buscar al pasajero
  EN_CURSO: 'EN_CURSO', // el pasajero va arriba
});

/**
 * Un punto del recorrido histórico de un viaje (RF-20, docs/modelo.md §4.4).
 * Inmutable: el recorrido solo crece. `secuencia` ordena los puntos dentro del
 * viaje y `registradaEn` es la hora del servidor.
 */
export class PuntoRecorrido {
  #viajeId;
  #secuencia;
  #fase;
  #punto;
  #registradaEn;

  constructor({ viajeId, secuencia, fase, punto, registradaEn }) {
    if (typeof viajeId !== 'string' || viajeId.length === 0) {
      throw new ErrorDeDominio('DATOS_INVALIDOS', 'El viaje del punto no es válido.');
    }

    if (!Number.isInteger(secuencia) || secuencia < 1) {
      throw new ErrorDeDominio('DATOS_INVALIDOS', 'La secuencia del punto no es válida.');
    }

    if (!Object.hasOwn(FASES_RECORRIDO, fase)) {
      throw new ErrorDeDominio('DATOS_INVALIDOS', 'La fase del punto no es válida.');
    }

    if (!(registradaEn instanceof Date) || Number.isNaN(registradaEn.getTime())) {
      throw new ErrorDeDominio('DATOS_INVALIDOS', 'La fecha del punto no es válida.');
    }

    this.#viajeId = viajeId;
    this.#secuencia = secuencia;
    this.#fase = fase;
    this.#punto = punto instanceof PuntoGeografico ? punto : new PuntoGeografico(punto ?? {});
    this.#registradaEn = new Date(registradaEn);
  }

  get viajeId() {
    return this.#viajeId;
  }

  get secuencia() {
    return this.#secuencia;
  }

  get fase() {
    return this.#fase;
  }

  get punto() {
    return this.#punto;
  }

  get registradaEn() {
    return new Date(this.#registradaEn);
  }

  aVistaPublica() {
    return {
      secuencia: this.#secuencia,
      fase: this.#fase,
      punto: this.#punto.aJSON(),
      registradaEn: this.#registradaEn.toISOString(),
    };
  }

  toJSON() {
    return this.aVistaPublica();
  }
}
