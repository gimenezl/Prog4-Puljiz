import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { composeApplication } from '../../src/composition-root.js';
import { ROLES, Usuario } from '../../src/domain/entities/usuario.js';
import { loadEnv } from '../../src/infrastructure/config/env.js';
import { detenerServidor, iniciarServidor } from '../helpers/http-server.js';

const CREDENCIAL = 'credencial-de-servicio-de-pruebas-de-32-caracteres';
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
      REPORTES_SERVICE_TOKEN: CREDENCIAL,
      ...variables,
    }),
  );
  const { servidor, urlBase } = await iniciarServidor(composicion.app);

  t.after(async () => {
    await detenerServidor(servidor);
    await composicion.shutdown();
  });

  async function cuenta(rol) {
    const email = `${rol.toLowerCase()}-${randomUUID()}@reportes.test`;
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
    const sesion = await llamar(`${urlBase}/auth/login`, {
      method: 'POST',
      body: { email, contrasena: 'Segura123' },
    });
    return sesion.cuerpo;
  }

  return { ...composicion, urlBase, cuenta };
}

/** Configura zona, tarifa y regla, y deja un viaje cotizado en esa zona FINALIZADO. */
async function prepararViajeFinalizado(app) {
  const admin = await app.cuenta(ROLES.ADMINISTRADOR);
  const pasajero = await app.cuenta(ROLES.PASAJERO);
  const enviar = (ruta, token, body = {}, headers = {}) =>
    llamar(`${app.urlBase}${ruta}`, { method: 'POST', token, body, headers });

  const zona = (
    await enviar('/admin/configuracion/zonas', admin.token, {
      nombre: 'Centro',
      criterio: CRITERIO,
    })
  ).cuerpo.zona;
  const tarifa = (
    await enviar('/admin/configuracion/tarifas', admin.token, {
      baseCentavos: 100000,
      porKmCentavos: 50000,
      porMinutoCentavos: 10000,
      precioMaximoCentavos: 1000000,
    })
  ).cuerpo.tarifa;
  await enviar(`/admin/configuracion/tarifas/${tarifa.id}/publicar`, admin.token);
  const regla = (
    await enviar('/admin/configuracion/reglas', admin.token, {
      umbralInferior: '0.5',
      umbralSuperior: '3',
      multiplicadorMinimo: '1',
      multiplicadorMaximo: '2',
      escalaMultiplicador: 2,
    })
  ).cuerpo.regla;
  await enviar(`/admin/configuracion/reglas/${regla.id}/publicar`, admin.token, {
    motivo: 'Regla inicial.',
  });

  const cotizacion = (
    await enviar('/cotizaciones', pasajero.token, { origen: ORIGEN, destino: DESTINO })
  ).cuerpo.cotizacion;
  const confirmado = (
    await enviar(
      `/cotizaciones/${cotizacion.id}/confirmar`,
      pasajero.token,
      {},
      {
        'idempotency-key': randomUUID(),
      },
    )
  ).cuerpo.viaje;

  // El recorrido del chofer no es lo que se prueba acá: se avanza por dominio.
  const inicio = app.reloj.ahora();
  const finalizado = (await app.repositorioViajes.buscarPorId(confirmado.id))
    .asignar(randomUUID(), inicio)
    .marcarEnCamino()
    .iniciar(inicio)
    .finalizar(new Date(inicio.getTime() + 600_000));
  await app.repositorioViajes.actualizar(finalizado);

  return { zona, viaje: finalizado, admin, pasajero };
}

function rangoAlrededor(fecha) {
  const desde = new Date(fecha.getTime() - 86_400_000).toISOString();
  const hasta = new Date(fecha.getTime() + 86_400_000).toISOString();
  return `desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`;
}

test('con la credencial de servicio devuelve los viajes de la zona sin datos personales', async (t) => {
  const app = await crearAplicacion(t);
  const { zona, viaje } = await prepararViajeFinalizado(app);

  const respuesta = await llamar(
    `${app.urlBase}/integracion/zonas/${zona.id}/viajes-finalizados?${rangoAlrededor(viaje.cerradoEn)}`,
    { token: CREDENCIAL },
  );

  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.cuerpo.zonaId, zona.id);
  assert.deepEqual(respuesta.cuerpo.viajes, [
    {
      id: viaje.id,
      finalizadoEn: viaje.cerradoEn.toISOString(),
      duracionS: 600,
      tarifaFinalCentavos: viaje.precioFijadoCentavos,
      multiplicador: viaje.multiplicadorFijado,
    },
  ]);

  const texto = JSON.stringify(respuesta.cuerpo);
  for (const prohibido of ['pasajeroId', 'choferId', 'origen', 'destino', 'email', 'nombre']) {
    assert.equal(texto.includes(prohibido), false, prohibido);
  }
});

test('sin credencial, con una incorrecta o con el JWT de un usuario responde 401', async (t) => {
  const app = await crearAplicacion(t);
  const admin = await app.cuenta(ROLES.ADMINISTRADOR);
  const url = `${app.urlBase}/integracion/zonas/${randomUUID()}/viajes-finalizados?${rangoAlrededor(new Date())}`;

  for (const token of [undefined, 'otra-credencial-de-servicio-de-32-caracteres', admin.token]) {
    const respuesta = await llamar(url, { token });
    assert.equal(respuesta.status, 401);
    assert.equal(respuesta.cuerpo.error.codigo, 'NO_AUTENTICADO');
  }
});

test('sin credencial configurada rechaza todo, incluso una credencial vacía', async (t) => {
  const app = await crearAplicacion(t, { REPORTES_SERVICE_TOKEN: undefined });
  const url = `${app.urlBase}/integracion/zonas/${randomUUID()}/viajes-finalizados?${rangoAlrededor(new Date())}`;

  assert.equal((await llamar(url, { token: CREDENCIAL })).status, 401);
  assert.equal((await llamar(url, { headers: { authorization: 'Bearer ' } })).status, 401);
});

test('valida el rango y la zona', async (t) => {
  const app = await crearAplicacion(t);
  const { zona } = await prepararViajeFinalizado(app);
  const base = `${app.urlBase}/integracion/zonas`;

  for (const consulta of [
    '',
    'desde=2026-11-01T00:00:00Z',
    'desde=2026-11-01&hasta=2026-11-08',
    'desde=2026-11-01T00:00:00&hasta=2026-11-08T00:00:00',
    'desde=2026-11-08T00:00:00Z&hasta=2026-11-01T00:00:00Z',
    'desde=2026-01-01T00:00:00Z&hasta=2026-03-01T00:00:00Z',
    'desde=2026-11-01T00:00:00Z&hasta=2026-11-08T00:00:00Z&zonaId=otra',
  ]) {
    const respuesta = await llamar(`${base}/${zona.id}/viajes-finalizados?${consulta}`, {
      token: CREDENCIAL,
    });
    assert.equal(respuesta.status, 400, consulta);
    assert.equal(respuesta.cuerpo.error.codigo, 'DATOS_INVALIDOS', consulta);
  }

  const rango = 'desde=2026-11-01T00:00:00Z&hasta=2026-11-08T00:00:00Z';
  assert.equal(
    (await llamar(`${base}/no-es-uuid/viajes-finalizados?${rango}`, { token: CREDENCIAL })).status,
    400,
  );
  assert.equal(
    (await llamar(`${base}/${randomUUID()}/viajes-finalizados?${rango}`, { token: CREDENCIAL }))
      .status,
    404,
  );
});
