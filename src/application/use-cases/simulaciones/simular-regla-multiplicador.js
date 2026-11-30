import { ROLES } from '../../../domain/entities/usuario.js';
import { ErrorDeDominio } from '../../../domain/errors/error-de-dominio.js';
import { calcularMultiplicador } from '../../../domain/services/multiplicador.js';
import { crearEmpaquetador } from '../../services/simulacion-de-regla.js';

export const ESTRATEGIAS_SIMULACION = Object.freeze({
  WORKER: 'WORKER',
  BLOQUEANTE: 'BLOQUEANTE',
});

/**
 * Caso de uso: «¿cuánto se hubiera cobrado con esta regla?» (tarea pesada,
 * ADR-0008). Solo para el administrador; no publica ni guarda nada.
 *
 * Recalcula cada viaje finalizado del rango con la regla propuesta. La
 * estrategia BLOQUEANTE existe para medir la diferencia y solo se acepta si
 * `permitirBloqueante` está activo (nunca en producción).
 */
export function crearSimularReglaMultiplicador({
  fuenteDeSimulacion,
  ejecutorFinal,
  ejecutorBloqueante,
  permitirBloqueante,
  rangoMaximoMs,
  tamanoPagina = 5000,
}) {
  return async function simularReglaMultiplicador({
    solicitante,
    regla,
    desde,
    hasta,
    estrategia = ESTRATEGIAS_SIMULACION.WORKER,
  }) {
    if (solicitante?.rol !== ROLES.ADMINISTRADOR) {
      throw new ErrorDeDominio('NO_AUTORIZADO', 'Solo el administrador simula reglas.');
    }

    if (desde.getTime() >= hasta.getTime() || hasta.getTime() - desde.getTime() > rangoMaximoMs) {
      throw new ErrorDeDominio(
        'DATOS_INVALIDOS',
        `\`desde\` tiene que ser anterior a \`hasta\` y el rango no puede superar ${Math.round(
          rangoMaximoMs / 86_400_000,
        )} días.`,
      );
    }

    if (estrategia === ESTRATEGIAS_SIMULACION.BLOQUEANTE && !permitirBloqueante) {
      throw new ErrorDeDominio(
        'DATOS_INVALIDOS',
        'La estrategia BLOQUEANTE está deshabilitada en este entorno.',
      );
    }

    const reglaCompleta = { ...regla, formula: 'LINEAL_POR_TRAMOS' };
    // Valida la regla antes de leer la base: una regla inválida no cuesta nada.
    calcularMultiplicador({ regla: reglaCompleta, solicitudes: 0, choferesDisponibles: 0 });

    // Lee y empaqueta por páginas: entre página y página el event loop atiende
    // otros pedidos y no se acumulan cientos de miles de objetos (ADR-0008).
    const empaquetador = crearEmpaquetador();
    for await (const pagina of fuenteDeSimulacion.recorrerFinalizados({
      desde,
      hasta,
      tamanoPagina,
    })) {
      empaquetador.agregar(pagina);
    }

    const ejecutor =
      estrategia === ESTRATEGIAS_SIMULACION.BLOQUEANTE ? ejecutorBloqueante : ejecutorFinal;

    const inicio = performance.now();
    const resumen = await ejecutor.ejecutar({
      regla: reglaCompleta,
      paquete: empaquetador.terminar(),
    });

    return {
      desde,
      hasta,
      estrategia,
      regla,
      ...resumen,
      duracionMs: Math.round(performance.now() - inicio),
    };
  };
}
