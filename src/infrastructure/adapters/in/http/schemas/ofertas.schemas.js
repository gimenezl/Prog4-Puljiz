import { z } from 'zod';

import { ESTADOS_OFERTA } from '../../../../../domain/entities/oferta.js';

export const esquemaListarOfertas = z
  .object({
    estado: z.enum(Object.values(ESTADOS_OFERTA)).default(ESTADOS_OFERTA.PENDIENTE),
  })
  .strip();
