import { Router } from 'express';

import { asyncHandler } from '../async-handler.js';

/** `Last-Event-ID` es un entero que puso el propio servidor; si no lo es, se ignora. */
function leerUltimoId(req) {
  const valor = req.get('last-event-id');
  return valor && /^\d{1,15}$/.test(valor) ? Number(valor) : null;
}

/**
 * Canal de tiempo real (RF-11, ADR-0009): `GET /eventos` con
 * `Accept: text/event-stream` y el mismo JWT de la API.
 *
 * Cada usuario recibe solo los eventos de los recursos que puede leer por HTTP
 * (los decide el publicador de eventos). Al conectar se manda `estado.actual`;
 * al reconectar con `Last-Event-ID`, además, los eventos que se perdió.
 */
export function createEventosRouter({
  canalDeEventos,
  obtenerEstadoActual,
  autenticacionRequerida,
}) {
  const router = Router();

  router.get(
    '/',
    autenticacionRequerida,
    asyncHandler(async (req, res) => {
      // La marca se toma ANTES de leer el snapshot: lo publicado hasta ahí ya
      // está en el snapshot; lo posterior se reenvía después (ver CanalSse).
      // El snapshot se arma antes de abrir el stream: si falla, el cliente
      // recibe un error HTTP normal y no un stream a medias.
      const marca = canalDeEventos.ultimoId();
      const snapshot = await obtenerEstadoActual({ solicitante: req.autenticacion });

      canalDeEventos.conectar({
        usuarioId: req.autenticacion.usuarioId,
        res,
        ultimoIdRecibido: leerUltimoId(req),
        marca,
        snapshot,
      });
    }),
  );

  return router;
}
