import { ESTADOS_OFERTA } from '../../../../domain/entities/oferta.js';

/**
 * Adaptador falso del puerto RepositorioOfertas. Las entidades son inmutables,
 * por lo que la instantánea de la unidad de trabajo copia el mapa sin clonar.
 */
export class InMemoryOfertaRepository {
  #porId = new Map();

  async crear(oferta, _ejecutor) {
    if (this.#porId.has(oferta.id)) {
      throw new Error('Ya existe una oferta con el mismo identificador.');
    }

    for (const existente of this.#porId.values()) {
      if (existente.viajeId === oferta.viajeId && existente.choferId === oferta.choferId) {
        throw new Error('El chofer ya recibió una oferta para este viaje.');
      }

      if (existente.viajeId === oferta.viajeId && existente.orden === oferta.orden) {
        throw new Error('Ya existe una oferta con el mismo orden para este viaje.');
      }

      if (
        existente.viajeId === oferta.viajeId &&
        existente.estado === ESTADOS_OFERTA.PENDIENTE &&
        oferta.estado === ESTADOS_OFERTA.PENDIENTE
      ) {
        throw new Error('El viaje ya tiene una oferta pendiente.');
      }
    }

    this.#porId.set(oferta.id, oferta);
  }

  async buscarPorId(id, _ejecutor) {
    return this.#porId.get(id) ?? null;
  }

  async buscarPorIdParaActualizar(id, _ejecutor) {
    return this.#porId.get(id) ?? null;
  }

  async buscarPorViajeYChoferParaActualizar(viajeId, choferId, _ejecutor) {
    return (
      [...this.#porId.values()].find(
        (oferta) => oferta.viajeId === viajeId && oferta.choferId === choferId,
      ) ?? null
    );
  }

  async buscarPendientePorViaje(viajeId, _ejecutor) {
    return (
      [...this.#porId.values()].find(
        (oferta) => oferta.viajeId === viajeId && oferta.estado === ESTADOS_OFERTA.PENDIENTE,
      ) ?? null
    );
  }

  async listarPorViaje(viajeId, _ejecutor) {
    return [...this.#porId.values()]
      .filter((oferta) => oferta.viajeId === viajeId)
      .sort((a, b) => a.orden - b.orden);
  }

  async listarPendientesPorViaje(viajeId, _ejecutor) {
    return [...this.#porId.values()].filter(
      (oferta) => oferta.viajeId === viajeId && oferta.estado === ESTADOS_OFERTA.PENDIENTE,
    );
  }

  async listarPorChofer(choferId, estado = ESTADOS_OFERTA.PENDIENTE, _ejecutor) {
    return [...this.#porId.values()]
      .filter((oferta) => oferta.choferId === choferId && oferta.estado === estado)
      .sort((a, b) => b.creadaEn.getTime() - a.creadaEn.getTime() || b.id.localeCompare(a.id));
  }

  async listarPendientesVencidas(ahora, limite = 100, _ejecutor) {
    return [...this.#porId.values()]
      .filter(
        (oferta) =>
          oferta.estado === ESTADOS_OFERTA.PENDIENTE && oferta.venceEn.getTime() <= ahora.getTime(),
      )
      .sort((a, b) => a.venceEn.getTime() - b.venceEn.getTime() || a.id.localeCompare(b.id))
      .slice(0, limite);
  }

  async actualizar(oferta, _ejecutor) {
    if (!this.#porId.has(oferta.id)) {
      throw new Error('La oferta no existe.');
    }

    this.#porId.set(oferta.id, oferta);
  }

  async verificarDisponibilidad() {
    return true;
  }

  instantaneaMemoria() {
    return new Map(this.#porId);
  }

  restaurarMemoria(instantanea) {
    this.#porId = new Map(instantanea);
  }
}
