import { ErrorDeDominio } from '../../../../domain/errors/error-de-dominio.js';

/**
 * Adaptador falso del puerto ServicioDeReportes. Los tests guardan reportes y
 * pueden simular que Python está caído.
 */
export class InMemoryServicioDeReportes {
  #porZona = new Map();
  #caido = false;

  guardar(reporte) {
    this.#porZona.set(reporte.zonaId, reporte);
  }

  simularCaida(caido = true) {
    this.#caido = caido;
  }

  async obtenerReporteDeZona(zonaId) {
    if (this.#caido) {
      throw new ErrorDeDominio(
        'SERVICIO_NO_DISPONIBLE',
        'El servicio de reportes no respondió. El resto del sistema sigue funcionando.',
      );
    }

    return this.#porZona.get(zonaId) ?? null;
  }
}
