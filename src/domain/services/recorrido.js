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
