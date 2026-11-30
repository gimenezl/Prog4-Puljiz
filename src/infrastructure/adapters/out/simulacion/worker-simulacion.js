import { parentPort } from 'node:worker_threads';

import { simularRegla } from '../../../../application/services/simulacion-de-regla.js';

// Corre en su propio hilo, con su propio event loop. Recibe un solo pedido,
// responde y termina: el hilo principal nunca espera este cálculo.
parentPort.once('message', ({ regla, paquete }) => {
  try {
    parentPort.postMessage({ ok: true, resumen: simularRegla({ regla, paquete }) });
  } catch (error) {
    parentPort.postMessage({
      ok: false,
      codigo: error?.codigo ?? 'ERROR_INTERNO',
      mensaje: error?.codigo ? error.message : 'La simulación falló.',
    });
  }
});
