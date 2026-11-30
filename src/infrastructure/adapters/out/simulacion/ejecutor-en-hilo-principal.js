import { simularRegla } from '../../../../application/services/simulacion-de-regla.js';

/**
 * Versión ingenua (ADR-0008): corre la simulación en el hilo del event loop.
 *
 * Mientras recalcula, Node no atiende ningún otro pedido: ni `/health`, ni
 * los envíos de ubicación, ni las aceptaciones. Se conserva para medir la
 * diferencia contra el worker, no para usarla en producción.
 */
export class EjecutorEnHiloPrincipal {
  async ejecutar({ regla, paquete }) {
    return simularRegla({ regla, paquete });
  }
}
