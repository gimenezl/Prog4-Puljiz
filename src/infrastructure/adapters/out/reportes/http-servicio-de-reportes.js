import { z } from 'zod';

import { ErrorDeDominio } from '../../../../domain/errors/error-de-dominio.js';

// La respuesta de Python es entrada externa: se valida igual que un cuerpo HTTP.
const esquemaReporte = z
  .object({
    zonaId: z.string(),
    desde: z.string(),
    hasta: z.string(),
    viajesFinalizados: z.number().int().min(0),
    sumaTarifasCentavos: z.number().int().min(0),
    duracionPromedioS: z.number().int().min(0).nullable(),
    multiplicadorPromedio: z.string().nullable(),
    porcentajeConMultiplicador: z.number().min(0).max(100).nullable(),
    calculadoEn: z.string(),
  })
  .strip();

function noDisponible() {
  return new ErrorDeDominio(
    'SERVICIO_NO_DISPONIBLE',
    'El servicio de reportes no respondió. El resto del sistema sigue funcionando.',
  );
}

/**
 * Adaptador real del puerto ServicioDeReportes: llama por HTTP al servicio
 * Python con la credencial de servicio y un tiempo máximo de espera.
 *
 * Sin `urlBase` configurada, se comporta como un servicio caído (503), así la
 * app arranca igual aunque Python no esté desplegado.
 */
export class HttpServicioDeReportes {
  #urlBase;
  #credencial;
  #timeoutMs;
  #fetch;
  #logger;

  constructor({ urlBase, credencial, timeoutMs, fetch = globalThis.fetch, logger = null }) {
    this.#urlBase = urlBase ? urlBase.replace(/\/+$/, '') : null;
    this.#credencial = credencial;
    this.#timeoutMs = timeoutMs;
    this.#fetch = fetch;
    this.#logger = logger;
  }

  async obtenerReporteDeZona(zonaId) {
    if (this.#urlBase === null) throw noDisponible();

    let respuesta;

    try {
      respuesta = await this.#fetch(
        `${this.#urlBase}/reportes/zonas/${encodeURIComponent(zonaId)}`,
        {
          headers: { authorization: `Bearer ${this.#credencial}`, accept: 'application/json' },
          signal: AbortSignal.timeout(this.#timeoutMs),
        },
      );
    } catch (error) {
      // Timeout (AbortError/TimeoutError) o conexión rechazada.
      this.#logger?.warn({ err: error, zonaId }, 'El servicio de reportes no respondió');
      throw noDisponible();
    }

    if (respuesta.status === 404) return null;

    if (!respuesta.ok) {
      this.#logger?.warn({ status: respuesta.status, zonaId }, 'El servicio de reportes falló');
      throw noDisponible();
    }

    try {
      return esquemaReporte.parse(await respuesta.json());
    } catch (error) {
      this.#logger?.warn({ err: error, zonaId }, 'El servicio de reportes rompió el contrato');
      throw noDisponible();
    }
  }
}
