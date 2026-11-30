import { FASES_RECORRIDO } from '../entities/punto-recorrido.js';
import { ESTADOS_VIAJE } from '../entities/viaje.js';

const FASE_POR_ESTADO = Object.freeze({
  [ESTADOS_VIAJE.ASIGNADO]: FASES_RECORRIDO.ACERCAMIENTO,
  [ESTADOS_VIAJE.CHOFER_EN_CAMINO]: FASES_RECORRIDO.ACERCAMIENTO,
  [ESTADOS_VIAJE.EN_CURSO]: FASES_RECORRIDO.EN_CURSO,
});

/**
 * Fase del recorrido según el estado del viaje, o `null` si en ese estado no
 * se registra recorrido (todavía sin chofer, o ya terminado).
 */
export function faseDelRecorrido(estadoViaje) {
  return FASE_POR_ESTADO[estadoViaje] ?? null;
}

/**
 * Agregación del recorrido (RF-20, ADR-0009): se guarda un punto solo si es el
 * primero, si cambió la fase o si se alejó al menos `distanciaMinimaM` del
 * anterior. Con el chofer parado o en un embotellamiento, los envíos cada 2 s
 * no agregan información y solo agrandan la tabla.
 */
export function debeRegistrarPunto({ anterior, fase, punto, distanciaMinimaM }) {
  if (!anterior) return true;
  if (anterior.fase !== fase) return true;
  return anterior.punto.distanciaA(punto) >= distanciaMinimaM;
}

/**
 * Distancia real recorrida con el pasajero arriba (RF-12).
 *
 * Suma las distancias Haversine entre puntos consecutivos de la fase
 * `EN_CURSO`; los puntos de `ACERCAMIENTO` no se cobran. El recorrido guarda
 * un punto cada `RECORRIDO_DISTANCIA_MINIMA_M`, así que la suma es una
 * aproximación por debajo del recorrido real (ADR-0009).
 *
 * Si hay menos de dos puntos `EN_CURSO` no hay tramo que medir: se usa la
 * distancia estimada de la cotización (Q9 de docs/modelo.md) para que un viaje
 * sin reportes de ubicación no cobre solo la base.
 */
export function distanciaRecorridaM(puntos, { distanciaEstimadaM = null } = {}) {
  const enCurso = (puntos ?? [])
    .filter((punto) => punto.fase === FASES_RECORRIDO.EN_CURSO)
    .sort((a, b) => a.secuencia - b.secuencia);

  if (enCurso.length < 2) {
    return distanciaEstimadaM ?? 0;
  }

  let total = 0;
  for (let indice = 1; indice < enCurso.length; indice += 1) {
    total += enCurso[indice - 1].punto.distanciaA(enCurso[indice].punto);
  }

  return Math.round(total);
}
