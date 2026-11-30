import assert from 'node:assert/strict';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import test from 'node:test';

import {
  empaquetarViajes,
  simularRegla,
} from '../../../src/application/services/simulacion-de-regla.js';
import { EjecutorEnHiloPrincipal } from '../../../src/infrastructure/adapters/out/simulacion/ejecutor-en-hilo-principal.js';
import { EjecutorEnWorker } from '../../../src/infrastructure/adapters/out/simulacion/ejecutor-en-worker.js';

const TARIFA = {
  id: 'tarifa-1',
  baseCentavos: 100000,
  porKmCentavos: 50000,
  porMinutoCentavos: 2000,
  precioMaximoCentavos: 1000000,
};
const REGLA = {
  formula: 'LINEAL_POR_TRAMOS',
  umbralInferior: '0.5',
  umbralSuperior: '3',
  multiplicadorMinimo: '1',
  multiplicadorMaximo: '2.5',
  escalaMultiplicador: 2,
};

function historial(cantidad) {
  return Array.from({ length: cantidad }, (_, i) => ({
    zonaId: `zona-${i % 4}`,
    solicitudes: i % 13,
    choferesDisponibles: i % 7,
    distanciaM: 1000 + (i % 9000),
    tiempoS: 300 + (i % 1200),
    tarifa: TARIFA,
    multiplicadorActual: i % 3 === 0 ? '1.00' : '1.25',
    precioActualCentavos: 250000,
  }));
}

/** Corre `tarea` y devuelve el mayor bloqueo del event loop, en ms. */
async function mayorBloqueoDurante(tarea) {
  const monitor = monitorEventLoopDelay({ resolution: 10 });
  monitor.enable();
  // Deja que el monitor tome su primera muestra antes de cargar el hilo.
  await new Promise((resolver) => setTimeout(resolver, 50));
  await tarea();
  // Un tick más para que el monitor registre el último intervalo.
  await new Promise((resolver) => setTimeout(resolver, 20));
  monitor.disable();
  return monitor.max / 1e6;
}

test('los dos ejecutores devuelven exactamente lo mismo que simularRegla', async () => {
  const registros = historial(2000);
  const esperado = simularRegla({ regla: REGLA, paquete: empaquetarViajes(registros) });

  for (const ejecutor of [new EjecutorEnHiloPrincipal(), new EjecutorEnWorker()]) {
    const resumen = await ejecutor.ejecutar({ regla: REGLA, paquete: empaquetarViajes(registros) });
    assert.deepEqual(resumen, esperado, ejecutor.constructor.name);
  }
});

test('el worker deja libre el event loop; la versión ingenua lo bloquea', async () => {
  const registros = historial(200_000);

  const bloqueoIngenuo = await mayorBloqueoDurante(() =>
    new EjecutorEnHiloPrincipal().ejecutar({ regla: REGLA, paquete: empaquetarViajes(registros) }),
  );
  const paquete = empaquetarViajes(registros);
  const bloqueoWorker = await mayorBloqueoDurante(() =>
    new EjecutorEnWorker().ejecutar({ regla: REGLA, paquete }),
  );

  // Con 200 000 viajes el cálculo tarda unos 400 ms: la versión ingenua deja
  // al event loop sin atender todo ese tiempo; con el worker, solo el arranque.
  assert.ok(bloqueoIngenuo > 150, `ingenuo: ${bloqueoIngenuo} ms`);
  assert.ok(bloqueoWorker < 100, `worker: ${bloqueoWorker} ms`);
  assert.ok(bloqueoWorker * 3 < bloqueoIngenuo);
});

test('el paquete se transfiere al worker: el hilo principal ya no lo puede usar', async () => {
  const paquete = empaquetarViajes(historial(100));

  await new EjecutorEnWorker().ejecutar({ regla: REGLA, paquete });

  assert.equal(paquete.columnas.solicitudes.length, 0);
});

test('una regla inválida vuelve del worker como DATOS_INVALIDOS', async () => {
  await assert.rejects(
    new EjecutorEnWorker().ejecutar({
      regla: { ...REGLA, multiplicadorMinimo: '0.5' },
      paquete: empaquetarViajes(historial(10)),
    }),
    (error) => error.codigo === 'DATOS_INVALIDOS',
  );
});

test('rechaza simulaciones por encima del máximo concurrente y libera el cupo al terminar', async () => {
  const ejecutor = new EjecutorEnWorker({ maxConcurrentes: 1 });
  const primera = ejecutor.ejecutar({ regla: REGLA, paquete: empaquetarViajes(historial(20_000)) });

  await assert.rejects(
    ejecutor.ejecutar({ regla: REGLA, paquete: empaquetarViajes(historial(10)) }),
    (error) => error.codigo === 'SIMULACION_OCUPADA',
  );

  await primera;
  assert.equal(ejecutor.enCurso, 0);
  await ejecutor.ejecutar({ regla: REGLA, paquete: empaquetarViajes(historial(10)) });
});

test('corta el worker que supera el tiempo máximo', async () => {
  const ejecutor = new EjecutorEnWorker({ timeoutMs: 20 });

  await assert.rejects(
    ejecutor.ejecutar({ regla: REGLA, paquete: empaquetarViajes(historial(200_000)) }),
    (error) => error.codigo === 'SIMULACION_TIEMPO_AGOTADO',
  );
  assert.equal(ejecutor.enCurso, 0);
});
