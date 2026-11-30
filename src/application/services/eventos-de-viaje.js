import { ESTADOS_VIAJE } from '../../domain/entities/viaje.js';

export const TIPOS_DE_EVENTO = Object.freeze({
  VIAJE_ESTADO_CAMBIADO: 'viaje.estado_cambiado',
  VIAJE_UBICACION_CHOFER: 'viaje.ubicacion_chofer',
  VIAJE_SIN_CHOFERES: 'viaje.sin_choferes',
  OFERTA_CREADA: 'oferta.creada',
  COBRO_REGISTRADO: 'cobro.registrado',
});

const MAX_OFERTAS_RECORDADAS = 10_000;

/** Participantes de un viaje: el pasajero y, si ya tiene, el chofer. */
function participantes(viaje) {
  return [viaje.pasajeroId, viaje.choferId].filter(Boolean);
}

/**
 * Arma los eventos de tiempo real (docs/api.md §5.7) y decide quién los
 * recibe: siempre los participantes del recurso, con las mismas reglas que la
 * API HTTP. Se llama después de que el caso de uso confirmó su transacción.
 *
 * Acepta el viaje como entidad o como vista pública: los dos exponen `id`,
 * `pasajeroId`, `choferId` y `estado`.
 */
export function crearPublicadorDeEventos({ notificador, logger = null }) {
  // La búsqueda de ofertas puede devolver la misma oferta pendiente varias
  // veces (el barrido la vuelve a ver): se anuncia una sola vez.
  const ofertasAnunciadas = new Set();

  function publicar(evento) {
    try {
      notificador.publicar(evento);
    } catch (error) {
      logger?.warn({ err: error, tipo: evento.tipo }, 'No se pudo publicar el evento');
    }
  }

  function cambioDeViaje(viaje) {
    if (!viaje) return;

    publicar({
      tipo: TIPOS_DE_EVENTO.VIAJE_ESTADO_CAMBIADO,
      destinatarios: participantes(viaje),
      datos: { viajeId: viaje.id, estado: viaje.estado, choferId: viaje.choferId ?? null },
    });

    if (viaje.estado === ESTADOS_VIAJE.SIN_CHOFERES_DISPONIBLES) {
      publicar({
        tipo: TIPOS_DE_EVENTO.VIAJE_SIN_CHOFERES,
        destinatarios: [viaje.pasajeroId],
        datos: { viajeId: viaje.id },
      });
    }
  }

  function ofertaCreada(oferta, vista) {
    if (!oferta || ofertasAnunciadas.has(oferta.id)) return;

    ofertasAnunciadas.add(oferta.id);
    if (ofertasAnunciadas.size > MAX_OFERTAS_RECORDADAS) {
      ofertasAnunciadas.delete(ofertasAnunciadas.values().next().value);
    }

    publicar({
      tipo: TIPOS_DE_EVENTO.OFERTA_CREADA,
      destinatarios: [oferta.choferId],
      datos: vista,
    });
  }

  return {
    cambioDeViaje,
    ofertaCreada,

    /** Resultado de la búsqueda de ofertas (motor): oferta nueva o viaje cerrado. */
    avanceDeBusqueda(resultado, vistaOferta) {
      if (!resultado?.viaje) return;

      if (resultado.oferta) {
        ofertaCreada(resultado.oferta, vistaOferta(resultado.oferta, resultado.viaje));
      } else if (resultado.viaje.estado === ESTADOS_VIAJE.SIN_CHOFERES_DISPONIBLES) {
        cambioDeViaje(resultado.viaje);
      }
    },

    ubicacionDelChofer(viaje, ubicacion) {
      publicar({
        tipo: TIPOS_DE_EVENTO.VIAJE_UBICACION_CHOFER,
        destinatarios: participantes(viaje),
        datos: {
          viajeId: viaje.id,
          punto: ubicacion.punto.aJSON(),
          actualizadaEn: ubicacion.actualizadaEn.toISOString(),
        },
      });
    },

    cobroRegistrado(viaje, cobro) {
      publicar({
        tipo: TIPOS_DE_EVENTO.COBRO_REGISTRADO,
        destinatarios: participantes(viaje),
        datos: {
          viajeId: viaje.id,
          cobroId: cobro.id,
          montoCentavos: cobro.montoCentavos,
          estado: cobro.estado,
        },
      });
    },
  };
}
