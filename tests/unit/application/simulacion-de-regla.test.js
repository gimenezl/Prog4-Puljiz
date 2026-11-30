import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buffersTransferibles,
  crearEmpaquetador,
  empaquetarViajes,
  simularRegla,
} from '../../../src/application/services/simulacion-de-regla.js';
import { calcularMultiplicador } from '../../../src/domain/services/multiplicador.js';
import { calcularPrecio } from '../../../src/domain/services/precio.js';

const TARIFA = {
  id: 'tarifa-1',
  baseCentavos: 100000,
  porKmCentavos: 50000,
  porMinutoCentavos: 2000,
  precioMaximoCentavos: 1000000,
};
const REGLA_ACTUAL = {
  formula: 'LINEAL_POR_TRAMOS',
  umbralInferior: '1',
  umbralSuperior: '3',
  multiplicadorMinimo: '1',
  multiplicadorMaximo: '2',
  escalaMultiplicador: 2,
};
const REGLA_MAS_CARA = { ...REGLA_ACTUAL, umbralInferior: '0.5', multiplicadorMaximo: '2.5' };

/** Un viaje histórico cobrado con REGLA_ACTUAL. */
function viaje({ zonaId = 'centro', solicitudes, choferesDisponibles, distanciaM = 3000 }) {
  const tiempoS = 600;
  const multiplicadorActual = calcularMultiplicador({
    regla: REGLA_ACTUAL,
    solicitudes,
    choferesDisponibles,
  });

  return {
    zonaId,
    solicitudes,
    choferesDisponibles,
    distanciaM,
    tiempoS,
    tarifa: TARIFA,
    multiplicadorActual,
    precioActualCentavos: calcularPrecio({
      tarifa: TARIFA,
      distanciaM,
      tiempoS,
      multiplicador: multiplicadorActual,
    }),
  };
}

const HISTORIAL = [
  viaje({ solicitudes: 1, choferesDisponibles: 4 }), // demanda baja: 1.00
  viaje({ solicitudes: 4, choferesDisponibles: 2 }), // relación 2: 1.50
  viaje({ solicitudes: 9, choferesDisponibles: 0, zonaId: 'norte' }), // sin choferes: máximo
];

test('con la misma regla, la recaudación simulada es la que se cobró', () => {
  const resultado = simularRegla({ regla: REGLA_ACTUAL, paquete: empaquetarViajes(HISTORIAL) });
  const cobrado = HISTORIAL.reduce((suma, v) => suma + v.precioActualCentavos, 0);

  assert.equal(resultado.viajes, 3);
  assert.equal(resultado.recaudacionActualCentavos, cobrado);
  assert.equal(resultado.recaudacionSimuladaCentavos, cobrado);
  assert.equal(resultado.diferenciaCentavos, 0);
  assert.equal(resultado.viajesConMultiplicadorActual, 2);
  assert.equal(resultado.viajesConMultiplicadorSimulado, 2);
});

test('una regla más cara recalcula cada viaje con las funciones de la cotización', () => {
  const resultado = simularRegla({ regla: REGLA_MAS_CARA, paquete: empaquetarViajes(HISTORIAL) });
  const esperado = HISTORIAL.map((v) =>
    calcularPrecio({
      tarifa: TARIFA,
      distanciaM: v.distanciaM,
      tiempoS: v.tiempoS,
      multiplicador: calcularMultiplicador({
        regla: REGLA_MAS_CARA,
        solicitudes: v.solicitudes,
        choferesDisponibles: v.choferesDisponibles,
      }),
    }),
  );

  assert.equal(
    resultado.recaudacionSimuladaCentavos,
    esperado.reduce((a, b) => a + b, 0),
  );
  assert.ok(resultado.diferenciaCentavos > 0);
  // Con umbral inferior 0.5, el viaje de demanda baja (relación 0.25) sigue sin multiplicador.
  assert.equal(resultado.viajesConMultiplicadorSimulado, 2);
  assert.deepEqual(
    resultado.porZona.map((zona) => [zona.zonaId, zona.viajes]),
    [
      ['centro', 2],
      ['norte', 1],
    ],
  );
  assert.equal(resultado.porZona[1].recaudacionSimuladaCentavos, esperado[2]);
});

test('sin viajes devuelve todo en cero', () => {
  assert.deepEqual(simularRegla({ regla: REGLA_ACTUAL, paquete: empaquetarViajes([]) }), {
    viajes: 0,
    recaudacionActualCentavos: 0,
    recaudacionSimuladaCentavos: 0,
    diferenciaCentavos: 0,
    viajesConMultiplicadorActual: 0,
    viajesConMultiplicadorSimulado: 0,
    porZona: [],
  });
});

test('el paquete guarda cada tarifa y zona una sola vez y expone sus buffers', () => {
  const paquete = empaquetarViajes([...HISTORIAL, ...HISTORIAL]);

  assert.equal(paquete.cantidad, 6);
  assert.equal(paquete.tarifas.length, 1);
  assert.deepEqual(paquete.zonas, ['centro', 'norte']);
  assert.equal(
    buffersTransferibles(paquete).every((b) => b instanceof ArrayBuffer),
    true,
  );
});

test('una regla inválida se rechaza como DATOS_INVALIDOS', () => {
  assert.throws(
    () =>
      simularRegla({
        regla: { ...REGLA_ACTUAL, umbralSuperior: '0.5' },
        paquete: empaquetarViajes(HISTORIAL),
      }),
    (error) => error.codigo === 'DATOS_INVALIDOS',
  );
});

test('el empaquetador por páginas crece y da lo mismo que empaquetar todo junto', () => {
  const muchos = Array.from({ length: 50 }, (_, i) => HISTORIAL[i % HISTORIAL.length]);
  const empaquetador = crearEmpaquetador(4);

  for (let i = 0; i < muchos.length; i += 7) empaquetador.agregar(muchos.slice(i, i + 7));

  const porPaginas = empaquetador.terminar();
  const todoJunto = empaquetarViajes(muchos);

  assert.equal(porPaginas.cantidad, 50);
  assert.equal(porPaginas.columnas.solicitudes.length, 50);
  assert.deepEqual(porPaginas, todoJunto);
});
