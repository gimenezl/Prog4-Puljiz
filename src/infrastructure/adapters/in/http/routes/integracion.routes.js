import { Router } from 'express';

import { asyncHandler } from '../async-handler.js';
import { esquemaViajesFinalizados } from '../schemas/integracion.schemas.js';
import { validarConsulta, validarIdentificador } from '../validation.js';

/**
 * Rutas para el servicio de reportes Python (ADR-0007). Todas exigen la
 * credencial de servicio; ningún usuario, ni siquiera el administrador, entra
 * con su JWT.
 */
export function createIntegracionRouter({
  listarViajesFinalizadosPorZona,
  credencialDeServicioRequerida,
}) {
  const router = Router();

  router.use(credencialDeServicioRequerida);

  router.get(
    '/zonas/:zonaId/viajes-finalizados',
    asyncHandler(async (req, res) => {
      const zonaId = validarIdentificador(req.params.zonaId);
      const { desde, hasta } = validarConsulta(esquemaViajesFinalizados, req.query);

      res.json(await listarViajesFinalizadosPorZona({ zonaId, desde, hasta }));
    }),
  );

  return router;
}
