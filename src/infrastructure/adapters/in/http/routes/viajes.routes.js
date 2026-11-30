import { Router } from 'express';

import { ROLES } from '../../../../../domain/entities/usuario.js';
import { asyncHandler } from '../async-handler.js';
import { crearAutorizacionPorRol } from '../middlewares/authorization.js';
import {
  esquemaCancelarViaje,
  esquemaCrearViaje,
  esquemaHistorial,
  esquemaViajesActivos,
} from '../schemas/viajes.schemas.js';
import { validarCuerpo, validarIdentificador } from '../validation.js';

/**
 * Rutas de viajes. El controlador solo traduce HTTP: la autorización por
 * recurso, el precio y las transiciones viven en los casos de uso.
 */
export function createViajesRouter({
  crearViaje,
  aceptarViaje,
  marcarEnCamino,
  iniciarViaje,
  cancelarViaje,
  finalizarViaje,
  obtenerViaje,
  obtenerCobro,
  listarViajesDisponibles,
  listarHistorial,
  listarViajesActivos,
  obtenerUbicacionDelViaje,
  obtenerRecorridoDelViaje,
  autenticacionRequerida,
  limitadorViajes,
}) {
  const router = Router();
  const soloPasajero = crearAutorizacionPorRol(ROLES.PASAJERO);
  const soloChofer = crearAutorizacionPorRol(ROLES.CHOFER);
  const puedeCancelar = crearAutorizacionPorRol(
    ROLES.PASAJERO,
    ROLES.CHOFER,
    ROLES.OPERADOR_SOPORTE,
  );

  router.use(autenticacionRequerida);

  router.post(
    '/',
    limitadorViajes,
    soloPasajero,
    asyncHandler(async (req, res) => {
      const { origen, destino } = validarCuerpo(esquemaCrearViaje, req.body);
      const { viaje, reutilizada } = await crearViaje({
        pasajeroId: req.autenticacion.usuarioId,
        origen,
        destino,
        claveIdempotencia: req.get('idempotency-key'),
      });

      if (reutilizada) {
        res.set('Idempotency-Replayed', 'true');
      }

      res.status(reutilizada ? 200 : 201).json({ viaje });
    }),
  );

  // RF-14: historial propio. Solo pasajeros y choferes (lo valida el caso de uso).
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { limite, cursor, estado } = validarCuerpo(esquemaHistorial, req.query);
      const { viajes, siguienteCursor } = await listarHistorial({
        solicitante: req.autenticacion,
        estado,
        cursor,
        limite,
      });

      res.json({ viajes: viajes.map((viaje) => viaje.aVistaPublica()), siguienteCursor });
    }),
  );

  // RF-15: viajes activos para soporte y administración. Va antes de '/:id'.
  router.get(
    '/activos',
    asyncHandler(async (req, res) => {
      const { limite, cursor } = validarCuerpo(esquemaViajesActivos, req.query);
      const { viajes, siguienteCursor } = await listarViajesActivos({
        solicitante: req.autenticacion,
        cursor,
        limite,
      });

      res.json({ viajes: viajes.map((viaje) => viaje.aVistaPublica()), siguienteCursor });
    }),
  );

  router.get(
    '/disponibles',
    soloChofer,
    asyncHandler(async (req, res) => {
      const cercanos = await listarViajesDisponibles({
        choferId: req.autenticacion.usuarioId,
      });

      res.json({
        viajes: cercanos.map(({ viaje, distanciaM }) => ({ ...viaje.aVistaPublica(), distanciaM })),
      });
    }),
  );

  router.get(
    '/:id/cobro',
    asyncHandler(async (req, res) => {
      const viajeId = validarIdentificador(req.params.id);
      const cobro = await obtenerCobro({
        viajeId,
        solicitante: req.autenticacion,
      });

      res.json({ cobro: cobro.aVistaPublica() });
    }),
  );

  // RF-21: solo los participantes del viaje ven ubicación y recorrido.
  router.get(
    '/:id/ubicacion',
    asyncHandler(async (req, res) => {
      const ubicacion = await obtenerUbicacionDelViaje({
        viajeId: validarIdentificador(req.params.id),
        solicitante: req.autenticacion,
      });

      res.json({
        ubicacion: {
          punto: ubicacion.punto.aJSON(),
          actualizadaEn: ubicacion.actualizadaEn.toISOString(),
        },
      });
    }),
  );

  router.get(
    '/:id/recorrido',
    asyncHandler(async (req, res) => {
      const puntos = await obtenerRecorridoDelViaje({
        viajeId: validarIdentificador(req.params.id),
        solicitante: req.autenticacion,
      });

      res.json({ puntos: puntos.map((punto) => punto.aVistaPublica()) });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const viajeId = validarIdentificador(req.params.id);
      const viaje = await obtenerViaje({
        viajeId,
        solicitante: req.autenticacion,
      });

      res.json({ viaje: viaje.aVistaPublica() });
    }),
  );

  router.post(
    '/:id/aceptar',
    limitadorViajes,
    soloChofer,
    asyncHandler(async (req, res) => {
      const viajeId = validarIdentificador(req.params.id);
      const viaje = await aceptarViaje({
        viajeId,
        choferId: req.autenticacion.usuarioId,
      });

      res.json({ viaje: viaje.aVistaPublica() });
    }),
  );

  router.post(
    '/:id/en-camino',
    limitadorViajes,
    soloChofer,
    asyncHandler(async (req, res) => {
      const viajeId = validarIdentificador(req.params.id);
      const viaje = await marcarEnCamino({
        viajeId,
        choferId: req.autenticacion.usuarioId,
      });

      res.json({ viaje: viaje.aVistaPublica() });
    }),
  );

  router.post(
    '/:id/iniciar',
    limitadorViajes,
    soloChofer,
    asyncHandler(async (req, res) => {
      const viajeId = validarIdentificador(req.params.id);
      const viaje = await iniciarViaje({
        viajeId,
        choferId: req.autenticacion.usuarioId,
      });

      res.json({ viaje: viaje.aVistaPublica() });
    }),
  );

  router.post(
    '/:id/finalizar',
    limitadorViajes,
    soloChofer,
    asyncHandler(async (req, res) => {
      const viajeId = validarIdentificador(req.params.id);
      const { viaje, cobro, reutilizada } = await finalizarViaje({
        viajeId,
        choferId: req.autenticacion.usuarioId,
        claveIdempotencia: req.get('idempotency-key'),
      });

      if (reutilizada) {
        res.set('Idempotency-Replayed', 'true');
      }

      res.json({ viaje, cobro });
    }),
  );

  router.post(
    '/:id/cancelar',
    limitadorViajes,
    puedeCancelar,
    asyncHandler(async (req, res) => {
      const viajeId = validarIdentificador(req.params.id);
      const { motivo } = validarCuerpo(esquemaCancelarViaje, req.body);
      const viaje = await cancelarViaje({
        viajeId,
        actor: req.autenticacion,
        motivo,
      });

      res.json({ viaje: viaje.aVistaPublica() });
    }),
  );

  return router;
}
