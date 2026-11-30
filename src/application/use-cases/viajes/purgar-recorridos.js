const DIA_MS = 86_400_000;

/**
 * Caso de uso: retención del recorrido histórico (RF-20, ADR-0009). Borra los
 * puntos de los viajes cerrados hace más de `retencionDias`. Lo corre un
 * barrido periódico del servidor, no un usuario.
 */
export function crearPurgarRecorridos({ repositorioRecorridos, reloj, retencionDias }) {
  return async function purgarRecorridos() {
    const limite = new Date(reloj.ahora().getTime() - retencionDias * DIA_MS);
    return repositorioRecorridos.purgarCerradosAntesDe(limite);
  };
}
