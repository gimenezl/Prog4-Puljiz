import { z } from 'zod';

// ISO-8601 con zona horaria obligatoria (`Z` o `±hh:mm`), como pide
// docs/python.md §4. Sin zona, la misma fecha significaría otra hora.
const instante = z.iso.datetime({ offset: true }).transform((texto) => new Date(texto));

export const esquemaViajesFinalizados = z
  .object({
    desde: instante,
    hasta: instante,
  })
  .strict();
