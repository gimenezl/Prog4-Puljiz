import assert from 'node:assert/strict';
import test from 'node:test';

import { crearActualizarUbicacionChofer } from '../../../../src/application/use-cases/choferes/actualizar-ubicacion-chofer.js';
import { crearPurgarRecorridos } from '../../../../src/application/use-cases/viajes/purgar-recorridos.js';
import { Chofer } from '../../../../src/domain/entities/chofer.js';
import { ROLES } from '../../../../src/domain/entities/usuario.js';
import { ESTADOS_VIAJE, Viaje } from '../../../../src/domain/entities/viaje.js';
import { PuntoGeografico } from '../../../../src/domain/value-objects/punto-geografico.js';
import { FixedClock } from '../../../../src/infrastructure/adapters/out/clock/fixed-clock.js';
import { InMemoryChoferRepository } from '../../../../src/infrastructure/adapters/out/persistence/in-memory-chofer-repository.js';
import { InMemoryRecorridoRepository } from '../../../../src/infrastructure/adapters/out/persistence/in-memory-recorrido-repository.js';
import { InMemoryUbicacionRepository } from '../../../../src/infrastructure/adapters/out/persistence/in-memory-ubicacion-repository.js';
import { InMemoryViajeRepository } from '../../../../src/infrastructure/adapters/out/persistence/in-memory-viaje-repository.js';

const CHOFER_ID = '00000000-0000-4000-8000-000000000003';
const VIAJE_ID = '00000000-0000-4000-8000-000000000001';
const AHORA = new Date('2026-01-01T12:00:00.000Z');
const OBELISCO = { lat: -34.6037, lng: -58.3816 };

function alNorte(metros) {
  return { lat: OBELISCO.lat + metros / 111_195, lng: OBELISCO.lng };
}

function viajeEn(estado, cerradoEn = null) {
  return new Viaje({
    id: VIAJE_ID,
    pasajeroId: '00000000-0000-4000-8000-000000000002',
    origen: new PuntoGeografico(OBELISCO),
    destino: new PuntoGeografico(alNorte(3000)),
    distanciaEstimadaM: 3000,
    precioFijadoCentavos: 250000,
    choferId: CHOFER_ID,
    estado,
    solicitadoEn: new Date(AHORA.getTime() - 600_000),
    asignadoEn: new Date(AHORA.getTime() - 500_000),
    iniciadoEn: [ESTADOS_VIAJE.EN_CURSO, ESTADOS_VIAJE.FINALIZADO].includes(estado)
      ? new Date(AHORA.getTime() - 400_000)
      : null,
    cerradoEn,
    distanciaRealM: estado === ESTADOS_VIAJE.FINALIZADO ? 3000 : null,
    tiempoRealS: estado === ESTADOS_VIAJE.FINALIZADO ? 400 : null,
    tarifaFinalCentavos: estado === ESTADOS_VIAJE.FINALIZADO ? 250000 : null,
  });
}

async function prepararEscenario({ estado = ESTADOS_VIAJE.ASIGNADO, conViaje = true } = {}) {
  const reloj = new FixedClock(AHORA);
  const repositorioChoferes = new InMemoryChoferRepository();
  const repositorioViajes = new InMemoryViajeRepository();
  const repositorioRecorridos = new InMemoryRecorridoRepository({ repositorioViajes });

  await repositorioViajes.crear(viajeEn(estado));
  await repositorioChoferes.crear(
    new Chofer({
      usuarioId: CHOFER_ID,
      habilitado: true,
      viajeActivoId: conViaje ? VIAJE_ID : null,
    }),
  );

  const actualizar = crearActualizarUbicacionChofer({
    repositorioChoferes,
    repositorioUbicaciones: new InMemoryUbicacionRepository(),
    reloj,
    repositorioViajes,
    repositorioRecorridos,
    distanciaMinimaM: 20,
  });
  const enviar = (punto) =>
    actualizar({
      choferId: CHOFER_ID,
      solicitante: { usuarioId: CHOFER_ID, rol: ROLES.CHOFER },
      punto,
    });

  return { reloj, repositorioViajes, repositorioRecorridos, enviar };
}

test('con viaje activo guarda el recorrido y descarta los puntos a menos de 20 m', async () => {
  const { reloj, repositorioRecorridos, enviar } = await prepararEscenario();

  for (const metros of [0, 5, 12, 30, 35, 80]) {
    await enviar(alNorte(metros));
    reloj.avanzar(2000);
  }

  const puntos = await repositorioRecorridos.listarPorViaje(VIAJE_ID);
  // 0 → guarda; 5 y 12 a menos de 20 m de 0 → no; 30 → sí; 35 a 5 m de 30 → no; 80 → sí.
  assert.deepEqual(
    puntos.map((p) => [p.secuencia, p.fase, Math.round((p.punto.lat - OBELISCO.lat) * 111_195)]),
    [
      [1, 'ACERCAMIENTO', 0],
      [2, 'ACERCAMIENTO', 30],
      [3, 'ACERCAMIENTO', 80],
    ],
  );
  assert.equal(puntos[1].registradaEn.toISOString(), '2026-01-01T12:00:06.000Z');
});

test('cuando sube el pasajero el punto se guarda en fase EN_CURSO aunque no se mueva', async () => {
  const { repositorioViajes, repositorioRecorridos, enviar } = await prepararEscenario();

  await enviar(OBELISCO);
  await repositorioViajes.actualizar(viajeEn(ESTADOS_VIAJE.EN_CURSO));
  await enviar(OBELISCO);

  assert.deepEqual(
    (await repositorioRecorridos.listarPorViaje(VIAJE_ID)).map((p) => p.fase),
    ['ACERCAMIENTO', 'EN_CURSO'],
  );
});

test('sin viaje activo solo se guarda la ubicación vigente, no el recorrido', async () => {
  const { repositorioRecorridos, enviar } = await prepararEscenario({ conViaje: false });

  await enviar(OBELISCO);

  assert.deepEqual(await repositorioRecorridos.listarPorViaje(VIAJE_ID), []);
});

test('la retención borra los recorridos de viajes cerrados hace más de 90 días y nada más', async () => {
  const { reloj, repositorioViajes, repositorioRecorridos, enviar } = await prepararEscenario({
    estado: ESTADOS_VIAJE.EN_CURSO,
  });
  await enviar(OBELISCO);
  await enviar(alNorte(50));

  const purgar = crearPurgarRecorridos({ repositorioRecorridos, reloj, retencionDias: 90 });

  // Viaje todavía activo: no se toca.
  assert.equal(await purgar(), 0);

  await repositorioViajes.actualizar(viajeEn(ESTADOS_VIAJE.FINALIZADO, AHORA));
  reloj.avanzar(89 * 86_400_000);
  assert.equal(await purgar(), 0);

  reloj.avanzar(2 * 86_400_000);
  assert.equal(await purgar(), 2);
  assert.deepEqual(await repositorioRecorridos.listarPorViaje(VIAJE_ID), []);
});
