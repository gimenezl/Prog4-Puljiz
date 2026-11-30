import { PuntoRecorrido } from '../../../../domain/entities/punto-recorrido.js';

const CAMPOS = `
  viaje_id, secuencia, fase,
  ST_Y(posicion::geometry) AS lat,
  ST_X(posicion::geometry) AS lng,
  registrada_en
`;

function mapearPunto(fila) {
  return new PuntoRecorrido({
    viajeId: fila.viaje_id,
    secuencia: fila.secuencia,
    fase: fila.fase,
    punto: { lat: fila.lat, lng: fila.lng },
    registradaEn: fila.registrada_en,
  });
}

/**
 * Adaptador real del puerto RepositorioRecorridos (PostgreSQL + PostGIS).
 * ST_MakePoint recibe (longitud, latitud).
 */
export class PostgresRecorridoRepository {
  #baseDeDatos;

  constructor({ baseDeDatos }) {
    this.#baseDeDatos = baseDeDatos;
  }

  async ultimoPunto(viajeId) {
    const { rows } = await this.#baseDeDatos.query(
      `SELECT ${CAMPOS}
         FROM puntos_recorrido
        WHERE viaje_id = $1
        ORDER BY secuencia DESC
        LIMIT 1`,
      [viajeId],
    );

    return rows[0] ? mapearPunto(rows[0]) : null;
  }

  async agregar(punto) {
    const { rowCount } = await this.#baseDeDatos.query(
      `INSERT INTO puntos_recorrido (viaje_id, secuencia, fase, posicion, registrada_en)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6)
       ON CONFLICT (viaje_id, secuencia) DO NOTHING`,
      [
        punto.viajeId,
        punto.secuencia,
        punto.fase,
        punto.punto.lng,
        punto.punto.lat,
        punto.registradaEn,
      ],
    );

    return rowCount === 1;
  }

  async listarPorViaje(viajeId) {
    const { rows } = await this.#baseDeDatos.query(
      `SELECT ${CAMPOS} FROM puntos_recorrido WHERE viaje_id = $1 ORDER BY secuencia`,
      [viajeId],
    );

    return rows.map(mapearPunto);
  }

  async purgarCerradosAntesDe(fecha) {
    const { rowCount } = await this.#baseDeDatos.query(
      `DELETE FROM puntos_recorrido p
        USING viajes v
        WHERE v.id = p.viaje_id
          AND v.cerrado_en IS NOT NULL
          AND v.cerrado_en < $1`,
      [fecha],
    );

    return rowCount;
  }

  async verificarDisponibilidad() {
    try {
      await this.#baseDeDatos.query('SELECT 1 FROM puntos_recorrido LIMIT 1');
      return true;
    } catch {
      return false;
    }
  }
}
