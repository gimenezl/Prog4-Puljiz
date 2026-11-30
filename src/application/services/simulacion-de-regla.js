import { aEnteroEscalado } from '../../domain/services/decimal-exacto.js';
import { calcularMultiplicador } from '../../domain/services/multiplicador.js';
import { calcularPrecio } from '../../domain/services/precio.js';

const UNO_ESCALADO = 10000n; // 1.0000 con escala 4

/**
 * Empaqueta los viajes en columnas de typed arrays.
 *
 * Por qué columnas y no un arreglo de objetos: el ejecutor con worker
 * *transfiere* los ArrayBuffer (no los copia). Clonar cientos de miles de
 * objetos con `postMessage` también correría en el hilo principal y lo
 * bloquearía, que es justo lo que se quiere evitar.
 *
 * Cada registro: { zonaId, solicitudes, choferesDisponibles, distanciaM,
 * tiempoS, tarifa, precioActualCentavos, multiplicadorActual }. Las tarifas y
 * las zonas se guardan una sola vez y cada viaje apunta a su índice.
 */
export function empaquetarViajes(registros) {
  const cantidad = registros.length;
  const columnas = {
    solicitudes: new Int32Array(cantidad),
    choferes: new Int32Array(cantidad),
    distanciaM: new Int32Array(cantidad),
    tiempoS: new Int32Array(cantidad),
    precioActual: new Int32Array(cantidad),
    conMultiplicador: new Uint8Array(cantidad),
    tarifa: new Int32Array(cantidad),
    zona: new Int32Array(cantidad),
  };
  const tarifas = [];
  const indiceTarifa = new Map();
  const zonas = [];
  const indiceZona = new Map();

  registros.forEach((registro, i) => {
    if (!indiceTarifa.has(registro.tarifa.id)) {
      indiceTarifa.set(registro.tarifa.id, tarifas.length);
      tarifas.push({
        baseCentavos: registro.tarifa.baseCentavos,
        porKmCentavos: registro.tarifa.porKmCentavos,
        porMinutoCentavos: registro.tarifa.porMinutoCentavos,
        precioMaximoCentavos: registro.tarifa.precioMaximoCentavos,
      });
    }

    if (!indiceZona.has(registro.zonaId)) {
      indiceZona.set(registro.zonaId, zonas.length);
      zonas.push(registro.zonaId);
    }

    columnas.solicitudes[i] = registro.solicitudes;
    columnas.choferes[i] = registro.choferesDisponibles;
    columnas.distanciaM[i] = registro.distanciaM;
    columnas.tiempoS[i] = registro.tiempoS;
    columnas.precioActual[i] = registro.precioActualCentavos;
    // Solo importa si es mayor que 1: con 4 decimales como máximo, un Number
    // compara sin error y evita el BigInt (el empaquetado corre en el hilo
    // principal incluso con la estrategia worker).
    columnas.conMultiplicador[i] = Number(registro.multiplicadorActual) > 1 ? 1 : 0;
    columnas.tarifa[i] = indiceTarifa.get(registro.tarifa.id);
    columnas.zona[i] = indiceZona.get(registro.zonaId);
  });

  return { cantidad, columnas, tarifas, zonas };
}

/** Los buffers que se pueden transferir a un worker sin copiarlos. */
export function buffersTransferibles(paquete) {
  return Object.values(paquete.columnas).map((columna) => columna.buffer);
}

/**
 * Recalcula cada viaje con la regla propuesta y resume cuánto se hubiera
 * cobrado. Usa las mismas funciones de dominio que la cotización
 * (`calcularMultiplicador` y `calcularPrecio`), con las entradas de demanda y
 * la tarifa guardadas en la cotización original: el resultado es lo que esa
 * regla habría cobrado, no una aproximación.
 *
 * Es CPU pura y sincrónica (BigInt en cada viaje). Quién la ejecuta, y en qué
 * hilo, lo decide el ejecutor de infraestructura.
 */
export function simularRegla({ regla, paquete }) {
  const { cantidad, columnas, tarifas, zonas } = paquete;
  const porZona = zonas.map((zonaId) => ({
    zonaId,
    viajes: 0,
    recaudacionActualCentavos: 0,
    recaudacionSimuladaCentavos: 0,
  }));
  let recaudacionActual = 0;
  let recaudacionSimulada = 0;
  let conMultiplicadorActual = 0;
  let conMultiplicadorSimulado = 0;

  for (let i = 0; i < cantidad; i += 1) {
    const multiplicador = calcularMultiplicador({
      regla,
      solicitudes: columnas.solicitudes[i],
      choferesDisponibles: columnas.choferes[i],
    });
    const precio = calcularPrecio({
      tarifa: tarifas[columnas.tarifa[i]],
      distanciaM: columnas.distanciaM[i],
      tiempoS: columnas.tiempoS[i],
      multiplicador,
    });
    const zona = porZona[columnas.zona[i]];

    zona.viajes += 1;
    zona.recaudacionActualCentavos += columnas.precioActual[i];
    zona.recaudacionSimuladaCentavos += precio;
    recaudacionActual += columnas.precioActual[i];
    recaudacionSimulada += precio;
    conMultiplicadorActual += columnas.conMultiplicador[i];
    if (aEnteroEscalado(multiplicador) > UNO_ESCALADO) conMultiplicadorSimulado += 1;
  }

  return {
    viajes: cantidad,
    recaudacionActualCentavos: recaudacionActual,
    recaudacionSimuladaCentavos: recaudacionSimulada,
    diferenciaCentavos: recaudacionSimulada - recaudacionActual,
    viajesConMultiplicadorActual: conMultiplicadorActual,
    viajesConMultiplicadorSimulado: conMultiplicadorSimulado,
    porZona,
  };
}
