import { Router } from 'express';

import { ROLES } from '../../../../../domain/entities/usuario.js';
import { crearAutorizacionPorRol } from '../middlewares/authorization.js';

/**
 * Métricas del proceso para las mediciones de carga (solo administrador).
 * No es lógica de negocio: lee el monitor de infraestructura directamente.
 */
export function createMetricasRouter({ monitorDeProceso, autenticacionRequerida }) {
  const router = Router();

  router.use(autenticacionRequerida, crearAutorizacionPorRol(ROLES.ADMINISTRADOR));

  router.get('/', (_req, res) => {
    res.json({ metricas: monitorDeProceso.instantanea() });
  });

  // POST porque cambia estado: borra lo acumulado y abre una ventana nueva.
  router.post('/reiniciar', (_req, res) => {
    res.json({ metricas: monitorDeProceso.reiniciar() });
  });

  return router;
}
