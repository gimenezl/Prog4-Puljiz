import { ErrorDeDominio } from '../errors/error-de-dominio.js';

export const ESTADOS_OFERTA = Object.freeze({
  PENDIENTE: 'PENDIENTE',
  ACEPTADA: 'ACEPTADA',
  RECHAZADA: 'RECHAZADA',
  VENCIDA: 'VENCIDA',
  ANULADA: 'ANULADA',
});

const ESTADOS_VALIDOS = new Set(Object.values(ESTADOS_OFERTA));

function validarIdentificador(valor, mensaje) {
  if (typeof valor !== 'string' || valor.trim().length === 0) {
    throw new ErrorDeDominio('DATOS_INVALIDOS', mensaje);
  }

  return valor;
}

function validarOrden(valor) {
  if (!Number.isInteger(valor) || valor < 1) {
    throw new ErrorDeDominio('DATOS_INVALIDOS', 'El orden de la oferta no es válido.');
  }

  return valor;
}

function validarFecha(valor, mensaje) {
  if (!(valor instanceof Date) || Number.isNaN(valor.getTime())) {
    throw new ErrorDeDominio('DATOS_INVALIDOS', mensaje);
  }

  return new Date(valor);
}

function validarFechaOpcional(valor, mensaje) {
  if (valor === null || valor === undefined) return null;
  return validarFecha(valor, mensaje);
}

/**
 * Oferta de un viaje a un chofer (RF-07).
 *
 * La oferta es inmutable: cada respuesta devuelve una copia. El vencimiento se
 * decide con `estadoEfectivo(ahora)`, de modo que una oferta vence aunque el
 * proceso de barrido todavía no haya persistido el cambio.
 */
export class Oferta {
  #id;
  #viajeId;
  #choferId;
  #orden;
  #estado;
  #creadaEn;
  #venceEn;
  #respondidaEn;

  constructor({
    id,
    viajeId,
    choferId,
    orden,
    estado = ESTADOS_OFERTA.PENDIENTE,
    creadaEn,
    venceEn,
    respondidaEn = null,
  }) {
    this.#id = validarIdentificador(id, 'El identificador de la oferta no es válido.');
    this.#viajeId = validarIdentificador(
      viajeId,
      'El identificador del viaje de la oferta no es válido.',
    );
    this.#choferId = validarIdentificador(
      choferId,
      'El identificador del chofer de la oferta no es válido.',
    );
    this.#orden = validarOrden(orden);

    if (!ESTADOS_VALIDOS.has(estado)) {
      throw new ErrorDeDominio('DATOS_INVALIDOS', 'El estado de la oferta no es válido.');
    }

    this.#estado = estado;
    this.#creadaEn = validarFecha(creadaEn, 'La fecha de creación de la oferta no es válida.');
    this.#venceEn = validarFecha(venceEn, 'La fecha de vencimiento de la oferta no es válida.');

    if (this.#venceEn.getTime() <= this.#creadaEn.getTime()) {
      throw new ErrorDeDominio('DATOS_INVALIDOS', 'La oferta debe vencer después de su creación.');
    }

    this.#respondidaEn = validarFechaOpcional(
      respondidaEn,
      'La fecha de respuesta de la oferta no es válida.',
    );

    if (this.#estado === ESTADOS_OFERTA.PENDIENTE && this.#respondidaEn !== null) {
      throw new ErrorDeDominio(
        'DATOS_INVALIDOS',
        'Una oferta pendiente no puede tener fecha de respuesta.',
      );
    }

    if (this.#estado !== ESTADOS_OFERTA.PENDIENTE && this.#respondidaEn === null) {
      throw new ErrorDeDominio(
        'DATOS_INVALIDOS',
        'Una oferta respondida debe tener fecha de respuesta.',
      );
    }
  }

  get id() {
    return this.#id;
  }

  get viajeId() {
    return this.#viajeId;
  }

  get choferId() {
    return this.#choferId;
  }

  get orden() {
    return this.#orden;
  }

  get estado() {
    return this.#estado;
  }

  get creadaEn() {
    return new Date(this.#creadaEn);
  }

  get venceEn() {
    return new Date(this.#venceEn);
  }

  get respondidaEn() {
    return this.#respondidaEn ? new Date(this.#respondidaEn) : null;
  }

  /**
   * Estado a informar en el instante `ahora`. Una oferta PENDIENTE cuyo
   * `venceEn` ya pasó se informa como VENCIDA aunque el barrido no la haya
   * persistido todavía (RF-07, I6).
   */
  estadoEfectivo(ahora) {
    const momento = validarFecha(ahora, 'La fecha de consulta de la oferta no es válida.');

    if (this.#estado === ESTADOS_OFERTA.PENDIENTE && momento.getTime() >= this.#venceEn.getTime()) {
      return ESTADOS_OFERTA.VENCIDA;
    }

    return this.#estado;
  }

  /** Acepta la oferta. Solo una oferta pendiente y vigente puede aceptarse. */
  aceptar(ahora) {
    return this.#responder(ahora, ESTADOS_OFERTA.ACEPTADA);
  }

  /** Rechaza la oferta. Solo una oferta pendiente y vigente puede rechazarse. */
  rechazar(ahora) {
    return this.#responder(ahora, ESTADOS_OFERTA.RECHAZADA);
  }

  /** Marca vencida una oferta pendiente cuyo plazo ya terminó. */
  vencer(ahora) {
    const momento = validarFecha(ahora, 'La fecha de vencimiento de la oferta no es válida.');

    if (this.#estado !== ESTADOS_OFERTA.PENDIENTE) {
      throw new ErrorDeDominio('OFERTA_NO_PENDIENTE', 'La oferta ya no está pendiente.');
    }

    if (momento.getTime() < this.#venceEn.getTime()) {
      throw new ErrorDeDominio('OFERTA_NO_PENDIENTE', 'La oferta todavía no venció.');
    }

    return this.#copia({
      estado: ESTADOS_OFERTA.VENCIDA,
      respondidaEn: momento,
    });
  }

  /** Anula una oferta pendiente porque el viaje ya no la necesita. */
  anular(ahora) {
    const momento = validarFecha(ahora, 'La fecha de anulación de la oferta no es válida.');

    if (this.#estado !== ESTADOS_OFERTA.PENDIENTE) {
      throw new ErrorDeDominio('OFERTA_NO_PENDIENTE', 'La oferta ya no está pendiente.');
    }

    return this.#copia({
      estado: ESTADOS_OFERTA.ANULADA,
      respondidaEn: momento,
    });
  }

  aVistaPublica(ahora = null) {
    return {
      id: this.#id,
      viajeId: this.#viajeId,
      choferId: this.#choferId,
      orden: this.#orden,
      estado: ahora === null ? this.#estado : this.estadoEfectivo(ahora),
      creadaEn: this.#creadaEn.toISOString(),
      venceEn: this.#venceEn.toISOString(),
      respondidaEn: this.#respondidaEn ? this.#respondidaEn.toISOString() : null,
    };
  }

  toJSON() {
    return this.aVistaPublica();
  }

  #responder(ahora, estado) {
    const momento = validarFecha(ahora, 'La fecha de respuesta de la oferta no es válida.');

    if (this.#estado !== ESTADOS_OFERTA.PENDIENTE) {
      throw new ErrorDeDominio('OFERTA_NO_PENDIENTE', 'La oferta ya no está pendiente.');
    }

    if (momento.getTime() >= this.#venceEn.getTime()) {
      throw new ErrorDeDominio('OFERTA_VENCIDA', 'La oferta ya venció.');
    }

    return this.#copia({
      estado,
      respondidaEn: momento,
    });
  }

  #copia(sobrescrituras) {
    return new Oferta({
      id: this.#id,
      viajeId: this.#viajeId,
      choferId: this.#choferId,
      orden: this.#orden,
      estado: this.#estado,
      creadaEn: this.#creadaEn,
      venceEn: this.#venceEn,
      respondidaEn: this.#respondidaEn,
      ...sobrescrituras,
    });
  }
}
