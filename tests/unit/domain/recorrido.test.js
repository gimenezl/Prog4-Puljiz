import assert from 'node:assert/strict';
import test from 'node:test';

import { FASES_RECORRIDO, PuntoRecorrido } from '../../../src/domain/entities/punto-recorrido.js';
import { ESTADOS_VIAJE } from '../../../src/domain/entities/viaje.js';
import {
  debeRegistrarPunto,
  distanciaRecorridaM,
  faseDelRecorrido,
} from '../../../src/domain/services/recorrido.js';
import { PuntoGeografico } from '../../../src/domain/value-objects/punto-geografico.js';

const VIAJE_ID = '00000000-0000-4000-8000-000000000001';
const OBELISCO = new PuntoGeografico({ lat: -34.6037, lng: -58.3816 });

function punto(fase, lugar = OBELISCO) {
  return new PuntoRecorrido({
    viajeId: VIAJE_ID,
    secuencia: 1,
    fase,
    punto: lugar,
    registradaEn: new Date('2026-01-01T00:00:00Z'),
  });
}

/** Un punto `metros` al norte del Obelisco (1° de latitud ≈ 111 195 m). */
function alNorte(metros) {
  return new PuntoGeografico({ lat: OBELISCO.lat + metros / 111_195, lng: OBELISCO.lng });
}

test('la fase sale del estado: acercamiento con el chofer asignado, en curso con el pasajero arriba', () => {
  assert.equal(faseDelRecorrido(ESTADOS_VIAJE.ASIGNADO), FASES_RECORRIDO.ACERCAMIENTO);
  assert.equal(faseDelRecorrido(ESTADOS_VIAJE.CHOFER_EN_CAMINO), FASES_RECORRIDO.ACERCAMIENTO);
  assert.equal(faseDelRecorrido(ESTADOS_VIAJE.EN_CURSO), FASES_RECORRIDO.EN_CURSO);

  for (const estado of [
    ESTADOS_VIAJE.SOLICITADO,
    ESTADOS_VIAJE.FINALIZADO,
    ESTADOS_VIAJE.CANCELADO_POR_PASAJERO,
    ESTADOS_VIAJE.SIN_CHOFERES_DISPONIBLES,
  ]) {
    assert.equal(faseDelRecorrido(estado), null, estado);
  }
});

test('se guarda el primer punto, un cambio de fase o un movimiento de al menos 20 m', () => {
  const anterior = punto(FASES_RECORRIDO.ACERCAMIENTO);
  const base = { distanciaMinimaM: 20 };

  assert.equal(
    debeRegistrarPunto({ ...base, anterior: null, fase: 'EN_CURSO', punto: OBELISCO }),
    true,
  );
  assert.equal(
    debeRegistrarPunto({
      ...base,
      anterior,
      fase: FASES_RECORRIDO.ACERCAMIENTO,
      punto: alNorte(5),
    }),
    false,
  );
  assert.equal(
    debeRegistrarPunto({
      ...base,
      anterior,
      fase: FASES_RECORRIDO.ACERCAMIENTO,
      punto: alNorte(19),
    }),
    false,
  );
  assert.equal(
    debeRegistrarPunto({
      ...base,
      anterior,
      fase: FASES_RECORRIDO.ACERCAMIENTO,
      punto: alNorte(21),
    }),
    true,
  );
  // Sube el pasajero sin moverse: el cambio de fase se registra igual.
  assert.equal(
    debeRegistrarPunto({ ...base, anterior, fase: FASES_RECORRIDO.EN_CURSO, punto: OBELISCO }),
    true,
  );
});

test('el punto valida su fase y su secuencia', () => {
  assert.throws(
    () => punto('VOLANDO'),
    (error) => error.codigo === 'DATOS_INVALIDOS',
  );
  assert.throws(
    () =>
      new PuntoRecorrido({
        viajeId: VIAJE_ID,
        secuencia: 0,
        fase: FASES_RECORRIDO.EN_CURSO,
        punto: OBELISCO,
        registradaEn: new Date(),
      }),
    (error) => error.codigo === 'DATOS_INVALIDOS',
  );
  assert.deepEqual(punto(FASES_RECORRIDO.EN_CURSO).aVistaPublica(), {
    secuencia: 1,
    fase: 'EN_CURSO',
    punto: { lat: -34.6037, lng: -58.3816 },
    registradaEn: '2026-01-01T00:00:00.000Z',
  });
});

test('la distancia real suma solo los tramos EN_CURSO, en orden de secuencia', () => {
  const crear = (secuencia, fase, lugar) =>
    new PuntoRecorrido({
      viajeId: VIAJE_ID,
      secuencia,
      fase,
      punto: lugar,
      registradaEn: new Date('2026-01-01T00:00:00Z'),
    });

  const puntos = [
    crear(4, FASES_RECORRIDO.EN_CURSO, alNorte(250)),
    crear(1, FASES_RECORRIDO.EN_CURSO, OBELISCO),
    crear(3, FASES_RECORRIDO.ACERCAMIENTO, alNorte(900)),
    crear(2, FASES_RECORRIDO.EN_CURSO, alNorte(100)),
  ];

  assert.equal(distanciaRecorridaM(puntos), 250);
});

test('sin dos puntos EN_CURSO se usa la distancia estimada (Q9)', () => {
  assert.equal(distanciaRecorridaM([], { distanciaEstimadaM: 3000 }), 3000);
  assert.equal(
    distanciaRecorridaM([punto(FASES_RECORRIDO.EN_CURSO)], { distanciaEstimadaM: 3000 }),
    3000,
  );
  assert.equal(distanciaRecorridaM([punto(FASES_RECORRIDO.EN_CURSO)]), 0);
});
