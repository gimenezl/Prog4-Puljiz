/**
 * Prepara la base para la demo (README, sección «Demo»).
 *
 *   docker compose -f compose.yaml -f compose.demo.yaml exec app \
 *     node scripts/demo/preparar.js --confirmar
 *
 * BORRA todas las tablas y carga datos de la Ciudad de Buenos Aires:
 * - las cuentas del seed (admin@prog4.test, soporte@prog4.test, …);
 * - 500 choferes habilitados, con su auto, y 30 pasajeros;
 * - tres zonas (Microcentro, Palermo, Belgrano), una tarifa y una regla;
 * - un historial de viajes finalizados de la última semana, para los reportes
 *   de Python y la simulación de reglas.
 *
 * Los precios del historial se calculan con las mismas funciones del dominio
 * que usa la cotización, así son coherentes con la regla publicada.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { calcularMultiplicador } from '../../src/domain/services/multiplicador.js';
import { calcularPrecio } from '../../src/domain/services/precio.js';
import { BcryptPasswordHasher } from '../../src/infrastructure/adapters/out/security/bcrypt-password-hasher.js';
import { PostgresDatabase } from '../../src/infrastructure/adapters/out/persistence/postgres-database.js';
import { aplicarMigraciones } from '../migrate.js';
import { CONTRASENA_DEMO, ZONAS, choferes, pasajeros, poligonoWkt } from './datos.js';

const escribir = (...partes) => process.stdout.write(`${partes.join(' ')}\n`);

export const TARIFA_DEMO = Object.freeze({
  baseCentavos: 120000, // $1.200 de bajada de bandera
  porKmCentavos: 45000, // $450 por kilómetro
  porMinutoCentavos: 6000, // $60 por minuto
  precioMaximoCentavos: 3000000, // tope de $30.000 por viaje
});

export const REGLA_DEMO = Object.freeze({
  formula: 'LINEAL_POR_TRAMOS',
  umbralInferior: '0.5',
  umbralSuperior: '3',
  multiplicadorMinimo: '1',
  multiplicadorMaximo: '2',
  escalaMultiplicador: 2,
});

// Cuentas del seed: las mismas credenciales que documenta el README.
const CUENTAS_FIJAS = [
  ['ADMINISTRADOR', 'admin@prog4.test', 'Administración', 'Admin1234!'],
  ['OPERADOR_SOPORTE', 'soporte@prog4.test', 'Mesa de ayuda', 'Soporte1234!'],
  ['PASAJERO', 'pasajero@prog4.test', 'Carolina Benítez', 'Pasajero1234!'],
  ['CHOFER', 'chofer1@prog4.test', 'Jorge Ferreyra', 'Chofer1234!'],
  ['CHOFER', 'chofer2@prog4.test', 'Hugo Domínguez', 'Chofer1234!'],
];

// Viajes de la última semana por zona. Palermo, con menos choferes, tiene más
// viajes con multiplicador.
const HISTORIAL = [
  { zona: 'microcentro', viajes: 1200, choferes: [6, 14] },
  { zona: 'palermo', viajes: 900, choferes: [1, 5] },
  { zona: 'belgrano', viajes: 500, choferes: [3, 9] },
];

function centroDe({ sur, norte, oeste, este }) {
  return { lat: (sur + norte) / 2, lng: (oeste + este) / 2 };
}

async function insertarUsuarios(baseDeDatos, filas) {
  await baseDeDatos.query(
    `INSERT INTO usuarios (id, email, nombre, credencial, rol, creado_en)
     SELECT * FROM unnest($1::uuid[], $2::varchar[], $3::varchar[], $4::text[], $5::varchar[], $6::timestamptz[])`,
    [
      filas.map((f) => f.id),
      filas.map((f) => f.email),
      filas.map((f) => f.nombre),
      filas.map((f) => f.credencial),
      filas.map((f) => f.rol),
      filas.map(() => new Date()),
    ],
  );
}

export async function prepararDemo(baseDeDatos) {
  // Costo 4: la demo hace 500 logins y bcrypt 12 tardaría minutos. Solo para la demo.
  const hasher = new BcryptPasswordHasher({ costo: 4 });
  const credencialDemo = await hasher.hashear(CONTRASENA_DEMO);

  await aplicarMigraciones(baseDeDatos);
  await baseDeDatos.query(
    `TRUNCATE TABLE puntos_recorrido, ofertas, cobros_simulados, claves_idempotencia,
       ubicaciones_vigentes, vehiculos, cotizaciones, viajes, choferes, reglas_multiplicador,
       tarifas, zonas_de_demanda, usuarios CASCADE`,
  );

  const fijas = await Promise.all(
    CUENTAS_FIJAS.map(async ([rol, email, nombre, contrasena]) => ({
      id: randomUUID(),
      rol,
      email,
      nombre,
      credencial: await hasher.hashear(contrasena),
    })),
  );
  const listaChoferes = choferes(500).map((c) => ({
    ...c,
    id: randomUUID(),
    rol: 'CHOFER',
    credencial: credencialDemo,
  }));
  const listaPasajeros = pasajeros(30).map((p) => ({
    ...p,
    id: randomUUID(),
    rol: 'PASAJERO',
    credencial: credencialDemo,
  }));

  await insertarUsuarios(baseDeDatos, [...fijas, ...listaChoferes, ...listaPasajeros]);

  const todosLosChoferes = [...fijas.filter((f) => f.rol === 'CHOFER'), ...listaChoferes];
  await baseDeDatos.query(
    `INSERT INTO choferes (usuario_id, habilitado, disponible)
     SELECT unnest($1::uuid[]), true, true`,
    [todosLosChoferes.map((c) => c.id)],
  );

  const vehiculosFijos = [
    { patente: 'AE418KB', marca: 'Chevrolet', modelo: 'Onix', anio: 2021, color: 'Gris plata' },
    { patente: 'OHM241', marca: 'Fiat', modelo: 'Siena', anio: 2015, color: 'Blanco' },
  ];
  const vehiculos = todosLosChoferes.map((c, i) => ({
    choferId: c.id,
    ...(c.vehiculo ?? vehiculosFijos[i]),
  }));
  await baseDeDatos.query(
    `INSERT INTO vehiculos (id, chofer_id, patente, marca, modelo, anio, color)
     SELECT gen_random_uuid(), * FROM unnest($1::uuid[], $2::varchar[], $3::varchar[],
       $4::varchar[], $5::smallint[], $6::varchar[])`,
    [
      vehiculos.map((v) => v.choferId),
      vehiculos.map((v) => v.patente),
      vehiculos.map((v) => v.marca),
      vehiculos.map((v) => v.modelo),
      vehiculos.map((v) => v.anio),
      vehiculos.map((v) => v.color),
    ],
  );

  const admin = fijas.find((f) => f.rol === 'ADMINISTRADOR');
  const hace = (ms) => new Date(Date.now() - ms);
  const idsZona = {};

  for (const [clave, zona] of Object.entries(ZONAS)) {
    idsZona[clave] = zona.id;
    await baseDeDatos.query(
      `INSERT INTO zonas_de_demanda (id, nombre, area, creada_en)
       VALUES ($1, $2, ST_GeogFromText($3), $4)`,
      [idsZona[clave], zona.nombre, `SRID=4326;${poligonoWkt(zona)}`, hace(30 * 86_400_000)],
    );
  }

  const tarifaId = randomUUID();
  const reglaId = randomUUID();
  await baseDeDatos.query(
    `INSERT INTO tarifas (id, base_centavos, por_km_centavos, por_minuto_centavos,
       precio_maximo_centavos, creada_en)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      tarifaId,
      TARIFA_DEMO.baseCentavos,
      TARIFA_DEMO.porKmCentavos,
      TARIFA_DEMO.porMinutoCentavos,
      TARIFA_DEMO.precioMaximoCentavos,
      hace(30 * 86_400_000),
    ],
  );
  await baseDeDatos.query(
    `UPDATE tarifas SET estado = 'PUBLICADA', publicada_por_id = $2, vigente_desde = NOW()
      WHERE id = $1`,
    [tarifaId, admin.id],
  );
  await baseDeDatos.query(
    `INSERT INTO reglas_multiplicador (id, umbral_inferior, umbral_superior,
       multiplicador_minimo, multiplicador_maximo, escala_multiplicador, creada_en)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      reglaId,
      REGLA_DEMO.umbralInferior,
      REGLA_DEMO.umbralSuperior,
      REGLA_DEMO.multiplicadorMinimo,
      REGLA_DEMO.multiplicadorMaximo,
      REGLA_DEMO.escalaMultiplicador,
      hace(30 * 86_400_000),
    ],
  );
  await baseDeDatos.query(
    `UPDATE reglas_multiplicador
        SET estado = 'PUBLICADA', publicada_por_id = $2, vigente_desde = NOW(),
            motivo = 'Regla inicial de la temporada'
      WHERE id = $1`,
    [reglaId, admin.id],
  );

  // Historial: precio y multiplicador calculados con las funciones del dominio.
  let total = 0;
  for (const {
    zona,
    viajes,
    choferes: [minChoferes, maxChoferes],
  } of HISTORIAL) {
    const centro = centroDe(ZONAS[zona]);
    const filas = [];

    for (let i = 0; i < viajes; i += 1) {
      const solicitudes = 1 + ((i * 7) % 18);
      const disponibles = minChoferes + ((i * 5) % (maxChoferes - minChoferes + 1));
      const distanciaM = 1200 + ((i * 377) % 7800);
      const tiempoS = Math.round(distanciaM / (30 / 3.6)); // 30 km/h promedio
      const multiplicador = calcularMultiplicador({
        regla: REGLA_DEMO,
        solicitudes,
        choferesDisponibles: disponibles,
      });
      const precio = calcularPrecio({ tarifa: TARIFA_DEMO, distanciaM, tiempoS, multiplicador });
      const cierre = hace(((i * 7919) % (7 * 86_400)) * 1000 + 3_600_000);

      filas.push({
        cotizacionId: randomUUID(),
        viajeId: randomUUID(),
        pasajeroId: listaPasajeros[i % listaPasajeros.length].id,
        choferId: listaChoferes[(i * 11) % listaChoferes.length].id,
        origenLat: centro.lat + (((i * 13) % 100) - 50) / 10_000,
        origenLng: centro.lng + (((i * 17) % 100) - 50) / 10_000,
        distanciaM,
        tiempoS,
        solicitudes,
        disponibles,
        multiplicador,
        precio,
        cierre,
      });
    }

    for (let desde = 0; desde < filas.length; desde += 500) {
      const lote = filas.slice(desde, desde + 500);
      const col = (f) => lote.map(f);

      await baseDeDatos.query(
        `INSERT INTO cotizaciones (id, pasajero_id, origen_lat, origen_lng, destino_lat,
           destino_lng, distancia_estimada_m, tiempo_estimado_s, zona_id, solicitudes_usadas,
           choferes_disponibles_usados, regla_id, regla_version, tarifa_id, tarifa_version,
           multiplicador, precio_centavos, calculada_en, vence_en, estado)
         SELECT c.id, c.pasajero, c.lat, c.lng, c.lat - 0.01, c.lng + 0.01, c.dist, c.tiempo,
                $10, c.sol, c.disp, $11, 1, $12, 1, c.mult, c.precio,
                c.cierre - interval '40 minutes', c.cierre - interval '35 minutes', 'CONFIRMADA'
           FROM unnest($1::uuid[], $2::uuid[], $3::float8[], $4::float8[], $5::int[], $6::int[],
                       $7::int[], $8::int[], $9::numeric[], $13::int[], $14::timestamptz[])
             AS c(id, pasajero, lat, lng, dist, tiempo, sol, disp, mult, precio, cierre)`,
        [
          col((f) => f.cotizacionId),
          col((f) => f.pasajeroId),
          col((f) => f.origenLat),
          col((f) => f.origenLng),
          col((f) => f.distanciaM),
          col((f) => f.tiempoS),
          col((f) => f.solicitudes),
          col((f) => f.disponibles),
          col((f) => f.multiplicador),
          idsZona[zona],
          reglaId,
          tarifaId,
          col((f) => f.precio),
          col((f) => f.cierre),
        ],
      );

      await baseDeDatos.query(
        `INSERT INTO viajes (id, pasajero_id, origen_lat, origen_lng, destino_lat, destino_lng,
           distancia_estimada_m, precio_fijado_centavos, cotizacion_id, multiplicador_fijado,
           chofer_id, estado, solicitado_en, asignado_en, iniciado_en, cerrado_en,
           distancia_real_m, tiempo_real_s, tarifa_final_centavos)
         SELECT v.id, v.pasajero, v.lat, v.lng, v.lat - 0.01, v.lng + 0.01, v.dist, v.precio,
                v.cotizacion, v.mult, v.chofer, 'FINALIZADO',
                v.cierre - interval '34 minutes', v.cierre - interval '33 minutes',
                v.cierre - make_interval(secs => v.tiempo), v.cierre,
                v.dist, v.tiempo, v.precio
           FROM unnest($1::uuid[], $2::uuid[], $3::float8[], $4::float8[], $5::int[], $6::int[],
                       $7::uuid[], $8::numeric[], $9::uuid[], $10::timestamptz[], $11::int[])
             AS v(id, pasajero, lat, lng, dist, precio, cotizacion, mult, chofer, cierre, tiempo)`,
        [
          col((f) => f.viajeId),
          col((f) => f.pasajeroId),
          col((f) => f.origenLat),
          col((f) => f.origenLng),
          col((f) => f.distanciaM),
          col((f) => f.precio),
          col((f) => f.cotizacionId),
          col((f) => f.multiplicador),
          col((f) => f.choferId),
          col((f) => f.cierre),
          col((f) => f.tiempoS),
        ],
      );
    }

    total += filas.length;
  }

  await baseDeDatos.query('ANALYZE');
  return { choferes: todosLosChoferes.length, pasajeros: listaPasajeros.length + 1, viajes: total };
}

async function principal() {
  if (!process.argv.includes('--confirmar')) {
    escribir('Este script BORRA todas las tablas. Para continuar, agregá --confirmar.');
    process.exitCode = 1;
    return;
  }

  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL.');

  const baseDeDatos = new PostgresDatabase({
    connectionString: url,
    max: 2,
    connectionTimeoutMs: 5000,
    statementTimeoutMs: 120_000,
  });

  try {
    const totales = await prepararDemo(baseDeDatos);
    escribir(
      `Demo lista: ${totales.choferes} choferes, ${totales.pasajeros} pasajeros,`,
      `${totales.viajes} viajes finalizados en Microcentro, Palermo y Belgrano.`,
    );
    escribir(`Contraseña de choferes y pasajeros de la demo: ${CONTRASENA_DEMO}`);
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
