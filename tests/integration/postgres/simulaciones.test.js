import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';

import { aplicarMigraciones } from '../../../scripts/migrate.js';
import { PostgresDatabase } from '../../../src/infrastructure/adapters/out/persistence/postgres-database.js';
import { PostgresFuenteDeSimulacion } from '../../../src/infrastructure/adapters/out/simulacion/postgres-fuente-de-simulacion.js';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describirPostgres = TEST_DATABASE_URL ? describe : describe.skip;

const POLIGONO =
  'POLYGON((-58.40 -34.62, -58.36 -34.62, -58.36 -34.59, -58.40 -34.59, -58.40 -34.62))';
const PASADO = new Date('2026-10-01T00:00:00.000Z');
const DESDE = new Date('2026-11-01T00:00:00.000Z');
const HASTA = new Date('2026-11-08T00:00:00.000Z');

describirPostgres('fuente de datos de la simulación de reglas (ADR-0008)', () => {
  let baseDeDatos;
  let fuente;
  let ids;

  async function insertar(sql, valores) {
    await baseDeDatos.query(sql, valores);
  }

  async function crearViaje({ cerradoEn, conCotizacion = true, estado = 'FINALIZADO' }) {
    let cotizacionId = null;

    if (conCotizacion) {
      cotizacionId = randomUUID();
      await insertar(
        `INSERT INTO cotizaciones (id, pasajero_id, origen_lat, origen_lng, destino_lat,
           destino_lng, distancia_estimada_m, tiempo_estimado_s, zona_id, solicitudes_usadas,
           choferes_disponibles_usados, regla_id, regla_version, tarifa_id, tarifa_version,
           multiplicador, precio_centavos, calculada_en, vence_en, estado)
         VALUES ($1, $2, -34.6037, -58.3816, -34.6083, -58.3712, 2500, 420, $3, 6, 2,
           $4, 1, $5, 1, 1.5000, 297500, $6, $7, 'CONFIRMADA')`,
        [
          cotizacionId,
          ids.pasajero,
          ids.zona,
          ids.regla,
          ids.tarifa,
          PASADO,
          new Date(PASADO.getTime() + 300_000),
        ],
      );
    }

    const cierre = new Date(cerradoEn);
    const inicio = new Date(cierre.getTime() - 600_000);
    const finalizado = estado === 'FINALIZADO';
    await insertar(
      `INSERT INTO viajes (id, pasajero_id, origen_lat, origen_lng, destino_lat, destino_lng,
         distancia_estimada_m, precio_fijado_centavos, cotizacion_id, multiplicador_fijado,
         chofer_id, estado, solicitado_en, asignado_en, iniciado_en, cerrado_en,
         distancia_real_m, tiempo_real_s, tarifa_final_centavos)
       VALUES ($1, $2, -34.6037, -58.3816, -34.6083, -58.3712, 2500, 297500, $3, 1.5000,
         $4, $5, $6, $6, $7, $8, $9, $10, $11)`,
      [
        randomUUID(),
        ids.pasajero,
        cotizacionId,
        ids.chofer,
        estado,
        new Date(inicio.getTime() - 300_000),
        inicio,
        finalizado ? cierre : null,
        finalizado ? 2500 : null,
        finalizado ? 600 : null,
        finalizado ? 297500 : null,
      ],
    );
  }

  before(async () => {
    baseDeDatos = new PostgresDatabase({
      connectionString: TEST_DATABASE_URL,
      max: 5,
      connectionTimeoutMs: 5000,
      statementTimeoutMs: 15000,
    });
    await aplicarMigraciones(baseDeDatos);
    fuente = new PostgresFuenteDeSimulacion({ baseDeDatos });
  });

  after(async () => {
    await baseDeDatos?.cerrar();
  });

  beforeEach(async () => {
    await baseDeDatos.query(
      `TRUNCATE TABLE cotizaciones, viajes, reglas_multiplicador, tarifas, zonas_de_demanda,
        usuarios CASCADE`,
    );

    const usuario = async (rol) => {
      const id = randomUUID();
      await insertar(
        `INSERT INTO usuarios (id, email, nombre, credencial, rol, creado_en)
         VALUES ($1, $2, $3, 'credencial', $3, $4)`,
        [id, `${id}@simulaciones.test`, rol, PASADO],
      );
      return id;
    };
    const admin = await usuario('ADMINISTRADOR');
    ids = {
      pasajero: await usuario('PASAJERO'),
      chofer: await usuario('CHOFER'),
      zona: randomUUID(),
      tarifa: randomUUID(),
      regla: randomUUID(),
    };

    await insertar(
      `INSERT INTO zonas_de_demanda (id, nombre, area, creada_en)
       VALUES ($1, 'Centro', ST_GeogFromText($2), $3)`,
      [ids.zona, `SRID=4326;${POLIGONO}`, PASADO],
    );
    await insertar(
      `INSERT INTO tarifas (id, base_centavos, por_km_centavos, por_minuto_centavos,
         precio_maximo_centavos, creada_en)
       VALUES ($1, 100000, 50000, 2000, 1000000, $2)`,
      [ids.tarifa, PASADO],
    );
    await insertar(
      `UPDATE tarifas SET estado = 'PUBLICADA', publicada_por_id = $2, vigente_desde = NOW()
        WHERE id = $1`,
      [ids.tarifa, admin],
    );
    await insertar(
      `INSERT INTO reglas_multiplicador (id, umbral_inferior, umbral_superior,
         multiplicador_minimo, multiplicador_maximo, escala_multiplicador, creada_en)
       VALUES ($1, 1.00, 3.00, 1.00, 2.50, 2, $2)`,
      [ids.regla, PASADO],
    );
    await insertar(
      `UPDATE reglas_multiplicador SET estado = 'PUBLICADA', publicada_por_id = $2,
              vigente_desde = NOW(), motivo = 'Prueba'
        WHERE id = $1`,
      [ids.regla, admin],
    );
  });

  test('trae las entradas de la cotización y la tarifa usada, solo de los finalizados del rango', async () => {
    await crearViaje({ cerradoEn: '2026-11-02T10:00:00Z' });
    await crearViaje({ cerradoEn: '2026-11-02T10:00:00Z', conCotizacion: false });
    await crearViaje({ cerradoEn: '2026-11-08T00:00:00Z' });
    await crearViaje({ cerradoEn: '2026-11-03T10:00:00Z', estado: 'EN_CURSO' });

    const registros = (
      await Array.fromAsync(fuente.recorrerFinalizados({ desde: DESDE, hasta: HASTA }))
    ).flat();

    assert.deepEqual(registros, [
      {
        zonaId: ids.zona,
        solicitudes: 6,
        choferesDisponibles: 2,
        distanciaM: 2500,
        tiempoS: 420,
        tarifa: {
          id: ids.tarifa,
          baseCentavos: 100000,
          porKmCentavos: 50000,
          porMinutoCentavos: 2000,
          precioMaximoCentavos: 1000000,
        },
        precioActualCentavos: 297500,
        multiplicadorActual: '1.5000',
      },
    ]);
  });

  test('pagina por clave sin repetir ni saltear filas', async () => {
    for (let i = 0; i < 5; i += 1) {
      await crearViaje({ cerradoEn: `2026-11-0${i + 2}T10:00:00Z` });
    }

    const paginas = await Array.fromAsync(
      fuente.recorrerFinalizados({ desde: DESDE, hasta: HASTA, tamanoPagina: 2 }),
    );

    assert.deepEqual(
      paginas.map((pagina) => pagina.length),
      [2, 2, 1],
    );
    const { rows } = await baseDeDatos.query(
      `SELECT count(DISTINCT id)::int AS n FROM viajes WHERE estado = 'FINALIZADO'`,
    );
    assert.equal(paginas.flat().length, rows[0].n);
  });
});
