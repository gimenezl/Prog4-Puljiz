import { z } from 'zod';

import { ESTRATEGIAS_SIMULACION } from '../../../../../application/use-cases/simulaciones/simular-regla-multiplicador.js';
import { esquemaRegla } from './configuracion.schemas.js';

const instante = z.iso.datetime({ offset: true }).transform((texto) => new Date(texto));

export const esquemaSimularRegla = z
  .object({
    regla: esquemaRegla,
    desde: instante,
    hasta: instante,
    estrategia: z
      .enum(Object.values(ESTRATEGIAS_SIMULACION))
      .default(ESTRATEGIAS_SIMULACION.WORKER),
  })
  .strict();
