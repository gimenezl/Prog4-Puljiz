import { ESTADOS_OFERTA, Oferta } from '../../domain/entities/oferta.js';
import { ESTADOS_VIAJE } from '../../domain/entities/viaje.js';

const LOTE_POR_DEFECTO = 100;

/**
 * Motor de búsqueda secuencial de choferes para un viaje (RF-07 / RF-22).
 *
 * Invariantes:
 * - como máximo una oferta PENDIENTE por viaje (índice único parcial);
 * - el viaje se bloquea antes que sus ofertas (ADR-0004);
 * - si el viaje nunca tuvo ofertas y no hay candidatos, se reintenta hasta el
 *   plazo total; si ya hubo ofertas y se agotaron, se cierra de inmediato;
 * - al cumplirse el plazo total, el viaje se cierra aunque no haya candidatos.
 */
export function crearMotorDeOfertas({
  repositorioViajes,
  repositorioOfertas,
  buscadorDeChoferesCercanos,
  unidadDeTrabajo,
  reloj,
  generadorIds,
  ofertaVigenciaMs,
  busquedaTotalMs,
  radioBusquedaM,
  maxCandidatos,
  vigenciaUbicacionMs,
  lote = LOTE_POR_DEFECTO,
  logger,
}) {
  let enEjecucion = false;

  async function anularPendientes(tx, viajeId, ahora) {
    const pendientes = await repositorioOfertas.listarPendientesPorViaje(viajeId, tx);

    for (const oferta of pendientes) {
      const actualizada =
        oferta.estadoEfectivo(ahora) === ESTADOS_OFERTA.VENCIDA
          ? oferta.vencer(ahora)
          : oferta.anular(ahora);

      await repositorioOfertas.actualizar(actualizada, tx);
    }
  }

  /**
   * Avanza la búsqueda de un viaje que ya está bloqueado en la transacción.
   * Devuelve `{ viaje, oferta }`; `oferta` es `null` cuando no hay candidato
   * (el viaje puede seguir SOLICITADO o haberse cerrado).
   */
  async function avanzarEnTransaccion(tx, viaje, ahora) {
    const pendiente = await repositorioOfertas.buscarPendientePorViaje(viaje.id, tx);

    if (pendiente) {
      if (pendiente.estadoEfectivo(ahora) === ESTADOS_OFERTA.PENDIENTE) {
        return { viaje, oferta: pendiente };
      }

      await repositorioOfertas.actualizar(pendiente.vencer(ahora), tx);
    }

    const ofertas = await repositorioOfertas.listarPorViaje(viaje.id, tx);
    const yaOfertados = new Set(ofertas.map((oferta) => oferta.choferId));
    const plazoCumplido = ahora.getTime() >= viaje.solicitadoEn.getTime() + busquedaTotalMs;

    if (!plazoCumplido) {
      const candidatos = await buscadorDeChoferesCercanos.buscar(
        {
          origen: viaje.origen,
          radioM: radioBusquedaM,
          limite: maxCandidatos,
          ahora,
          vigenciaUbicacionMs,
        },
        tx,
      );
      const siguiente = candidatos.find((candidato) => !yaOfertados.has(candidato.choferId));

      if (siguiente) {
        const orden = ofertas.reduce((maximo, oferta) => Math.max(maximo, oferta.orden), 0) + 1;
        const oferta = new Oferta({
          id: generadorIds.generar(),
          viajeId: viaje.id,
          choferId: siguiente.choferId,
          orden,
          estado: ESTADOS_OFERTA.PENDIENTE,
          creadaEn: ahora,
          venceEn: new Date(ahora.getTime() + ofertaVigenciaMs),
        });

        await repositorioOfertas.crear(oferta, tx);
        return { viaje, oferta };
      }
    }

    // Si ya hubo ofertas, la lista de candidatos se agotó: se cierra. Si nunca
    // hubo ofertas, se espera al plazo total para que el barrido reintente.
    if (ofertas.length > 0 || plazoCumplido) {
      const cerrado = viaje.marcarSinChoferesDisponibles(ahora);
      await repositorioViajes.actualizar(cerrado, tx);
      await anularPendientes(tx, viaje.id, ahora);
      return { viaje: cerrado, oferta: null };
    }

    return { viaje, oferta: null };
  }

  /** Inicia o continúa la búsqueda de un viaje en su propia transacción. */
  async function avanzar({ viajeId }) {
    return unidadDeTrabajo.ejecutar(async (tx) => {
      const viaje = await repositorioViajes.buscarPorIdParaActualizar(viajeId, tx);

      if (!viaje || viaje.estado !== ESTADOS_VIAJE.SOLICITADO) {
        return { viaje, oferta: null };
      }

      return avanzarEnTransaccion(tx, viaje, reloj.ahora());
    });
  }

  /**
   * Barrido periódico: persiste los vencimientos y avanza los viajes que se
   * quedaron sin oferta pendiente. Cada viaje se procesa en su transacción.
   */
  async function ejecutarBarrido() {
    if (enEjecucion) return [];

    enEjecucion = true;

    try {
      const ahora = reloj.ahora();
      const vencidas = await repositorioOfertas.listarPendientesVencidas(ahora, lote);
      const viajesAfectados = new Set(vencidas.map((oferta) => oferta.viajeId));

      if (vencidas.length > 0) {
        await unidadDeTrabajo.ejecutar(async (tx) => {
          for (const oferta of vencidas) {
            const actual = await repositorioOfertas.buscarPorIdParaActualizar(oferta.id, tx);

            if (
              actual?.estado === ESTADOS_OFERTA.PENDIENTE &&
              actual.estadoEfectivo(ahora) === ESTADOS_OFERTA.VENCIDA
            ) {
              await repositorioOfertas.actualizar(actual.vencer(ahora), tx);
            }
          }
        });
      }

      const solicitados = await repositorioViajes.listarSolicitados(lote);
      const viajeIds = new Set([...viajesAfectados, ...solicitados.map((viaje) => viaje.id)]);
      const resultados = [];

      for (const viajeId of viajeIds) {
        try {
          resultados.push(await avanzar({ viajeId }));
        } catch (error) {
          logger?.warn(
            { err: error, viajeId },
            'No se pudo avanzar la búsqueda de ofertas del viaje',
          );
          resultados.push({ viajeId, error });
        }
      }

      return resultados;
    } finally {
      enEjecucion = false;
    }
  }

  return {
    avanzar,
    avanzarEnTransaccion,
    anularPendientes,
    ejecutarBarrido,
  };
}
