/**
 * Medición de carga (docs/mediciones.md §2, ADR-0008).
 *
 *   TEST_DATABASE_URL=postgresql://admin:password@127.0.0.1:5433/proy_db_test \
 *     node scripts/carga/medir-carga.js --escenarios base,ingenua,final --repeticiones 3
 *
 * Antes hay que preparar la base con `scripts/carga/preparar-datos.js`.
 *
 * Por cada corrida:
 * 1. limpia lo que dejaron las corridas anteriores y arranca un servidor nuevo
 *    (proceso aparte: el generador no comparte el event loop con lo medido);
 * 2. arranca la carga: 500 choferes (ubicación + ofertas cada 2 s), 20 pasajeros
 *    pidiendo viajes, un sondeo de `GET /health` cada 50 ms y, en los escenarios
 *    `ingenua` y `final`, una simulación de regla cada 5 s;
 * 3. descarta el calentamiento, reinicia las métricas del servidor y mide la ventana;
 * 4. guarda latencias (p50/p95/p99/máx), req/s, tiempo hasta asignación,
 *    errores y el event loop y la memoria del servidor.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { SystemClock } from '../../src/infrastructure/adapters/out/clock/system-clock.js';
import { PostgresDatabase } from '../../src/infrastructure/adapters/out/persistence/postgres-database.js';
import { JwtTokenService } from '../../src/infrastructure/adapters/out/security/jwt-token-service.js';
import { CENTRO, EMAIL_ADMIN } from './preparar-datos.js';

const RAIZ = path.resolve(import.meta.dirname, '../..');
const JWT_SECRET = 'secreto-solo-para-la-medicion-de-carga-de-32-caracteres';
const REGLA_PROPUESTA = {
  umbralInferior: '0.5',
  umbralSuperior: '2.5',
  multiplicadorMinimo: '1',
  multiplicadorMaximo: '2.5',
  escalaMultiplicador: 2,
};
const ESTRATEGIA_POR_ESCENARIO = { base: null, ingenua: 'BLOQUEANTE', final: 'WORKER' };

const escribir = (...partes) =>
  process.stdout.write(`${partes.join(' ')}
`);
const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

function leerArgumentos() {
  const { values } = parseArgs({
    options: {
      escenarios: { type: 'string', default: 'base,ingenua,final' },
      repeticiones: { type: 'string', default: '3' },
      duracion: { type: 'string', default: '40' },
      calentamiento: { type: 'string', default: '5' },
      'periodo-chofer': { type: 'string', default: '2000' },
      'periodo-simulacion': { type: 'string', default: '5000' },
      puerto: { type: 'string', default: '3200' },
      salida: { type: 'string', default: 'docs/mediciones-carga.json' },
    },
  });

  return {
    escenarios: values.escenarios.split(',').map((e) => e.trim()),
    repeticiones: Number(values.repeticiones),
    duracionMs: Number(values.duracion) * 1000,
    calentamientoMs: Number(values.calentamiento) * 1000,
    periodoChoferMs: Number(values['periodo-chofer']),
    periodoSimulacionMs: Number(values['periodo-simulacion']),
    puerto: Number(values.puerto),
    salida: path.resolve(RAIZ, values.salida),
  };
}

function percentil(ordenados, p) {
  if (ordenados.length === 0) return null;
  const indice = Math.min(ordenados.length - 1, Math.ceil((p / 100) * ordenados.length) - 1);
  return Math.round(ordenados[Math.max(0, indice)] * 10) / 10;
}

function resumir(valores) {
  const ordenados = [...valores].sort((a, b) => a - b);
  return {
    n: ordenados.length,
    p50: percentil(ordenados, 50),
    p95: percentil(ordenados, 95),
    p99: percentil(ordenados, 99),
    max: percentil(ordenados, 100),
  };
}

/** Lleva las latencias y los errores de la ventana de medición. */
class Registro {
  midiendo = false;
  latencias = new Map();
  errores = new Map();
  completadas = 0;
  asignaciones = [];
  sinAsignar = 0;

  anotar(categoria, ms, status) {
    if (!this.midiendo) return;
    this.completadas += 1;
    if (!this.latencias.has(categoria)) this.latencias.set(categoria, []);
    this.latencias.get(categoria).push(ms);

    if (status >= 400) {
      const clave = `${categoria} ${status}`;
      this.errores.set(clave, (this.errores.get(clave) ?? 0) + 1);
    }
  }
}

function crearCliente(urlBase, registro) {
  return async function pedir(categoria, metodo, ruta, { token, cuerpo, cabeceras = {} } = {}) {
    const inicio = performance.now();
    let status;
    let datos = null;

    try {
      const respuesta = await fetch(`${urlBase}${ruta}`, {
        method: metodo,
        headers: {
          ...(cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...cabeceras,
        },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      });
      status = respuesta.status;
      const texto = await respuesta.text();
      datos = texto ? JSON.parse(texto) : null;
    } catch {
      status = 599; // error de red
    }

    registro.anotar(categoria, performance.now() - inicio, status);
    return { status, datos };
  };
}

function puntoCerca(centro, radioGrados) {
  return {
    lat: centro.lat + (Math.random() * 2 - 1) * radioGrados,
    lng: centro.lng + (Math.random() * 2 - 1) * radioGrados,
  };
}

async function limpiarCorridasAnteriores(baseDeDatos, marca) {
  await baseDeDatos.query('UPDATE choferes SET viaje_activo_id = NULL, disponible = true');
  await baseDeDatos.query('DELETE FROM ofertas');
  await baseDeDatos.query('DELETE FROM claves_idempotencia');
  await baseDeDatos.query(
    'DELETE FROM cobros_simulados WHERE viaje_id IN (SELECT id FROM viajes WHERE solicitado_en >= $1)',
    [marca],
  );
  await baseDeDatos.query('DELETE FROM viajes WHERE solicitado_en >= $1', [marca]);
  await baseDeDatos.query('DELETE FROM cotizaciones WHERE calculada_en >= $1', [marca]);
  await baseDeDatos.query('DELETE FROM ubicaciones_vigentes');
}

async function arrancarServidor({ puerto, databaseUrl }) {
  const servidor = spawn(process.execPath, ['src/main.js'], {
    cwd: RAIZ,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(puerto),
      LOG_LEVEL: 'warn',
      ADAPTERS_MODE: 'real',
      DATABASE_URL: databaseUrl,
      DATABASE_SSL: 'false',
      DATABASE_POOL_MAX: '20',
      JWT_SECRET,
      // Todos los clientes simulados salen de 127.0.0.1: los límites por IP
      // los bloquearían entre sí. Se suben solo para esta medición.
      RATE_LIMIT_MAX: '10000000',
      VIAJES_RATE_LIMIT_MAX: '10000000',
      SIMULACION_PERMITIR_BLOQUEANTE: 'true',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  const urlBase = `http://127.0.0.1:${puerto}`;
  for (let intento = 0; intento < 100; intento += 1) {
    try {
      if ((await fetch(`${urlBase}/ready`)).ok) return { servidor, urlBase };
    } catch {
      // todavía no escucha
    }
    await esperar(100);
  }

  servidor.kill();
  throw new Error('El servidor no quedó listo.');
}

async function detenerServidor(servidor) {
  const salida = new Promise((resolver) => servidor.once('exit', resolver));
  servidor.kill('SIGTERM');
  await Promise.race([salida, esperar(10_000)]);
  if (servidor.exitCode === null) servidor.kill('SIGKILL');
}

async function emitirTokens(baseDeDatos) {
  const servicio = new JwtTokenService({
    secreto: JWT_SECRET,
    minutosDeVida: 240,
    reloj: new SystemClock(),
  });
  const { rows } = await baseDeDatos.query(
    `SELECT id, rol, email FROM usuarios WHERE email LIKE '%@carga.test' ORDER BY email`,
  );
  const firmar = async (fila) =>
    (await servicio.firmar({ usuarioId: fila.id, rol: fila.rol })).token;

  return {
    admin: await firmar(rows.find((fila) => fila.email === EMAIL_ADMIN)),
    choferes: await Promise.all(rows.filter((f) => f.rol === 'CHOFER').map(firmar)),
    pasajeros: await Promise.all(rows.filter((f) => f.rol === 'PASAJERO').map(firmar)),
  };
}

/** Un chofer: cada `periodo` envía su ubicación, mira sus ofertas y acepta. */
async function chofer({ pedir, token, periodo, activo }) {
  await esperar(Math.random() * periodo);

  while (activo.valor) {
    const inicio = performance.now();
    await pedir('ubicacion', 'PUT', '/choferes/yo/ubicacion', {
      token,
      cuerpo: puntoCerca(CENTRO, 0.02),
    });
    const { datos } = await pedir('ofertas', 'GET', '/ofertas', { token });

    for (const oferta of datos?.ofertas ?? []) {
      const aceptada = await pedir('aceptar', 'POST', `/ofertas/${oferta.id}/aceptar`, { token });
      if (aceptada.status !== 200) continue;

      const viajeId = oferta.viajeId;
      await pedir('recorrido', 'POST', `/viajes/${viajeId}/en-camino`, { token });
      await pedir('recorrido', 'POST', `/viajes/${viajeId}/iniciar`, { token });
      await pedir('recorrido', 'POST', `/viajes/${viajeId}/finalizar`, {
        token,
        cabeceras: { 'idempotency-key': randomUUID() },
      });
    }

    await esperar(Math.max(0, periodo - (performance.now() - inicio)));
  }
}

/** Un pasajero: cotiza, confirma y mide cuánto tarda en quedar asignado. */
async function pasajero({ pedir, token, registro, activo }) {
  await esperar(Math.random() * 3000);

  while (activo.valor) {
    const origen = puntoCerca(CENTRO, 0.01);
    const cotizacion = await pedir('cotizar', 'POST', '/cotizaciones', {
      token,
      cuerpo: { origen, destino: puntoCerca(origen, 0.02) },
    });
    if (cotizacion.status !== 201) {
      await esperar(1000);
      continue;
    }

    const confirmacion = await pedir(
      'confirmar',
      'POST',
      `/cotizaciones/${cotizacion.datos.cotizacion.id}/confirmar`,
      { token, cuerpo: {}, cabeceras: { 'idempotency-key': randomUUID() } },
    );
    if (confirmacion.status !== 201) {
      await esperar(1000);
      continue;
    }

    const viajeId = confirmacion.datos.viaje.id;
    const confirmadoEn = performance.now();
    let estado = 'SOLICITADO';

    while (activo.valor && estado === 'SOLICITADO' && performance.now() - confirmadoEn < 20_000) {
      await esperar(100);
      const consulta = await pedir('consultar-viaje', 'GET', `/viajes/${viajeId}`, { token });
      estado = consulta.datos?.viaje?.estado ?? estado;
    }

    if (registro.midiendo) {
      if (estado !== 'SOLICITADO' && estado !== 'SIN_CHOFERES_DISPONIBLES') {
        registro.asignaciones.push(performance.now() - confirmadoEn);
      } else {
        registro.sinAsignar += 1;
      }
    }

    if (estado === 'SOLICITADO') {
      await pedir('cancelar', 'POST', `/viajes/${viajeId}/cancelar`, {
        token,
        cuerpo: { motivo: 'Fin de la espera en la medición' },
      });
    }

    await esperar(500);
  }
}

/** Sondeo del endpoint liviano. */
async function sondeo({ pedir, activo }) {
  while (activo.valor) {
    const inicio = performance.now();
    await pedir('health', 'GET', '/health');
    await esperar(Math.max(0, 50 - (performance.now() - inicio)));
  }
}

/** El administrador simula una regla cada `periodo`. */
async function administrador({ pedir, token, estrategia, periodo, activo, duraciones }) {
  while (activo.valor) {
    const inicio = performance.now();
    const ahora = Date.now();
    const respuesta = await pedir('simulacion', 'POST', '/admin/simulaciones/regla-multiplicador', {
      token,
      cuerpo: {
        regla: REGLA_PROPUESTA,
        desde: new Date(ahora - 31 * 86_400_000).toISOString(),
        hasta: new Date(ahora + 86_400_000).toISOString(),
        estrategia,
      },
    });
    if (respuesta.status === 200) {
      duraciones.push({
        calculoMs: respuesta.datos.simulacion.duracionMs,
        viajes: respuesta.datos.simulacion.viajes,
      });
    }
    await esperar(Math.max(0, periodo - (performance.now() - inicio)));
  }
}

async function correr({ escenario, repeticion, opciones, baseDeDatos, databaseUrl, marca }) {
  await limpiarCorridasAnteriores(baseDeDatos, marca);
  const { servidor, urlBase } = await arrancarServidor({ puerto: opciones.puerto, databaseUrl });
  const registro = new Registro();
  const pedir = crearCliente(urlBase, registro);
  const tokens = await emitirTokens(baseDeDatos);
  const activo = { valor: true };
  const duracionesSimulacion = [];

  try {
    const tareas = [
      ...tokens.choferes.map((token) =>
        chofer({ pedir, token, periodo: opciones.periodoChoferMs, activo }),
      ),
      ...tokens.pasajeros.map((token) => pasajero({ pedir, token, registro, activo })),
      sondeo({ pedir, activo }),
    ];
    const estrategia = ESTRATEGIA_POR_ESCENARIO[escenario];
    if (estrategia) {
      tareas.push(
        administrador({
          pedir,
          token: tokens.admin,
          estrategia,
          periodo: opciones.periodoSimulacionMs,
          activo,
          duraciones: duracionesSimulacion,
        }),
      );
    }

    await esperar(opciones.calentamientoMs);
    await pedir('metricas', 'POST', '/admin/metricas/reiniciar', { token: tokens.admin });
    registro.midiendo = true;
    const inicio = performance.now();

    await esperar(opciones.duracionMs);

    registro.midiendo = false;
    const ventanaS = (performance.now() - inicio) / 1000;
    const servidorMetricas = (
      await pedir('metricas', 'GET', '/admin/metricas', { token: tokens.admin })
    ).datos?.metricas;

    activo.valor = false;
    await Promise.race([Promise.allSettled(tareas), esperar(25_000)]);

    const latencias = Object.fromEntries(
      [...registro.latencias].map(([categoria, valores]) => [categoria, resumir(valores)]),
    );

    return {
      escenario,
      repeticion,
      ventanaS: Math.round(ventanaS * 10) / 10,
      reqPorSegundo: Math.round(registro.completadas / ventanaS),
      latenciasMs: latencias,
      asignacionMs: { ...resumir(registro.asignaciones), sinAsignar: registro.sinAsignar },
      errores: Object.fromEntries(registro.errores),
      simulaciones: duracionesSimulacion,
      servidor: servidorMetricas,
    };
  } finally {
    activo.valor = false;
    await detenerServidor(servidor);
  }
}

async function principal() {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('Definí TEST_DATABASE_URL (la base que preparó preparar-datos.js).');
  }

  const opciones = leerArgumentos();
  const baseDeDatos = new PostgresDatabase({
    connectionString: databaseUrl,
    max: 2,
    connectionTimeoutMs: 5000,
    statementTimeoutMs: 60_000,
  });
  const marca = new Date();
  const corridas = [];

  try {
    for (let repeticion = 1; repeticion <= opciones.repeticiones; repeticion += 1) {
      for (const escenario of opciones.escenarios) {
        escribir(`Corrida ${repeticion}/${opciones.repeticiones}: ${escenario}…`);
        const corrida = await correr({
          escenario,
          repeticion,
          opciones,
          baseDeDatos,
          databaseUrl,
          marca,
        });
        corridas.push(corrida);
        const l = corrida.latenciasMs;
        escribir(
          `  ${corrida.reqPorSegundo} req/s | health p99 ${l.health?.p99} ms | ubicación p95 ${l.ubicacion?.p95} ms | asignación p95 ${corrida.asignacionMs.p95} ms | event loop máx ${corrida.servidor?.eventLoop.maxMs} ms`,
        );
      }
    }
  } finally {
    await baseDeDatos.cerrar();
  }

  const resultado = {
    fecha: new Date().toISOString(),
    entorno: {
      cpu: os.cpus()[0].model,
      hilos: os.cpus().length,
      memoriaGiB: Math.round(os.totalmem() / 2 ** 30),
      so: `${os.type()} ${os.release()}`,
      node: process.version,
    },
    opciones: { ...opciones, salida: path.relative(RAIZ, opciones.salida) },
    corridas,
  };

  await mkdir(path.dirname(opciones.salida), { recursive: true });
  await writeFile(opciones.salida, `${JSON.stringify(resultado, null, 2)}\n`);
  escribir(`Resultados en ${path.relative(RAIZ, opciones.salida)}`);
}

await principal();
