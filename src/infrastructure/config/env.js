import dotenv from 'dotenv';
import { z } from 'zod';

const booleano = z
  .enum(['true', 'false'])
  .default('false')
  .transform((valor) => valor === 'true');

const corsOrigin = z
  .string()
  .default('*')
  .transform((valor) => {
    const normalizado = valor.trim();
    if (normalizado === '*') return '*';
    return normalizado
      .split(',')
      .map((origen) => origen.trim())
      .filter(Boolean);
  });

const esquemaEntorno = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    // Selecciona el juego de adaptadores. El composition root es el único lugar que lo lee.
    ADAPTERS_MODE: z.enum(['real', 'fake']).default('real'),

    // Autenticación
    JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres.').optional(),
    JWT_EXPIRES_IN_MINUTES: z.coerce.number().int().min(1).max(1440).default(60),
    PASSWORD_HASH_COST: z.coerce.number().int().min(4).max(15).default(12),
    LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900000),
    LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(5),
    REGISTRO_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
    REGISTRO_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
    VIAJES_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
    VIAJES_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
    // Ubicación del chofer: límite por chofer (no por IP). 10 cada 10 s admite
    // el envío cada 2 s con margen para reintentos.
    UBICACION_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(10000),
    UBICACION_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),

    // Viajes: tarifa provisional en centavos. El cliente nunca informa importes.
    TARIFA_BASE_CENTAVOS: z.coerce.number().int().min(0).default(100000),
    TARIFA_POR_KM_CENTAVOS: z.coerce.number().int().min(0).default(50000),
    TARIFA_MINIMO_CENTAVOS: z.coerce.number().int().min(0).default(150000),
    TARIFA_MAXIMO_CENTAVOS: z.coerce.number().int().min(0).default(1000000),
    // Antigüedad máxima de la ubicación de un chofer para recibir viajes (RF-03).
    UBICACION_VIGENCIA_MS: z.coerce.number().int().min(1000).default(60000),
    // Búsqueda de choferes y viajes cercanos (RF-06, ADR-0006).
    BUSQUEDA_RADIO_M: z.coerce.number().int().min(100).max(50000).default(5000),
    BUSQUEDA_MAX_CANDIDATOS: z.coerce.number().int().min(1).max(100).default(10),
    // RF-07/RF-22: vigencia de cada oferta, plazo total de búsqueda y período
    // del barrido que vence ofertas y avanza al siguiente candidato.
    OFERTA_VIGENCIA_MS: z.coerce.number().int().min(1000).default(30000),
    OFERTA_BUSQUEDA_TOTAL_MS: z.coerce.number().int().min(1000).default(120000),
    OFERTA_BARRIDO_MS: z.coerce.number().int().min(100).default(5000),
    // Recorrido histórico (RF-20, ADR-0009): distancia mínima entre puntos
    // guardados, días de retención y período del barrido que los borra.
    RECORRIDO_DISTANCIA_MINIMA_M: z.coerce.number().int().min(0).max(1000).default(20),
    RECORRIDO_RETENCION_DIAS: z.coerce.number().int().min(1).max(3650).default(90),
    RECORRIDO_BARRIDO_MS: z.coerce.number().int().min(1000).default(3_600_000),
    // Canal de tiempo real (RF-11, ADR-0009): eventos que se guardan por
    // usuario para reenviar al reconectar, y cada cuánto se manda un latido.
    EVENTOS_HISTORIAL: z.coerce.number().int().min(0).max(1000).default(50),
    EVENTOS_LATIDO_MS: z.coerce.number().int().min(1000).default(15_000),
    // Integración con el servicio de reportes Python (ADR-0007). Sin
    // credencial, el endpoint de integración rechaza todas las llamadas.
    REPORTES_SERVICE_TOKEN: z
      .string()
      .min(32, 'REPORTES_SERVICE_TOKEN debe tener al menos 32 caracteres.')
      .optional(),
    INTEGRACION_RANGO_MAX_DIAS: z.coerce.number().int().min(1).max(366).default(31),
    // URL del servicio Python. Sin ella, GET /reportes responde 503.
    REPORTES_URL: z.url({ protocol: /^https?$/ }).optional(),
    REPORTES_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(3000),
    // Simulación de reglas de multiplicador (tarea pesada, ADR-0008).
    SIMULACION_MAX_CONCURRENTES: z.coerce.number().int().min(1).max(16).default(2),
    SIMULACION_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30000),
    SIMULACION_RANGO_MAX_DIAS: z.coerce.number().int().min(1).max(3660).default(366),
    // Habilita la versión bloqueante solo para medir. Nunca en producción.
    SIMULACION_PERMITIR_BLOQUEANTE: booleano,
    // Cotización por demanda (RF-16/RF-23): ventana de conteo, vigencia de la
    // cotización y velocidad media para estimar el tiempo de recorrido.
    DEMANDA_VENTANA_MS: z.coerce.number().int().min(1000).default(300000),
    COTIZACION_VIGENCIA_MS: z.coerce.number().int().min(1000).default(300000),
    VELOCIDAD_ESTIMADA_KMH: z.coerce.number().positive().max(200).default(30),
    IDEMPOTENCIA_TTL_MS: z.coerce
      .number()
      .int()
      .min(60000)
      .max(7 * 24 * 60 * 60_000)
      .default(24 * 60 * 60_000),

    // PostgreSQL
    DATABASE_URL: z
      .string()
      .min(1)
      .refine((valor) => {
        try {
          const url = new URL(valor);
          return url.protocol === 'postgres:' || url.protocol === 'postgresql:';
        } catch {
          return false;
        }
      }, 'Debe ser una URL PostgreSQL válida')
      .optional(),
    DATABASE_SSL: booleano,
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    DATABASE_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(100).default(5000),
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).default(5000),

    // Ciclo de vida y disponibilidad
    READINESS_TIMEOUT_MS: z.coerce.number().int().min(100).default(3000),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10000),

    // HTTP
    CORS_ORIGIN: corsOrigin,
    BODY_LIMIT: z
      .string()
      .regex(/^\d+(kb|mb)$/i, 'Debe tener el formato 100kb o 1mb')
      .default('100kb'),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  })
  .superRefine((entorno, contexto) => {
    if (entorno.ADAPTERS_MODE === 'real' && !entorno.DATABASE_URL) {
      contexto.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'Es obligatoria cuando ADAPTERS_MODE=real',
      });
    }

    if (entorno.ADAPTERS_MODE === 'real' && !entorno.JWT_SECRET) {
      contexto.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'Es obligatorio cuando ADAPTERS_MODE=real',
      });
    }

    if (entorno.TARIFA_MINIMO_CENTAVOS > entorno.TARIFA_MAXIMO_CENTAVOS) {
      contexto.addIssue({
        code: 'custom',
        path: ['TARIFA_MINIMO_CENTAVOS'],
        message: 'No puede ser mayor que TARIFA_MAXIMO_CENTAVOS',
      });
    }

    if (entorno.OFERTA_BUSQUEDA_TOTAL_MS < entorno.OFERTA_VIGENCIA_MS) {
      contexto.addIssue({
        code: 'custom',
        path: ['OFERTA_BUSQUEDA_TOTAL_MS'],
        message: 'No puede ser menor que OFERTA_VIGENCIA_MS',
      });
    }
  });

/**
 * Carga y valida las variables de entorno una sola vez al arrancar.
 * No se imprimen valores sensibles: solo las claves inválidas.
 */
export function loadEnv(fuente = process.env) {
  dotenv.config({ quiet: true });

  const resultado = esquemaEntorno.safeParse(fuente);

  if (!resultado.success) {
    const detalle = resultado.error.issues
      .map((issue) => `${issue.path.join('.') || 'entorno'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Configuración de entorno inválida: ${detalle}`);
  }

  return resultado.data;
}
