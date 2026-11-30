import assert from 'node:assert/strict';
import test from 'node:test';

import { composeApplication } from '../../src/composition-root.js';
import { ROLES, Usuario } from '../../src/domain/entities/usuario.js';
import { loadEnv } from '../../src/infrastructure/config/env.js';
import { detenerServidor, iniciarServidor } from '../helpers/http-server.js';
import { datosDeVehiculoDePrueba } from '../helpers/vehiculos-kit.js';

const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const ORIGEN = { lat: -34.6037, lng: -58.3816 };
const DESTINO = { lat: -34.6083, lng: -58.3712 };
const CRITERIO = {
  tipo: 'POLIGONO',
  puntos: [
    { lat: -34.62, lng: -58.4 },
    { lat: -34.59, lng: -58.4 },
    { lat: -34.59, lng: -58.36 },
    { lat: -34.62, lng: -58.36 },
  ],
};

function cargarEntorno() {
  return loadEnv({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '3000',
    LOG_LEVEL: 'silent',
    ADAPTERS_MODE: 'fake',
  });
}

async function crearAplicacion(t) {
  const composicion = composeApplication(cargarEntorno());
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

async function crearAdmin(composicion, urlBase) {
  await composicion.repositorioUsuarios.crear(
    new Usuario({
      id: ADMIN_ID,
      email: 'admin@cotizaciones.test',
      nombre: 'Admin',
      credencial: await composicion.hasherContrasenas.hashear('Admin1234'),
      rol: ROLES.ADMINISTRADOR,
      creadoEn: new Date(),
    }),
  );

  const sesion = await llamar(`${urlBase}/auth/login`, {
    method: 'POST',
    body: { email: 'admin@cotizaciones.test', contrasena: 'Admin1234' },
  });

  assert.equal(sesion.respuesta.status, 200);
  return sesion.cuerpo.token;
}

async function crearPasajero(urlBase, email) {
  const registro = await llamar(`${urlBase}/auth/registro`, {
    method: 'POST',
    body: { email, nombre: 'Pasajero', contrasena: 'Segura123', rol: ROLES.PASAJERO },
  });
  assert.equal(registro.respuesta.status, 201);

  const sesion = await llamar(`${urlBase}/auth/login`, {
    method: 'POST',
    body: { email, contrasena: 'Segura123' },
  });
  assert.equal(sesion.respuesta.status, 200);
  return sesion.cuerpo.token;
}

async function publicarConfiguracion(urlBase, tokenAdmin) {
  const zona = await llamar(`${urlBase}/admin/configuracion/zonas`, {
    method: 'POST',
    token: tokenAdmin,
    body: { nombre: 'Centro', criterio: CRITERIO },
  });
  assert.equal(zona.respuesta.status, 201);

  const tarifa = await llamar(`${urlBase}/admin/configuracion/tarifas`, {
    method: 'POST',
    token: tokenAdmin,
    body: {
      baseCentavos: 100000,
      porKmCentavos: 50000,
      porMinutoCentavos: 10000,
      precioMaximoCentavos: 1000000,
    },
  });
  assert.equal(tarifa.respuesta.status, 201);

  const publicacionTarifa = await llamar(
    `${urlBase}/admin/configuracion/tarifas/${tarifa.cuerpo.tarifa.id}/publicar`,
    { method: 'POST', token: tokenAdmin, body: {} },
  );
  assert.equal(publicacionTarifa.respuesta.status, 200);

  const regla = await llamar(`${urlBase}/admin/configuracion/reglas`, {
    method: 'POST',
    token: tokenAdmin,
    body: {
      umbralInferior: '0.5',
      umbralSuperior: '3',
      multiplicadorMinimo: '1',
      multiplicadorMaximo: '2',
      escalaMultiplicador: 2,
    },
  });
  assert.equal(regla.respuesta.status, 201);

  const publicacionRegla = await llamar(
    `${urlBase}/admin/configuracion/reglas/${regla.cuerpo.regla.id}/publicar`,
    { method: 'POST', token: tokenAdmin, body: { motivo: 'Regla inicial.' } },
  );
  assert.equal(publicacionRegla.respuesta.status, 200);

  return {
    zona: zona.cuerpo.zona,
    tarifa: publicacionTarifa.cuerpo.tarifa,
    regla: publicacionRegla.cuerpo.regla,
  };
}

test('flujo HTTP completo: configurar, cotizar, confirmar y reutilizar la clave', async (t) => {
  const app = await crearAplicacion(t);
  const tokenAdmin = await crearAdmin(app, app.urlBase);
  const tokenPasajero = await crearPasajero(app.urlBase, 'pasajero@cotizaciones.test');
  const configuracion = await publicarConfiguracion(app.urlBase, tokenAdmin);

  assert.equal(configuracion.tarifa.version, 1);
  assert.equal(configuracion.regla.version, 1);
  assert.equal(configuracion.tarifa.estado, 'PUBLICADA');

  const cotizacion = await llamar(`${app.urlBase}/cotizaciones`, {
    method: 'POST',
    token: tokenPasajero,
    body: { origen: ORIGEN, destino: DESTINO },
  });
  assert.equal(cotizacion.respuesta.status, 201);
  assert.equal(cotizacion.cuerpo.cotizacion.multiplicador, '1.00');
  assert.equal(cotizacion.cuerpo.cotizacion.zonaId, configuracion.zona.id);
  assert.equal(cotizacion.cuerpo.cotizacion.estado, 'VIGENTE');

  const id = cotizacion.cuerpo.cotizacion.id;
  const confirmacion = await llamar(`${app.urlBase}/cotizaciones/${id}/confirmar`, {
    method: 'POST',
    token: tokenPasajero,
    headers: { 'idempotency-key': 'confirmar-http-1' },
    body: {},
  });
  assert.equal(confirmacion.respuesta.status, 201);
  assert.equal(
    confirmacion.cuerpo.viaje.precioFijadoCentavos,
    cotizacion.cuerpo.cotizacion.precioCentavos,
  );
  assert.equal(confirmacion.cuerpo.viaje.cotizacionId, id);

  const reintento = await llamar(`${app.urlBase}/cotizaciones/${id}/confirmar`, {
    method: 'POST',
    token: tokenPasajero,
    headers: { 'idempotency-key': 'confirmar-http-1' },
    body: {},
  });
  assert.equal(reintento.respuesta.status, 200);
  assert.equal(reintento.respuesta.headers.get('idempotency-replayed'), 'true');
  assert.deepEqual(reintento.cuerpo.viaje, confirmacion.cuerpo.viaje);

  const consulta = await llamar(`${app.urlBase}/cotizaciones/${id}`, { token: tokenPasajero });
  assert.equal(consulta.respuesta.status, 200);
  assert.equal(consulta.cuerpo.cotizacion.estado, 'CONFIRMADA');

  const listado = await llamar(`${app.urlBase}/cotizaciones`, { token: tokenPasajero });
  assert.equal(listado.respuesta.status, 200);
  assert.equal(listado.cuerpo.cotizaciones.length, 1);
});

test('la API rechaza accesos y datos inválidos', async (t) => {
  const app = await crearAplicacion(t);
  const tokenAdmin = await crearAdmin(app, app.urlBase);
  const tokenPasajero = await crearPasajero(app.urlBase, 'pasajero@cotizaciones.test');
  const otroPasajero = await crearPasajero(app.urlBase, 'otro@cotizaciones.test');

  const sinAutorizacion = await llamar(`${app.urlBase}/admin/configuracion/zonas`, {
    token: tokenPasajero,
  });
  assert.equal(sinAutorizacion.respuesta.status, 403);

  const sinToken = await llamar(`${app.urlBase}/cotizaciones`, {
    method: 'POST',
    body: { origen: ORIGEN, destino: DESTINO },
  });
  assert.equal(sinToken.respuesta.status, 401);

  await publicarConfiguracion(app.urlBase, tokenAdmin);
  const cotizacion = await llamar(`${app.urlBase}/cotizaciones`, {
    method: 'POST',
    token: tokenPasajero,
    body: { origen: ORIGEN, destino: DESTINO },
  });
  const id = cotizacion.cuerpo.cotizacion.id;

  const ajena = await llamar(`${app.urlBase}/cotizaciones/${id}`, { token: otroPasajero });
  assert.equal(ajena.respuesta.status, 403);

  const sinClave = await llamar(`${app.urlBase}/cotizaciones/${id}/confirmar`, {
    method: 'POST',
    token: tokenPasajero,
    body: {},
  });
  assert.equal(sinClave.respuesta.status, 400);
  assert.equal(sinClave.cuerpo.error.codigo, 'CLAVE_DE_IDEMPOTENCIA_REQUERIDA');

  const cuerpoInvalido = await llamar(`${app.urlBase}/cotizaciones`, {
    method: 'POST',
    token: tokenPasajero,
    body: { origen: { lat: 100, lng: 0 }, destino: DESTINO },
  });
  assert.equal(cuerpoInvalido.respuesta.status, 400);

  const fueraDeCobertura = await llamar(`${app.urlBase}/cotizaciones`, {
    method: 'POST',
    token: tokenPasajero,
    body: { origen: { lat: 0, lng: 0 }, destino: DESTINO },
  });
  assert.equal(fueraDeCobertura.respuesta.status, 422);
  assert.equal(fueraDeCobertura.cuerpo.error.codigo, 'FUERA_DE_COBERTURA');

  const inexistente = await llamar(
    `${app.urlBase}/cotizaciones/00000000-0000-4000-8000-999999999999`,
    {
      token: tokenPasajero,
    },
  );
  assert.equal(inexistente.respuesta.status, 404);
});

test('RF-12: finalizar cobra la tarifa final calculada sobre el recorrido real', async (t) => {
  const app = await crearAplicacion(t);
  const { urlBase } = app;
  const tokenAdmin = await crearAdmin(app, urlBase);
  const configuracion = await publicarConfiguracion(urlBase, tokenAdmin);
  const tokenPasajero = await crearPasajero(urlBase, 'pasajero@tarifa-final.test');

  const emailChofer = 'chofer@tarifa-final.test';
  await llamar(`${urlBase}/auth/registro`, {
    method: 'POST',
    body: { email: emailChofer, nombre: 'Chofer', contrasena: 'Segura123', rol: ROLES.CHOFER },
  });
  const sesionChofer = await llamar(`${urlBase}/auth/login`, {
    method: 'POST',
    body: { email: emailChofer, contrasena: 'Segura123' },
  });
  assert.equal(sesionChofer.respuesta.status, 200);
  const tokenChofer = sesionChofer.cuerpo.token;

  for (const [method, ruta, token, body] of [
    ['PUT', '/choferes/yo/vehiculo', tokenChofer, datosDeVehiculoDePrueba()],
    [
      'PATCH',
      `/choferes/${sesionChofer.cuerpo.usuario.id}/habilitacion`,
      tokenAdmin,
      { habilitado: true },
    ],
    ['PATCH', '/choferes/yo', tokenChofer, { disponible: true }],
    ['PUT', '/choferes/yo/ubicacion', tokenChofer, ORIGEN],
  ]) {
    const respuesta = await llamar(`${urlBase}${ruta}`, { method, token, body });
    assert.ok(respuesta.respuesta.status < 300, `${method} ${ruta}`);
  }

  const cotizacion = await llamar(`${urlBase}/cotizaciones`, {
    method: 'POST',
    token: tokenPasajero,
    body: { origen: ORIGEN, destino: DESTINO },
  });
  assert.equal(cotizacion.respuesta.status, 201);
  assert.equal(cotizacion.cuerpo.cotizacion.zonaId, configuracion.zona.id);

  const confirmacion = await llamar(
    `${urlBase}/cotizaciones/${cotizacion.cuerpo.cotizacion.id}/confirmar`,
    {
      method: 'POST',
      token: tokenPasajero,
      headers: { 'idempotency-key': 'confirmar-tarifa-final' },
      body: {},
    },
  );
  assert.equal(confirmacion.respuesta.status, 201);
  const viaje = confirmacion.cuerpo.viaje;

  const aceptado = await llamar(`${urlBase}/viajes/${viaje.id}/aceptar`, {
    method: 'POST',
    token: tokenChofer,
  });
  assert.equal(aceptado.respuesta.status, 200);
  assert.equal(
    (
      await llamar(`${urlBase}/viajes/${viaje.id}/en-camino`, {
        method: 'POST',
        token: tokenChofer,
      })
    ).respuesta.status,
    200,
  );
  assert.equal(
    (await llamar(`${urlBase}/viajes/${viaje.id}/iniciar`, { method: 'POST', token: tokenChofer }))
      .respuesta.status,
    200,
  );

  // Recorrido EN_CURSO: 0 y 500 m. El estimado del viaje es mayor, así que la
  // tarifa final calculada queda por debajo del precio que vio el pasajero.
  for (const punto of [ORIGEN, { lat: ORIGEN.lat + 500 / 111_195, lng: ORIGEN.lng }]) {
    const respuesta = await llamar(`${urlBase}/choferes/yo/ubicacion`, {
      method: 'PUT',
      token: tokenChofer,
      body: punto,
    });
    assert.equal(respuesta.respuesta.status, 200);
  }

  const finalizacion = await llamar(`${urlBase}/viajes/${viaje.id}/finalizar`, {
    method: 'POST',
    token: tokenChofer,
    headers: { 'idempotency-key': 'finalizar-tarifa-final' },
  });

  assert.equal(finalizacion.respuesta.status, 200);
  assert.equal(finalizacion.cuerpo.viaje.distanciaRealM, 500);
  assert.equal(finalizacion.cuerpo.viaje.tiempoRealS, 0);
  assert.equal(finalizacion.cuerpo.viaje.tarifaFinalCentavos, 125000);
  assert.ok(finalizacion.cuerpo.cobro.montoCentavos < viaje.precioFijadoCentavos);
  assert.equal(finalizacion.cuerpo.cobro.montoCentavos, 125000);
});
