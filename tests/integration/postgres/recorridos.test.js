import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';

import { aplicarMigraciones } from '../../../scripts/migrate.js';
import { PuntoRecorrido } from '../../../src/domain/entities/punto-recorrido.js';
import { PostgresDatabase } from '../../../src/infrastructure/adapters/out/persistence/postgres-database.js';
import { PostgresRecorridoRepository } from '../../../src/infrastructure/adapters/out/persistence/postgres-recorrido-repository.js';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describirPostgres = TEST_DATABASE_URL ? describe : describe.skip;
const DIA_MS = 86_400_000;

describirPostgres('recorrido histórico en PostgreSQL (RF-20)', () => {
  let baseDeDatos;
  let repositorio;
  let ids;

  async function crearViaje({ estado = 'EN_CURSO', cerradoHaceDias = null } = {}) {
    const id = randomUUID();
    const ahora = Date.now();
    const cierre = cerradoHaceDias === null ? null : new Date(ahora - cerradoHaceDias * DIA_MS);
    const referencia = cierre ?? new Date(ahora);
    const finalizado = estado === 'FINALIZADO';

    await baseDeDatos.query(
      `INSERT INTO viajes (id, pasajero_id, origen_lat, origen_lng, destino_lat, destino_lng,
         distancia_estimada_m, precio_fijado_centavos, chofer_id, estado, solicitado_en,
         asignado_en, iniciado_en, cerrado_en, distancia_real_m, tiempo_real_s,
         tarifa_final_centavos)
       VALUES ($1, $2, -34.6037, -58.3816, -34.6083, -58.3712, 1200, 250000, $3, $4,
         $5, $5, $5, $6, $7, $8, $9)`,
      [
        id,
        ids.pasajero,
        ids.chofer,
        estado,
        new Date(referencia.getTime() - 600_000),
        cierre,
        finalizado ? 1200 : null,
        finalizado ? 600 : null,
        finalizado ? 250000 : null,
      ],
    );
    return id;
  }

  function punto(viajeId, secuencia, lat, fase = 'EN_CURSO') {
    return new PuntoRecorrido({
      viajeId,
      secuencia,
      fase,
      punto: { lat, lng: -58.3816 },
      registradaEn: new Date(Date.UTC(2026, 0, 1, 0, 0, secuencia)),
    });
  }

  before(async () => {
    baseDeDatos = new PostgresDatabase({
      connectionString: TEST_DATABASE_URL,
      max: 5,
      connectionTimeoutMs: 5000,
      statementTimeoutMs: 15000,
    });
    await aplicarMigraciones(baseDeDatos);
    repositorio = new PostgresRecorridoRepository({ baseDeDatos });
  });

  after(async () => {
    await baseDeDatos?.cerrar();
  });

  beforeEach(async () => {
    await baseDeDatos.query('TRUNCATE TABLE puntos_recorrido, viajes, choferes, usuarios CASCADE');
    const usuario = async (rol) => {
      const id = randomUUID();
      await baseDeDatos.query(
        `INSERT INTO usuarios (id, email, nombre, credencial, rol, creado_en)
         VALUES ($1, $2, $3, 'credencial', $3, NOW())`,
        [id, `${id}@recorridos.test`, rol],
      );
      return id;
    };
    ids = { pasajero: await usuario('PASAJERO'), chofer: await usuario('CHOFER') };
  });

  test('guarda y devuelve los puntos en orden, con latitud y longitud en su lugar', async () => {
    const viajeId = await crearViaje();

    assert.equal(await repositorio.ultimoPunto(viajeId), null);
    await repositorio.agregar(punto(viajeId, 2, -34.602, 'EN_CURSO'));
    await repositorio.agregar(punto(viajeId, 1, -34.6037, 'ACERCAMIENTO'));

    const puntos = (await repositorio.listarPorViaje(viajeId)).map((p) => p.aVistaPublica());
    assert.deepEqual(puntos, [
      {
        secuencia: 1,
        fase: 'ACERCAMIENTO',
        punto: { lat: -34.6037, lng: -58.3816 },
        registradaEn: '2026-01-01T00:00:01.000Z',
      },
      {
        secuencia: 2,
        fase: 'EN_CURSO',
        punto: { lat: -34.602, lng: -58.3816 },
        registradaEn: '2026-01-01T00:00:02.000Z',
      },
    ]);
    assert.equal((await repositorio.ultimoPunto(viajeId)).secuencia, 2);
  });

  test('dos envíos con la misma secuencia: el segundo se descarta sin error', async () => {
    const viajeId = await crearViaje();

    assert.equal(await repositorio.agregar(punto(viajeId, 1, -34.6)), true);
    assert.equal(await repositorio.agregar(punto(viajeId, 1, -34.7)), false);
    assert.equal((await repositorio.listarPorViaje(viajeId))[0].punto.lat, -34.6);
  });

  test('la retención borra solo los puntos de viajes cerrados antes del límite', async () => {
    const viejo = await crearViaje({ estado: 'FINALIZADO', cerradoHaceDias: 100 });
    const reciente = await crearViaje({ estado: 'FINALIZADO', cerradoHaceDias: 10 });
    const activo = await crearViaje();

    for (const viajeId of [viejo, reciente, activo]) {
      await repositorio.agregar(punto(viajeId, 1, -34.6));
      await repositorio.agregar(punto(viajeId, 2, -34.61));
    }

    const borrados = await repositorio.purgarCerradosAntesDe(new Date(Date.now() - 90 * DIA_MS));

    assert.equal(borrados, 2);
    assert.deepEqual(await repositorio.listarPorViaje(viejo), []);
    assert.equal((await repositorio.listarPorViaje(reciente)).length, 2);
    assert.equal((await repositorio.listarPorViaje(activo)).length, 2);
  });
});
