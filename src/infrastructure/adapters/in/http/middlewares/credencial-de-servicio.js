import { createHash, timingSafeEqual } from 'node:crypto';

import { ErrorDeDominio } from '../../../../../domain/errors/error-de-dominio.js';

const PATRON_BEARER = /^Bearer\s+(\S+)$/i;

function resumen(texto) {
  // Se compara el SHA-256 de cada lado: los dos miden 32 bytes y
  // `timingSafeEqual` no filtra la longitud de la credencial esperada.
  return createHash('sha256').update(texto, 'utf8').digest();
}

/**
 * Middleware para llamadas de otro servicio (ADR-0007): exige
 * `Authorization: Bearer <credencial de servicio>`. No acepta JWT de usuarios.
 *
 * Es fail-closed: si no hay credencial configurada, rechaza todo. La
 * comparación es en tiempo constante para no revelar cuántos caracteres
 * coinciden.
 */
export function crearCredencialDeServicioRequerida({ credencial }) {
  const esperada =
    typeof credencial === 'string' && credencial.length > 0 ? resumen(credencial) : null;

  return (req, _res, next) => {
    const encabezado = req.headers.authorization;
    const coincidencia = typeof encabezado === 'string' ? PATRON_BEARER.exec(encabezado) : null;

    if (
      esperada === null ||
      !coincidencia ||
      !timingSafeEqual(resumen(coincidencia[1]), esperada)
    ) {
      next(new ErrorDeDominio('NO_AUTENTICADO', 'Se requiere la credencial de servicio.'));
      return;
    }

    next();
  };
}
