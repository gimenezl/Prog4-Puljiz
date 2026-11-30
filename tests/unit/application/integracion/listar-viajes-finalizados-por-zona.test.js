import assert from 'node:assert/strict';
import test from 'node:test';

import { crearListarViajesFinalizadosPorZona } from '../../../../src/application/use-cases/integracion/listar-viajes-finalizados-por-zona.js';
import { ESTADOS_VIAJE, Viaje } from '../../../../src/domain/entities/viaje.js';
import { PuntoGeografico } from '../../../../src/domain/value-objects/punto-geografico.js';
import { InMemoryViajeRepository } from '../../../../src/infrastructure/adapters/out/persistence/in-memory-viaje-repository.js';

const ZONA_CENTRO = '00000000-0000-4000-8000-0000000000a1';
const ZONA_NORTE = '00000000-0000-4000-8000-0000000000a2';
const DIA_MS = 86_400_000;
const DESDE = new Date('2026-11-01T00:00:00.000Z');
const HASTA = new Date('2026-11-08T00:00:00.000Z');

let secuencia = 0;

function siguienteId(prefijo) {
  secuencia += 1;
  return `00000000-0000-4000-8000-${prefijo}${String(secuencia).padStart(4, '0')}`;
}

/** Viaje FINALIZADO de 14 minutos que cerró en `cerradoEn`. */
function viajeFinalizado({ cotizacionId, cerradoEn, estado = ESTADOS_VIAJE.FINALIZADO }) {
  const cierre = new Date(cerradoEn);
  const inicio = new Date(cierre.getTime() - 840_000);
  const finalizado = estado === ESTADOS_VIAJE.FINALIZADO;

  return new Viaje({
    id: siguienteId('0000'),
    pasajeroId: '00000000-0000-4000-8000-000000000002',
    origen: new PuntoGeografico({ lat: -34.6037, lng: -58.3816 }),
    destino: new PuntoGeografico({ lat: -34.6083, lng: -58.3712 }),
    distanciaEstimadaM: 1200,
    precioFijadoCentavos: 297500,
    cotizacionId,
    multiplicadorFijado: '1.2500',
    choferId: '00000000-0000-4000-8000-000000000003',
    estado,
    solicitadoEn: new Date(inicio.getTime() - 300_000),
    asignadoEn: new Date(inicio.getTime() - 200_000),
    iniciadoEn: inicio,
    cerradoEn: finalizado ? cierre : null,
    distanciaRealM: finalizado ? 1200 : null,
    tiempoRealS: finalizado ? 840 : null,
    tarifaFinalCentavos: finalizado ? 297500 : null,
  });
}

async function prepararEscenario() {
  // Cotizaciones mínimas: el repositorio solo mira `zonaId`.
  const zonaPorCotizacion = new Map();
  const repositorioCotizaciones = {
    buscarPorId: async (id) =>
      zonaPorCotizacion.has(id) ? { id, zonaId: zonaPorCotizacion.get(id) } : null,
  };
  const repositorioViajes = new InMemoryViajeRepository({ repositorioCotizaciones });
  const repositorioZonas = {
    buscarPorId: async (id) => ([ZONA_CENTRO, ZONA_NORTE].includes(id) ? { id } : null),
  };

  async function guardar(zonaId, datos) {
    const cotizacionId = zonaId === null ? null : siguienteId('c000');
    if (cotizacionId) zonaPorCotizacion.set(cotizacionId, zonaId);
    const viaje = viajeFinalizado({ ...datos, cotizacionId });
    await repositorioViajes.crear(viaje);
    return viaje;
  }

  const listar = crearListarViajesFinalizadosPorZona({
    repositorioZonas,
    repositorioViajes,
    rangoMaximoMs: 31 * DIA_MS,
  });

  return { guardar, listar };
}

test('devuelve solo los finalizados de la zona dentro de [desde, hasta), del más viejo al más nuevo', async () => {
  const { guardar, listar } = await prepararEscenario();

  const segundo = await guardar(ZONA_CENTRO, { cerradoEn: '2026-11-05T10:00:00.000Z' });
  const primero = await guardar(ZONA_CENTRO, { cerradoEn: '2026-11-01T00:00:00.000Z' });
  await guardar(ZONA_NORTE, { cerradoEn: '2026-11-03T10:00:00.000Z' }); // otra zona
  await guardar(null, { cerradoEn: '2026-11-03T10:00:00.000Z' }); // legacy, sin zona
  await guardar(ZONA_CENTRO, { cerradoEn: '2026-11-08T00:00:00.000Z' }); // `hasta` queda afuera
  await guardar(ZONA_CENTRO, { cerradoEn: '2026-10-31T23:59:59.999Z' }); // antes de `desde`
  await guardar(ZONA_CENTRO, {
    cerradoEn: '2026-11-04T10:00:00.000Z',
    estado: ESTADOS_VIAJE.EN_CURSO,
  });

  const resultado = await listar({ zonaId: ZONA_CENTRO, desde: DESDE, hasta: HASTA });

  assert.equal(resultado.zonaId, ZONA_CENTRO);
  assert.deepEqual(
    resultado.viajes.map((viaje) => viaje.id),
    [primero.id, segundo.id],
  );
});

test('la proyección no expone datos personales y calcula la duración', async () => {
  const { guardar, listar } = await prepararEscenario();
  const viaje = await guardar(ZONA_CENTRO, { cerradoEn: '2026-11-02T14:10:00.000Z' });

  const { viajes } = await listar({ zonaId: ZONA_CENTRO, desde: DESDE, hasta: HASTA });

  assert.deepEqual(viajes, [
    {
      id: viaje.id,
      finalizadoEn: new Date('2026-11-02T14:10:00.000Z'),
      duracionS: 840,
      tarifaFinalCentavos: 297500,
      multiplicador: '1.2500',
    },
  ]);
});

test('rechaza rangos invertidos, vacíos o mayores al máximo', async () => {
  const { listar } = await prepararEscenario();

  for (const [desde, hasta] of [
    [HASTA, DESDE],
    [DESDE, DESDE],
    [DESDE, new Date(DESDE.getTime() + 32 * DIA_MS)],
  ]) {
    await assert.rejects(
      listar({ zonaId: ZONA_CENTRO, desde, hasta }),
      (error) => error.codigo === 'DATOS_INVALIDOS',
    );
  }
});

test('una zona inexistente responde NO_ENCONTRADO', async () => {
  const { listar } = await prepararEscenario();

  await assert.rejects(
    listar({ zonaId: '00000000-0000-4000-8000-0000000000ff', desde: DESDE, hasta: HASTA }),
    (error) => error.codigo === 'NO_ENCONTRADO',
  );
});
