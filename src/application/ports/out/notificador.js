/**
 * Puerto de salida: Notificador (RF-11).
 *
 * Contrato:
 *   publicar({ tipo, destinatarios, datos }): void
 *
 * `destinatarios` son ids de usuario: el evento llega solo a ellos. Quién
 * recibe qué lo decide la capa de aplicación (`application/services/
 * eventos-de-viaje.js`) con las mismas reglas por recurso que la API HTTP.
 *
 * Se publica **después** de confirmar la transacción, nunca con filas
 * bloqueadas (ADR-0004). El adaptador no debe lanzar ni bloquear: si una
 * entrega falla, el caso de uso igual terminó bien.
 *
 * Adaptador (ADR-0009): src/infrastructure/realtime/canal-sse.js
 */
export {};
