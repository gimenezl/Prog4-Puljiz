/**
 * Adaptador falso del puerto RepositorioRecorridos. Para la retención necesita
 * saber cuándo cerró cada viaje: en memoria no hay JOIN, se le pregunta al
 * repositorio de viajes.
 */
export class InMemoryRecorridoRepository {
  #porViaje = new Map();
  #repositorioViajes;

  constructor({ repositorioViajes } = {}) {
    this.#repositorioViajes = repositorioViajes ?? null;
  }

  async ultimoPunto(viajeId) {
    return this.#porViaje.get(viajeId)?.at(-1) ?? null;
  }

  async agregar(punto) {
    const puntos = this.#porViaje.get(punto.viajeId) ?? [];

    if (puntos.some((existente) => existente.secuencia === punto.secuencia)) {
      return false;
    }

    this.#porViaje.set(
      punto.viajeId,
      [...puntos, punto].sort((a, b) => a.secuencia - b.secuencia),
    );
    return true;
  }

  async listarPorViaje(viajeId) {
    return [...(this.#porViaje.get(viajeId) ?? [])];
  }

  async purgarCerradosAntesDe(fecha) {
    let borrados = 0;

    for (const [viajeId, puntos] of this.#porViaje) {
      const viaje = await this.#repositorioViajes?.buscarPorId(viajeId);

      if (viaje?.cerradoEn && viaje.cerradoEn < fecha) {
        borrados += puntos.length;
        this.#porViaje.delete(viajeId);
      }
    }

    return borrados;
  }

  async verificarDisponibilidad() {
    return true;
  }

  instantaneaMemoria() {
    return new Map(this.#porViaje);
  }

  restaurarMemoria(instantanea) {
    this.#porViaje = new Map(instantanea);
  }
}
