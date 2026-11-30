/**
 * Puerto de salida: recorrido histórico de los viajes (RF-20).
 *
 * Contrato:
 *   ultimoPunto(viajeId): Promise<PuntoRecorrido | null>
 *   agregar(punto): Promise<boolean>
 *   listarPorViaje(viajeId): Promise<PuntoRecorrido[]>
 *   purgarCerradosAntesDe(fecha): Promise<number>
 *   verificarDisponibilidad(): Promise<boolean>
 *
 * `agregar` devuelve false si ya existe un punto con esa secuencia (dos envíos
 * simultáneos del mismo chofer): el segundo se descarta sin error.
 * `listarPorViaje` ordena por secuencia. `purgarCerradosAntesDe` borra los
 * puntos de los viajes cerrados antes de `fecha` y devuelve cuántos borró.
 *
 * Adaptadores:
 * - real:  src/infrastructure/adapters/out/persistence/postgres-recorrido-repository.js
 * - falso: src/infrastructure/adapters/out/persistence/in-memory-recorrido-repository.js
 */
export {};
