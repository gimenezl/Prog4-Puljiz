import { Router } from 'express';

import { vistaOferta } from '../../../../../application/services/vista-oferta.js';
import { ROLES } from '../../../../../domain/entities/usuario.js';
import { asyncHandler } from '../async-handler.js';
import { crearAutorizacionPorRol } from '../middlewares/authorization.js';
import { esquemaListarOfertas } from '../schemas/ofertas.schemas.js';
import { validarConsulta, validarIdentificador } from '../validation.js';

/**
 * Rutas de ofertas. El controlador solo traduce HTTP; la autorización por
 * recurso y las transiciones viven en los casos de uso.
 */
export function createOfertasRouter({
  listarOfertas,
  aceptarOferta,
  rechazarOferta,
  autenticacionRequerida,
  limitadorViajes,
}) {
  const router = Router();
  const soloChofer = crearAutorizacionPorRol(ROLES.CHOFER);

  router.use(autenticacionRequerida);

  router.get(
    '/',
    soloChofer,
    asyncHandler(async (req, res) => {
      const { estado } = validarConsulta(esquemaListarOfertas, req.query);
      const ofertas = await listarOfertas({
        choferId: req.autenticacion.usuarioId,
        estado,
      });

      res.json({ ofertas });
    }),
  );

  router.post(
    '/:id/aceptar',
    limitadorViajes,
    soloChofer,
    asyncHandler(async (req, res) => {
      const ofertaId = validarIdentificador(req.params.id);
      const { oferta, viaje } = await aceptarOferta({
        ofertaId,
        choferId: req.autenticacion.usuarioId,
      });

      res.json({
        oferta: vistaOferta(oferta, viaje),
        viaje: viaje.aVistaPublica(),
      });
    }),
  );

  router.post(
    '/:id/rechazar',
    limitadorViajes,
    soloChofer,
    asyncHandler(async (req, res) => {
      const ofertaId = validarIdentificador(req.params.id);
      const { oferta, viaje } = await rechazarOferta({
        ofertaId,
        choferId: req.autenticacion.usuarioId,
      });

      res.json({ oferta: vistaOferta(oferta, viaje) });
    }),
  );

  return router;
}
