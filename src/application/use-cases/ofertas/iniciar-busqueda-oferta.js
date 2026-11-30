/**
 * Caso de uso: iniciar o continuar la búsqueda de chofer para un viaje.
 *
 * Se invoca después de crear un viaje y desde el barrido periódico. Si el
 * viaje ya no está SOLICITADO, no hace nada.
 */
export function crearIniciarBusquedaOferta({ motorOfertas }) {
  return async function iniciarBusquedaOferta({ viajeId }) {
    return motorOfertas.avanzar({ viajeId });
  };
}
