import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';

import { normalizarRequestId } from '../../../context/request-id.js';
import { createErrorHandler } from './middlewares/error-handler.js';
import { crearAutenticacionRequerida } from './middlewares/authentication.js';
import { crearCredencialDeServicioRequerida } from './middlewares/credencial-de-servicio.js';
import { crearLimitadorLogin } from './middlewares/login-rate-limit.js';
import { notFoundHandler } from './middlewares/not-found.js';
import { crearLimitador } from './middlewares/rate-limit.js';
import { createRequestContextMiddleware } from './middlewares/request-context.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createChoferesRouter } from './routes/choferes.routes.js';
import { createConfiguracionRouter } from './routes/configuracion.routes.js';
import { createCotizacionesRouter } from './routes/cotizaciones.routes.js';
import { createHealthRouter } from './routes/health.routes.js';
import { createIntegracionRouter } from './routes/integracion.routes.js';
import { createOfertasRouter } from './routes/ofertas.routes.js';
import { createReportesRouter } from './routes/reportes.routes.js';
import { createSimulacionesRouter } from './routes/simulaciones.routes.js';
import { createMetricasRouter } from './routes/metricas.routes.js';
import { createEventosRouter } from './routes/eventos.routes.js';
import { createUsuariosRouter } from './routes/usuarios.routes.js';
import { createViajesRouter } from './routes/viajes.routes.js';

function esEnvioDeUbicacion(req) {
  return req.method === 'PUT' && req.path === '/choferes/yo/ubicacion';
}

/**
 * Adaptador de entrada HTTP. Recibe todas sus dependencias ya construidas.
 * No conoce adaptadores concretos ni reglas de negocio.
 */
export function createHttpApp({
  logger,
  readinessCheck,
  auth,
  viajes,
  ofertas,
  choferes,
  cotizaciones,
  configuracion,
  integracion,
  reportes,
  simulaciones,
  monitorDeProceso,
  eventos,
  corsOrigin = '*',
  bodyLimit = '100kb',
  rateLimit: opcionesRateLimit = {},
}) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(cors({ origin: corsOrigin }));
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) =>
        normalizarRequestId(req.headers['x-request-id'] ?? req.headers['x-correlation-id']),
      autoLogging: { ignore: (req) => req.url === '/health' || req.url === '/ready' },
    }),
  );
  app.use(createRequestContextMiddleware({ logger }));

  app.use(express.json({ limit: bodyLimit }));
  app.use(express.urlencoded({ extended: false, limit: bodyLimit }));

  app.use(
    crearLimitador({
      windowMs: opcionesRateLimit.windowMs ?? 60_000,
      limit: opcionesRateLimit.limit ?? 300,
      // La ubicación tiene su propio límite por chofer: muchos choferes detrás
      // de una misma IP (una red móvil, el simulador de carga) no deben
      // bloquearse entre sí por el límite global.
      omitirSi: esEnvioDeUbicacion,
    }),
  );

  app.use(createHealthRouter({ readinessCheck }));

  // Llamadas de servicio a servicio: no pasan por la autenticación de usuarios.
  if (integracion) {
    app.use(
      '/integracion',
      createIntegracionRouter({
        listarViajesFinalizadosPorZona: integracion.listarViajesFinalizadosPorZona,
        credencialDeServicioRequerida: crearCredencialDeServicioRequerida({
          credencial: integracion.credencialDeServicio,
        }),
      }),
    );
  }

  if (auth) {
    const autenticacionRequerida = crearAutenticacionRequerida({
      servicioDeTokens: auth.servicioDeTokens,
    });
    const limitadorLogin = crearLimitadorLogin(auth.loginRateLimit);
    const limitadorRegistro = crearLimitador({
      windowMs: opcionesRateLimit.registro?.windowMs ?? 60_000,
      limit: opcionesRateLimit.registro?.limit ?? 10,
      mensaje: 'Se superó el límite de registros. Intente más tarde.',
    });
    const limitadorViajes = crearLimitador({
      windowMs: opcionesRateLimit.viajes?.windowMs ?? 60_000,
      limit: opcionesRateLimit.viajes?.limit ?? 30,
      mensaje: 'Se superó el límite de operaciones sobre viajes. Intente más tarde.',
    });
    // Va después de la autenticación: la clave es el chofer, no la IP.
    const limitadorUbicacion = crearLimitador({
      windowMs: opcionesRateLimit.ubicacion?.windowMs ?? 10_000,
      limit: opcionesRateLimit.ubicacion?.limit ?? 10,
      mensaje: 'Se superó el límite de envíos de ubicación. Intente más tarde.',
      claveDe: (req) => `chofer:${req.autenticacion.usuarioId}`,
    });

    app.use(
      '/auth',
      createAuthRouter({
        registrarUsuario: auth.registrarUsuario,
        iniciarSesion: auth.iniciarSesion,
        obtenerPerfilUsuario: auth.obtenerPerfilUsuario,
        autenticacionRequerida,
        limitadorLogin,
        limitadorRegistro,
      }),
    );

    app.use(
      '/usuarios',
      createUsuariosRouter({
        obtenerPerfilUsuario: auth.obtenerPerfilUsuario,
        actualizarPerfilUsuario: auth.actualizarPerfilUsuario,
        autenticacionRequerida,
      }),
    );

    if (viajes) {
      app.use(
        '/viajes',
        createViajesRouter({
          ...viajes,
          autenticacionRequerida,
          limitadorViajes,
        }),
      );
    }

    if (ofertas) {
      app.use(
        '/ofertas',
        createOfertasRouter({
          ...ofertas,
          autenticacionRequerida,
          limitadorViajes,
        }),
      );
    }

    if (choferes) {
      app.use(
        '/choferes',
        createChoferesRouter({
          ...choferes,
          autenticacionRequerida,
          limitadorUbicacion,
        }),
      );
    }

    if (cotizaciones) {
      app.use(
        '/cotizaciones',
        createCotizacionesRouter({
          ...cotizaciones,
          autenticacionRequerida,
          limitadorViajes,
        }),
      );
    }

    if (reportes) {
      app.use(
        '/reportes',
        createReportesRouter({
          obtenerReporteDeZona: reportes.obtenerReporteDeZona,
          autenticacionRequerida,
          // Cada consulta llama a otro servicio: límite más bajo que el general,
          // por administrador (corre después de autenticar y autorizar).
          limitadorReportes: crearLimitador({
            windowMs: opcionesRateLimit.reportes?.windowMs ?? 60_000,
            limit: opcionesRateLimit.reportes?.limit ?? 10,
            mensaje: 'Se superó el límite de consultas de reportes. Intente más tarde.',
            claveDe: (req) => `reportes:${req.autenticacion.usuarioId}`,
          }),
        }),
      );
    }

    if (configuracion) {
      app.use(
        '/admin/configuracion',
        createConfiguracionRouter({
          ...configuracion,
          autenticacionRequerida,
          limitadorViajes,
        }),
      );
    }

    if (simulaciones) {
      app.use(
        '/admin/simulaciones',
        createSimulacionesRouter({
          ...simulaciones,
          autenticacionRequerida,
          limitadorViajes,
        }),
      );
    }

    // RF-11: canal de tiempo real (SSE, ADR-0009).
    if (eventos) {
      app.use(
        '/eventos',
        createEventosRouter({
          canalDeEventos: eventos.canalDeEventos,
          obtenerEstadoActual: eventos.obtenerEstadoActual,
          autenticacionRequerida,
        }),
      );
    }

    if (monitorDeProceso) {
      app.use(
        '/admin/metricas',
        createMetricasRouter({ monitorDeProceso, autenticacionRequerida }),
      );
    }
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger }));

  return app;
}
