import { Worker } from 'node:worker_threads';

import { buffersTransferibles } from '../../../../application/services/simulacion-de-regla.js';
import { ErrorDeDominio } from '../../../../domain/errors/error-de-dominio.js';

const ARCHIVO_WORKER = new URL('./worker-simulacion.js', import.meta.url);

/**
 * Versión final (ADR-0008): cada simulación corre en un `worker_thread`.
 *
 * - El cálculo usa otro núcleo; el event loop principal sigue atendiendo.
 * - Los datos viajan en typed arrays **transferidos** (no copiados), así el
 *   hilo principal tampoco se bloquea serializando cientos de miles de viajes.
 * - `maxConcurrentes` acota cuántas corren a la vez: más workers que núcleos
 *   solo reparten la misma CPU y le quitan tiempo al hilo principal.
 * - `timeoutMs` corta un cálculo que se colgó y libera el hilo.
 */
export class EjecutorEnWorker {
  #maxConcurrentes;
  #timeoutMs;
  #enCurso = 0;

  constructor({ maxConcurrentes = 2, timeoutMs = 30_000 } = {}) {
    this.#maxConcurrentes = maxConcurrentes;
    this.#timeoutMs = timeoutMs;
  }

  get enCurso() {
    return this.#enCurso;
  }

  async ejecutar({ regla, paquete }) {
    if (this.#enCurso >= this.#maxConcurrentes) {
      throw new ErrorDeDominio(
        'SIMULACION_OCUPADA',
        'Ya hay demasiadas simulaciones en curso. Intentá de nuevo en unos segundos.',
      );
    }

    this.#enCurso += 1;

    try {
      return await this.#correrEnWorker({ regla, paquete });
    } finally {
      this.#enCurso -= 1;
    }
  }

  #correrEnWorker({ regla, paquete }) {
    return new Promise((resolver, rechazar) => {
      const worker = new Worker(ARCHIVO_WORKER);
      let terminado = false;

      const terminar = (accion) => {
        if (terminado) return;
        terminado = true;
        clearTimeout(temporizador);
        worker.terminate();
        accion();
      };

      const temporizador = setTimeout(
        () =>
          terminar(() =>
            rechazar(
              new ErrorDeDominio(
                'SIMULACION_TIEMPO_AGOTADO',
                'La simulación superó el tiempo máximo.',
              ),
            ),
          ),
        this.#timeoutMs,
      );

      worker.once('message', (respuesta) =>
        terminar(() =>
          respuesta.ok
            ? resolver(respuesta.resumen)
            : rechazar(new ErrorDeDominio(respuesta.codigo, respuesta.mensaje)),
        ),
      );
      worker.once('error', (error) => terminar(() => rechazar(error)));
      worker.once('exit', (codigo) =>
        terminar(() =>
          rechazar(new Error(`El worker de simulación terminó con código ${codigo}.`)),
        ),
      );

      worker.postMessage({ regla, paquete }, buffersTransferibles(paquete));
    });
  }
}
