/**
 * Prepara la base para la medición de carga (docs/mediciones.md §2).
 *
 *   TEST_DATABASE_URL=postgresql://admin:password@127.0.0.1:5433/proy_db_test \
 *     node scripts/carga/preparar-datos.js --choferes 500 --pasajeros 20 --viajes 200000
 *
 * BORRA las tablas y las vuelve a llenar, por eso exige TEST_DATABASE_URL: no se
 * puede correr contra la base de desarrollo por accidente.
 *
 * Carga con SQL (`generate_series`) en lugar de la API: crear 200 000 viajes por
 * HTTP tardaría horas y no es lo que se mide. Las cuentas se crean con la misma
 * contraseña hasheada con bcrypt, así que también se puede entrar a mano.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { BcryptPasswordHasher } from '../../src/infrastructure/adapters/out/security/bcrypt-password-hasher.js';
import { PostgresDatabase } from '../../src/infrastructure/adapters/out/persistence/postgres-database.js';
import { aplicarMigraciones } from '../migrate.js';

const escribir = (...partes) =>
  process.stdout.write(`${partes.join(' ')}
`);

export const CONTRASENA_DE_CARGA = 'Carga1234';
export const CENTRO = Object.freeze({ lat: -34.6037, lng: -58.3816 });
export const EMAIL_ADMIN = 'admin@carga.test';

// Zona de demanda que cubre el centro de la ciudad (≈ 8 km × 8 km).
const POLIGONO_ZONA =
  'POLYGON((-58.43 -34.64, -58.33 -34.64, -58.33 -34.57, -58.43 -34.57, -58.43 -34.64))';

function leerArgumentos() {
  const { values } = parseArgs({
    options: {
      choferes: { type: 'string', default: '500' },
      pasajeros: { type: 'string', default: '20' },
      viajes: { type: 'string', default: '200000' },
    },
  });

  return {
    choferes: Number(values.choferes),
    pasajeros: Number(values.pasajeros),
    viajes: Number(values.viajes),
  };
}

export async function prepararDatos(baseDeDatos, { choferes, pasajeros, viajes }) {
  const credencial = await new BcryptPasswordHasher({ costo: 4 }).hashear(CONTRASENA_DE_CARGA);
  const ahora = new Date();
  const ids = {
    admin: randomUUID(),
    zona: randomUUID(),
    tarifa: randomUUID(),
    regla: randomUUID(),
  };

  await aplicarMigraciones(baseDeDatos);
  await baseDeDatos.query(
    `TRUNCATE TABLE ofertas, cobros_simulados, claves_idempotencia, ubicaciones_vigentes,
       vehiculos, cotizaciones, viajes, choferes, reglas_multiplicador, tarifas,
       zonas_de_demanda, usuarios CASCADE`,
  );

  await baseDeDatos.query(
    `INSERT INTO usuarios (id, email, nombre, credencial, rol, creado_en)
     VALUES ($1, $2, 'Admin de carga', $3, 'ADMINISTRADOR', $4)`,
    [ids.admin, EMAIL_ADMIN, credencial, ahora],
  );

  // Choferes habilitados y disponibles, cada uno con su vehículo (patente AA000AA).
  await baseDeDatos.query(
    `INSERT INTO usuarios (id, email, nombre, credencial, rol, creado_en)
     SELECT gen_random_uuid(), 'chofer-' || i || '@carga.test', 'Chofer ' || i, $1, 'CHOFER', $2
       FROM generate_series(1, $3) AS i`,
    [credencial, ahora, choferes],
  );
  await baseDeDatos.query(
    `INSERT INTO choferes (usuario_id, habilitado, disponible)
     SELECT id, true, true FROM usuarios WHERE rol = 'CHOFER'`,
  );
  await baseDeDatos.query(
    `INSERT INTO vehiculos (id, chofer_id, patente, marca, modelo, anio, color)
     SELECT gen_random_uuid(), u.id,
            'AA' || lpad((row_number() OVER (ORDER BY u.email) % 1000)::text, 3, '0')
              || chr(65 + ((row_number() OVER (ORDER BY u.email) / 1000) % 26)::int) || 'A',
            'Marca', 'Modelo', 2020, 'Gris'
       FROM usuarios u WHERE u.rol = 'CHOFER'`,
  );
  await baseDeDatos.query(
    `INSERT INTO usuarios (id, email, nombre, credencial, rol, creado_en)
     SELECT gen_random_uuid(), 'pasajero-' || i || '@carga.test', 'Pasajero ' || i, $1,
            'PASAJERO', $2
       FROM generate_series(1, $3) AS i`,
    [credencial, ahora, pasajeros],
  );

  await baseDeDatos.query(
    `INSERT INTO zonas_de_demanda (id, nombre, area, creada_en)
     VALUES ($1, 'Centro (carga)', ST_GeogFromText($2), $3)`,
    [ids.zona, `SRID=4326;${POLIGONO_ZONA}`, new Date(ahora.getTime() - 60_000)],
  );
  await baseDeDatos.query(
    `INSERT INTO tarifas (id, base_centavos, por_km_centavos, por_minuto_centavos,
       precio_maximo_centavos, creada_en)
     VALUES ($1, 100000, 50000, 2000, 1000000, $2)`,
    [ids.tarifa, new Date(ahora.getTime() - 60_000)],
  );
  await baseDeDatos.query(
    `UPDATE tarifas SET estado = 'PUBLICADA', publicada_por_id = $2, vigente_desde = NOW()
      WHERE id = $1`,
    [ids.tarifa, ids.admin],
  );
  await baseDeDatos.query(
    `INSERT INTO reglas_multiplicador (id, umbral_inferior, umbral_superior,
       multiplicador_minimo, multiplicador_maximo, escala_multiplicador, creada_en)
     VALUES ($1, 0.50, 3.00, 1.00, 2.00, 2, $2)`,
    [ids.regla, new Date(ahora.getTime() - 60_000)],
  );
  await baseDeDatos.query(
    `UPDATE reglas_multiplicador
        SET estado = 'PUBLICADA', publicada_por_id = $2, vigente_desde = NOW(),
            motivo = 'Regla para la medición de carga'
      WHERE id = $1`,
    [ids.regla, ids.admin],
  );

  // Historial para la simulación: una cotización y un viaje FINALIZADO por fila,
  // repartidos en los últimos 30 días, con demanda y recorridos variados.
  await baseDeDatos.query(
    `WITH datos AS (
       SELECT gen_random_uuid() AS cotizacion_id,
              gen_random_uuid() AS viaje_id,
              (SELECT id FROM usuarios WHERE rol = 'PASAJERO' ORDER BY email LIMIT 1) AS pasajero_id,
              (SELECT id FROM usuarios WHERE rol = 'CHOFER' ORDER BY email LIMIT 1) AS chofer_id,
              (i % 13) AS solicitudes,
              (i % 7) AS choferes,
              1000 + (i * 37 % 9000) AS distancia,
              300 + (i * 17 % 1200) AS tiempo,
              NOW() - make_interval(secs => (i * 13 % 2592000)) AS cierre
         FROM generate_series(1, $1) AS i
     ), cotizaciones_nuevas AS (
       INSERT INTO cotizaciones (id, pasajero_id, origen_lat, origen_lng, destino_lat,
         destino_lng, distancia_estimada_m, tiempo_estimado_s, zona_id, solicitudes_usadas,
         choferes_disponibles_usados, regla_id, regla_version, tarifa_id, tarifa_version,
         multiplicador, precio_centavos, calculada_en, vence_en, estado)
       SELECT cotizacion_id, pasajero_id, -34.6037, -58.3816, -34.6083, -58.3712, distancia,
              tiempo, $2, solicitudes, choferes, $3, 1, $4, 1, 1.0000, 250000,
              cierre - interval '20 minutes', cierre - interval '15 minutes', 'CONFIRMADA'
         FROM datos
       RETURNING 1
     )
     INSERT INTO viajes (id, pasajero_id, origen_lat, origen_lng, destino_lat, destino_lng,
       distancia_estimada_m, precio_fijado_centavos, cotizacion_id, multiplicador_fijado,
       chofer_id, estado, solicitado_en, asignado_en, iniciado_en, cerrado_en,
       distancia_real_m, tiempo_real_s, tarifa_final_centavos)
     SELECT viaje_id, pasajero_id, -34.6037, -58.3816, -34.6083, -58.3712, distancia, 250000,
            cotizacion_id, 1.0000, chofer_id, 'FINALIZADO', cierre - interval '19 minutes',
            cierre - interval '18 minutes', cierre - interval '15 minutes', cierre,
            distancia, tiempo, 250000
       FROM datos`,
    [viajes, ids.zona, ids.regla, ids.tarifa],
  );

  await baseDeDatos.query('ANALYZE');

  const { rows } = await baseDeDatos.query(
    `SELECT (SELECT count(*) FROM choferes)::int AS choferes,
            (SELECT count(*) FROM usuarios WHERE rol = 'PASAJERO')::int AS pasajeros,
            (SELECT count(*) FROM viajes WHERE estado = 'FINALIZADO')::int AS viajes`,
  );
  return rows[0];
}

async function principal() {
  const url = process.env.TEST_DATABASE_URL;

  if (!url) {
    throw new Error('Definí TEST_DATABASE_URL: este script borra las tablas.');
  }

  const baseDeDatos = new PostgresDatabase({
    connectionString: url,
    max: 2,
    connectionTimeoutMs: 5000,
    statementTimeoutMs: 600_000,
  });

  try {
    const inicio = performance.now();
    const totales = await prepararDatos(baseDeDatos, leerArgumentos());
    escribir(
      `Datos listos en ${Math.round(performance.now() - inicio)} ms:`,
      JSON.stringify(totales),
    );
  } finally {
    await baseDeDatos.cerrar();
  }
}

const ejecucionDirecta =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (ejecucionDirecta) {
  await principal();
}
