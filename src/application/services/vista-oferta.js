/**
 * Vista pública de una oferta con el resumen del viaje que necesita el chofer.
 * No incluye datos personales del pasajero (docs/api.md §5.5).
 */
export function vistaOferta(oferta, viaje, ahora = null) {
  return {
    ...oferta.aVistaPublica(ahora),
    viaje: viaje
      ? {
          origen: viaje.origen.aJSON(),
          destino: viaje.destino.aJSON(),
          distanciaEstimadaM: viaje.distanciaEstimadaM,
          precioFijadoCentavos: viaje.precioFijadoCentavos,
          multiplicadorFijado: viaje.multiplicadorFijado,
        }
      : null,
  };
}
