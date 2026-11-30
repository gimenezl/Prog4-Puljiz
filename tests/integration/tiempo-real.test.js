import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { composeApplication } from '../../src/composition-root.js';
import { ROLES, Usuario } from '../../src/domain/entities/usuario.js';
import { loadEnv } from '../../src/infrastructure/config/env.js';
import { abrirEventos } from '../helpers/cliente-sse.js';
import { detenerServidor, iniciarServidor } from '../helpers/http-server.js';
import { datosDeVehiculoDePrueba } from '../helpers/vehiculos-kit.js';

const ORIGEN = { lat: -34.6037, lng: -58.3816 };
const DESTINO = { lat: -34.6083, lng: -58.3712 };
const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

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

/** Pasajero, otro pasajero (tercero) y un chofer listo para recibir ofertas. */
async function prepararEscenario(t) {
  const composicion = composeApplication(
    loadEnv({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '3000',
      LOG_LEVEL: 'silent',
      ADAPTERS_MODE: 'fake',
      VIAJES_RATE_LIMIT_MAX: '1000',
    }),
  );
  const { servidor, urlBase } = await iniciarServidor(composicion.app);
  const clientes = [];

  t.after(async () => {
    for (const cliente of clientes) cliente.cerrar();
    composicion.cerrarConexionesEnVivo();
    await detenerServidor(servidor);
    await composicion.shutdown();
  });

  async function cuenta(rol) {
    const email = `${rol.toLowerCase()}-${randomUUID()}@tiempo-real.test`;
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
    ).cuerpo;
  }

  const [pasajero, tercero, admin] = await Promise.all([
    cuenta(ROLES.PASAJERO),
    cuenta(ROLES.PASAJERO),
    cuenta(ROLES.ADMINISTRADOR),
  ]);

  const email = `chofer-${randomUUID()}@tiempo-real.test`;
  await llamar(`${urlBase}/auth/registro`, {
    method: 'POST',
    body: { email, nombre: 'Chofer', contrasena: 'Segura123', rol: 'CHOFER' },
  });
  const chofer = (
    await llamar(`${urlBase}/auth/login`, {
      method: 'POST',
      body: { email, contrasena: 'Segura123' },
    })
  ).cuerpo;

  for (const [method, ruta, token, body] of [
    ['PUT', '/choferes/yo/vehiculo', chofer.token, datosDeVehiculoDePrueba()],
    ['PATCH', `/choferes/${chofer.usuario.id}/habilitacion`, admin.token, { habilitado: true }],
    ['PATCH', '/choferes/yo', chofer.token, { disponible: true }],
    ['PUT', '/choferes/yo/ubicacion', chofer.token, ORIGEN],
  ]) {
    const respuesta = await llamar(`${urlBase}${ruta}`, { method, token, body });
    assert.ok(respuesta.status < 300, `${method} ${ruta} -> ${respuesta.status}`);
  }

  async function conectar(sesion, opciones = {}) {
    const cliente = await abrirEventos(`${urlBase}/eventos`, { token: sesion.token, ...opciones });
    clientes.push(cliente);
    return cliente;
  }

  return { composicion, urlBase, pasajero, tercero, chofer, conectar };
}

test('RF-11: oferta, asignación, posición y cobro llegan a los participantes y a nadie más', async (t) => {
  const { urlBase, pasajero, tercero, chofer, conectar } = await prepararEscenario(t);
  const [alPasajero, alChofer, alTercero] = await Promise.all([
    conectar(pasajero),
    conectar(chofer),
    conectar(tercero),
  ]);

  // Al conectar, cada uno recibe su estado actual.
  for (const cliente of [alPasajero, alChofer, alTercero]) {
    assert.equal(cliente.status, 200);
    const inicial = await cliente.esperar('estado.actual');
    assert.deepEqual(inicial.viajes, []);
  }

  // El pasajero pide un viaje: el chofer recibe la oferta sin consultar.
  const viaje = (
    await llamar(`${urlBase}/viajes`, {
      method: 'POST',
      token: pasajero.token,
      headers: { 'idempotency-key': randomUUID() },
      body: { origen: ORIGEN, destino: DESTINO },
    })
  ).cuerpo.viaje;
  const oferta = await alChofer.esperar('oferta.creada', (datos) => datos.viajeId === viaje.id);

  // Acepta: los dos participantes se enteran.
  assert.equal(
    (
      await llamar(`${urlBase}/ofertas/${oferta.id}/aceptar`, {
        method: 'POST',
        token: chofer.token,
      })
    ).status,
    200,
  );
  for (const cliente of [alPasajero, alChofer]) {
    const cambio = await cliente.esperar('viaje.estado_cambiado', (d) => d.estado === 'ASIGNADO');
    assert.deepEqual(cambio, {
      viajeId: viaje.id,
      estado: 'ASIGNADO',
      choferId: chofer.usuario.id,
    });
  }

  // El chofer se mueve: el pasajero lo ve en tiempo real.
  const punto = { lat: -34.6001, lng: -58.3816 };
  await llamar(`${urlBase}/choferes/yo/ubicacion`, {
    method: 'PUT',
    token: chofer.token,
    body: punto,
  });
  const posicion = await alPasajero.esperar('viaje.ubicacion_chofer');
  assert.equal(posicion.viajeId, viaje.id);
  assert.deepEqual(posicion.punto, punto);

  // Termina el viaje: los dos reciben el cobro.
  for (const accion of ['en-camino', 'iniciar']) {
    await llamar(`${urlBase}/viajes/${viaje.id}/${accion}`, {
      method: 'POST',
      token: chofer.token,
    });
  }
  await llamar(`${urlBase}/viajes/${viaje.id}/finalizar`, {
    method: 'POST',
    token: chofer.token,
    headers: { 'idempotency-key': randomUUID() },
  });
  for (const cliente of [alPasajero, alChofer]) {
    const cobro = await cliente.esperar('cobro.registrado');
    assert.equal(cobro.viajeId, viaje.id);
    assert.equal(cobro.montoCentavos, viaje.precioFijadoCentavos);
  }

  // El tercero no recibió nada más que su estado inicial.
  await esperar(100);
  assert.deepEqual(
    alTercero.eventos.map((evento) => evento.tipo),
    ['estado.actual'],
  );
});

test('RF-11: al reconectar recupera lo que se perdió y el estado actual, en orden', async (t) => {
  const { urlBase, pasajero, chofer, conectar } = await prepararEscenario(t);
  const alChofer = await conectar(chofer);
  let alPasajero = await conectar(pasajero);

  const viaje = (
    await llamar(`${urlBase}/viajes`, {
      method: 'POST',
      token: pasajero.token,
      headers: { 'idempotency-key': randomUUID() },
      body: { origen: ORIGEN, destino: DESTINO },
    })
  ).cuerpo.viaje;
  const oferta = await alChofer.esperar('oferta.creada');
  await llamar(`${urlBase}/ofertas/${oferta.id}/aceptar`, { method: 'POST', token: chofer.token });
  await alPasajero.esperar('viaje.estado_cambiado', (d) => d.estado === 'ASIGNADO');
  const ultimoId = alPasajero.eventos.at(-1).id;

  // Se corta la conexión del pasajero y el viaje avanza mientras tanto.
  alPasajero.cerrar();
  for (const accion of ['en-camino', 'iniciar']) {
    await llamar(`${urlBase}/viajes/${viaje.id}/${accion}`, {
      method: 'POST',
      token: chofer.token,
    });
  }

  alPasajero = await conectar(pasajero, { ultimoId });
  await alPasajero.esperar('estado.actual');

  assert.deepEqual(
    alPasajero.eventos.map((e) => [e.tipo, e.datos.estado ?? e.datos.viajes?.[0]?.viaje.estado]),
    [
      ['viaje.estado_cambiado', 'CHOFER_EN_CAMINO'],
      ['viaje.estado_cambiado', 'EN_CURSO'],
      ['estado.actual', 'EN_CURSO'],
    ],
  );
  const [{ ubicacionChofer }] = alPasajero.eventos.at(-1).datos.viajes;
  assert.deepEqual(ubicacionChofer.punto, ORIGEN);
});

test('RF-11: sin token responde 401 y el apagado cierra los streams abiertos', async (t) => {
  const { composicion, urlBase, pasajero, conectar } = await prepararEscenario(t);

  const sinToken = await llamar(`${urlBase}/eventos`);
  assert.equal(sinToken.status, 401);

  const cliente = await conectar(pasajero);
  await cliente.esperar('estado.actual');
  assert.equal(composicion.canalDeEventos.cantidadDeConexiones(), 1);

  composicion.cerrarConexionesEnVivo();

  await cliente.esperar('cierre');
  await esperar(50);
  assert.equal(cliente.cerrado, true);
  assert.equal(composicion.canalDeEventos.cantidadDeConexiones(), 0);
});
