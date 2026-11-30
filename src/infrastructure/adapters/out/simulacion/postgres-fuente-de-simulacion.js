function aRegistro(fila) {
  return {
    zonaId: fila.zona_id,
    solicitudes: fila.solicitudes_usadas,
    choferesDisponibles: fila.choferes_disponibles_usados,
    distanciaM: fila.distancia_estimada_m,
    tiempoS: fila.tiempo_estimado_s,
    tarifa: {
      id: fila.tarifa_id,
      baseCentavos: fila.base_centavos,
      porKmCentavos: fila.por_km_centavos,
      porMinutoCentavos: fila.por_minuto_centavos,
      precioMaximoCentavos: fila.precio_maximo_centavos,
    },
    precioActualCentavos: fila.precio_fijado_centavos,
    multiplicadorActual: fila.multiplicador_fijado,
  };
}

/**
 * Adaptador real del puerto FuenteDeSimulacion: JOIN viaje → cotización
 * (demanda, distancia, tiempo, zona) → tarifa usada. Los viajes sin cotización
 * (ruta legacy) no tienen esas entradas y quedan afuera por el JOIN.
 *
 * Pagina por clave (`v.id > último id`, con el índice de la clave primaria) y
 * no con OFFSET: cada página cuesta lo mismo, sin releer las anteriores.
 */
export class PostgresFuenteDeSimulacion {
  #baseDeDatos;

  constructor({ baseDeDatos }) {
    this.#baseDeDatos = baseDeDatos;
  }

  async *recorrerFinalizados({ desde, hasta, tamanoPagina = 5000 }) {
    let ultimoId = null;

    while (true) {
      const { rows } = await this.#baseDeDatos.query(
        `SELECT v.id, c.zona_id, c.solicitudes_usadas, c.choferes_disponibles_usados,
                c.distancia_estimada_m, c.tiempo_estimado_s,
                t.id AS tarifa_id, t.base_centavos, t.por_km_centavos,
                t.por_minuto_centavos, t.precio_maximo_centavos,
                v.precio_fijado_centavos, v.multiplicador_fijado
           FROM viajes v
           JOIN cotizaciones c ON c.id = v.cotizacion_id
           JOIN tarifas t ON t.id = c.tarifa_id
          WHERE v.estado = 'FINALIZADO'
            AND v.cerrado_en >= $1
            AND v.cerrado_en < $2
            AND ($3::uuid IS NULL OR v.id > $3)
          ORDER BY v.id
          LIMIT $4`,
        [desde, hasta, ultimoId, tamanoPagina],
      );

      if (rows.length === 0) return;

      yield rows.map(aRegistro);

      if (rows.length < tamanoPagina) return;
      ultimoId = rows.at(-1).id;
    }
  }
}
