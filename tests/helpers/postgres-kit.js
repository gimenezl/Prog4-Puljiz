import { randomUUID } from 'node:crypto';

import { crearMotorDeOfertas } from '../../src/application/services/motor-de-ofertas.js';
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
import { crearMarcarEnCamino } from '../../src/application/use-cases/viajes/marcar-en-camino.js';
import { crearObtenerCobro } from '../../src/application/use-cases/viajes/obtener-cobro.js';
import { Chofer } from '../../src/domain/entities/chofer.js';
import { Cotizacion, ESTADOS_COTIZACION } from '../../src/domain/entities/cotizacion.js';
import { ESTADOS_OFERTA, Oferta } from '../../src/domain/entities/oferta.js';
import { FASES_RECORRIDO, PuntoRecorrido } from '../../src/domain/entities/punto-recorrido.js';
import { ESTADOS_CONFIGURACION, Tarifa } from '../../src/domain/entities/tarifa.js';
import { UbicacionChofer } from '../../src/domain/entities/ubicacion-chofer.js';
import { ROLES, Usuario } from '../../src/domain/entities/usuario.js';
import { ESTADOS_VIAJE, Viaje } from '../../src/domain/entities/viaje.js';
import { PuntoGeografico } from '../../src/domain/value-objects/punto-geografico.js';
import { SystemClock } from '../../src/infrastructure/adapters/out/clock/system-clock.js';
import { PostgisBuscadorDeChoferes } from '../../src/infrastructure/adapters/out/geografia/postgis-buscador-de-choferes.js';
import { CryptoIdGenerator } from '../../src/infrastructure/adapters/out/ids/crypto-id-generator.js';
import { SimuladorDeCobroDeterminista } from '../../src/infrastructure/adapters/out/payments/simulador-de-cobro-determinista.js';
import { PostgresChoferRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-chofer-repository.js';
import { PostgresCobroRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-cobro-repository.js';
import { PostgresCotizacionRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-cotizacion-repository.js';
import { PostgresDatabase } from '../../src/infrastructure/adapters/out/persistence/postgres-database.js';
import { PostgresIdempotencyRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-idempotency-repository.js';
import { PostgresOfertaRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-oferta-repository.js';
import { PostgresRecorridoRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-recorrido-repository.js';
import { PostgresTarifaRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-tarifa-repository.js';
import { PostgresUbicacionRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-ubicacion-repository.js';
import { PostgresUnitOfWork } from '../../src/infrastructure/adapters/out/persistence/postgres-unit-of-work.js';
import { PostgresUserRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-user-repository.js';
import { PostgresVehiculoRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-vehiculo-repository.js';
import { PostgresViajeRepository } from '../../src/infrastructure/adapters/out/persistence/postgres-viaje-repository.js';
import {
  DESTINO,
  MAX_CANDIDATOS,
  OFERTA_BUSQUEDA_TOTAL_MS,
  OFERTA_VIGENCIA_MS,
  ORIGEN,
  RADIO_BUSQUEDA_M,
  TARIFA_DE_PRUEBA,
  TARIFA_FINAL_DE_PRUEBA,
  VIGENCIA_UBICACION_MS,
} from './viajes-kit.js';

/**
 * Kit de integración con PostgreSQL real.
 *
 * Reutiliza exactamente los mismos adaptadores y casos de uso que el
 * composition root, pero permite preparar usuarios y viajes sin pasar por HTTP.
 * `TEST_DATABASE_URL` debe apuntar a una base descartable.
 */
export function crearKitPostgres({ max = 20 } = {}) {
  const cadenaDeConexion = process.env.TEST_DATABASE_URL;

  if (!cadenaDeConexion) {
    throw new Error('TEST_DATABASE_URL no está definida.');
  }

  const baseDeDatos = new PostgresDatabase({
    connectionString: cadenaDeConexion,
    max,
    connectionTimeoutMs: 5000,
    statementTimeoutMs: 15000,
  });

  const repositorioUsuarios = new PostgresUserRepository({ baseDeDatos });
  const repositorioChoferes = new PostgresChoferRepository({ baseDeDatos });
  const repositorioViajes = new PostgresViajeRepository({ baseDeDatos });
  const repositorioOfertas = new PostgresOfertaRepository({ baseDeDatos });
  const repositorioCobros = new PostgresCobroRepository({ baseDeDatos });
  const repositorioVehiculos = new PostgresVehiculoRepository({ baseDeDatos });
  const repositorioUbicaciones = new PostgresUbicacionRepository({ baseDeDatos });
  const repositorioCotizaciones = new PostgresCotizacionRepository({ baseDeDatos });
  const repositorioTarifas = new PostgresTarifaRepository({ baseDeDatos });
  const repositorioRecorridos = new PostgresRecorridoRepository({ baseDeDatos });
  const repositorioClavesIdempotencia = new PostgresIdempotencyRepository({ baseDeDatos });
  const simuladorDeCobro = new SimuladorDeCobroDeterminista();
  const unidadDeTrabajo = new PostgresUnitOfWork({ baseDeDatos });
  const reloj = new SystemClock();
  const generadorIds = new CryptoIdGenerator();
  const buscadorDeChoferesCercanos = new PostgisBuscadorDeChoferes({ baseDeDatos });
  const motorOfertas = crearMotorDeOfertas({
    repositorioViajes,
    repositorioOfertas,
    buscadorDeChoferesCercanos,
    unidadDeTrabajo,
    reloj,
    generadorIds,
    ofertaVigenciaMs: OFERTA_VIGENCIA_MS,
    busquedaTotalMs: OFERTA_BUSQUEDA_TOTAL_MS,
    radioBusquedaM: RADIO_BUSQUEDA_M,
    maxCandidatos: MAX_CANDIDATOS,
    vigenciaUbicacionMs: VIGENCIA_UBICACION_MS,
  });

  const kit = {
    baseDeDatos,
    repositorioUsuarios,
    repositorioChoferes,
    repositorioViajes,
    repositorioOfertas,
    repositorioCobros,
    repositorioVehiculos,
    repositorioUbicaciones,
    repositorioCotizaciones,
    repositorioTarifas,
    repositorioRecorridos,
    repositorioClavesIdempotencia,
    buscadorDeChoferesCercanos,
    motorOfertas,
    simuladorDeCobro,
    unidadDeTrabajo,
    reloj,
    generadorIds,

    crearViaje: crearCrearViaje({
      repositorioViajes,
      repositorioClavesIdempotencia,
      unidadDeTrabajo,
      reloj,
      generadorIds,
      tarifa: TARIFA_DE_PRUEBA,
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
    }),

    obtenerCobro: crearObtenerCobro({ repositorioViajes, repositorioCobros }),

    async crearUsuario({ rol = ROLES.PASAJERO, email, nombre = 'Usuario de prueba' } = {}) {
      const usuario = new Usuario({
        id: randomUUID(),
        email: email ?? `prueba-${randomUUID()}@example.com`,
        nombre,
        credencial: 'credencial-de-prueba',
        rol,
        creadoEn: reloj.ahora(),
      });

      await repositorioUsuarios.crear(usuario);
      return usuario;
    },

    async crearChofer({ habilitado = true, disponible = true, email } = {}) {
      const usuario = await kit.crearUsuario({
        rol: ROLES.CHOFER,
        email,
        nombre: 'Chofer de prueba',
      });
      const perfil = new Chofer({
        usuarioId: usuario.id,
        habilitado,
        disponible: habilitado && disponible,
      });

      await repositorioChoferes.crear(perfil);
      await repositorioUbicaciones.guardar(
        new UbicacionChofer({ choferId: usuario.id, punto: ORIGEN, actualizadaEn: reloj.ahora() }),
      );
      return { usuario, perfil };
    },

    async crearViajeDePrueba({ pasajero, ...sobrescrituras } = {}) {
      const duenio = pasajero ?? (await kit.crearUsuario());

      const resultado = await kit.crearViaje({
        pasajeroId: duenio.id,
        origen: ORIGEN,
        destino: DESTINO,
        claveIdempotencia: randomUUID(),
        ...sobrescrituras,
      });

      return { ...resultado, pasajero: duenio };
    },

    /**
     * Crea un chofer, un viaje y la primera oferta para ese chofer. Es el
     * escenario base de las pruebas de RF-07 contra PostgreSQL.
     */
    async crearViajeConOferta({ chofer, pasajero, ...sobrescrituras } = {}) {
      const conductor = chofer ?? (await kit.crearChofer());
      const creado = await kit.crearViajeDePrueba({ pasajero, ...sobrescrituras });
      const { oferta } = await kit.iniciarBusquedaOferta({ viajeId: creado.viaje.id });

      return {
        viaje: creado.viaje,
        oferta,
        chofer: conductor,
        pasajero: creado.pasajero,
      };
    },

    /** Inserta una oferta con fechas controladas para simular vencimientos. */
    async crearOfertaDePrueba({
      viajeId,
      choferId,
      orden = 1,
      estado = ESTADOS_OFERTA.PENDIENTE,
      creadaEn = reloj.ahora(),
      venceEn = new Date(creadaEn.getTime() + OFERTA_VIGENCIA_MS),
      respondidaEn = estado === ESTADOS_OFERTA.PENDIENTE ? null : new Date(venceEn),
    } = {}) {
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
    },

    async crearViajeAsignado({ chofer, pasajero, ...sobrescrituras } = {}) {
      const conductor = chofer ?? (await kit.crearChofer());
      const creado = await kit.crearViajeDePrueba({ pasajero, ...sobrescrituras });
      const viaje = await kit.aceptarViaje({
        viajeId: creado.viaje.id,
        choferId: conductor.usuario.id,
      });

      return { viaje, chofer: conductor, pasajero: creado.pasajero };
    },

    async crearViajeEnCamino({ chofer, pasajero, ...sobrescrituras } = {}) {
      const asignado = await kit.crearViajeAsignado({ chofer, pasajero, ...sobrescrituras });
      const viaje = await kit.marcarEnCamino({
        viajeId: asignado.viaje.id,
        choferId: asignado.chofer.usuario.id,
      });

      return { ...asignado, viaje };
    },

    async crearViajeEnCurso({ chofer, pasajero, ...sobrescrituras } = {}) {
      const enCamino = await kit.crearViajeEnCamino({ chofer, pasajero, ...sobrescrituras });
      const viaje = await kit.iniciarViaje({
        viajeId: enCamino.viaje.id,
        choferId: enCamino.chofer.usuario.id,
      });

      return { ...enCamino, viaje };
    },

    /** Publica una tarifa con la forma de la entidad para probar RF-12. */
    async crearTarifaFinal(sobrescrituras = {}) {
      const datos = { ...TARIFA_FINAL_DE_PRUEBA, ...sobrescrituras };
      const administrador = await kit.crearUsuario({ rol: ROLES.ADMINISTRADOR });
      const ahora = reloj.ahora();
      const borrador = new Tarifa({
        id: generadorIds.generar(),
        baseCentavos: datos.baseCentavos,
        porKmCentavos: datos.porKmCentavos,
        porMinutoCentavos: datos.porMinutoCentavos,
        precioMaximoCentavos: datos.precioMaximoCentavos,
        creadaEn: ahora,
      });

      await repositorioTarifas.crear(borrador);

      const aPublicar = new Tarifa({
        id: borrador.id,
        estado: ESTADOS_CONFIGURACION.PUBLICADA,
        baseCentavos: datos.baseCentavos,
        porKmCentavos: datos.porKmCentavos,
        porMinutoCentavos: datos.porMinutoCentavos,
        precioMaximoCentavos: datos.precioMaximoCentavos,
        vigenteDesde: ahora,
        publicadaPorId: administrador.id,
        publicadaEn: ahora,
        creadaEn: ahora,
      });

      return repositorioTarifas.publicar(aPublicar);
    },

    /**
     * Crea un viaje EN_CURSO con cotización confirmada, tarifa publicada y,
     * opcionalmente, puntos de recorrido. Es el escenario de RF-12 contra
     * PostgreSQL.
     */
    async crearViajeEnCursoConCotizacion({
      chofer,
      pasajero,
      tarifa: datosTarifa = {},
      multiplicador = '1.2500',
      precioFijadoCentavos = 500000,
      distanciaEstimadaM = 3000,
      iniciadoEn = new Date(Date.now() - 600_000),
      puntos = [],
    } = {}) {
      const conductor = chofer ?? (await kit.crearChofer());
      const duenio = pasajero ?? (await kit.crearUsuario());
      const tarifa =
        datosTarifa instanceof Tarifa ? datosTarifa : await kit.crearTarifaFinal(datosTarifa);
      const ahora = reloj.ahora();
      const zonaId = randomUUID();
      const reglaId = randomUUID();

      await baseDeDatos.query(
        `INSERT INTO zonas_de_demanda (id, nombre, area, activa, creada_en)
         VALUES ($1, $2,
           ST_SetSRID(ST_GeomFromText(
             'POLYGON((-58.5 -34.7, -58.3 -34.7, -58.3 -34.5, -58.5 -34.5, -58.5 -34.7))'
           ), 4326)::geography,
           TRUE, $3)`,
        [zonaId, `zona-rf12-${zonaId}`, ahora],
      );

      await baseDeDatos.query(
        `INSERT INTO reglas_multiplicador (
           id, umbral_inferior, umbral_superior, multiplicador_minimo,
           multiplicador_maximo, escala_multiplicador, creada_en
         ) VALUES ($1, 0, 1, 1, 1, 0, $2)`,
        [reglaId, ahora],
      );

      const cotizacion = new Cotizacion({
        id: generadorIds.generar(),
        pasajeroId: duenio.id,
        origen: new PuntoGeografico(ORIGEN),
        destino: new PuntoGeografico(DESTINO),
        distanciaEstimadaM,
        tiempoEstimadoS: 600,
        zonaId,
        solicitudesUsadas: 1,
        choferesDisponiblesUsados: 1,
        reglaId,
        reglaVersion: 1,
        tarifaId: tarifa.id,
        tarifaVersion: tarifa.version,
        multiplicador,
        precioCentavos: precioFijadoCentavos,
        parametrosConteo: { solicitudes: 1, choferesDisponibles: 1 },
        calculadaEn: new Date(iniciadoEn.getTime() - 700_000),
        venceEn: new Date(iniciadoEn.getTime() + 300_000),
        estado: ESTADOS_COTIZACION.CONFIRMADA,
      });

      await repositorioCotizaciones.crear(cotizacion);

      const viaje = new Viaje({
        id: generadorIds.generar(),
        pasajeroId: duenio.id,
        origen: new PuntoGeografico(ORIGEN),
        destino: new PuntoGeografico(DESTINO),
        distanciaEstimadaM,
        precioFijadoCentavos,
        cotizacionId: cotizacion.id,
        multiplicadorFijado: multiplicador,
        choferId: conductor.usuario.id,
        estado: ESTADOS_VIAJE.EN_CURSO,
        solicitadoEn: new Date(iniciadoEn.getTime() - 300_000),
        asignadoEn: new Date(iniciadoEn.getTime() - 200_000),
        iniciadoEn,
      });

      await repositorioViajes.crear(viaje);
      await kit.agregarPuntosDeRecorrido(viaje.id, puntos);

      return { viaje, chofer: conductor, cotizacion, tarifa, pasajero: duenio };
    },

    /** Agrega puntos al recorrido del viaje; por defecto, fase EN_CURSO. */
    async agregarPuntosDeRecorrido(viajeId, puntos = []) {
      for (const [indice, punto] of puntos.entries()) {
        await repositorioRecorridos.agregar(
          new PuntoRecorrido({
            viajeId,
            secuencia: punto.secuencia ?? indice + 1,
            fase: punto.fase ?? FASES_RECORRIDO.EN_CURSO,
            punto: { lat: punto.lat, lng: punto.lng },
            registradaEn: punto.registradaEn ?? reloj.ahora(),
          }),
        );
      }
    },

    async limpiar() {
      await baseDeDatos.query(
        `TRUNCATE TABLE puntos_recorrido, cotizaciones, ofertas, ubicaciones_vigentes,
           vehiculos, cobros_simulados, claves_idempotencia, choferes, viajes,
           reglas_multiplicador, tarifas, zonas_de_demanda, usuarios CASCADE`,
      );
    },

    async cerrar() {
      await baseDeDatos.cerrar();
    },
  };

  return kit;
}
