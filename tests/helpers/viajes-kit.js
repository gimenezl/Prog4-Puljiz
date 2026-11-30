import { crearMotorDeOfertas } from '../../src/application/services/motor-de-ofertas.js';
import { crearActualizarDisponibilidadChofer } from '../../src/application/use-cases/choferes/actualizar-disponibilidad-chofer.js';
import { crearHabilitarChofer } from '../../src/application/use-cases/choferes/habilitar-chofer.js';
import { crearObtenerPerfilChofer } from '../../src/application/use-cases/choferes/obtener-perfil-chofer.js';
import { crearAceptarOferta } from '../../src/application/use-cases/ofertas/aceptar-oferta.js';
import { crearBarridoOfertas } from '../../src/application/use-cases/ofertas/barrido-ofertas.js';
import { crearIniciarBusquedaOferta } from '../../src/application/use-cases/ofertas/iniciar-busqueda-oferta.js';
import { crearListarOfertas } from '../../src/application/use-cases/ofertas/listar-ofertas.js';
import { crearRechazarOferta } from '../../src/application/use-cases/ofertas/rechazar-oferta.js';
import { crearAceptarViaje } from '../../src/application/use-cases/viajes/aceptar-viaje.js';
import { crearCancelarViaje } from '../../src/application/use-cases/viajes/cancelar-viaje.js';
import { crearCrearViaje } from '../../src/application/use-cases/viajes/crear-viaje.js';
import { crearFinalizarViaje } from '../../src/application/use-cases/viajes/finalizar-viaje.js';
import { crearIniciarViaje } from '../../src/application/use-cases/viajes/iniciar-viaje.js';
import { crearListarViajesDisponibles } from '../../src/application/use-cases/viajes/listar-viajes-disponibles.js';
import { crearMarcarEnCamino } from '../../src/application/use-cases/viajes/marcar-en-camino.js';
import { crearObtenerCobro } from '../../src/application/use-cases/viajes/obtener-cobro.js';
import { crearObtenerViaje } from '../../src/application/use-cases/viajes/obtener-viaje.js';
import { Chofer } from '../../src/domain/entities/chofer.js';
import { Cotizacion, ESTADOS_COTIZACION } from '../../src/domain/entities/cotizacion.js';
import { ESTADOS_OFERTA, Oferta } from '../../src/domain/entities/oferta.js';
import { FASES_RECORRIDO, PuntoRecorrido } from '../../src/domain/entities/punto-recorrido.js';
import { ESTADOS_CONFIGURACION, Tarifa } from '../../src/domain/entities/tarifa.js';
import { ESTADOS_VIAJE, Viaje } from '../../src/domain/entities/viaje.js';
import { UbicacionChofer } from '../../src/domain/entities/ubicacion-chofer.js';
import { Vehiculo } from '../../src/domain/entities/vehiculo.js';
import { PuntoGeografico } from '../../src/domain/value-objects/punto-geografico.js';
import { FixedClock } from '../../src/infrastructure/adapters/out/clock/fixed-clock.js';
import { JavaScriptBuscadorDeChoferes } from '../../src/infrastructure/adapters/out/geografia/javascript-buscador-de-choferes.js';
import { InMemoryIdGenerator } from '../../src/infrastructure/adapters/out/ids/in-memory-id-generator.js';
import { SimuladorDeCobroEnMemoria } from '../../src/infrastructure/adapters/out/payments/simulador-de-cobro-en-memoria.js';
import { InMemoryChoferRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-chofer-repository.js';
import { InMemoryCobroRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-cobro-repository.js';
import { InMemoryCotizacionRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-cotizacion-repository.js';
import { InMemoryIdempotencyRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-idempotency-repository.js';
import { InMemoryOfertaRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-oferta-repository.js';
import { InMemoryRecorridoRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-recorrido-repository.js';
import { InMemoryTarifaRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-tarifa-repository.js';
import { InMemoryUbicacionRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-ubicacion-repository.js';
import { InMemoryUnitOfWork } from '../../src/infrastructure/adapters/out/persistence/in-memory-unit-of-work.js';
import { InMemoryVehiculoRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-vehiculo-repository.js';
import { InMemoryViajeRepository } from '../../src/infrastructure/adapters/out/persistence/in-memory-viaje-repository.js';
import { datosDeVehiculoDePrueba } from './vehiculos-kit.js';

export const TARIFA_DE_PRUEBA = Object.freeze({
  baseCentavos: 100000,
  porKmCentavos: 50000,
  minimoCentavos: 150000,
  maximoCentavos: 1000000,
});

/** Tarifa publicada con la forma de la entidad, para RF-12. */
export const TARIFA_FINAL_DE_PRUEBA = Object.freeze({
  baseCentavos: 100000,
  porKmCentavos: 50000,
  porMinutoCentavos: 10000,
  precioMaximoCentavos: 1000000,
});

export const ORIGEN = Object.freeze({ lat: -34.6037, lng: -58.3816 });
export const DESTINO = Object.freeze({ lat: -34.6083, lng: -58.3712 });
export const VIGENCIA_UBICACION_MS = 60_000;
export const RADIO_BUSQUEDA_M = 5000;
export const OFERTA_VIGENCIA_MS = 30_000;
export const OFERTA_BUSQUEDA_TOTAL_MS = 120_000;
export const MAX_CANDIDATOS = 10;

/**
 * Kit de viajes con adaptadores en memoria. Cada llamada crea un grafo aislado
 * con su propia unidad de trabajo, para probar concurrencia sin base de datos.
 */
export function crearKitViajes({
  ahora = new Date('2026-01-01T00:00:00.000Z'),
  tarifa = TARIFA_DE_PRUEBA,
  ttlIdempotenciaMs = 24 * 60 * 60_000,
  ofertaVigenciaMs = OFERTA_VIGENCIA_MS,
  busquedaTotalMs = OFERTA_BUSQUEDA_TOTAL_MS,
  maxCandidatos = MAX_CANDIDATOS,
} = {}) {
  const reloj = new FixedClock(ahora);
  const repositorioViajes = new InMemoryViajeRepository();
  const repositorioOfertas = new InMemoryOfertaRepository();
  const repositorioChoferes = new InMemoryChoferRepository();
  const repositorioCobros = new InMemoryCobroRepository();
  const repositorioClavesIdempotencia = new InMemoryIdempotencyRepository();
  const repositorioVehiculos = new InMemoryVehiculoRepository();
  const repositorioUbicaciones = new InMemoryUbicacionRepository();
  const repositorioCotizaciones = new InMemoryCotizacionRepository();
  const repositorioTarifas = new InMemoryTarifaRepository();
  const repositorioRecorridos = new InMemoryRecorridoRepository({ repositorioViajes });
  const simuladorDeCobro = new SimuladorDeCobroEnMemoria();
  const unidadDeTrabajo = new InMemoryUnitOfWork({
    participantes: [
      repositorioChoferes,
      repositorioViajes,
      repositorioOfertas,
      repositorioCobros,
      repositorioClavesIdempotencia,
      repositorioVehiculos,
      repositorioUbicaciones,
      repositorioCotizaciones,
      repositorioTarifas,
      repositorioRecorridos,
    ],
  });
  const generadorIds = new InMemoryIdGenerator();
  const buscadorDeChoferesCercanos = new JavaScriptBuscadorDeChoferes({
    repositorioChoferes,
    repositorioUbicaciones,
  });
  const motorOfertas = crearMotorDeOfertas({
    repositorioViajes,
    repositorioOfertas,
    buscadorDeChoferesCercanos,
    unidadDeTrabajo,
    reloj,
    generadorIds,
    ofertaVigenciaMs,
    busquedaTotalMs,
    radioBusquedaM: RADIO_BUSQUEDA_M,
    maxCandidatos,
    vigenciaUbicacionMs: VIGENCIA_UBICACION_MS,
  });

  const kit = {
    reloj,
    repositorioViajes,
    repositorioOfertas,
    repositorioChoferes,
    repositorioVehiculos,
    repositorioUbicaciones,
    repositorioCobros,
    repositorioClavesIdempotencia,
    repositorioCotizaciones,
    repositorioTarifas,
    repositorioRecorridos,
    buscadorDeChoferesCercanos,
    motorOfertas,
    simuladorDeCobro,
    unidadDeTrabajo,
    generadorIds,
    crearViaje: crearCrearViaje({
      repositorioViajes,
      repositorioClavesIdempotencia,
      unidadDeTrabajo,
      reloj,
      generadorIds,
      tarifa,
      ttlIdempotenciaMs,
    }),
    aceptarViaje: crearAceptarViaje({
      repositorioViajes,
      repositorioChoferes,
      repositorioUbicaciones,
      repositorioOfertas,
      unidadDeTrabajo,
      reloj,
      vigenciaUbicacionMs: VIGENCIA_UBICACION_MS,
      motorOfertas,
    }),
    marcarEnCamino: crearMarcarEnCamino({
      repositorioViajes,
      unidadDeTrabajo,
    }),
    iniciarViaje: crearIniciarViaje({
      repositorioViajes,
      unidadDeTrabajo,
      reloj,
    }),
    cancelarViaje: crearCancelarViaje({
      repositorioViajes,
      repositorioChoferes,
      repositorioOfertas,
      unidadDeTrabajo,
      reloj,
    }),
    finalizarViaje: crearFinalizarViaje({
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
      ttlIdempotenciaMs,
    }),
    obtenerCobro: crearObtenerCobro({ repositorioViajes, repositorioCobros }),
    obtenerViaje: crearObtenerViaje({ repositorioViajes }),
    listarViajesDisponibles: crearListarViajesDisponibles({
      repositorioViajes,
      repositorioChoferes,
      repositorioUbicaciones,
      reloj,
      vigenciaUbicacionMs: VIGENCIA_UBICACION_MS,
      radioBusquedaM: RADIO_BUSQUEDA_M,
    }),
    iniciarBusquedaOferta: crearIniciarBusquedaOferta({ motorOfertas }),
    aceptarOferta: crearAceptarOferta({
      repositorioViajes,
      repositorioOfertas,
      repositorioChoferes,
      repositorioUbicaciones,
      unidadDeTrabajo,
      reloj,
      motorOfertas,
      vigenciaUbicacionMs: VIGENCIA_UBICACION_MS,
    }),
    rechazarOferta: crearRechazarOferta({
      repositorioViajes,
      repositorioOfertas,
      unidadDeTrabajo,
      reloj,
      motorOfertas,
    }),
    listarOfertas: crearListarOfertas({
      repositorioOfertas,
      repositorioViajes,
      reloj,
    }),
    barridoOfertas: crearBarridoOfertas({ motorOfertas }),
    obtenerPerfilChofer: crearObtenerPerfilChofer({ repositorioChoferes }),
    actualizarDisponibilidadChofer: crearActualizarDisponibilidadChofer({
      repositorioChoferes,
      unidadDeTrabajo,
    }),
    habilitarChofer: crearHabilitarChofer({
      repositorioChoferes,
      repositorioVehiculos,
      unidadDeTrabajo,
    }),
  };

  kit.crearVehiculo = async (choferId) => {
    const vehiculo = new Vehiculo({
      id: generadorIds.generar(),
      choferId,
      ...datosDeVehiculoDePrueba(),
    });

    await repositorioVehiculos.guardar(vehiculo);
    return vehiculo;
  };

  kit.crearPasajero = () => generadorIds.generar();

  // Por defecto el chofer queda con una ubicación vigente (la hora del reloj
  // del kit), como un chofer real que tiene la app abierta.
  kit.crearChofer = async ({ habilitado = true, disponible = true, conUbicacion = true } = {}) => {
    const chofer = new Chofer({
      usuarioId: generadorIds.generar(),
      habilitado,
      disponible: habilitado ? disponible : false,
    });

    await repositorioChoferes.crear(chofer);

    if (conUbicacion) {
      await repositorioUbicaciones.guardar(
        new UbicacionChofer({
          choferId: chofer.usuarioId,
          punto: ORIGEN,
          actualizadaEn: reloj.ahora(),
        }),
      );
    }

    return chofer;
  };

  kit.crearViajeDePrueba = async (sobrescrituras = {}) =>
    kit.crearViaje({
      pasajeroId: kit.crearPasajero(),
      origen: ORIGEN,
      destino: DESTINO,
      claveIdempotencia: generadorIds.generar(),
      ...sobrescrituras,
    });

  /**
   * Crea un chofer, un viaje y la primera oferta para ese chofer. Es el
   * escenario base de las pruebas de RF-07.
   */
  kit.crearViajeConOferta = async ({ chofer, ...sobrescrituras } = {}) => {
    const conductor = chofer ?? (await kit.crearChofer());
    const creado = await kit.crearViajeDePrueba(sobrescrituras);
    const { oferta } = await kit.iniciarBusquedaOferta({ viajeId: creado.viaje.id });

    return {
      viaje: creado.viaje,
      oferta,
      chofer: conductor,
      pasajeroId: creado.viaje.pasajeroId,
    };
  };

  /** Inserta una oferta con fechas controladas para simular vencimientos. */
  kit.crearOfertaDePrueba = async ({
    viajeId,
    choferId,
    orden = 1,
    estado = ESTADOS_OFERTA.PENDIENTE,
    creadaEn = reloj.ahora(),
    venceEn = new Date(creadaEn.getTime() + ofertaVigenciaMs),
    respondidaEn = estado === ESTADOS_OFERTA.PENDIENTE ? null : new Date(venceEn),
  } = {}) => {
    const oferta = new Oferta({
      id: generadorIds.generar(),
      viajeId,
      choferId,
      orden,
      estado,
      creadaEn,
      venceEn,
      respondidaEn,
    });

    await repositorioOfertas.crear(oferta);
    return oferta;
  };

  /** Crea un viaje ya asignado a un chofer habilitado y disponible. */
  kit.crearViajeAsignado = async ({ chofer, ...sobrescrituras } = {}) => {
    const conductor = chofer ?? (await kit.crearChofer());
    const creado = await kit.crearViajeDePrueba(sobrescrituras);
    const viaje = await kit.aceptarViaje({
      viajeId: creado.viaje.id,
      choferId: conductor.usuarioId,
    });

    return { viaje, chofer: conductor, pasajeroId: creado.viaje.pasajeroId };
  };

  /** Crea un viaje asignado y lo marca en camino. */
  kit.crearViajeEnCamino = async (opciones = {}) => {
    const asignado = await kit.crearViajeAsignado(opciones);
    const viaje = await kit.marcarEnCamino({
      viajeId: asignado.viaje.id,
      choferId: asignado.chofer.usuarioId,
    });

    return { ...asignado, viaje };
  };

  /** Crea un viaje asignado, lo marca en camino y lo inicia. */
  kit.crearViajeEnCurso = async (opciones = {}) => {
    const enCamino = await kit.crearViajeEnCamino(opciones);
    const viaje = await kit.iniciarViaje({
      viajeId: enCamino.viaje.id,
      choferId: enCamino.chofer.usuarioId,
    });

    return { ...enCamino, viaje };
  };

  /** Publica una tarifa con la forma de la entidad para probar RF-12. */
  kit.crearTarifaFinal = async (sobrescrituras = {}) => {
    const datos = { ...TARIFA_FINAL_DE_PRUEBA, ...sobrescrituras };
    const tarifa = new Tarifa({
      id: generadorIds.generar(),
      estado: ESTADOS_CONFIGURACION.PUBLICADA,
      version: 1,
      baseCentavos: datos.baseCentavos,
      porKmCentavos: datos.porKmCentavos,
      porMinutoCentavos: datos.porMinutoCentavos,
      precioMaximoCentavos: datos.precioMaximoCentavos,
      vigenteDesde: ahora,
      publicadaPorId: generadorIds.generar(),
      publicadaEn: ahora,
      creadaEn: ahora,
    });

    await repositorioTarifas.crear(tarifa);
    return tarifa;
  };

  /**
   * Crea un viaje EN_CURSO con cotización confirmada, tarifa publicada y,
   * opcionalmente, puntos de recorrido. Es el escenario de RF-12.
   */
  kit.crearViajeEnCursoConCotizacion = async ({
    chofer,
    tarifa: datosTarifa = {},
    multiplicador = '1.2500',
    precioFijadoCentavos = 500000,
    distanciaEstimadaM = 3000,
    iniciadoEn = new Date(ahora.getTime() - 600_000),
    puntos = [],
  } = {}) => {
    const conductor = chofer ?? (await kit.crearChofer());
    const tarifa =
      datosTarifa instanceof Tarifa ? datosTarifa : await kit.crearTarifaFinal(datosTarifa);
    const pasajeroId = kit.crearPasajero();
    const cotizacion = new Cotizacion({
      id: generadorIds.generar(),
      pasajeroId,
      origen: new PuntoGeografico(ORIGEN),
      destino: new PuntoGeografico(DESTINO),
      distanciaEstimadaM,
      tiempoEstimadoS: 600,
      zonaId: generadorIds.generar(),
      solicitudesUsadas: 1,
      choferesDisponiblesUsados: 1,
      reglaId: generadorIds.generar(),
      reglaVersion: 1,
      tarifaId: tarifa.id,
      tarifaVersion: 1,
      multiplicador,
      precioCentavos: precioFijadoCentavos,
      parametrosConteo: { solicitudes: 1, choferesDisponibles: 1 },
      calculadaEn: new Date(ahora.getTime() - 700_000),
      venceEn: new Date(ahora.getTime() + 300_000),
      estado: ESTADOS_COTIZACION.CONFIRMADA,
    });

    await repositorioCotizaciones.crear(cotizacion);

    const viaje = new Viaje({
      id: generadorIds.generar(),
      pasajeroId,
      origen: new PuntoGeografico(ORIGEN),
      destino: new PuntoGeografico(DESTINO),
      distanciaEstimadaM,
      precioFijadoCentavos,
      cotizacionId: cotizacion.id,
      multiplicadorFijado: multiplicador,
      choferId: conductor.usuarioId,
      estado: ESTADOS_VIAJE.EN_CURSO,
      solicitadoEn: new Date(iniciadoEn.getTime() - 300_000),
      asignadoEn: new Date(iniciadoEn.getTime() - 200_000),
      iniciadoEn,
    });

    await repositorioViajes.crear(viaje);
    await kit.agregarPuntosDeRecorrido(viaje.id, puntos);

    return { viaje, chofer: conductor, cotizacion, tarifa, pasajeroId };
  };

  /** Agrega puntos al recorrido del viaje; por defecto, fase EN_CURSO. */
  kit.agregarPuntosDeRecorrido = async (viajeId, puntos = []) => {
    for (const [indice, punto] of puntos.entries()) {
      await repositorioRecorridos.agregar(
        new PuntoRecorrido({
          viajeId,
          secuencia: punto.secuencia ?? indice + 1,
          fase: punto.fase ?? FASES_RECORRIDO.EN_CURSO,
          punto: { lat: punto.lat, lng: punto.lng },
          registradaEn: punto.registradaEn ?? ahora,
        }),
      );
    }
  };

  return kit;
}
