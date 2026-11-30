import { monitorEventLoopDelay } from 'node:perf_hooks';

const NS_POR_MS = 1e6;
const BYTES_POR_MIB = 1024 * 1024;

function redondear(valor) {
  return Math.round(valor * 100) / 100;
}

/**
 * Observa el event loop y la memoria del proceso (E4 · mediciones).
 *
 * `monitorEventLoopDelay` registra, cada `resolucionMs`, cuánto se atrasó un
 * temporizador: si el hilo estuvo ocupado 480 ms, ese atraso aparece como un
 * máximo de unos 480 ms. Es la medida directa de «cuánto tiempo Node no pudo
 * atender a nadie».
 */
export class MonitorDeProceso {
  #histograma;
  #desde;

  constructor({ resolucionMs = 10 } = {}) {
    this.#histograma = monitorEventLoopDelay({ resolution: resolucionMs });
    this.#histograma.enable();
    this.#desde = new Date();
  }

  instantanea() {
    const memoria = process.memoryUsage();
    const h = this.#histograma;

    return {
      desde: this.#desde.toISOString(),
      eventLoop: {
        muestras: h.count,
        p50Ms: redondear(h.percentile(50) / NS_POR_MS),
        p99Ms: redondear(h.percentile(99) / NS_POR_MS),
        maxMs: redondear(h.max / NS_POR_MS),
      },
      memoria: {
        rssMiB: redondear(memoria.rss / BYTES_POR_MIB),
        heapUsadoMiB: redondear(memoria.heapUsed / BYTES_POR_MIB),
      },
    };
  }

  /** Empieza una ventana de medición nueva. */
  reiniciar() {
    this.#histograma.reset();
    this.#desde = new Date();
    return this.instantanea();
  }

  detener() {
    this.#histograma.disable();
  }
}
