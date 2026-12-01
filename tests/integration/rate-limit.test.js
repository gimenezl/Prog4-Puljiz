import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { composeApplication } from '../../src/composition-root.js';
import { ROLES, Usuario } from '../../src/domain/entities/usuario.js';
import { loadEnv } from '../../src/infrastructure/config/env.js';
import { detenerServidor, iniciarServidor } from '../helpers/http-server.js';
import { datosDeVehiculoDePrueba } from '../helpers/vehiculos-kit.js';

const ORIGEN = { lat: -34.6037, lng: -58.3816 };
const DESTINO = { lat: -34.6083, lng: -58.3712 };

function cargarEntorno(sobrescrituras = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '3000',
    LOG_LEVEL: 'silent',
    ADAPTERS_MODE: 'fake',
    RATE_LIMIT_MAX: '1000',
    ...sobrescrituras,
  });
}

async function crearAplicacion(t, sobrescrituras) {
  const composicion = composeApplication(cargarEntorno(sobrescrituras));
  const { servidor, urlBase } = await iniciarServidor(composicion.app);

  t.after(async () => {
    await detenerServidor(servidor);
    await composicion.shutdown();
  });

  return { ...composicion, urlBase };
}

async function llamar(url, { method = 'GET', token, body, headers = {} } = {}) {
  const cabeceras = { ...headers };

  if (body !== undefined) cabeceras['content-type'] = 'application/json';
  if (token) cabeceras.authorization = `Bearer ${token}`;

  const respuesta = await fetch(url, {
    method,
    headers: cabeceras,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const texto = await respuesta.text();

  return {
    respuesta,
    cuerpo: texto.length > 0 ? JSON.parse(texto) : null,
  };
}

async function registrarPasajero(urlBase, email = 'pasajero@example.com') {
  const registro = await llamar(`${urlBase}/auth/registro`, {
    method: 'POST',
    body: { email, nombre: 'Pasajero', contrasena: 'Segura123', rol: 'PASAJERO' },
  });
  assert.equal(registro.respuesta.status, 201);

  const sesion = await llamar(`${urlBase}/auth/login`, {
    method: 'POST',
    body: { email, contrasena: 'Segura123' },
  });
  assert.equal(sesion.respuesta.status, 200);
  return sesion.cuerpo.token;
}

function afirmarEncabezadosInformativos(respuesta) {
  assert.equal(respuesta.headers.get('ratelimit-limit'), '1');
  assert.equal(respuesta.headers.get('ratelimit-remaining'), '0');
  assert.equal(Number(respuesta.headers.get('ratelimit-reset')) > 0, true);
}

test('el registro tiene límite propio y publica RateLimit-* y Retry-After', async (t) => {
  const { urlBase } = await crearAplicacion(t, {
    REGISTRO_RATE_LIMIT_MAX: '1',
    REGISTRO_RATE_LIMIT_WINDOW_MS: '60000',
  });

  const primero = await llamar(`${urlBase}/auth/registro`, {
    method: 'POST',
    body: {
      email: 'limite@example.com',
      nombre: 'Límite',
      contrasena: 'Segura123',
      rol: 'PASAJERO',
    },
  });

  assert.equal(primero.respuesta.status, 201);
  afirmarEncabezadosInformativos(primero.respuesta);

  const segundo = await llamar(`${urlBase}/auth/registro`, {
    method: 'POST',
    body: {
      email: 'limite2@example.com',
      nombre: 'Límite Dos',
      contrasena: 'Segura123',
      rol: 'PASAJERO',
    },
  });

  assert.equal(segundo.respuesta.status, 429);
  assert.equal(segundo.cuerpo.error.codigo, 'DEMASIADAS_SOLICITUDES');
  assert.match(segundo.cuerpo.error.mensaje, /registros/);
  assert.equal(typeof segundo.cuerpo.requestId, 'string');
  afirmarEncabezadosInformativos(segundo.respuesta);
  assert.equal(Number(segundo.respuesta.headers.get('retry-after')) > 0, true);
});

test('las operaciones costosas de viajes tienen límite propio y encabezados', async (t) => {
  const { urlBase } = await crearAplicacion(t, {
    VIAJES_RATE_LIMIT_MAX: '1',
    VIAJES_RATE_LIMIT_WINDOW_MS: '60000',
  });
  const token = await registrarPasajero(urlBase);

  const primero = await llamar(`${urlBase}/viajes`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': 'rate-limit-1' },
    body: { origen: ORIGEN, destino: DESTINO },
  });

  assert.equal(primero.respuesta.status, 201);
  afirmarEncabezadosInformativos(primero.respuesta);

  const segundo = await llamar(`${urlBase}/viajes`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': 'rate-limit-2' },
    body: { origen: ORIGEN, destino: DESTINO },
  });

  assert.equal(segundo.respuesta.status, 429);
  assert.equal(segundo.cuerpo.error.codigo, 'DEMASIADAS_SOLICITUDES');
  assert.equal(typeof segundo.cuerpo.requestId, 'string');
  afirmarEncabezadosInformativos(segundo.respuesta);
  assert.equal(Number(segundo.respuesta.headers.get('retry-after')) > 0, true);
});

/** Chofer listo para enviar ubicación: registrado, con vehículo y habilitado. */
async function prepararChofer(composicion, tokenAdmin, email) {
  const { urlBase } = composicion;
  await llamar(`${urlBase}/auth/registro`, {
    method: 'POST',
    body: { email, nombre: 'Chofer', contrasena: 'Segura123', rol: 'CHOFER' },
  });
  const sesion = (
    await llamar(`${urlBase}/auth/login`, {
      method: 'POST',
      body: { email, contrasena: 'Segura123' },
    })
  ).cuerpo;

  const vehiculo = await llamar(`${urlBase}/choferes/yo/vehiculo`, {
    method: 'PUT',
    token: sesion.token,
    body: datosDeVehiculoDePrueba(),
  });
  assert.equal(vehiculo.respuesta.status < 300, true);
  const habilitacion = await llamar(`${urlBase}/choferes/${sesion.usuario.id}/habilitacion`, {
    method: 'PATCH',
    token: tokenAdmin,
    body: { habilitado: true },
  });
  assert.equal(habilitacion.respuesta.status, 200);

  return sesion.token;
}

test('la ubicación tiene límite por chofer y no consume el límite global por IP', async (t) => {
  const composicion = await crearAplicacion(t, {
    UBICACION_RATE_LIMIT_MAX: '3',
    UBICACION_RATE_LIMIT_WINDOW_MS: '60000',
  });
  const { urlBase } = composicion;

  await composicion.repositorioUsuarios.crear(
    new Usuario({
      id: randomUUID(),
      email: 'admin@limite.test',
      nombre: 'Admin',
      credencial: await composicion.hasherContrasenas.hashear('Segura123'),
      rol: ROLES.ADMINISTRADOR,
      creadoEn: new Date(),
    }),
  );
  const tokenAdmin = (
    await llamar(`${urlBase}/auth/login`, {
      method: 'POST',
      body: { email: 'admin@limite.test', contrasena: 'Segura123' },
    })
  ).cuerpo.token;
  const choferA = await prepararChofer(composicion, tokenAdmin, 'chofer-a@limite.test');
  const choferB = await prepararChofer(composicion, tokenAdmin, 'chofer-b@limite.test');

  const enviar = (token) =>
    llamar(`${urlBase}/choferes/yo/ubicacion`, { method: 'PUT', token, body: ORIGEN });
  const restanteGlobal = async () =>
    Number(
      (await llamar(`${urlBase}/choferes/yo`, { token: choferA })).respuesta.headers.get(
        'ratelimit-remaining',
      ),
    );

  const antes = await restanteGlobal();

  // El chofer A agota su límite...
  for (let i = 0; i < 3; i += 1) assert.equal((await enviar(choferA)).respuesta.status, 200);
  const excedido = await enviar(choferA);
  assert.equal(excedido.respuesta.status, 429);
  assert.equal(excedido.cuerpo.error.codigo, 'DEMASIADAS_SOLICITUDES');
  assert.match(excedido.cuerpo.error.mensaje, /ubicación/);
  assert.equal(excedido.respuesta.headers.get('ratelimit-limit'), '3');

  // ...pero el B, desde la misma IP, tiene su propio contador.
  for (let i = 0; i < 3; i += 1) assert.equal((await enviar(choferB)).respuesta.status, 200);

  // Los 7 envíos de ubicación no gastaron el límite global: solo la consulta.
  assert.equal(await restanteGlobal(), antes - 1);
});

test('el login fallido conserva su límite independiente y sus encabezados', async (t) => {
  const { urlBase } = await crearAplicacion(t, { LOGIN_RATE_LIMIT_MAX: '1' });
  await registrarPasajero(urlBase, 'login@example.com');

  const primero = await llamar(`${urlBase}/auth/login`, {
    method: 'POST',
    body: { email: 'login@example.com', contrasena: 'Incorrecta123' },
  });
  assert.equal(primero.respuesta.status, 401);

  const segundo = await llamar(`${urlBase}/auth/login`, {
    method: 'POST',
    body: { email: 'login@example.com', contrasena: 'Incorrecta123' },
  });

  assert.equal(segundo.respuesta.status, 429);
  assert.equal(segundo.cuerpo.error.codigo, 'DEMASIADAS_SOLICITUDES');
  assert.equal(typeof segundo.cuerpo.requestId, 'string');
  afirmarEncabezadosInformativos(segundo.respuesta);
  assert.equal(Number(segundo.respuesta.headers.get('retry-after')) > 0, true);
});

test('una Idempotency-Key de más de 255 caracteres responde 400, no 500', async (t) => {
  const { urlBase } = await crearAplicacion(t);
  const token = await registrarPasajero(urlBase, 'clave-larga@example.com');

  const respuesta = await llamar(`${urlBase}/viajes`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': 'x'.repeat(300) },
    body: { origen: ORIGEN, destino: DESTINO },
  });

  assert.equal(respuesta.respuesta.status, 400);
  assert.equal(respuesta.cuerpo.error.codigo, 'DATOS_INVALIDOS');
});

test('los mensajes de validación salen en español', async (t) => {
  const { urlBase } = await crearAplicacion(t);
  const token = await registrarPasajero(urlBase, 'mensajes@example.com');

  const respuesta = await llamar(`${urlBase}/viajes`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': 'mensajes-1' },
    body: { origen: ORIGEN },
  });

  assert.equal(respuesta.respuesta.status, 400);
  assert.match(respuesta.cuerpo.error.mensaje, /se esperaba/);
  assert.doesNotMatch(respuesta.cuerpo.error.mensaje, /Invalid input|expected/);
});
