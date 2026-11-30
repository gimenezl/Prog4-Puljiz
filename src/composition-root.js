import { createHttpApp } from './infrastructure/adapters/in/http/app.js';
import { JavaScriptBuscadorDeChoferes } from './infrastructure/adapters/out/geografia/javascript-buscador-de-choferes.js';
import { PostgisBuscadorDeChoferes } from './infrastructure/adapters/out/geografia/postgis-buscador-de-choferes.js';
import { FixedClock } from './infrastructure/adapters/out/clock/fixed-clock.js';
import { SystemClock } from './infrastructure/adapters/out/clock/system-clock.js';
import { CryptoIdGenerator } from './infrastructure/adapters/out/ids/crypto-id-generator.js';
import { InMemoryIdGenerator } from './infrastructure/adapters/out/ids/in-memory-id-generator.js';
import { MedidorDeDemanda } from './infrastructure/adapters/out/demanda/medidor-de-demanda.js';
import { EstimadorDeRecorridoHaversine } from './infrastructure/adapters/out/recorrido/estimador-de-recorrido.js';
import { InMemoryChoferRepository } from './infrastructure/adapters/out/persistence/in-memory-chofer-repository.js';
import { InMemoryCobroRepository } from './infrastructure/adapters/out/persistence/in-memory-cobro-repository.js';
import { InMemoryCotizacionRepository } from './infrastructure/adapters/out/persistence/in-memory-cotizacion-repository.js';
import { InMemoryDatabase } from './infrastructure/adapters/out/persistence/in-memory-database.js';
import { InMemoryIdempotencyRepository } from './infrastructure/adapters/out/persistence/in-memory-idempotency-repository.js';
import { InMemoryOfertaRepository } from './infrastructure/adapters/out/persistence/in-memory-oferta-repository.js';
import { InMemoryReglaRepository } from './infrastructure/adapters/out/persistence/in-memory-regla-repository.js';
import { InMemoryTarifaRepository } from './infrastructure/adapters/out/persistence/in-memory-tarifa-repository.js';
import { InMemoryUbicacionRepository } from './infrastructure/adapters/out/persistence/in-memory-ubicacion-repository.js';
import { InMemoryZonaRepository } from './infrastructure/adapters/out/persistence/in-memory-zona-repository.js';
import { InMemoryUnitOfWork } from './infrastructure/adapters/out/persistence/in-memory-unit-of-work.js';
import { InMemoryUserRepository } from './infrastructure/adapters/out/persistence/in-memory-user-repository.js';
import { InMemoryVehiculoRepository } from './infrastructure/adapters/out/persistence/in-memory-vehiculo-repository.js';
import { InMemoryViajeRepository } from './infrastructure/adapters/out/persistence/in-memory-viaje-repository.js';
import { PostgresChoferRepository } from './infrastructure/adapters/out/persistence/postgres-chofer-repository.js';
import { PostgresCobroRepository } from './infrastructure/adapters/out/persistence/postgres-cobro-repository.js';
import { PostgresCotizacionRepository } from './infrastructure/adapters/out/persistence/postgres-cotizacion-repository.js';
import { PostgresDatabase } from './infrastructure/adapters/out/persistence/postgres-database.js';
import { PostgresIdempotencyRepository } from './infrastructure/adapters/out/persistence/postgres-idempotency-repository.js';
import { PostgresOfertaRepository } from './infrastructure/adapters/out/persistence/postgres-oferta-repository.js';
import { PostgresReglaRepository } from './infrastructure/adapters/out/persistence/postgres-regla-repository.js';
import { PostgresTarifaRepository } from './infrastructure/adapters/out/persistence/postgres-tarifa-repository.js';
import { PostgresUbicacionRepository } from './infrastructure/adapters/out/persistence/postgres-ubicacion-repository.js';
import { PostgresZonaRepository } from './infrastructure/adapters/out/persistence/postgres-zona-repository.js';
import { PostgresUnitOfWork } from './infrastructure/adapters/out/persistence/postgres-unit-of-work.js';
import { PostgresUserRepository } from './infrastructure/adapters/out/persistence/postgres-user-repository.js';
import { PostgresVehiculoRepository } from './infrastructure/adapters/out/persistence/postgres-vehiculo-repository.js';
import { PostgresViajeRepository } from './infrastructure/adapters/out/persistence/postgres-viaje-repository.js';
import { SimuladorDeCobroDeterminista } from './infrastructure/adapters/out/payments/simulador-de-cobro-determinista.js';
import { SimuladorDeCobroEnMemoria } from './infrastructure/adapters/out/payments/simulador-de-cobro-en-memoria.js';
import { HttpServicioDeReportes } from './infrastructure/adapters/out/reportes/http-servicio-de-reportes.js';
import { InMemoryServicioDeReportes } from './infrastructure/adapters/out/reportes/in-memory-servicio-de-reportes.js';
import { crearObtenerReporteDeZona } from './application/use-cases/reportes/obtener-reporte-de-zona.js';
import { EjecutorEnHiloPrincipal } from './infrastructure/adapters/out/simulacion/ejecutor-en-hilo-principal.js';
import { EjecutorEnWorker } from './infrastructure/adapters/out/simulacion/ejecutor-en-worker.js';
import { InMemoryFuenteDeSimulacion } from './infrastructure/adapters/out/simulacion/in-memory-fuente-de-simulacion.js';
import { PostgresFuenteDeSimulacion } from './infrastructure/adapters/out/simulacion/postgres-fuente-de-simulacion.js';
import { crearSimularReglaMultiplicador } from './application/use-cases/simulaciones/simular-regla-multiplicador.js';
import { MonitorDeProceso } from './infrastructure/observability/monitor-de-proceso.js';
import { BcryptPasswordHasher } from './infrastructure/adapters/out/security/bcrypt-password-hasher.js';
import { InMemoryPasswordHasher } from './infrastructure/adapters/out/security/in-memory-password-hasher.js';
import { InMemoryTokenService } from './infrastructure/adapters/out/security/in-memory-token-service.js';
import { JwtTokenService } from './infrastructure/adapters/out/security/jwt-token-service.js';
import { createReadinessCheck } from './infrastructure/health/readiness-check.js';
import { createLogger } from './infrastructure/logging/logger.js';
import {
  crearActualizarZona,
  crearCrearRegla,
  crearCrearTarifa,
  crearCrearZona,
  crearEditarRegla,
  crearEditarTarifa,
  crearListarReglas,
  crearListarTarifas,
  crearListarZonas,
  crearPublicarRegla,
  crearPublicarTarifa,
} from './application/use-cases/configuracion/configuracion-administrativa.js';
import { crearMotorDeOfertas } from './application/services/motor-de-ofertas.js';
import { crearConfirmarCotizacion } from './application/use-cases/cotizaciones/confirmar-cotizacion.js';
import {
  crearListarCotizaciones,
  crearObtenerCotizacion,
} from './application/use-cases/cotizaciones/consultar-cotizaciones.js';
import { crearCotizar } from './application/use-cases/cotizaciones/cotizar.js';
import { crearActualizarPerfilUsuario } from './application/use-cases/auth/actualizar-perfil-usuario.js';
import { crearIniciarSesion } from './application/use-cases/auth/iniciar-sesion.js';
import { crearObtenerPerfilUsuario } from './application/use-cases/auth/obtener-perfil-usuario.js';
import { crearRegistrarUsuario } from './application/use-cases/auth/registrar-usuario.js';
import { crearActualizarDisponibilidadChofer } from './application/use-cases/choferes/actualizar-disponibilidad-chofer.js';
import { crearActualizarUbicacionChofer } from './application/use-cases/choferes/actualizar-ubicacion-chofer.js';
import { crearGuardarVehiculo } from './application/use-cases/choferes/guardar-vehiculo.js';
import { crearHabilitarChofer } from './application/use-cases/choferes/habilitar-chofer.js';
import { crearObtenerPerfilChofer } from './application/use-cases/choferes/obtener-perfil-chofer.js';
import { crearObtenerVehiculo } from './application/use-cases/choferes/obtener-vehiculo.js';
import { crearAceptarOferta } from './application/use-cases/ofertas/aceptar-oferta.js';
import { crearBarridoOfertas } from './application/use-cases/ofertas/barrido-ofertas.js';
import { crearIniciarBusquedaOferta } from './application/use-cases/ofertas/iniciar-busqueda-oferta.js';
import { crearListarOfertas } from './application/use-cases/ofertas/listar-ofertas.js';
import { crearRechazarOferta } from './application/use-cases/ofertas/rechazar-oferta.js';
import { crearAceptarViaje } from './application/use-cases/viajes/aceptar-viaje.js';
import { crearCancelarViaje } from './application/use-cases/viajes/cancelar-viaje.js';
import { crearCrearViaje } from './application/use-cases/viajes/crear-viaje.js';
import { crearFinalizarViaje } from './application/use-cases/viajes/finalizar-viaje.js';
import { crearIniciarViaje } from './application/use-cases/viajes/iniciar-viaje.js';
import { crearMarcarEnCamino } from './application/use-cases/viajes/marcar-en-camino.js';
import { crearListarHistorial } from './application/use-cases/viajes/listar-historial.js';
import { crearListarViajesActivos } from './application/use-cases/viajes/listar-viajes-activos.js';
import { crearPurgarRecorridos } from './application/use-cases/viajes/purgar-recorridos.js';
import { crearObtenerEstadoActual } from './application/use-cases/viajes/obtener-estado-actual.js';
import { crearPublicadorDeEventos } from './application/services/eventos-de-viaje.js';
import { vistaOferta } from './application/services/vista-oferta.js';
import { CanalSse } from './infrastructure/realtime/canal-sse.js';
import {
  crearObtenerRecorridoDelViaje,
  crearObtenerUbicacionDelViaje,
} from './application/use-cases/viajes/ubicacion-del-viaje.js';
import { InMemoryRecorridoRepository } from './infrastructure/adapters/out/persistence/in-memory-recorrido-repository.js';
import { PostgresRecorridoRepository } from './infrastructure/adapters/out/persistence/postgres-recorrido-repository.js';
import { crearListarViajesFinalizadosPorZona } from './application/use-cases/integracion/listar-viajes-finalizados-por-zona.js';
import { crearListarViajesDisponibles } from './application/use-cases/viajes/listar-viajes-disponibles.js';
import { crearObtenerCobro } from './application/use-cases/viajes/obtener-cobro.js';
import { crearObtenerViaje } from './application/use-cases/viajes/obtener-viaje.js';

/**
 * Único punto de composición de la aplicación.
 *
 * Aquí se crean los adaptadores y se inyectan en los puertos. Cambiar de
 * implementación real a falsa se hace únicamente con ADAPTERS_MODE o
 * modificando este archivo.
 */
export function composeApplication(entorno) {
  const logger = createLogger(entorno);
  const usaAdaptadoresFalsos = entorno.ADAPTERS_MODE === 'fake';

  const baseDeDatos = usaAdaptadoresFalsos
    ? new InMemoryDatabase()
    : new PostgresDatabase({
        connectionString: entorno.DATABASE_URL,
        ssl: entorno.DATABASE_SSL,
        max: entorno.DATABASE_POOL_MAX,
        connectionTimeoutMs: entorno.DATABASE_CONNECTION_TIMEOUT_MS,
        statementTimeoutMs: entorno.DATABASE_STATEMENT_TIMEOUT_MS,
        logger,
      });

  const reloj = usaAdaptadoresFalsos ? new FixedClock() : new SystemClock();

  const repositorioUsuarios = usaAdaptadoresFalsos
    ? new InMemoryUserRepository()
    : new PostgresUserRepository({ baseDeDatos });

  const repositorioChoferes = usaAdaptadoresFalsos
    ? new InMemoryChoferRepository()
    : new PostgresChoferRepository({ baseDeDatos });

  const repositorioCotizaciones = usaAdaptadoresFalsos
    ? new InMemoryCotizacionRepository()
    : new PostgresCotizacionRepository({ baseDeDatos });

  const repositorioViajes = usaAdaptadoresFalsos
    ? new InMemoryViajeRepository({ repositorioCotizaciones })
    : new PostgresViajeRepository({ baseDeDatos });

  const repositorioOfertas = usaAdaptadoresFalsos
    ? new InMemoryOfertaRepository()
    : new PostgresOfertaRepository({ baseDeDatos });

  const repositorioClavesIdempotencia = usaAdaptadoresFalsos
    ? new InMemoryIdempotencyRepository()
    : new PostgresIdempotencyRepository({ baseDeDatos });

  const repositorioCobros = usaAdaptadoresFalsos
    ? new InMemoryCobroRepository()
    : new PostgresCobroRepository({ baseDeDatos });

  const repositorioVehiculos = usaAdaptadoresFalsos
    ? new InMemoryVehiculoRepository()
    : new PostgresVehiculoRepository({ baseDeDatos });

  const repositorioUbicaciones = usaAdaptadoresFalsos
    ? new InMemoryUbicacionRepository()
    : new PostgresUbicacionRepository({ baseDeDatos });

  // RF-20: recorrido histórico, en una tabla aparte de la ubicación vigente.
  const repositorioRecorridos = usaAdaptadoresFalsos
    ? new InMemoryRecorridoRepository({ repositorioViajes })
    : new PostgresRecorridoRepository({ baseDeDatos });

  // RF-06: con PostgreSQL la búsqueda la resuelve PostGIS con el índice GiST.
  const buscadorDeChoferesCercanos = usaAdaptadoresFalsos
    ? new JavaScriptBuscadorDeChoferes({ repositorioChoferes, repositorioUbicaciones })
    : new PostgisBuscadorDeChoferes({ baseDeDatos });

  const repositorioZonas = usaAdaptadoresFalsos
    ? new InMemoryZonaRepository()
    : new PostgresZonaRepository({ baseDeDatos });

  const repositorioTarifas = usaAdaptadoresFalsos
    ? new InMemoryTarifaRepository()
    : new PostgresTarifaRepository({ baseDeDatos });

  const repositorioReglas = usaAdaptadoresFalsos
    ? new InMemoryReglaRepository()
    : new PostgresReglaRepository({ baseDeDatos });

  const unidadDeTrabajo = usaAdaptadoresFalsos
    ? new InMemoryUnitOfWork({
        participantes: [
          repositorioUsuarios,
          repositorioChoferes,
          repositorioViajes,
          repositorioOfertas,
          repositorioClavesIdempotencia,
          repositorioCobros,
          repositorioVehiculos,
          repositorioUbicaciones,
          repositorioZonas,
          repositorioTarifas,
          repositorioReglas,
          repositorioCotizaciones,
          repositorioRecorridos,
        ],
      })
    : new PostgresUnitOfWork({ baseDeDatos });

  const hasherContrasenas = usaAdaptadoresFalsos
    ? new InMemoryPasswordHasher()
    : new BcryptPasswordHasher({ costo: entorno.PASSWORD_HASH_COST });

  const generadorIds = usaAdaptadoresFalsos ? new InMemoryIdGenerator() : new CryptoIdGenerator();

  const motorOfertas = crearMotorDeOfertas({
    repositorioViajes,
    repositorioOfertas,
    buscadorDeChoferesCercanos,
    unidadDeTrabajo,
    reloj,
    generadorIds,
    ofertaVigenciaMs: entorno.OFERTA_VIGENCIA_MS,
    busquedaTotalMs: entorno.OFERTA_BUSQUEDA_TOTAL_MS,
    radioBusquedaM: entorno.BUSQUEDA_RADIO_M,
    maxCandidatos: entorno.BUSQUEDA_MAX_CANDIDATOS,
    vigenciaUbicacionMs: entorno.UBICACION_VIGENCIA_MS,
    logger,
  });

  // RF-11 (ADR-0009): canal SSE y publicador de eventos. Los eventos se
  // publican DESPUÉS de que cada caso de uso confirmó su transacción: por eso
  // se agregan acá, decorando el caso de uso, y no dentro de la transacción.
  const canalDeEventos = new CanalSse({
    reloj,
    maxHistorial: entorno.EVENTOS_HISTORIAL,
    latidoMs: entorno.EVENTOS_LATIDO_MS,
  });
  const publicadorDeEventos = crearPublicadorDeEventos({ notificador: canalDeEventos, logger });
  const conEventos =
    (casoDeUso, alTerminar) =>
    async (...argumentos) => {
      const resultado = await casoDeUso(...argumentos);
      alTerminar(resultado);
      return resultado;
    };

  const simuladorDeCobro = usaAdaptadoresFalsos
    ? new SimuladorDeCobroEnMemoria()
    : new SimuladorDeCobroDeterminista();

  // ADR-0007: Python es opcional para Node. Si no responde, solo falla /reportes.
  const servicioDeReportes = usaAdaptadoresFalsos
    ? new InMemoryServicioDeReportes()
    : new HttpServicioDeReportes({
        urlBase: entorno.REPORTES_URL,
        credencial: entorno.REPORTES_SERVICE_TOKEN,
        timeoutMs: entorno.REPORTES_TIMEOUT_MS,
        logger,
      });

  const servicioDeTokens = usaAdaptadoresFalsos
    ? new InMemoryTokenService({
        minutosDeVida: entorno.JWT_EXPIRES_IN_MINUTES,
        reloj,
      })
    : new JwtTokenService({
        secreto: entorno.JWT_SECRET,
        minutosDeVida: entorno.JWT_EXPIRES_IN_MINUTES,
        reloj,
      });

  const tarifa = {
    baseCentavos: entorno.TARIFA_BASE_CENTAVOS,
    porKmCentavos: entorno.TARIFA_POR_KM_CENTAVOS,
    minimoCentavos: entorno.TARIFA_MINIMO_CENTAVOS,
    maximoCentavos: entorno.TARIFA_MAXIMO_CENTAVOS,
  };

  const registrarUsuario = crearRegistrarUsuario({
    repositorioUsuarios,
    repositorioChoferes,
    unidadDeTrabajo,
    hasher: hasherContrasenas,
    reloj,
    generadorIds,
  });
  const iniciarSesion = crearIniciarSesion({
    repositorioUsuarios,
    hasher: hasherContrasenas,
    servicioDeTokens,
  });
  const obtenerPerfilUsuario = crearObtenerPerfilUsuario({ repositorioUsuarios });
  const actualizarPerfilUsuario = crearActualizarPerfilUsuario({ repositorioUsuarios });

  const iniciarBusquedaOferta = conEventos(crearIniciarBusquedaOferta({ motorOfertas }), (avance) =>
    publicadorDeEventos.avanceDeBusqueda(avance, vistaOferta),
  );

  const crearViajeBase = crearCrearViaje({
    repositorioViajes,
    repositorioClavesIdempotencia,
    unidadDeTrabajo,
    reloj,
    generadorIds,
    tarifa,
    ttlIdempotenciaMs: entorno.IDEMPOTENCIA_TTL_MS,
  });

  /**
   * La búsqueda de oferta se dispara después de confirmar la transacción del
   * viaje. Si falla, el viaje queda creado y el barrido lo retoma.
   */
  const crearViaje = async (parametros) => {
    const resultado = await crearViajeBase(parametros);

    if (!resultado.reutilizada) {
      try {
        await iniciarBusquedaOferta({ viajeId: resultado.viaje.id });
      } catch (error) {
        logger.warn(
          { err: error, viajeId: resultado.viaje.id },
          'No se pudo iniciar la búsqueda de ofertas del viaje',
        );
      }
    }

    return resultado;
  };

  const avisarCambio = (viaje) => publicadorDeEventos.cambioDeViaje(viaje);

  const aceptarViaje = conEventos(
    crearAceptarViaje({
      repositorioViajes,
      repositorioChoferes,
      repositorioUbicaciones,
      repositorioOfertas,
      unidadDeTrabajo,
      reloj,
      vigenciaUbicacionMs: entorno.UBICACION_VIGENCIA_MS,
      motorOfertas,
    }),
    avisarCambio,
  );
  const marcarEnCamino = conEventos(
    crearMarcarEnCamino({ repositorioViajes, unidadDeTrabajo }),
    avisarCambio,
  );
  const iniciarViaje = conEventos(
    crearIniciarViaje({ repositorioViajes, unidadDeTrabajo, reloj }),
    avisarCambio,
  );
  const cancelarViaje = conEventos(
    crearCancelarViaje({
      repositorioViajes,
      repositorioChoferes,
      repositorioOfertas,
      unidadDeTrabajo,
      reloj,
    }),
    avisarCambio,
  );
  const finalizarViaje = conEventos(
    crearFinalizarViaje({
      repositorioViajes,
      repositorioChoferes,
      repositorioCotizaciones,
      repositorioTarifas,
      repositorioRecorridos,
      repositorioCobros,
      repositorioClavesIdempotencia,
      simuladorDeCobro,
      unidadDeTrabajo,
      reloj,
      generadorIds,
      ttlIdempotenciaMs: entorno.IDEMPOTENCIA_TTL_MS,
    }),
    // Un reintento con la misma clave no cambió nada: no se vuelve a avisar.
    ({ viaje, cobro, reutilizada }) => {
      if (reutilizada) return;
      avisarCambio(viaje);
      publicadorDeEventos.cobroRegistrado(viaje, cobro);
    },
  );
  const obtenerViaje = crearObtenerViaje({ repositorioViajes });
  const obtenerCobro = crearObtenerCobro({ repositorioViajes, repositorioCobros });
  const listarHistorial = crearListarHistorial({ repositorioViajes });
  const listarViajesActivos = crearListarViajesActivos({ repositorioViajes });
  const obtenerUbicacionDelViaje = crearObtenerUbicacionDelViaje({
    repositorioViajes,
    repositorioUbicaciones,
  });
  const obtenerRecorridoDelViaje = crearObtenerRecorridoDelViaje({
    repositorioViajes,
    repositorioRecorridos,
  });
  const listarViajesFinalizadosPorZona = crearListarViajesFinalizadosPorZona({
    repositorioZonas,
    repositorioViajes,
    rangoMaximoMs: entorno.INTEGRACION_RANGO_MAX_DIAS * 86_400_000,
  });
  const obtenerReporteDeZona = crearObtenerReporteDeZona({
    repositorioZonas,
    servicioDeReportes,
  });

  // Tarea pesada (ADR-0008). Los dos ejecutores existen siempre: el
  // bloqueante solo se usa si SIMULACION_PERMITIR_BLOQUEANTE=true, para medir.
  const simularReglaMultiplicador = crearSimularReglaMultiplicador({
    fuenteDeSimulacion: usaAdaptadoresFalsos
      ? new InMemoryFuenteDeSimulacion({
          repositorioViajes,
          repositorioCotizaciones,
          repositorioTarifas,
        })
      : new PostgresFuenteDeSimulacion({ baseDeDatos }),
    ejecutorFinal: new EjecutorEnWorker({
      maxConcurrentes: entorno.SIMULACION_MAX_CONCURRENTES,
      timeoutMs: entorno.SIMULACION_TIMEOUT_MS,
    }),
    ejecutorBloqueante: new EjecutorEnHiloPrincipal(),
    permitirBloqueante: entorno.SIMULACION_PERMITIR_BLOQUEANTE,
    rangoMaximoMs: entorno.SIMULACION_RANGO_MAX_DIAS * 86_400_000,
  });
  const listarViajesDisponibles = crearListarViajesDisponibles({
    repositorioViajes,
    repositorioChoferes,
    repositorioUbicaciones,
    reloj,
    vigenciaUbicacionMs: entorno.UBICACION_VIGENCIA_MS,
    radioBusquedaM: entorno.BUSQUEDA_RADIO_M,
  });

  const aceptarOferta = conEventos(
    crearAceptarOferta({
      repositorioViajes,
      repositorioOfertas,
      repositorioChoferes,
      repositorioUbicaciones,
      unidadDeTrabajo,
      reloj,
      motorOfertas,
      vigenciaUbicacionMs: entorno.UBICACION_VIGENCIA_MS,
    }),
    ({ viaje }) => avisarCambio(viaje),
  );
  // Si al rechazar no quedan candidatos, el viaje se cierra: se avisa. Si hay
  // otro candidato, su oferta la anuncia el próximo barrido.
  const rechazarOferta = conEventos(
    crearRechazarOferta({
      repositorioViajes,
      repositorioOfertas,
      unidadDeTrabajo,
      reloj,
      motorOfertas,
    }),
    ({ viaje }) => publicadorDeEventos.avanceDeBusqueda({ viaje, oferta: null }, vistaOferta),
  );
  const listarOfertas = crearListarOfertas({
    repositorioOfertas,
    repositorioViajes,
    reloj,
  });
  const barridoOfertas = conEventos(crearBarridoOfertas({ motorOfertas }), (resultados) => {
    for (const avance of resultados ?? []) {
      publicadorDeEventos.avanceDeBusqueda(avance, vistaOferta);
    }
  });
  const obtenerEstadoActual = crearObtenerEstadoActual({
    repositorioViajes,
    obtenerUbicacionDelViaje,
    listarOfertas,
  });

  const medidorDeDemanda = new MedidorDeDemanda({
    repositorioViajes,
    repositorioChoferes,
    repositorioUbicaciones,
    ventanaMs: entorno.DEMANDA_VENTANA_MS,
    ubicacionVigenciaMs: entorno.UBICACION_VIGENCIA_MS,
  });
  const estimadorDeRecorrido = new EstimadorDeRecorridoHaversine({
    velocidadEstimadaKmh: entorno.VELOCIDAD_ESTIMADA_KMH,
  });

  const crearZona = crearCrearZona({
    repositorioZonas,
    unidadDeTrabajo,
    reloj,
    generadorIds,
  });
  const actualizarZona = crearActualizarZona({ repositorioZonas, unidadDeTrabajo });
  const listarZonas = crearListarZonas({ repositorioZonas });

  const crearTarifa = crearCrearTarifa({
    repositorioTarifas,
    unidadDeTrabajo,
    reloj,
    generadorIds,
  });
  const editarTarifa = crearEditarTarifa({ repositorioTarifas, unidadDeTrabajo });
  const publicarTarifa = crearPublicarTarifa({ repositorioTarifas, unidadDeTrabajo, reloj });
  const listarTarifas = crearListarTarifas({ repositorioTarifas });

  const crearRegla = crearCrearRegla({
    repositorioReglas,
    unidadDeTrabajo,
    reloj,
    generadorIds,
  });
  const editarRegla = crearEditarRegla({ repositorioReglas, unidadDeTrabajo });
  const publicarRegla = crearPublicarRegla({ repositorioReglas, unidadDeTrabajo, reloj });
  const listarReglas = crearListarReglas({ repositorioReglas });

  const cotizar = crearCotizar({
    repositorioZonas,
    repositorioTarifas,
    repositorioReglas,
    repositorioCotizaciones,
    medidorDeDemanda,
    estimadorDeRecorrido,
    unidadDeTrabajo,
    reloj,
    generadorIds,
    vigenciaMs: entorno.COTIZACION_VIGENCIA_MS,
  });
  const confirmarCotizacionBase = crearConfirmarCotizacion({
    repositorioCotizaciones,
    repositorioViajes,
    repositorioClavesIdempotencia,
    unidadDeTrabajo,
    reloj,
    generadorIds,
    ttlIdempotenciaMs: entorno.IDEMPOTENCIA_TTL_MS,
  });

  const confirmarCotizacion = async (parametros) => {
    const resultado = await confirmarCotizacionBase(parametros);

    if (!resultado.reutilizada) {
      try {
        await iniciarBusquedaOferta({ viajeId: resultado.viaje.id });
      } catch (error) {
        logger.warn(
          { err: error, viajeId: resultado.viaje.id },
          'No se pudo iniciar la búsqueda de ofertas del viaje confirmado',
        );
      }
    }

    return resultado;
  };
  const obtenerCotizacion = crearObtenerCotizacion({ repositorioCotizaciones, reloj });
  const listarCotizaciones = crearListarCotizaciones({ repositorioCotizaciones, reloj });

  const obtenerPerfilChofer = crearObtenerPerfilChofer({ repositorioChoferes });
  const actualizarDisponibilidadChofer = crearActualizarDisponibilidadChofer({
    repositorioChoferes,
    unidadDeTrabajo,
  });
  const habilitarChofer = crearHabilitarChofer({
    repositorioChoferes,
    repositorioVehiculos,
    unidadDeTrabajo,
  });
  const actualizarUbicacionChofer = crearActualizarUbicacionChofer({
    repositorioChoferes,
    repositorioUbicaciones,
    reloj,
    repositorioViajes,
    repositorioRecorridos,
    distanciaMinimaM: entorno.RECORRIDO_DISTANCIA_MINIMA_M,
    publicadorDeEventos,
  });
  const purgarRecorridos = crearPurgarRecorridos({
    repositorioRecorridos,
    reloj,
    retencionDias: entorno.RECORRIDO_RETENCION_DIAS,
  });
  const obtenerVehiculo = crearObtenerVehiculo({ repositorioVehiculos });
  const guardarVehiculo = crearGuardarVehiculo({
    repositorioChoferes,
    repositorioVehiculos,
    unidadDeTrabajo,
    generadorIds,
  });

  const monitorDeProceso = new MonitorDeProceso();

  const readinessCheck = createReadinessCheck({
    checks: {
      baseDeDatos: () => baseDeDatos.verificarConexion(),
      usuarios: () => repositorioUsuarios.verificarDisponibilidad(),
      choferes: () => repositorioChoferes.verificarDisponibilidad(),
      viajes: () => repositorioViajes.verificarDisponibilidad(),
      ofertas: () => repositorioOfertas.verificarDisponibilidad(),
      cobros: () => repositorioCobros.verificarDisponibilidad(),
      vehiculos: () => repositorioVehiculos.verificarDisponibilidad(),
      ubicaciones: () => repositorioUbicaciones.verificarDisponibilidad(),
      recorridos: () => repositorioRecorridos.verificarDisponibilidad(),
      zonas: () => repositorioZonas.verificarDisponibilidad(),
      tarifas: () => repositorioTarifas.verificarDisponibilidad(),
      reglas: () => repositorioReglas.verificarDisponibilidad(),
      cotizaciones: () => repositorioCotizaciones.verificarDisponibilidad(),
      idempotencia: () => repositorioClavesIdempotencia.verificarDisponibilidad(),
      reloj: () => reloj.ahora() instanceof Date,
    },
    timeoutMs: entorno.READINESS_TIMEOUT_MS,
  });

  const app = createHttpApp({
    logger,
    readinessCheck,
    auth: {
      registrarUsuario,
      iniciarSesion,
      obtenerPerfilUsuario,
      actualizarPerfilUsuario,
      servicioDeTokens,
      loginRateLimit: {
        windowMs: entorno.LOGIN_RATE_LIMIT_WINDOW_MS,
        limit: entorno.LOGIN_RATE_LIMIT_MAX,
      },
    },
    viajes: {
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
    },
    ofertas: {
      listarOfertas,
      aceptarOferta,
      rechazarOferta,
    },
    choferes: {
      obtenerPerfilChofer,
      actualizarDisponibilidadChofer,
      habilitarChofer,
      obtenerVehiculo,
      guardarVehiculo,
      actualizarUbicacionChofer,
    },
    cotizaciones: {
      cotizar,
      confirmarCotizacion,
      obtenerCotizacion,
      listarCotizaciones,
    },
    simulaciones: { simularReglaMultiplicador },
    monitorDeProceso,
    eventos: { canalDeEventos, obtenerEstadoActual },
    configuracion: {
      crearZona,
      actualizarZona,
      listarZonas,
      crearTarifa,
      editarTarifa,
      publicarTarifa,
      listarTarifas,
      crearRegla,
      editarRegla,
      publicarRegla,
      listarReglas,
    },
    integracion: {
      listarViajesFinalizadosPorZona,
      credencialDeServicio: entorno.REPORTES_SERVICE_TOKEN,
    },
    reportes: { obtenerReporteDeZona },
    corsOrigin: entorno.CORS_ORIGIN,
    bodyLimit: entorno.BODY_LIMIT,
    rateLimit: {
      windowMs: entorno.RATE_LIMIT_WINDOW_MS,
      limit: entorno.RATE_LIMIT_MAX,
      registro: {
        windowMs: entorno.REGISTRO_RATE_LIMIT_WINDOW_MS,
        limit: entorno.REGISTRO_RATE_LIMIT_MAX,
      },
      viajes: {
        windowMs: entorno.VIAJES_RATE_LIMIT_WINDOW_MS,
        limit: entorno.VIAJES_RATE_LIMIT_MAX,
      },
      ubicacion: {
        windowMs: entorno.UBICACION_RATE_LIMIT_WINDOW_MS,
        limit: entorno.UBICACION_RATE_LIMIT_MAX,
      },
    },
  });

  let temporizadorBarrido = null;

  let temporizadorRetencion = null;

  function iniciarBarridoOfertas() {
    if (temporizadorBarrido !== null) return;

    temporizadorBarrido = setInterval(() => {
      barridoOfertas().catch((error) => {
        logger.error({ err: error }, 'Falló el barrido de ofertas');
      });
    }, entorno.OFERTA_BARRIDO_MS);

    // RF-20: retención del recorrido histórico (ADR-0009).
    temporizadorRetencion = setInterval(() => {
      purgarRecorridos()
        .then((borrados) => {
          if (borrados > 0) logger.info({ borrados }, 'Recorridos vencidos borrados');
        })
        .catch((error) => logger.error({ err: error }, 'Falló la retención de recorridos'));
    }, entorno.RECORRIDO_BARRIDO_MS);

    // No deben mantener vivo el proceso por sí solos.
    temporizadorBarrido.unref?.();
    temporizadorRetencion.unref?.();
  }

  function detenerBarridoOfertas() {
    if (temporizadorBarrido === null) return;

    clearInterval(temporizadorBarrido);
    clearInterval(temporizadorRetencion);
    temporizadorBarrido = null;
    temporizadorRetencion = null;
  }

  /** Corta los streams SSE: se llama ANTES de cerrar el servidor HTTP. */
  function cerrarConexionesEnVivo() {
    canalDeEventos.cerrarTodas();
  }

  async function shutdown() {
    detenerBarridoOfertas();
    cerrarConexionesEnVivo();
    monitorDeProceso.detener();
    await baseDeDatos.cerrar();
  }

  return {
    app,
    logger,
    baseDeDatos,
    reloj,
    generadorIds,
    readinessCheck,
    repositorioUsuarios,
    repositorioChoferes,
    repositorioViajes,
    repositorioOfertas,
    repositorioClavesIdempotencia,
    repositorioCobros,
    repositorioVehiculos,
    repositorioUbicaciones,
    repositorioRecorridos,
    purgarRecorridos,
    repositorioZonas,
    repositorioTarifas,
    repositorioReglas,
    repositorioCotizaciones,
    buscadorDeChoferesCercanos,
    motorOfertas,
    iniciarBusquedaOferta,
    barridoOfertas,
    iniciarBarridoOfertas,
    detenerBarridoOfertas,
    canalDeEventos,
    cerrarConexionesEnVivo,
    simuladorDeCobro,
    servicioDeReportes,
    unidadDeTrabajo,
    hasherContrasenas,
    servicioDeTokens,
    shutdown,
  };
}
