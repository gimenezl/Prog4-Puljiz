import assert from 'node:assert/strict';
import test from 'node:test';

import { composeApplication } from '../../src/composition-root.js';
import { ROLES, Usuario } from '../../src/domain/entities/usuario.js';
import { loadEnv } from '../../src/infrastructure/config/env.js';
import { detenerServidor, iniciarServidor } from '../helpers/http-server.js';
import { datosDeVehiculoDePrueba } from '../helpers/vehiculos-kit.js';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const ORIGEN = { lat: -34.6037, lng: -58.3816 };
const DESTINO = { lat: -34.6083, lng: -58.3712 };
const OFERTA_VIGENCIA_MS = 30_000;
const BUSQUEDA_TOTAL_MS = 120_000;

function cargarEntorno(sobrescrituras = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '3000',
    LOG_LEVEL: 'silent',
    ADAPTERS_MODE: 'fake',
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

async function crearCuenta(urlBase, { email, nombre, rol }) {
  const registro = await llamar(`${urlBase}/auth/registro`, {
    method: 'POST',
    body: { email, nombre, contrasena: 'Segura123', rol },
  });
  assert.equal(registro.respuesta.status, 201);

  const sesion = await llamar(`${urlBase}/auth/login`, {
    method: 'POST',
    body: { email, contrasena: 'Segura123' },
  });
  assert.equal(sesion.respuesta.status, 200);

  return sesion.cuerpo;
}

async function crearAdministrador(composicion, urlBase) {
  await composicion.repositorioUsuarios.crear(
    new Usuario({
      id: ADMIN_ID,
      email: 'admin@example.com',
      nombre: 'Admin',
      credencial: await composicion.hasherContrasenas.hashear('Admin1234'),
      rol: ROLES.ADMINISTRADOR,
      creadoEn: new Date(),
    }),
  );

  const sesion = await llamar(`${urlBase}/auth/login`, {
    method: 'POST',
    body: { email: 'admin@example.com', contrasena: 'Admin1234' },
  });
  assert.equal(sesion.respuesta.status, 200);

  return sesion.cuerpo;
}

async function prepararChofer(composicion, urlBase, admin, datos) {
  const sesion = await crearCuenta(urlBase, { ...datos, rol: 'CHOFER' });

  const vehiculo = await llamar(`${urlBase}/choferes/yo/vehiculo`, {
    method: 'PUT',
    token: sesion.token,
    body: datosDeVehiculoDePrueba(),
  });
  assert.equal(vehiculo.respuesta.status, 201);

  const habilitacion = await llamar(`${urlBase}/choferes/${sesion.usuario.id}/habilitacion`, {
    method: 'PATCH',
    token: admin.token,
    body: { habilitado: true },
  });
  assert.equal(habilitacion.respuesta.status, 200);

  const disponibilidad = await llamar(`${urlBase}/choferes/yo`, {
    method: 'PATCH',
    token: sesion.token,
    body: { disponible: true },
  });
  assert.equal(disponibilidad.respuesta.status, 200);

  const ubicacion = await llamar(`${urlBase}/choferes/yo/ubicacion`, {
    method: 'PUT',
    token: sesion.token,
    body: ORIGEN,
  });
  assert.equal(ubicacion.respuesta.status, 200);

  return sesion;
}

function crearViaje(urlBase, token, key = 'clave-oferta') {
  return llamar(`${urlBase}/viajes`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key },
    body: { origen: ORIGEN, destino: DESTINO },
  });
}

async function crearViajeConOferta(urlBase, pasajero, clave = 'clave-oferta') {
  const creado = await crearViaje(urlBase, pasajero.token, clave);
  assert.equal(creado.respuesta.status, 201);
  return creado.cuerpo.viaje;
}

async function listarOfertas(urlBase, chofer, estado) {
  const consulta = estado ? `?estado=${estado}` : '';
  return llamar(`${urlBase}/ofertas${consulta}`, { token: chofer.token });
}

async function aceptarOferta(urlBase, ofertaId, chofer) {
  return llamar(`${urlBase}/ofertas/${ofertaId}/aceptar`, {
    method: 'POST',
    token: chofer.token,
  });
}

async function rechazarOferta(urlBase, ofertaId, chofer) {
  return llamar(`${urlBase}/ofertas/${ofertaId}/rechazar`, {
    method: 'POST',
    token: chofer.token,
  });
}

async function obtenerViaje(urlBase, viajeId, token) {
  return llamar(`${urlBase}/viajes/${viajeId}`, { token });
}

test('GET /ofertas entrega la oferta con el resumen del viaje y permite aceptarla', async (t) => {
  const composicion = await crearAplicacion(t);
  const { urlBase } = composicion;
  const admin = await crearAdministrador(composicion, urlBase);
  const pasajero = await crearCuenta(urlBase, {
    email: 'pasajero@example.com',
    nombre: 'Pasajero',
    rol: 'PASAJERO',
  });
  const chofer = await prepararChofer(composicion, urlBase, admin, {
    email: 'chofer@example.com',
    nombre: 'Chofer',
  });

  const viaje = await crearViajeConOferta(urlBase, pasajero);
  assert.equal(viaje.estado, 'SOLICITADO');

  const listado = await listarOfertas(urlBase, chofer);

  assert.equal(listado.respuesta.status, 200);
  assert.equal(listado.cuerpo.ofertas.length, 1);
  assert.equal(listado.cuerpo.ofertas[0].viajeId, viaje.id);
  assert.equal(listado.cuerpo.ofertas[0].estado, 'PENDIENTE');
  assert.deepEqual(listado.cuerpo.ofertas[0].viaje.origen, ORIGEN);
  assert.equal(listado.cuerpo.ofertas[0].viaje.precioFijadoCentavos, viaje.precioFijadoCentavos);

  const aceptada = await aceptarOferta(urlBase, listado.cuerpo.ofertas[0].id, chofer);

  assert.equal(aceptada.respuesta.status, 200);
  assert.equal(aceptada.cuerpo.oferta.estado, 'ACEPTADA');
  assert.equal(aceptada.cuerpo.viaje.estado, 'ASIGNADO');
  assert.equal(aceptada.cuerpo.viaje.choferId, chofer.usuario.id);

  const consultado = await obtenerViaje(urlBase, viaje.id, pasajero.token);
  assert.equal(consultado.cuerpo.viaje.estado, 'ASIGNADO');
});

test('rechazar avanza al siguiente chofer y el último rechazo cierra el viaje', async (t) => {
  const composicion = await crearAplicacion(t);
  const { urlBase } = composicion;
  const admin = await crearAdministrador(composicion, urlBase);
  const pasajero = await crearCuenta(urlBase, {
    email: 'pasajero@example.com',
    nombre: 'Pasajero',
    rol: 'PASAJERO',
  });
  const primero = await prepararChofer(composicion, urlBase, admin, {
    email: 'primero@example.com',
    nombre: 'Primero',
  });
  const segundo = await prepararChofer(composicion, urlBase, admin, {
    email: 'segundo@example.com',
    nombre: 'Segundo',
  });

  const viaje = await crearViajeConOferta(urlBase, pasajero);
  const ofertaPrimero = (await listarOfertas(urlBase, primero)).cuerpo.ofertas[0];

  assert.equal(ofertaPrimero.choferId, primero.usuario.id);

  const rechazo = await rechazarOferta(urlBase, ofertaPrimero.id, primero);
  assert.equal(rechazo.respuesta.status, 200);
  assert.equal(rechazo.cuerpo.oferta.estado, 'RECHAZADA');

  const listadoSegundo = await listarOfertas(urlBase, segundo);
  assert.equal(listadoSegundo.cuerpo.ofertas.length, 1);
  assert.equal(listadoSegundo.cuerpo.ofertas[0].choferId, segundo.usuario.id);
  assert.equal(listadoSegundo.cuerpo.ofertas[0].orden, 2);

  const ultimoRechazo = await rechazarOferta(urlBase, listadoSegundo.cuerpo.ofertas[0].id, segundo);
  assert.equal(ultimoRechazo.respuesta.status, 200);

  const cerrado = await obtenerViaje(urlBase, viaje.id, pasajero.token);
  assert.equal(cerrado.cuerpo.viaje.estado, 'SIN_CHOFERES_DISPONIBLES');
  assert.notEqual(cerrado.cuerpo.viaje.cerradoEn, null);
  assert.deepEqual((await listarOfertas(urlBase, segundo)).cuerpo.ofertas, []);
});

test('el barrido del servidor vence la oferta y avanza sin que el cliente responda', async (t) => {
  const composicion = await crearAplicacion(t);
  const { urlBase } = composicion;
  const admin = await crearAdministrador(composicion, urlBase);
  const pasajero = await crearCuenta(urlBase, {
    email: 'pasajero@example.com',
    nombre: 'Pasajero',
    rol: 'PASAJERO',
  });
  const primero = await prepararChofer(composicion, urlBase, admin, {
    email: 'primero@example.com',
    nombre: 'Primero',
  });
  const segundo = await prepararChofer(composicion, urlBase, admin, {
    email: 'segundo@example.com',
    nombre: 'Segundo',
  });

  const viaje = await crearViajeConOferta(urlBase, pasajero);
  const ofertaPrimero = (await listarOfertas(urlBase, primero)).cuerpo.ofertas[0];

  composicion.reloj.avanzar(OFERTA_VIGENCIA_MS);
  await composicion.barridoOfertas();

  assert.deepEqual((await listarOfertas(urlBase, primero)).cuerpo.ofertas, []);
  const vencidas = await listarOfertas(urlBase, primero, 'VENCIDA');
  assert.equal(vencidas.cuerpo.ofertas.length, 1);
  assert.equal(vencidas.cuerpo.ofertas[0].id, ofertaPrimero.id);
  assert.equal(vencidas.cuerpo.ofertas[0].estado, 'VENCIDA');

  const listadoSegundo = await listarOfertas(urlBase, segundo);
  assert.equal(listadoSegundo.cuerpo.ofertas.length, 1);
  assert.equal(listadoSegundo.cuerpo.ofertas[0].estado, 'PENDIENTE');

  const antesDelCierre = await obtenerViaje(urlBase, viaje.id, pasajero.token);
  assert.equal(antesDelCierre.cuerpo.viaje.estado, 'SOLICITADO');

  composicion.reloj.avanzar(OFERTA_VIGENCIA_MS);
  await composicion.barridoOfertas();

  const cerrado = await obtenerViaje(urlBase, viaje.id, pasajero.token);
  assert.equal(cerrado.cuerpo.viaje.estado, 'SIN_CHOFERES_DISPONIBLES');
  assert.notEqual(cerrado.cuerpo.viaje.cerradoEn, null);
});

test('un viaje sin candidatos se cierra al cumplirse el plazo total (RF-22)', async (t) => {
  const composicion = await crearAplicacion(t);
  const { urlBase } = composicion;
  const pasajero = await crearCuenta(urlBase, {
    email: 'pasajero@example.com',
    nombre: 'Pasajero',
    rol: 'PASAJERO',
  });

  const viaje = await crearViajeConOferta(urlBase, pasajero);
  assert.equal(viaje.estado, 'SOLICITADO');

  composicion.reloj.avanzar(BUSQUEDA_TOTAL_MS - 1);
  await composicion.barridoOfertas();

  const antes = await obtenerViaje(urlBase, viaje.id, pasajero.token);
  assert.equal(antes.cuerpo.viaje.estado, 'SOLICITADO');

  composicion.reloj.avanzar(1);
  await composicion.barridoOfertas();

  const cerrado = await obtenerViaje(urlBase, viaje.id, pasajero.token);
  assert.equal(cerrado.cuerpo.viaje.estado, 'SIN_CHOFERES_DISPONIBLES');
  assert.notEqual(cerrado.cuerpo.viaje.cerradoEn, null);
});

test('la aceptación directa sigue vigente y anula la oferta de otro chofer', async (t) => {
  const composicion = await crearAplicacion(t);
  const { urlBase } = composicion;
  const admin = await crearAdministrador(composicion, urlBase);
  const pasajero = await crearCuenta(urlBase, {
    email: 'pasajero@example.com',
    nombre: 'Pasajero',
    rol: 'PASAJERO',
  });
  const ofertado = await prepararChofer(composicion, urlBase, admin, {
    email: 'ofertado@example.com',
    nombre: 'Ofertado',
  });
  const directo = await prepararChofer(composicion, urlBase, admin, {
    email: 'directo@example.com',
    nombre: 'Directo',
  });

  const viaje = await crearViajeConOferta(urlBase, pasajero);
  const oferta = (await listarOfertas(urlBase, ofertado)).cuerpo.ofertas[0];
  assert.equal(oferta.choferId, ofertado.usuario.id);

  const aceptado = await llamar(`${urlBase}/viajes/${viaje.id}/aceptar`, {
    method: 'POST',
    token: directo.token,
  });

  assert.equal(aceptado.respuesta.status, 200);
  assert.equal(aceptado.cuerpo.viaje.estado, 'ASIGNADO');
  assert.equal(aceptado.cuerpo.viaje.choferId, directo.usuario.id);

  const anuladas = await listarOfertas(urlBase, ofertado, 'ANULADA');
  assert.equal(anuladas.cuerpo.ofertas.length, 1);
  assert.equal(anuladas.cuerpo.ofertas[0].id, oferta.id);
});

test('la aceptación directa con una oferta vencida responde 410 y avanza', async (t) => {
  const composicion = await crearAplicacion(t);
  const { urlBase } = composicion;
  const admin = await crearAdministrador(composicion, urlBase);
  const pasajero = await crearCuenta(urlBase, {
    email: 'pasajero@example.com',
    nombre: 'Pasajero',
    rol: 'PASAJERO',
  });
  const primero = await prepararChofer(composicion, urlBase, admin, {
    email: 'primero@example.com',
    nombre: 'Primero',
  });
  const segundo = await prepararChofer(composicion, urlBase, admin, {
    email: 'segundo@example.com',
    nombre: 'Segundo',
  });

  const viaje = await crearViajeConOferta(urlBase, pasajero);
  composicion.reloj.avanzar(OFERTA_VIGENCIA_MS);

  const vencida = await llamar(`${urlBase}/viajes/${viaje.id}/aceptar`, {
    method: 'POST',
    token: primero.token,
  });

  assert.equal(vencida.respuesta.status, 410);
  assert.equal(vencida.cuerpo.error.codigo, 'OFERTA_VENCIDA');

  const siguiente = await listarOfertas(urlBase, segundo);
  assert.equal(siguiente.cuerpo.ofertas.length, 1);
  assert.equal(siguiente.cuerpo.ofertas[0].choferId, segundo.usuario.id);
});

test('autorización y validación de las rutas de ofertas', async (t) => {
  const composicion = await crearAplicacion(t);
  const { urlBase } = composicion;
  const admin = await crearAdministrador(composicion, urlBase);
  const pasajero = await crearCuenta(urlBase, {
    email: 'pasajero@example.com',
    nombre: 'Pasajero',
    rol: 'PASAJERO',
  });
  const titular = await prepararChofer(composicion, urlBase, admin, {
    email: 'titular@example.com',
    nombre: 'Titular',
  });
  const ajeno = await prepararChofer(composicion, urlBase, admin, {
    email: 'ajeno@example.com',
    nombre: 'Ajeno',
  });

  await crearViajeConOferta(urlBase, pasajero);
  const oferta = (await listarOfertas(urlBase, titular)).cuerpo.ofertas[0];

  const pasajeroNoPuede = await listarOfertas(urlBase, pasajero);
  assert.equal(pasajeroNoPuede.respuesta.status, 403);

  const estadoInvalido = await listarOfertas(urlBase, titular, 'DESCONOCIDO');
  assert.equal(estadoInvalido.respuesta.status, 400);
  assert.equal(estadoInvalido.cuerpo.error.codigo, 'DATOS_INVALIDOS');

  const ajenoNoPuede = await aceptarOferta(urlBase, oferta.id, ajeno);
  assert.equal(ajenoNoPuede.respuesta.status, 403);
  assert.equal(ajenoNoPuede.cuerpo.error.codigo, 'NO_AUTORIZADO');

  const inexistente = await aceptarOferta(urlBase, '00000000-0000-4000-8000-999999999999', titular);
  assert.equal(inexistente.respuesta.status, 404);
  assert.equal(inexistente.cuerpo.error.codigo, 'NO_ENCONTRADO');
});
