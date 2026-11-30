import { ESTADOS_DEMANDA_ACTIVA, ESTADOS_VIAJE, Viaje } from '../../../../domain/entities/viaje.js';
import { ErrorDeDominio } from '../../../../domain/errors/error-de-dominio.js';
import { PuntoGeografico } from '../../../../domain/value-objects/punto-geografico.js';

const CAMPOS = `
  id, pasajero_id, origen_lat, origen_lng, destino_lat, destino_lng,
  distancia_estimada_m, precio_fijado_centavos, cotizacion_id, multiplicador_fijado,
  chofer_id, estado, solicitado_en, asignado_en, iniciado_en, cerrado_en,
  distancia_real_m, tiempo_real_s, tarifa_final_centavos,
  cancelado_por_id, motivo_cancelacion
`;

/**
 * Adaptador real del puerto RepositorioViajes sobre PostgreSQL.
 *
 * `buscarPorIdParaActualizar` usa SELECT ... FOR UPDATE: es el punto de
 * serialización de aceptaciones y cancelaciones concurrentes del mismo viaje.
 */
export class PostgresViajeRepository {
  #baseDeDatos;

  constructor({ baseDeDatos }) {
    this.#baseDeDatos = baseDeDatos;
  }

  async crear(viaje, ejecutor) {
    await this.#ejecutor(ejecutor).query(
      `INSERT INTO viajes (
         id, pasajero_id, origen_lat, origen_lng, destino_lat, destino_lng,
         distancia_estimada_m, precio_fijado_centavos, cotizacion_id,
         multiplicador_fijado, chofer_id, estado, solicitado_en, asignado_en,
         iniciado_en, cerrado_en, distancia_real_m, tiempo_real_s,
         tarifa_final_centavos, cancelado_por_id, motivo_cancelacion
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
         $17, $18, $19, $20, $21
       )`,
      [
        viaje.id,
        viaje.pasajeroId,
        viaje.origen.lat,
        viaje.origen.lng,
        viaje.destino.lat,
        viaje.destino.lng,
        viaje.distanciaEstimadaM,
        viaje.precioFijadoCentavos,
        viaje.cotizacionId,
        viaje.multiplicadorFijado,
        viaje.choferId,
        viaje.estado,
        viaje.solicitadoEn,
        viaje.asignadoEn,
        viaje.iniciadoEn,
        viaje.cerradoEn,
        viaje.distanciaRealM,
        viaje.tiempoRealS,
        viaje.tarifaFinalCentavos,
        viaje.canceladoPorId,
        viaje.motivoCancelacion,
      ],
    );
  }

  async buscarPorId(id, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS} FROM viajes WHERE id = $1`,
      [id],
    );

    return rows[0] ? mapearViaje(rows[0]) : null;
  }

  async buscarPorIdParaActualizar(id, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS} FROM viajes WHERE id = $1 FOR UPDATE`,
      [id],
    );

    return rows[0] ? mapearViaje(rows[0]) : null;
  }

  async actualizar(viaje, ejecutor) {
    const resultado = await this.#ejecutor(ejecutor).query(
      `UPDATE viajes
          SET chofer_id = $2,
              estado = $3,
              asignado_en = $4,
              iniciado_en = $5,
              cerrado_en = $6,
              distancia_real_m = $7,
              tiempo_real_s = $8,
              tarifa_final_centavos = $9,
              cancelado_por_id = $10,
              motivo_cancelacion = $11
        WHERE id = $1`,
      [
        viaje.id,
        viaje.choferId,
        viaje.estado,
        viaje.asignadoEn,
        viaje.iniciadoEn,
        viaje.cerradoEn,
        viaje.distanciaRealM,
        viaje.tiempoRealS,
        viaje.tarifaFinalCentavos,
        viaje.canceladoPorId,
        viaje.motivoCancelacion,
      ],
    );

    if (resultado.rowCount === 0) {
      throw new ErrorDeDominio('NO_ENCONTRADO', 'El viaje no existe.');
    }
  }

  async listarSolicitados(limite = 50, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM viajes
        WHERE estado = 'SOLICITADO'
        ORDER BY solicitado_en ASC, id ASC
        LIMIT $1`,
      [limite],
    );

    return rows.map(mapearViaje);
  }

  /**
   * Viajes SOLICITADO cuyo origen está a `radioM` metros o menos del punto,
   * del más cercano al más lejano (RF-06). Usa el índice GiST parcial
   * viajes_origen_solicitados_idx. ST_MakePoint recibe (longitud, latitud).
   */
  async listarSolicitadosCerca(punto, radioM, limite = 50, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `WITH centro AS (
         SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography AS punto
       )
       SELECT ${CAMPOS}, ROUND(ST_Distance(origen, centro.punto))::integer AS distancia_m
         FROM viajes
         CROSS JOIN centro
        WHERE estado = 'SOLICITADO'
          AND ST_DWithin(origen, centro.punto, $3)
        ORDER BY origen <-> centro.punto, solicitado_en ASC, id ASC
        LIMIT $4`,
      [punto.lng, punto.lat, radioM, limite],
    );

    return rows.map((fila) => ({ viaje: mapearViaje(fila), distanciaM: fila.distancia_m }));
  }

  /**
   * Historial de un usuario (RF-14): los viajes donde es pasajero o chofer.
   * Paginación por cursor: `(solicitado_en, id) < (antesDe)` compara las dos
   * columnas como una tupla, y los índices viajes_*_historial_idx permiten
   * saltar directo a ese punto sin leer las páginas anteriores.
   */
  async listarPorParticipante(usuarioId, { estados = null, antesDe = null, limite }, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM viajes
        WHERE (pasajero_id = $1 OR chofer_id = $1)
          AND ($2::varchar[] IS NULL OR estado = ANY($2::varchar[]))
          AND ($3::timestamptz IS NULL OR (solicitado_en, id) < ($3, $4::uuid))
        ORDER BY solicitado_en DESC, id DESC
        LIMIT $5`,
      [usuarioId, estados, antesDe?.solicitadoEn ?? null, antesDe?.id ?? null, limite],
    );

    return rows.map(mapearViaje);
  }

  /** Viajes activos de todo el sistema, para soporte (RF-15). */
  async listarActivos({ antesDe = null, limite }, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM viajes
        WHERE estado = ANY($1::varchar[])
          AND ($2::timestamptz IS NULL OR (solicitado_en, id) < ($2, $3::uuid))
        ORDER BY solicitado_en DESC, id DESC
        LIMIT $4`,
      [[...ESTADOS_DEMANDA_ACTIVA], antesDe?.solicitadoEn ?? null, antesDe?.id ?? null, limite],
    );

    return rows.map(mapearViaje);
  }

  async listarFinalizadosPorZona(zonaId, { desde, hasta }, ejecutor) {
    // Subconsulta en vez de JOIN: `cotizaciones` también tiene `id` y `estado`,
    // y así CAMPOS sigue sin ambigüedad.
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM viajes
        WHERE estado = $1
          AND cotizacion_id IN (SELECT id FROM cotizaciones WHERE zona_id = $2)
          AND cerrado_en >= $3
          AND cerrado_en < $4
        ORDER BY cerrado_en, id`,
      [ESTADOS_VIAJE.FINALIZADO, zonaId, desde, hasta],
    );

    return rows.map(mapearViaje);
  }

  async listarActivosDesde(desde, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM viajes
        WHERE estado = ANY($1::varchar[])
          AND solicitado_en >= $2`,
      [[...ESTADOS_DEMANDA_ACTIVA], desde],
    );

    return rows.map(mapearViaje);
  }

  async verificarDisponibilidad() {
    try {
      await this.#baseDeDatos.query('SELECT 1 FROM viajes LIMIT 1');
      return true;
    } catch {
      return false;
    }
  }

  #ejecutor(ejecutor) {
    return ejecutor ?? this.#baseDeDatos;
  }
}

function mapearViaje(fila) {
  return new Viaje({
    id: fila.id,
    pasajeroId: fila.pasajero_id,
    origen: new PuntoGeografico({
      lat: Number(fila.origen_lat),
      lng: Number(fila.origen_lng),
    }),
    destino: new PuntoGeografico({
      lat: Number(fila.destino_lat),
      lng: Number(fila.destino_lng),
    }),
    distanciaEstimadaM: fila.distancia_estimada_m,
    precioFijadoCentavos: fila.precio_fijado_centavos,
    cotizacionId: fila.cotizacion_id,
    multiplicadorFijado: fila.multiplicador_fijado ?? '1.0000',
    choferId: fila.chofer_id,
    estado: fila.estado,
    solicitadoEn: fila.solicitado_en,
    asignadoEn: fila.asignado_en,
    iniciadoEn: fila.iniciado_en,
    cerradoEn: fila.cerrado_en,
    distanciaRealM: fila.distancia_real_m,
    tiempoRealS: fila.tiempo_real_s,
    tarifaFinalCentavos: fila.tarifa_final_centavos,
    canceladoPorId: fila.cancelado_por_id,
    motivoCancelacion: fila.motivo_cancelacion,
  });
}
