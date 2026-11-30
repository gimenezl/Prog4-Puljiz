import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as esperar } from 'node:timers/promises';

import express from 'express';
import pino from 'pino';

import { createHttpApp } from '../../src/infrastructure/adapters/in/http/app.js';
import { startHttpServer } from '../../src/infrastructure/lifecycle/http-server.js';
import { createShutdownHandler } from '../../src/infrastructure/lifecycle/shutdown.js';
import { FixedClock } from '../../src/infrastructure/adapters/out/clock/fixed-clock.js';
import { CanalSse } from '../../src/infrastructure/realtime/canal-sse.js';

const logger = pino({ level: 'silent' });

test('SIGTERM cierra HTTP y recursos una sola vez', async () => {
  const app = createHttpApp({
    logger,
    readinessCheck: async () => ({ baseDeDatos: { ok: true } }),
  });
  const servidor = await startHttpServer({
    app,
    host: '127.0.0.1',
    port: 0,
    logger,
  });

  let cierres = 0;
  const shutdown = createShutdownHandler({
    servidor,
    cerrarRecursos: async () => {
      cierres += 1;
    },
    logger,
    timeoutMs: 1000,
  });

  await Promise.all([shutdown('SIGTERM'), shutdown('SIGTERM')]);

  assert.equal(cierres, 1);
  assert.equal(servidor.listening, false);
});

test('el apagado espera a que termine un pedido lento en curso', async () => {
  const app = express();
  let marcarInicio;
  const pedidoIniciado = new Promise((resolver) => {
    marcarInicio = resolver;
  });

  app.get('/lento', async (_req, res) => {
    marcarInicio();
    await esperar(150);
    res.json({ estado: 'completado' });
  });

  const servidor = await startHttpServer({
    app,
    host: '127.0.0.1',
    port: 0,
    logger,
  });
  const url = `http://127.0.0.1:${servidor.address().port}/lento`;

  let recursosCerrados = 0;
  const shutdown = createShutdownHandler({
    servidor,
    cerrarRecursos: async () => {
      recursosCerrados += 1;
    },
    logger,
    timeoutMs: 2000,
  });

  const respuestaPendiente = fetch(url);
  await pedidoIniciado;

  const apagado = shutdown('SIGTERM');

  const resultadoCarrera = await Promise.race([
    apagado.then(() => 'cerrado'),
    esperar(50).then(() => 'esperando'),
  ]);
  assert.equal(resultadoCarrera, 'esperando', 'el cierre no debe adelantarse al pedido lento');

  const respuesta = await respuestaPendiente;
  assert.equal(respuesta.status, 200);
  assert.deepEqual(await respuesta.json(), { estado: 'completado' });

  await apagado;
  assert.equal(recursosCerrados, 1);
  assert.equal(servidor.listening, false);
});

test('el apagado corta los streams SSE primero y no espera al tiempo límite', async () => {
  const canal = new CanalSse({ reloj: new FixedClock(new Date()) });
  const app = express();
  app.get('/eventos', (_req, res) =>
    canal.conectar({ usuarioId: 'u', res, marca: 0, snapshot: {} }),
  );

  const servidor = await startHttpServer({ app, host: '127.0.0.1', port: 0, logger });
  const shutdown = createShutdownHandler({
    servidor,
    cerrarConexionesEnVivo: () => canal.cerrarTodas(),
    logger,
    timeoutMs: 5000,
  });

  const respuesta = await fetch(`http://127.0.0.1:${servidor.address().port}/eventos`);
  assert.equal(respuesta.status, 200);
  const cuerpo = respuesta.text();

  const inicio = performance.now();
  await shutdown('SIGTERM');

  // Sin cerrar el stream, server.close esperaría los 5 s del tiempo límite.
  assert.ok(performance.now() - inicio < 1000);
  assert.match(await cuerpo, /event: cierre/);
  assert.equal(servidor.listening, false);
});

test('startHttpServer rechaza si el puerto ya está ocupado', async (t) => {
  const app = createHttpApp({
    logger,
    readinessCheck: async () => ({ baseDeDatos: { ok: true } }),
  });
  const primero = await startHttpServer({
    app,
    host: '127.0.0.1',
    port: 0,
    logger,
  });
  t.after(async () => {
    const shutdown = createShutdownHandler({ servidor: primero, logger, timeoutMs: 1000 });
    await shutdown('SIGTERM');
  });

  await assert.rejects(
    startHttpServer({
      app,
      host: '127.0.0.1',
      port: primero.address().port,
      logger,
    }),
    (error) => error.code === 'EADDRINUSE',
  );
});
