/**
 * Caso de uso: barrido periódico de ofertas vencidas (RF-07 / RF-22).
 *
 * El servidor lo ejecuta en segundo plano; los tests pueden llamarlo a mano
 * para forzar el paso del tiempo sin depender de un temporizador real.
 */
export function crearBarridoOfertas({ motorOfertas }) {
  return async function barridoOfertas() {
    return motorOfertas.ejecutarBarrido();
  };
}
