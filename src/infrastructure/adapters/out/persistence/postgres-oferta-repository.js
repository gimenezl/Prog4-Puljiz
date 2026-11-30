import { ESTADOS_OFERTA, Oferta } from '../../../../domain/entities/oferta.js';

const CAMPOS = `
  id, viaje_id, chofer_id, orden, estado, creada_en, vence_en, respondida_en
`;

/**
 * Adaptador real del puerto RepositorioOfertas sobre PostgreSQL.
 *
 * Las mutaciones de ofertas de un viaje se serializan con el bloqueo de la fila
 * del viaje, que siempre se toma antes (ADR-0004: viaje → oferta → chofer).
 */
export class PostgresOfertaRepository {
  #baseDeDatos;

  constructor({ baseDeDatos }) {
    this.#baseDeDatos = baseDeDatos;
  }

  async crear(oferta, ejecutor) {
    await this.#ejecutor(ejecutor).query(
      `INSERT INTO ofertas (
         id, viaje_id, chofer_id, orden, estado, creada_en, vence_en, respondida_en
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        oferta.id,
        oferta.viajeId,
        oferta.choferId,
        oferta.orden,
        oferta.estado,
        oferta.creadaEn,
        oferta.venceEn,
        oferta.respondidaEn,
      ],
    );
  }

  async buscarPorId(id, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS} FROM ofertas WHERE id = $1`,
      [id],
    );

    return rows[0] ? mapearOferta(rows[0]) : null;
  }

  async buscarPorIdParaActualizar(id, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS} FROM ofertas WHERE id = $1 FOR UPDATE`,
      [id],
    );

    return rows[0] ? mapearOferta(rows[0]) : null;
  }

  async buscarPorViajeYChoferParaActualizar(viajeId, choferId, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM ofertas
        WHERE viaje_id = $1 AND chofer_id = $2
        FOR UPDATE`,
      [viajeId, choferId],
    );

    return rows[0] ? mapearOferta(rows[0]) : null;
  }

  async buscarPendientePorViaje(viajeId, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM ofertas
        WHERE viaje_id = $1 AND estado = 'PENDIENTE'
        ORDER BY orden
        LIMIT 1`,
      [viajeId],
    );

    return rows[0] ? mapearOferta(rows[0]) : null;
  }

  async listarPorViaje(viajeId, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM ofertas
        WHERE viaje_id = $1
        ORDER BY orden ASC`,
      [viajeId],
    );

    return rows.map(mapearOferta);
  }

  async listarPendientesPorViaje(viajeId, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM ofertas
        WHERE viaje_id = $1 AND estado = 'PENDIENTE'
        ORDER BY orden ASC`,
      [viajeId],
    );

    return rows.map(mapearOferta);
  }

  async listarPorChofer(choferId, estado = ESTADOS_OFERTA.PENDIENTE, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM ofertas
        WHERE chofer_id = $1 AND estado = $2
        ORDER BY creada_en DESC, id DESC
        LIMIT 50`,
      [choferId, estado],
    );

    return rows.map(mapearOferta);
  }

  async listarPendientesVencidas(ahora, limite = 100, ejecutor) {
    const { rows } = await this.#ejecutor(ejecutor).query(
      `SELECT ${CAMPOS}
         FROM ofertas
        WHERE estado = 'PENDIENTE' AND vence_en <= $1
        ORDER BY vence_en ASC, id ASC
        LIMIT $2`,
      [ahora, limite],
    );

    return rows.map(mapearOferta);
  }

  async actualizar(oferta, ejecutor) {
    const resultado = await this.#ejecutor(ejecutor).query(
      `UPDATE ofertas
          SET estado = $2,
              respondida_en = $3
        WHERE id = $1`,
      [oferta.id, oferta.estado, oferta.respondidaEn],
    );

    if (resultado.rowCount === 0) {
      throw new Error('La oferta no existe.');
    }
  }

  async verificarDisponibilidad() {
    try {
      await this.#baseDeDatos.query('SELECT 1 FROM ofertas LIMIT 1');
      return true;
    } catch {
      return false;
    }
  }

  #ejecutor(ejecutor) {
    return ejecutor ?? this.#baseDeDatos;
  }
}

function mapearOferta(fila) {
  return new Oferta({
    id: fila.id,
    viajeId: fila.viaje_id,
    choferId: fila.chofer_id,
    orden: fila.orden,
    estado: fila.estado,
    creadaEn: fila.creada_en,
    venceEn: fila.vence_en,
    respondidaEn: fila.respondida_en,
  });
}
