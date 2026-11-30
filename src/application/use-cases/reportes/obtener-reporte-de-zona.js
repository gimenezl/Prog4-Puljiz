import { ROLES } from '../../../domain/entities/usuario.js';
import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';

/**
 * Caso de uso: ver el último reporte de una zona calculado por el servicio
 * Python (docs/python.md §3.3). Solo para el administrador.
 *
 * Primero se verifica la zona en Node, así un id inexistente no llega a
 * Python. Si Python está caído, el puerto lanza SERVICIO_NO_DISPONIBLE (503).
 */
export function crearObtenerReporteDeZona({ repositorioZonas, servicioDeReportes }) {
  return async function obtenerReporteDeZona({ solicitante, zonaId }) {
    if (solicitante?.rol !== ROLES.ADMINISTRADOR) {
      throw new ErrorDeDominio('NO_AUTORIZADO', 'Solo el administrador ve los reportes.');
    }

    const zona = await repositorioZonas.buscarPorId(zonaId);

    if (!zona) {
      throw new ErrorDeDominio('NO_ENCONTRADO', 'La zona no existe.');
    }

    const reporte = await servicioDeReportes.obtenerReporteDeZona(zonaId);

    if (!reporte) {
      throw new ErrorDeDominio('NO_ENCONTRADO', 'El reporte de esta zona todavía no se calculó.');
    }

    return reporte;
  };
}
