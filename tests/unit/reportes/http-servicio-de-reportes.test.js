import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import { HttpServicioDeReportes } from '../../../src/infrastructure/adapters/out/reportes/http-servicio-de-reportes.js';

const CREDENCIAL = 'credencial-de-servicio-de-pruebas-de-32-caracteres';
const ZONA_ID = 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a20';
const REPORTE = {
  zonaId: ZONA_ID,
  desde: '2026-11-01T00:00:00Z',
  hasta: '2026-11-08T00:00:00Z',
  viajesFinalizados: 3,
  sumaTarifasCentavos: 812000,
  duracionPromedioS: 905,
  multiplicadorPromedio: '1.17',
  porcentajeConMultiplicador: 66.7,
  calculadoEn: '2026-11-08T10:00:00Z',
};

/** Servidor que hace de Python; `responder` decide qué contesta. */
async function levantarPython(t, responder) {
  const pedidos = [];
  const servidor = createServer((req, res) => {
    pedidos.push({ url: req.url, authorization: req.headers.authorization });
    responder(req, res);
  });

  await new Promise((resolver) => servidor.listen(0, '127.0.0.1', resolver));
  t.after(() => {
    servidor.closeAllConnections();
    return new Promise((resolver) => servidor.close(resolver));
  });

  return { urlBase: `http://127.0.0.1:${servidor.address().port}`, pedidos };
}

function responderJson(res, status, cuerpo) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(cuerpo));
}

function crearAdaptador(urlBase, timeoutMs = 500) {
  return new HttpServicioDeReportes({ urlBase, credencial: CREDENCIAL, timeoutMs });
}

const esNoDisponible = (error) => error.codigo === 'SERVICIO_NO_DISPONIBLE';

test('pide el reporte con la credencial de servicio y lo devuelve validado', async (t) => {
  const python = await levantarPython(t, (_req, res) =>
    responderJson(res, 200, { ...REPORTE, campoExtra: 'se descarta' }),
  );

  const reporte = await crearAdaptador(`${python.urlBase}/`).obtenerReporteDeZona(ZONA_ID);

  assert.deepEqual(reporte, REPORTE);
  assert.deepEqual(python.pedidos, [
    { url: `/reportes/zonas/${ZONA_ID}`, authorization: `Bearer ${CREDENCIAL}` },
  ]);
});

test('un 404 de Python significa que el reporte nunca se calculó', async (t) => {
  const python = await levantarPython(t, (_req, res) => responderJson(res, 404, {}));

  assert.equal(await crearAdaptador(python.urlBase).obtenerReporteDeZona(ZONA_ID), null);
});

test('si Python tarda más que el tiempo máximo, corta y responde no disponible', async (t) => {
  const python = await levantarPython(t, (_req, res) => {
    setTimeout(() => responderJson(res, 200, REPORTE), 2000).unref();
  });
  const inicio = performance.now();

  await assert.rejects(
    crearAdaptador(python.urlBase, 200).obtenerReporteDeZona(ZONA_ID),
    esNoDisponible,
  );
  assert.ok(performance.now() - inicio < 1500, 'no esperó a Python más de lo configurado');
});

test('un error 500, un contrato roto, JSON inválido o Python apagado son no disponible', async (t) => {
  const casos = [
    (_req, res) => responderJson(res, 500, { error: 'boom' }),
    (_req, res) => responderJson(res, 200, { ...REPORTE, viajesFinalizados: 'tres' }),
    (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{no es json');
    },
  ];

  for (const responder of casos) {
    const python = await levantarPython(t, responder);
    await assert.rejects(
      crearAdaptador(python.urlBase).obtenerReporteDeZona(ZONA_ID),
      esNoDisponible,
    );
  }

  // Puerto 1: no escucha nadie, la conexión se rechaza.
  await assert.rejects(
    crearAdaptador('http://127.0.0.1:1').obtenerReporteDeZona(ZONA_ID),
    esNoDisponible,
  );
});

test('sin URL configurada se comporta como un servicio caído', async () => {
  await assert.rejects(crearAdaptador(undefined).obtenerReporteDeZona(ZONA_ID), esNoDisponible);
});
