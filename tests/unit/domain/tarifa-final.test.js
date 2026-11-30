import assert from 'node:assert/strict';
import test from 'node:test';

import { calcularTarifaFinal } from '../../../src/domain/services/tarifa-final.js';

const TARIFA = Object.freeze({
  baseCentavos: 100000,
  porKmCentavos: 50000,
  porMinutoCentavos: 10000,
  precioMaximoCentavos: 1000000,
});

test('la tarifa final usa la misma función de la estimación con el multiplicador fijado', () => {
  const final = calcularTarifaFinal({
    tarifa: TARIFA,
    distanciaRealM: 1000,
    tiempoRealS: 60,
    multiplicadorFijado: '1.2500',
    precioFijadoCentavos: 500000,
  });

  // (100000 + 50000 * 1 km + 10000 * 1 min) * 1.25 = 200000
  assert.equal(final, 200000);
});

test('un recorrido más largo nunca cobra más que el precio fijado', () => {
  const final = calcularTarifaFinal({
    tarifa: TARIFA,
    distanciaRealM: 6000,
    tiempoRealS: 600,
    multiplicadorFijado: '1.2500',
    precioFijadoCentavos: 500000,
  });

  // (100000 + 300000 + 100000) * 1.25 = 625000, tope 500000.
  assert.equal(final, 500000);
});

test('el multiplicador fijado en 1 no usa la demanda posterior', () => {
  const final = calcularTarifaFinal({
    tarifa: TARIFA,
    distanciaRealM: 1000,
    tiempoRealS: 60,
    multiplicadorFijado: '1.0000',
    precioFijadoCentavos: 500000,
  });

  assert.equal(final, 160000);
});

test('rechaza un precio fijado inválido', () => {
  for (const precioFijadoCentavos of [-1, 1.5, null, undefined]) {
    assert.throws(
      () =>
        calcularTarifaFinal({
          tarifa: TARIFA,
          distanciaRealM: 1000,
          tiempoRealS: 60,
          multiplicadorFijado: '1.0000',
          precioFijadoCentavos,
        }),
      (error) => error.codigo === 'DATOS_INVALIDOS',
    );
  }
});
