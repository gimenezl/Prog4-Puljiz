/**
 * Adaptador real del puerto FuenteDeSimulacion. Una sola consulta con JOIN:
 * viaje → cotización (demanda, distancia, tiempo, zona) → tarifa usada.
 * Los viajes sin cotización (ruta legacy) no tienen esas entradas y quedan
 * afuera por el JOIN.
 */
export class PostgresFuenteDeSimulacion {
  #baseDeDatos;

  constructor({ baseDeDatos }) {
    this.#baseDeDatos = baseDeDatos;
  }

  async listarFinalizados({ desde, hasta }) {
    const { rows } = await this.#baseDeDatos.query(
      `SELECT c.zona_id, c.solicitudes_usadas, c.choferes_disponibles_usados,
              c.distancia_estimada_m, c.tiempo_estimado_s,
              t.id AS tarifa_id, t.base_centavos, t.por_km_centavos,
              t.por_minuto_centavos, t.precio_maximo_centavos,
              v.precio_fijado_centavos, v.multiplicador_fijado
         FROM viajes v
         JOIN cotizaciones c ON c.id = v.cotizacion_id
         JOIN tarifas t ON t.id = c.tarifa_id
        WHERE v.estado = 'FINALIZADO'
          AND v.cerrado_en >= $1
          AND v.cerrado_en < $2`,
      [desde, hasta],
    );

    return rows.map((fila) => ({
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
    }));
  }
}
