import { Router } from 'express';

import { ROLES } from '../../../../../domain/entities/usuario.js';
import { asyncHandler } from '../async-handler.js';
import { crearAutorizacionPorRol } from '../middlewares/authorization.js';
import { esquemaSimularRegla } from '../schemas/simulaciones.schemas.js';
import { validarCuerpo } from '../validation.js';

/** Simulaciones del administrador: calculan, no publican ni guardan nada. */
export function createSimulacionesRouter({
  simularReglaMultiplicador,
  autenticacionRequerida,
  limitadorViajes,
}) {
  const router = Router();

  router.use(autenticacionRequerida);

  router.post(
    '/regla-multiplicador',
    crearAutorizacionPorRol(ROLES.ADMINISTRADOR),
    limitadorViajes,
    asyncHandler(async (req, res) => {
      const datos = validarCuerpo(esquemaSimularRegla, req.body);
      const simulacion = await simularReglaMultiplicador({
        solicitante: req.autenticacion,
        ...datos,
      });

      res.json({ simulacion });
    }),
  );

  return router;
}
