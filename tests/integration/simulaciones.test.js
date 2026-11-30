import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { composeApplication } from '../../src/composition-root.js';
import { ROLES, Usuario } from '../../src/domain/entities/usuario.js';
import { loadEnv } from '../../src/infrastructure/config/env.js';
import { detenerServidor, iniciarServidor } from '../helpers/http-server.js';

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
const REGLA_VIGENTE = {
  umbralInferior: '0.5',
  umbralSuperior: '3',
  multiplicadorMinimo: '1',
  multiplicadorMaximo: '2',
  escalaMultiplicador: 2,
};
const REGLA_CARA = { ...REGLA_VIGENTE, multiplicadorMinimo: '1.5', multiplicadorMaximo: '3' };

async function llamar(url, { method = 'GET', token, body } = {}) {
  const cabeceras = {};

  if (body !== undefined) cabeceras['content-type'] = 'application/json';
  if (token) cabeceras.authorization = `Bearer ${token}`;

  const respuesta = await fetch(url, {
    method,
    headers: cabeceras,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const texto = await respuesta.text();

  return { status: respuesta.status, cuerpo: texto.length > 0 ? JSON.parse(texto) : null };
}

async function crearAplicacion(t, variables = {}) {
  const composicion = composeApplication(
    loadEnv({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '3000',
      LOG_LEVEL: 'silent',
      ADAPTERS_MODE: 'fake',
      VIAJES_RATE_LIMIT_MAX: '1000',
      ...variables,
    }),
  );
  const { servidor, urlBase } = await iniciarServidor(composicion.app);

  t.after(async () => {
    await detenerServidor(servidor);
    await composicion.shutdown();
  });

  async function cuenta(rol) {
    const email = `${rol.toLowerCase()}-${randomUUID()}@simulaciones.test`;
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

  return { ...composicion, urlBase, cuenta };
}

/** Publica la configuración y deja `cantidad` viajes cotizados y FINALIZADO. */
async function prepararHistorial(app, cantidad) {
  const admin = await app.cuenta(ROLES.ADMINISTRADOR);
  const pasajero = await app.cuenta(ROLES.PASAJERO);
  const enviar = (ruta, token, body = {}, headers = {}) =>
    fetch(`${app.urlBase}${ruta}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...headers },
      body: JSON.stringify(body),
    }).then((r) => r.json());

  await enviar('/admin/configuracion/zonas', admin, { nombre: 'Centro', criterio: CRITERIO });
  const { tarifa } = await enviar('/admin/configuracion/tarifas', admin, {
    baseCentavos: 100000,
    porKmCentavos: 50000,
    porMinutoCentavos: 10000,
    precioMaximoCentavos: 1000000,
  });
  await enviar(`/admin/configuracion/tarifas/${tarifa.id}/publicar`, admin);
  const { regla } = await enviar('/admin/configuracion/reglas', admin, REGLA_VIGENTE);
  await enviar(`/admin/configuracion/reglas/${regla.id}/publicar`, admin, { motivo: 'Inicial.' });

  const viajes = [];
  for (let i = 0; i < cantidad; i += 1) {
    const { cotizacion } = await enviar('/cotizaciones', pasajero, {
      origen: ORIGEN,
      destino: DESTINO,
    });
    const { viaje } = await enviar(
      `/cotizaciones/${cotizacion.id}/confirmar`,
      pasajero,
      {},
      {
        'idempotency-key': randomUUID(),
      },
    );
    const ahora = app.reloj.ahora();
    const finalizado = (await app.repositorioViajes.buscarPorId(viaje.id))
      .asignar(randomUUID(), ahora)
      .marcarEnCamino()
      .iniciar(ahora)
      .finalizar(new Date(ahora.getTime() + 600_000));
    await app.repositorioViajes.actualizar(finalizado);
    viajes.push(finalizado);
  }

  return { admin, pasajero, viajes };
}

function cuerpoSimulacion(regla, estrategia, ahora) {
  return {
    regla,
    desde: new Date(ahora.getTime() - 86_400_000).toISOString(),
    hasta: new Date(ahora.getTime() + 86_400_000).toISOString(),
    ...(estrategia ? { estrategia } : {}),
  };
}

test('el administrador simula una regla: con la vigente no cambia nada; con una más cara, sube', async (t) => {
  const app = await crearAplicacion(t);
  const { admin, viajes } = await prepararHistorial(app, 3);
  const url = `${app.urlBase}/admin/simulaciones/regla-multiplicador`;
  const cobrado = viajes.reduce((suma, viaje) => suma + viaje.precioFijadoCentavos, 0);

  const igual = await llamar(url, {
    method: 'POST',
    token: admin,
    body: cuerpoSimulacion(REGLA_VIGENTE, undefined, app.reloj.ahora()),
  });
  assert.equal(igual.status, 200);
  assert.equal(igual.cuerpo.simulacion.estrategia, 'WORKER');
  assert.equal(igual.cuerpo.simulacion.viajes, 3);
  assert.equal(igual.cuerpo.simulacion.recaudacionActualCentavos, cobrado);
  assert.equal(igual.cuerpo.simulacion.diferenciaCentavos, 0);

  const cara = await llamar(url, {
    method: 'POST',
    token: admin,
    body: cuerpoSimulacion(REGLA_CARA, undefined, app.reloj.ahora()),
  });
  assert.equal(cara.status, 200);
  assert.ok(cara.cuerpo.simulacion.diferenciaCentavos > 0);
  assert.equal(cara.cuerpo.simulacion.viajesConMultiplicadorSimulado, 3);

  // La simulación no publica ni modifica la regla vigente.
  const otraVez = await llamar(url, {
    method: 'POST',
    token: admin,
    body: cuerpoSimulacion(REGLA_VIGENTE, undefined, app.reloj.ahora()),
  });
  assert.equal(otraVez.cuerpo.simulacion.diferenciaCentavos, 0);
});

test('la estrategia BLOQUEANTE solo se acepta si está habilitada y da el mismo resultado', async (t) => {
  const deshabilitada = await crearAplicacion(t);
  const { admin } = await prepararHistorial(deshabilitada, 1);
  const rechazo = await llamar(`${deshabilitada.urlBase}/admin/simulaciones/regla-multiplicador`, {
    method: 'POST',
    token: admin,
    body: cuerpoSimulacion(REGLA_CARA, 'BLOQUEANTE', deshabilitada.reloj.ahora()),
  });
  assert.equal(rechazo.status, 400);

  const habilitada = await crearAplicacion(t, { SIMULACION_PERMITIR_BLOQUEANTE: 'true' });
  const { admin: adminDos } = await prepararHistorial(habilitada, 2);
  const url = `${habilitada.urlBase}/admin/simulaciones/regla-multiplicador`;
  const resultados = [];

  for (const estrategia of ['BLOQUEANTE', 'WORKER']) {
    const respuesta = await llamar(url, {
      method: 'POST',
      token: adminDos,
      body: cuerpoSimulacion(REGLA_CARA, estrategia, habilitada.reloj.ahora()),
    });
    assert.equal(respuesta.status, 200, estrategia);
    // Cambian por diseño entre estrategias; el resto tiene que ser idéntico.
    const resumen = { ...respuesta.cuerpo.simulacion };
    delete resumen.estrategia;
    delete resumen.duracionMs;
    resultados.push(resumen);
  }

  assert.deepEqual(resultados[0], resultados[1]);
});

test('solo el administrador simula y los datos inválidos dan 400', async (t) => {
  const app = await crearAplicacion(t);
  const { admin, pasajero } = await prepararHistorial(app, 1);
  const url = `${app.urlBase}/admin/simulaciones/regla-multiplicador`;
  const ahora = app.reloj.ahora();

  for (const rol of [ROLES.CHOFER, ROLES.OPERADOR_SOPORTE]) {
    const token = await app.cuenta(rol);
    const respuesta = await llamar(url, {
      method: 'POST',
      token,
      body: cuerpoSimulacion(REGLA_CARA, undefined, ahora),
    });
    assert.equal(respuesta.status, 403, rol);
  }
  assert.equal(
    (
      await llamar(url, {
        method: 'POST',
        token: pasajero,
        body: cuerpoSimulacion(REGLA_CARA, undefined, ahora),
      })
    ).status,
    403,
  );
  assert.equal((await llamar(url, { method: 'POST', body: {} })).status, 401);

  const base = cuerpoSimulacion(REGLA_CARA, undefined, ahora);
  for (const [nombre, cuerpo] of [
    ['umbrales invertidos', { ...base, regla: { ...REGLA_CARA, umbralSuperior: '0.1' } }],
    ['mínimo menor que 1', { ...base, regla: { ...REGLA_CARA, multiplicadorMinimo: '0.9' } }],
    ['decimal como número', { ...base, regla: { ...REGLA_CARA, umbralInferior: 0.5 } }],
    ['rango invertido', { ...base, desde: base.hasta, hasta: base.desde }],
    ['rango de más de un año', { ...base, desde: '2020-01-01T00:00:00Z' }],
    ['fecha sin zona', { ...base, desde: '2026-01-01T00:00:00' }],
    ['estrategia inventada', { ...base, estrategia: 'MAGIA' }],
    ['campo de más', { ...base, publicar: true }],
  ]) {
    const respuesta = await llamar(url, { method: 'POST', token: admin, body: cuerpo });
    assert.equal(respuesta.status, 400, nombre);
    assert.equal(respuesta.cuerpo.error.codigo, 'DATOS_INVALIDOS', nombre);
  }
});

test('GET /admin/metricas expone el event loop y la memoria; solo para el administrador', async (t) => {
  const app = await crearAplicacion(t);
  const admin = await app.cuenta(ROLES.ADMINISTRADOR);
  const url = `${app.urlBase}/admin/metricas`;

  const lectura = await llamar(url, { token: admin });
  assert.equal(lectura.status, 200);
  const { eventLoop, memoria } = lectura.cuerpo.metricas;
  for (const valor of [eventLoop.p50Ms, eventLoop.p99Ms, eventLoop.maxMs, memoria.rssMiB]) {
    assert.equal(typeof valor, 'number');
  }

  const reinicio = await llamar(`${url}/reiniciar`, { method: 'POST', token: admin });
  assert.equal(reinicio.status, 200);
  assert.ok(new Date(reinicio.cuerpo.metricas.desde) >= new Date(lectura.cuerpo.metricas.desde));

  for (const rol of [ROLES.PASAJERO, ROLES.CHOFER, ROLES.OPERADOR_SOPORTE]) {
    assert.equal((await llamar(url, { token: await app.cuenta(rol) })).status, 403, rol);
  }
  assert.equal((await llamar(url)).status, 401);
});
