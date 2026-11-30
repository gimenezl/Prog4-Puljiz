/**
 * Puerto de salida: ejecuta la simulación de una regla de multiplicador
 * (`simularRegla`, application/services/simulacion-de-regla.js).
 *
 * Contrato:
 *   ejecutar({ regla, paquete }): Promise<ResumenDeSimulacion>
 *
 * El cálculo es el mismo en todos los adaptadores; cambia en qué hilo corre.
 * `paquete` sale de `empaquetarViajes`; un adaptador puede transferir sus
 * buffers a otro hilo, así que después de ejecutar no se debe reutilizar.
 * Si la regla es inválida, rechaza con `ErrorDeDominio('DATOS_INVALIDOS')`.
 * Si ya hay demasiadas simulaciones en curso, con `SIMULACION_OCUPADA`; si
 * tarda más que el máximo configurado, con `SIMULACION_TIEMPO_AGOTADO`.
 *
 * Adaptadores (ADR-0008):
 * - bloqueante: src/infrastructure/adapters/out/simulacion/ejecutor-en-hilo-principal.js
 * - final:      src/infrastructure/adapters/out/simulacion/ejecutor-en-worker.js
 */
export {};
