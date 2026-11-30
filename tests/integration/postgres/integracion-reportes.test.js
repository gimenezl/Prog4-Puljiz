import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';

import { aplicarMigraciones } from '../../../scripts/migrate.js';
import { crearListarViajesFinalizadosPorZona } from '../../../src/application/use-cases/integracion/listar-viajes-finalizados-por-zona.js';
import { PostgresDatabase } from '../../../src/infrastructure/adapters/out/persistence/postgres-database.js';
import { PostgresViajeRepository } from '../../../src/infrastructure/adapters/out/persistence/postgres-viaje-repository.js';
import { PostgresZonaRepository } from '../../../src/infrastructure/adapters/out/persistence/postgres-zona-repository.js';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describirPostgres = TEST_DATABASE_URL ? describe : describe.skip;

const POLIGONO_CENTRO =
  'POLYGON((-58.40 -34.62, -58.36 -34.62, -58.36 -34.59, -58.40 -34.59, -58.40 -34.62))';
const POLIGONO_NORTE =
  'POLYGON((-58.47 -34.58, -58.44 -34.58, -58.44 -34.55, -58.47 -34.55, -58.47 -34.58))';
const PASADO = new Date('2026-10-01T00:00:00.000Z');
const DESDE = new Date('2026-11-01T00:00:00.000Z');
const HASTA = new Date('2026-11-08T00:00:00.000Z');

describirPostgres('viajes finalizados por zona para el servicio de reportes (ADR-0007)', () => {
  let baseDeDatos;
  let listar;
  let ids;

  async function crearUsuario(rol) {
    const id = randomUUID();
    await baseDeDatos.query(
      `INSERT INTO usuarios (id, email, nombre, credencial, rol, creado_en)
       VALUES ($1, $2, $3, 'credencial', $4, $5)`,
      [id, `${rol.toLowerCase()}-${id}@reportes.test`, rol, rol, PASADO],
    );
    return id;
  }

  async function crearZona(poligono) {
    const id = randomUUID();
    await baseDeDatos.query(
      `INSERT INTO zonas_de_demanda (id, nombre, area, creada_en)
       VALUES ($1, $2, ST_GeogFromText($3), $4)`,
      [id, `Zona ${id}`, `SRID=4326;${poligono}`, PASADO],
    );
    return id;
  }

  async function publicarTarifaYRegla(administradorId) {
    const tarifaId = randomUUID();
    const reglaId = randomUUID();

    await baseDeDatos.query(
      `INSERT INTO tarifas (id, base_centavos, por_km_centavos, por_minuto_centavos,
         precio_maximo_centavos, creada_en)
       VALUES ($1, 100000, 50000, 2000, 1000000, $2)`,
      [tarifaId, PASADO],
    );
    await baseDeDatos.query(
      `UPDATE tarifas SET estado = 'PUBLICADA', publicada_por_id = $2, vigente_desde = NOW()
        WHERE id = $1`,
      [tarifaId, administradorId],
    );
    await baseDeDatos.query(
      `INSERT INTO reglas_multiplicador (id, umbral_inferior, umbral_superior,
         multiplicador_minimo, multiplicador_maximo, escala_multiplicador, creada_en)
       VALUES ($1, 1.00, 3.00, 1.00, 2.50, 2, $2)`,
      [reglaId, PASADO],
    );
    await baseDeDatos.query(
      `UPDATE reglas_multiplicador
          SET estado = 'PUBLICADA', publicada_por_id = $2, vigente_desde = NOW(),
              motivo = 'Publicación de prueba'
        WHERE id = $1`,
      [reglaId, administradorId],
    );

    return { tarifaId, reglaId };
  }

  /** Inserta una cotización de la zona y un viaje que la usa. */
  async function crearViaje({
    zonaId,
    cerradoEn,
    estado = 'FINALIZADO',
    multiplicador = '1.2500',
  }) {
    let cotizacionId = null;

    if (zonaId !== null) {
      cotizacionId = randomUUID();
      await baseDeDatos.query(
        `INSERT INTO cotizaciones (id, pasajero_id, origen_lat, origen_lng, destino_lat,
           destino_lng, distancia_estimada_m, tiempo_estimado_s, zona_id, solicitudes_usadas,
           choferes_disponibles_usados, regla_id, regla_version, tarifa_id, tarifa_version,
           multiplicador, precio_centavos, calculada_en, vence_en, estado)
         VALUES ($1, $2, -34.6037, -58.3816, -34.6083, -58.3712, 1200, 300, $3, 4, 2,
           $4, 1, $5, 1, $6, 297500, $7, $8, 'CONFIRMADA')`,
        [
          cotizacionId,
          ids.pasajero,
          zonaId,
          ids.reglaId,
          ids.tarifaId,
          multiplicador,
          PASADO,
          new Date(PASADO.getTime() + 300_000),
        ],
      );
    }

    const id = randomUUID();
    const cierre = new Date(cerradoEn);
    const inicio = new Date(cierre.getTime() - 840_000);
    const finalizado = estado === 'FINALIZADO';

    await baseDeDatos.query(
      `INSERT INTO viajes (id, pasajero_id, origen_lat, origen_lng, destino_lat, destino_lng,
         distancia_estimada_m, precio_fijado_centavos, cotizacion_id, multiplicador_fijado,
         chofer_id, estado, solicitado_en, asignado_en, iniciado_en, cerrado_en,
         distancia_real_m, tiempo_real_s, tarifa_final_centavos)
       VALUES ($1, $2, -34.6037, -58.3816, -34.6083, -58.3712, 1200, 297500, $3, $4,
         $5, $6, $7, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        ids.pasajero,
        cotizacionId,
        multiplicador,
        ids.chofer,
        estado,
        new Date(inicio.getTime() - 300_000),
        inicio,
        finalizado ? cierre : null,
        finalizado ? 1200 : null,
        finalizado ? 840 : null,
        finalizado ? 297500 : null,
      ],
    );

    return id;
  }

  before(async () => {
    baseDeDatos = new PostgresDatabase({
      connectionString: TEST_DATABASE_URL,
      max: 5,
      connectionTimeoutMs: 5000,
      statementTimeoutMs: 15000,
    });
    await aplicarMigraciones(baseDeDatos);

    listar = crearListarViajesFinalizadosPorZona({
      repositorioZonas: new PostgresZonaRepository({ baseDeDatos }),
      repositorioViajes: new PostgresViajeRepository({ baseDeDatos }),
      rangoMaximoMs: 31 * 86_400_000,
    });
  });

  after(async () => {
    await baseDeDatos?.cerrar();
  });

  beforeEach(async () => {
    await baseDeDatos.query(
      `TRUNCATE TABLE cotizaciones, viajes, reglas_multiplicador, tarifas, zonas_de_demanda,
        usuarios CASCADE`,
    );

    const administrador = await crearUsuario('ADMINISTRADOR');
    ids = {
      pasajero: await crearUsuario('PASAJERO'),
      chofer: await crearUsuario('CHOFER'),
      centro: await crearZona(POLIGONO_CENTRO),
      norte: await crearZona(POLIGONO_NORTE),
      ...(await publicarTarifaYRegla(administrador)),
    };
  });

  test('filtra por zona de la cotización, estado y rango [desde, hasta)', async () => {
    const primero = await crearViaje({ zonaId: ids.centro, cerradoEn: '2026-11-01T00:00:00Z' });
    const segundo = await crearViaje({
      zonaId: ids.centro,
      cerradoEn: '2026-11-05T10:00:00Z',
      multiplicador: '1.0000',
    });
    await crearViaje({ zonaId: ids.norte, cerradoEn: '2026-11-03T10:00:00Z' });
    await crearViaje({ zonaId: null, cerradoEn: '2026-11-03T10:00:00Z' });
    await crearViaje({ zonaId: ids.centro, cerradoEn: '2026-11-08T00:00:00Z' });
    await crearViaje({ zonaId: ids.centro, cerradoEn: '2026-11-04T10:00:00Z', estado: 'EN_CURSO' });

    const resultado = await listar({ zonaId: ids.centro, desde: DESDE, hasta: HASTA });

    assert.deepEqual(resultado.viajes, [
      {
        id: primero,
        finalizadoEn: new Date('2026-11-01T00:00:00Z'),
        duracionS: 840,
        tarifaFinalCentavos: 297500,
        multiplicador: '1.2500',
      },
      {
        id: segundo,
        finalizadoEn: new Date('2026-11-05T10:00:00Z'),
        duracionS: 840,
        tarifaFinalCentavos: 297500,
        multiplicador: '1.0000',
      },
    ]);
  });

  test('una zona sin viajes devuelve una lista vacía y una inexistente, NO_ENCONTRADO', async () => {
    assert.deepEqual((await listar({ zonaId: ids.norte, desde: DESDE, hasta: HASTA })).viajes, []);

    await assert.rejects(
      listar({ zonaId: randomUUID(), desde: DESDE, hasta: HASTA }),
      (error) => error.codigo === 'NO_ENCONTRADO',
    );
  });
});
