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

function alNorte(metros) {
  return { lat: ORIGEN.lat + metros / 111_195, lng: ORIGEN.lng };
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
  return { status: respuesta.status, cuerpo: texto ? JSON.parse(texto) : null };
}

/** Un viaje aceptado, con pasajero, chofer y tres terceros (otro pasajero, soporte, admin). */
async function prepararViaje(t) {
  const composicion = composeApplication(
    loadEnv({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '3000',
      LOG_LEVEL: 'silent',
      ADAPTERS_MODE: 'fake',
      VIAJES_RATE_LIMIT_MAX: '1000',
      UBICACION_RATE_LIMIT_MAX: '1000',
    }),
  );
  const { servidor, urlBase } = await iniciarServidor(composicion.app);
  t.after(async () => {
    await detenerServidor(servidor);
    await composicion.shutdown();
  });

  async function cuenta(rol) {
    const email = `${rol.toLowerCase()}-${randomUUID()}@recorrido.test`;
    await composicion.repositorioUsuarios.crear(
      new Usuario({
        id: randomUUID(),
        email,
        nombre: rol,
        credencial: await composicion.hasherContrasenas.hashear('Segura123'),
        rol,
        creadoEn: new Date(),
      }),
    );
    return (
      await llamar(`${urlBase}/auth/login`, {
        method: 'POST',
        body: { email, contrasena: 'Segura123' },
      })
    ).cuerpo.token;
  }

  const [pasajero, otroPasajero, soporte, admin] = await Promise.all([
    cuenta(ROLES.PASAJERO),
    cuenta(ROLES.PASAJERO),
    cuenta(ROLES.OPERADOR_SOPORTE),
    cuenta(ROLES.ADMINISTRADOR),
  ]);

  const email = `chofer-${randomUUID()}@recorrido.test`;
  await llamar(`${urlBase}/auth/registro`, {
    method: 'POST',
    body: { email, nombre: 'Chofer', contrasena: 'Segura123', rol: 'CHOFER' },
  });
  const sesionChofer = (
    await llamar(`${urlBase}/auth/login`, {
      method: 'POST',
      body: { email, contrasena: 'Segura123' },
    })
  ).cuerpo;
  const chofer = sesionChofer.token;

  for (const [method, ruta, token, body] of [
    ['PUT', '/choferes/yo/vehiculo', chofer, datosDeVehiculoDePrueba()],
    ['PATCH', `/choferes/${sesionChofer.usuario.id}/habilitacion`, admin, { habilitado: true }],
    ['PATCH', '/choferes/yo', chofer, { disponible: true }],
    ['PUT', '/choferes/yo/ubicacion', chofer, ORIGEN],
  ]) {
    const respuesta = await llamar(`${urlBase}${ruta}`, { method, token, body });
    assert.ok(respuesta.status < 300, `${method} ${ruta} -> ${respuesta.status}`);
  }

  const viaje = (
    await llamar(`${urlBase}/viajes`, {
      method: 'POST',
      token: pasajero,
      headers: { 'idempotency-key': randomUUID() },
      body: { origen: ORIGEN, destino: DESTINO },
    })
  ).cuerpo.viaje;
  const aceptado = await llamar(`${urlBase}/viajes/${viaje.id}/aceptar`, {
    method: 'POST',
    token: chofer,
  });
  assert.equal(aceptado.status, 200);

  const enviar = (punto) =>
    llamar(`${urlBase}/choferes/yo/ubicacion`, { method: 'PUT', token: chofer, body: punto });
  const transicion = (accion, headers = {}) =>
    llamar(`${urlBase}/viajes/${viaje.id}/${accion}`, { method: 'POST', token: chofer, headers });

  return {
    composicion,
    urlBase,
    viaje,
    tokens: { pasajero, chofer, otroPasajero, soporte, admin },
    enviar,
    transicion,
  };
}

test('RF-21: el pasajero y el chofer ven la ubicación del viaje; cualquier otro, no', async (t) => {
  const { urlBase, viaje, tokens, enviar } = await prepararViaje(t);
  await enviar(alNorte(300));
  const url = `${urlBase}/viajes/${viaje.id}/ubicacion`;

  for (const token of [tokens.pasajero, tokens.chofer]) {
    const respuesta = await llamar(url, { token });
    assert.equal(respuesta.status, 200);
    assert.deepEqual(respuesta.cuerpo.ubicacion.punto, alNorte(300));
    assert.equal(typeof respuesta.cuerpo.ubicacion.actualizadaEn, 'string');
  }

  for (const [nombre, token] of [
    ['otro pasajero', tokens.otroPasajero],
    ['soporte', tokens.soporte],
    ['administrador', tokens.admin],
  ]) {
    const respuesta = await llamar(url, { token });
    assert.equal(respuesta.status, 403, nombre);
    assert.equal(respuesta.cuerpo.error.codigo, 'NO_AUTORIZADO', nombre);
  }

  assert.equal((await llamar(url)).status, 401);
  assert.equal(
    (await llamar(`${urlBase}/viajes/${randomUUID()}/ubicacion`, { token: tokens.pasajero }))
      .status,
    404,
  );
});

test('RF-20: el recorrido se reconstruye con sus fases y sigue visible después de terminar', async (t) => {
  const { urlBase, viaje, tokens, enviar, transicion } = await prepararViaje(t);

  // Acercamiento: 0 m, 10 m (a menos de 20 m: se descarta) y 100 m. El envío previo a
  // aceptar no cuenta: todavía no había viaje.
  for (const metros of [0, 10, 100]) await enviar(alNorte(metros));
  assert.equal((await transicion('en-camino')).status, 200);
  assert.equal((await transicion('iniciar')).status, 200);
  // En curso: mismo lugar (cambia la fase, se guarda), 500 m, 505 m (se descarta), 900 m.
  for (const metros of [100, 500, 505, 900]) await enviar(alNorte(metros));

  const enViaje = await llamar(`${urlBase}/viajes/${viaje.id}/recorrido`, {
    token: tokens.pasajero,
  });
  assert.equal(enViaje.status, 200);
  assert.deepEqual(
    enViaje.cuerpo.puntos.map((p) => [
      p.secuencia,
      p.fase,
      Math.round((p.punto.lat - ORIGEN.lat) * 111_195),
    ]),
    [
      [1, 'ACERCAMIENTO', 0],
      [2, 'ACERCAMIENTO', 100],
      [3, 'EN_CURSO', 100],
      [4, 'EN_CURSO', 500],
      [5, 'EN_CURSO', 900],
    ],
  );

  const finalizacion = await transicion('finalizar', { 'idempotency-key': randomUUID() });
  assert.equal(finalizacion.status, 200);
  assert.equal(finalizacion.cuerpo.viaje.distanciaRealM, 800);
  assert.equal(
    finalizacion.cuerpo.viaje.tarifaFinalCentavos,
    finalizacion.cuerpo.cobro.montoCentavos,
  );

  // Terminado: la ubicación en vivo ya no se ve, el recorrido sí.
  assert.equal(
    (await llamar(`${urlBase}/viajes/${viaje.id}/ubicacion`, { token: tokens.pasajero })).status,
    403,
  );
  for (const token of [tokens.pasajero, tokens.chofer]) {
    const respuesta = await llamar(`${urlBase}/viajes/${viaje.id}/recorrido`, { token });
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.cuerpo.puntos.length, 5);
  }
  for (const token of [tokens.otroPasajero, tokens.soporte, tokens.admin]) {
    assert.equal((await llamar(`${urlBase}/viajes/${viaje.id}/recorrido`, { token })).status, 403);
  }

  // Después de finalizar, el chofer sigue enviando ubicación: ya no va al recorrido.
  await enviar(alNorte(2000));
  const final = await llamar(`${urlBase}/viajes/${viaje.id}/recorrido`, { token: tokens.chofer });
  assert.equal(final.cuerpo.puntos.length, 5);
});

test('sin ubicación informada todavía, responde 404 UBICACION_NO_DISPONIBLE', async (t) => {
  const { composicion, urlBase, viaje, tokens } = await prepararViaje(t);
  // Se borra la ubicación vigente del chofer para simular que nunca la envió.
  composicion.repositorioUbicaciones.restaurarMemoria(new Map());

  const respuesta = await llamar(`${urlBase}/viajes/${viaje.id}/ubicacion`, {
    token: tokens.pasajero,
  });
  assert.equal(respuesta.status, 404);
  assert.equal(respuesta.cuerpo.error.codigo, 'UBICACION_NO_DISPONIBLE');
});
