import { createHash } from 'node:crypto';

import { ErrorDeDominio } from '../../domain/errors/error-de-dominio.js';

/** Largo máximo de la clave: `claves_idempotencia.clave` es VARCHAR(255). */
export const LARGO_MAXIMO_CLAVE = 255;

/**
 * Valida la cabecera Idempotency-Key antes de usarla. Sin el control de largo,
 * una clave de más de 255 caracteres llegaba a la base y respondía 500.
 */
export function validarClaveIdempotencia(clave, mensajeSiFalta) {
  if (typeof clave !== 'string' || clave.trim().length === 0) {
    throw new ErrorDeDominio('CLAVE_DE_IDEMPOTENCIA_REQUERIDA', mensajeSiFalta);
  }

  if (clave.length > LARGO_MAXIMO_CLAVE) {
    throw new ErrorDeDominio(
      'DATOS_INVALIDOS',
      `La cabecera Idempotency-Key no puede superar los ${LARGO_MAXIMO_CLAVE} caracteres.`,
    );
  }
}

/**
 * Serializa un valor con las claves de los objetos ordenadas. Así dos cuerpos
 * equivalentes producen la misma huella aunque el cliente cambie el orden de
 * las propiedades.
 */
export function canonicalizar(valor) {
  if (Array.isArray(valor)) {
    return valor.map((elemento) => canonicalizar(elemento));
  }

  if (valor !== null && typeof valor === 'object') {
    const ordenado = {};

    for (const clave of Object.keys(valor).sort()) {
      ordenado[clave] = canonicalizar(valor[clave]);
    }

    return ordenado;
  }

  return valor;
}

/** Huella SHA-256 del contenido canónico de una solicitud. */
export function huellaContenido(valor) {
  const serializado = JSON.stringify(canonicalizar(valor));
  return createHash('sha256').update(serializado, 'utf8').digest('hex');
}
