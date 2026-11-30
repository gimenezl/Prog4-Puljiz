import { Router } from 'express';

import { ROLES } from '../../../../../domain/entities/usuario.js';
import { asyncHandler } from '../async-handler.js';
import { crearAutorizacionPorRol } from '../middlewares/authorization.js';
import { validarIdentificador } from '../validation.js';

/** Reportes por zona del servicio Python, consultados a través de Node. */
export function createReportesRouter({
  obtenerReporteDeZona,
  autenticacionRequerida,
  limitadorReportes,
}) {
  const router = Router();

  router.use(autenticacionRequerida);

  router.get(
    '/zonas/:zonaId',
    crearAutorizacionPorRol(ROLES.ADMINISTRADOR),
    limitadorReportes,
    asyncHandler(async (req, res) => {
      const reporte = await obtenerReporteDeZona({
        solicitante: req.autenticacion,
        zonaId: validarIdentificador(req.params.zonaId),
      });

      res.json({ reporte });
    }),
  );

  return router;
}
