import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';

import { aplicarMigraciones } from '../../../scripts/migrate.js';
import { ESTADOS_OFERTA } from '../../../src/domain/entities/oferta.js';
import { crearKitPostgres } from '../../helpers/postgres-kit.js';
import {
  OFERTA_BUSQUEDA_TOTAL_MS,
  OFERTA_VIGENCIA_MS,
  ORIGEN,
  DESTINO,
} from '../../helpers/viajes-kit.js';

const describirPostgres = process.env.TEST_DATABASE_URL ? describe : describe.skip;

async function insertarViajeCrudo(kit, { pasajeroId, estado, cerradoEn = null }) {
  const id = randomUUID();

  await kit.baseDeDatos.query(
    `INSERT INTO viajes (
       id, pasajero_id, origen_lat, origen_lng, destino_lat, destino_lng,
       distancia_estimada_m, precio_fijado_centavos, estado, solicitado_en, cerrado_en
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10)`,
    [
      id,
      pasajeroId,
      ORIGEN.lat,
      ORIGEN.lng,
      DESTINO.lat,
      DESTINO.lng,
      1200,
      150000,
      estado,
      cerradoEn,
    ],
  );

  return id;
}

async function insertarOfertaCruda(
  kit,
  {
    viajeId,
    choferId,
    orden = 1,
    estado = 'PENDIENTE',
    creadaEn = new Date(),
    venceEn = new Date(creadaEn.getTime() + OFERTA_VIGENCIA_MS),
    respondidaEn = estado === 'PENDIENTE' ? null : new Date(creadaEn.getTime() + 1000),
  },
) {
  const id = randomUUID();

  await kit.baseDeDatos.query(
    `INSERT INTO ofertas (
       id, viaje_id, chofer_id, orden, estado, creada_en, vence_en, respondida_en
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, viajeId, choferId, orden, estado, creadaEn, venceEn, respondidaEn],
  );

  return id;
}

describirPostgres('ofertas con PostgreSQL real (RF-07 / RF-22)', () => {
  let kit;

  before(async () => {
    kit = crearKitPostgres();
    await aplicarMigraciones(kit.baseDeDatos);
  });

  after(async () => {
    await kit?.cerrar();
  });

  beforeEach(async () => {
    await kit.limpiar();
  });

  test('persiste la oferta y la búsqueda secuencial avanza hasta cerrar el viaje', async () => {
    const primero = await kit.crearChofer();
    const segundo = await kit.crearChofer();
    const { viaje, oferta } = await kit.crearViajeConOferta({ chofer: primero });

    const guardada = await kit.repositorioOfertas.buscarPorId(oferta.id);
    assert.equal(guardada.viajeId, viaje.id);
    assert.equal(guardada.estado, ESTADOS_OFERTA.PENDIENTE);
    assert.equal(guardada.orden, 1);
    assert.deepEqual(
      (await kit.repositorioOfertas.listarPorViaje(viaje.id)).map((fila) => fila.id),
      [oferta.id],
    );
    assert.deepEqual(
      (await kit.repositorioOfertas.listarPorChofer(oferta.choferId)).map((fila) => fila.id),
      [oferta.id],
    );

    const ofertado = oferta.choferId === primero.usuario.id ? primero : segundo;
    const restante = ofertado === primero ? segundo : primero;

    const rechazo = await kit.rechazarOferta({
      ofertaId: oferta.id,
      choferId: ofertado.usuario.id,
    });

    assert.equal(rechazo.viaje.estado, 'SOLICITADO');
    const segunda = await kit.repositorioOfertas.buscarPendientePorViaje(viaje.id);
    assert.equal(segunda.choferId, restante.usuario.id);
    assert.equal(segunda.orden, 2);

    const cierre = await kit.rechazarOferta({
      ofertaId: segunda.id,
      choferId: restante.usuario.id,
    });

    assert.equal(cierre.viaje.estado, 'SIN_CHOFERES_DISPONIBLES');
    assert.notEqual(cierre.viaje.cerradoEn, null);

    const fila = await kit.baseDeDatos.query(
      'SELECT estado, cerrado_en FROM viajes WHERE id = $1',
      [viaje.id],
    );
    assert.equal(fila.rows[0].estado, 'SIN_CHOFERES_DISPONIBLES');
    assert.notEqual(fila.rows[0].cerrado_en, null);
    assert.equal(await kit.repositorioOfertas.buscarPendientePorViaje(viaje.id), null);
  });

  test('el barrido vence la oferta guardada y crea la siguiente', async () => {
    const primero = await kit.crearChofer();
    const segundo = await kit.crearChofer();
    const { viaje } = await kit.crearViajeDePrueba();
    const ahora = kit.reloj.ahora();
    const vencida = await kit.crearOfertaDePrueba({
      viajeId: viaje.id,
      choferId: primero.usuario.id,
      creadaEn: new Date(ahora.getTime() - OFERTA_VIGENCIA_MS * 2),
      venceEn: new Date(ahora.getTime() - OFERTA_VIGENCIA_MS),
    });

    await kit.barridoOfertas();

    const guardada = await kit.repositorioOfertas.buscarPorId(vencida.id);
    assert.equal(guardada.estado, ESTADOS_OFERTA.VENCIDA);
    assert.notEqual(guardada.respondidaEn, null);

    const pendiente = await kit.repositorioOfertas.buscarPendientePorViaje(viaje.id);
    assert.equal(pendiente.choferId, segundo.usuario.id);
    assert.equal(pendiente.orden, 2);
  });

  test('sin candidatos cierra al vencer el plazo total (RF-22)', async () => {
    const pasajero = await kit.crearUsuario();
    const viajeId = await insertarViajeCrudo(kit, {
      pasajeroId: pasajero.id,
      estado: 'SOLICITADO',
    });

    await kit.baseDeDatos.query(
      `UPDATE viajes SET solicitado_en = now() - ($2::int || ' milliseconds')::interval
        WHERE id = $1`,
      [viajeId, OFERTA_BUSQUEDA_TOTAL_MS + 1000],
    );

    await kit.barridoOfertas();

    const fila = await kit.baseDeDatos.query(
      'SELECT estado, cerrado_en FROM viajes WHERE id = $1',
      [viajeId],
    );
    assert.equal(fila.rows[0].estado, 'SIN_CHOFERES_DISPONIBLES');
    assert.notEqual(fila.rows[0].cerrado_en, null);
  });

  test('la base impone una sola oferta pendiente, unicidad y coherencia temporal', async () => {
    const pasajero = await kit.crearUsuario();
    const viajeId = await insertarViajeCrudo(kit, {
      pasajeroId: pasajero.id,
      estado: 'SOLICITADO',
    });
    const primero = await kit.crearChofer();
    const segundo = await kit.crearChofer();
    const ahora = kit.reloj.ahora();

    await insertarOfertaCruda(kit, {
      viajeId,
      choferId: primero.usuario.id,
      creadaEn: ahora,
      venceEn: new Date(ahora.getTime() + OFERTA_VIGENCIA_MS),
    });

    // Una segunda oferta PENDIENTE para el mismo viaje.
    await assert.rejects(
      () =>
        insertarOfertaCruda(kit, {
          viajeId,
          choferId: segundo.usuario.id,
          orden: 2,
          creadaEn: ahora,
          venceEn: new Date(ahora.getTime() + OFERTA_VIGENCIA_MS),
        }),
      (error) => error.code === '23505',
    );

    // Mismo chofer dos veces en el mismo viaje.
    await assert.rejects(
      () =>
        insertarOfertaCruda(kit, {
          viajeId,
          choferId: primero.usuario.id,
          orden: 2,
          estado: ESTADOS_OFERTA.RECHAZADA,
          creadaEn: ahora,
          venceEn: new Date(ahora.getTime() + OFERTA_VIGENCIA_MS),
        }),
      (error) => error.code === '23505',
    );

    // Mismo orden dos veces en el mismo viaje.
    await assert.rejects(
      () =>
        insertarOfertaCruda(kit, {
          viajeId,
          choferId: segundo.usuario.id,
          orden: 1,
          estado: ESTADOS_OFERTA.RECHAZADA,
          creadaEn: ahora,
          venceEn: new Date(ahora.getTime() + OFERTA_VIGENCIA_MS),
        }),
      (error) => error.code === '23505',
    );

    // Vencimiento anterior o igual a la creación.
    await assert.rejects(
      () =>
        insertarOfertaCruda(kit, {
          viajeId,
          choferId: segundo.usuario.id,
          orden: 2,
          estado: ESTADOS_OFERTA.RECHAZADA,
          creadaEn: ahora,
          venceEn: ahora,
        }),
      (error) => error.code === '23514',
    );

    // Una oferta respondida exige respondida_en.
    await assert.rejects(
      () =>
        insertarOfertaCruda(kit, {
          viajeId,
          choferId: segundo.usuario.id,
          orden: 2,
          estado: ESTADOS_OFERTA.RECHAZADA,
          creadaEn: ahora,
          venceEn: new Date(ahora.getTime() + OFERTA_VIGENCIA_MS),
          respondidaEn: null,
        }),
      (error) => error.code === '23514',
    );

    await assert.rejects(
      () =>
        insertarOfertaCruda(kit, {
          viajeId: randomUUID(),
          choferId: segundo.usuario.id,
          orden: 3,
          creadaEn: ahora,
          venceEn: new Date(ahora.getTime() + OFERTA_VIGENCIA_MS),
        }),
      (error) => error.code === '23503',
    );

    await assert.rejects(
      () =>
        insertarOfertaCruda(kit, {
          viajeId,
          choferId: randomUUID(),
          orden: 3,
          estado: ESTADOS_OFERTA.RECHAZADA,
          creadaEn: ahora,
          venceEn: new Date(ahora.getTime() + OFERTA_VIGENCIA_MS),
        }),
      (error) => error.code === '23503',
    );
  });

  test('SIN_CHOFERES_DISPONIBLES exige cerrado_en en la base', async () => {
    const pasajero = await kit.crearUsuario();

    await assert.rejects(
      () =>
        insertarViajeCrudo(kit, {
          pasajeroId: pasajero.id,
          estado: 'SIN_CHOFERES_DISPONIBLES',
        }),
      (error) => error.code === '23514',
    );

    const id = await insertarViajeCrudo(kit, {
      pasajeroId: pasajero.id,
      estado: 'SIN_CHOFERES_DISPONIBLES',
      cerradoEn: new Date(),
    });

    const fila = await kit.baseDeDatos.query('SELECT estado FROM viajes WHERE id = $1', [id]);
    assert.equal(fila.rows[0].estado, 'SIN_CHOFERES_DISPONIBLES');
  });

  test('aceptar y rechazar la misma oferta a la vez deja un solo resultado', async () => {
    const chofer = await kit.crearChofer();
    const { viaje, oferta } = await kit.crearViajeConOferta({ chofer });

    const resultados = await Promise.allSettled([
      kit.aceptarOferta({ ofertaId: oferta.id, choferId: chofer.usuario.id }),
      kit.rechazarOferta({ ofertaId: oferta.id, choferId: chofer.usuario.id }),
    ]);

    const exitos = resultados.filter((resultado) => resultado.status === 'fulfilled');
    const fallos = resultados.filter((resultado) => resultado.status === 'rejected');

    assert.equal(exitos.length, 1);
    assert.equal(fallos.length, 1);
    assert.equal(fallos[0].reason.codigo, 'OFERTA_NO_PENDIENTE');

    const guardada = await kit.repositorioOfertas.buscarPorId(oferta.id);
    const viajeGuardado = await kit.repositorioViajes.buscarPorId(viaje.id);

    if (guardada.estado === ESTADOS_OFERTA.ACEPTADA) {
      assert.equal(viajeGuardado.estado, 'ASIGNADO');
      assert.equal(viajeGuardado.choferId, chofer.usuario.id);
    } else {
      assert.equal(guardada.estado, ESTADOS_OFERTA.RECHAZADA);
      assert.equal(viajeGuardado.estado, 'SIN_CHOFERES_DISPONIBLES');
    }
  });

  test('50 aceptaciones de ofertas concurrentes asignan los 50 viajes', async () => {
    const choferes = await Promise.all(Array.from({ length: 50 }, () => kit.crearChofer()));
    const viajes = await Promise.all(Array.from({ length: 50 }, () => kit.crearViajeDePrueba()));
    const ofertas = await Promise.all(
      viajes.map(({ viaje }, indice) =>
        kit.crearOfertaDePrueba({
          viajeId: viaje.id,
          choferId: choferes[indice].usuario.id,
        }),
      ),
    );

    const resultados = await Promise.allSettled(
      ofertas.map((oferta, indice) =>
        kit.aceptarOferta({
          ofertaId: oferta.id,
          choferId: choferes[indice].usuario.id,
        }),
      ),
    );

    assert.equal(resultados.filter((resultado) => resultado.status === 'fulfilled').length, 50);

    const asignados = await kit.baseDeDatos.query(
      `SELECT count(*)::int AS total FROM viajes WHERE estado = 'ASIGNADO'`,
    );
    const aceptadas = await kit.baseDeDatos.query(
      `SELECT count(*)::int AS total FROM ofertas WHERE estado = 'ACEPTADA'`,
    );
    const ocupados = await kit.baseDeDatos.query(
      `SELECT count(*)::int AS total FROM choferes WHERE viaje_activo_id IS NOT NULL`,
    );

    assert.equal(asignados.rows[0].total, 50);
    assert.equal(aceptadas.rows[0].total, 50);
    assert.equal(ocupados.rows[0].total, 50);
  });
});
