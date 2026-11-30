import assert from 'node:assert/strict';
import test from 'node:test';

import { ESTADOS_OFERTA } from '../../../../src/domain/entities/oferta.js';
import { ESTADOS_VIAJE } from '../../../../src/domain/entities/viaje.js';
import {
  crearKitViajes,
  OFERTA_BUSQUEDA_TOTAL_MS,
  OFERTA_VIGENCIA_MS,
} from '../../../helpers/viajes-kit.js';

function esError(codigo) {
  return (error) => error.codigo === codigo;
}

test('la búsqueda ofrece al primer candidato y no duplica la oferta pendiente', async () => {
  const kit = crearKitViajes();
  const chofer = await kit.crearChofer();
  const { viaje } = await kit.crearViajeDePrueba();

  const primera = await kit.iniciarBusquedaOferta({ viajeId: viaje.id });
  const segunda = await kit.iniciarBusquedaOferta({ viajeId: viaje.id });

  assert.equal(primera.oferta.choferId, chofer.usuarioId);
  assert.equal(primera.oferta.estado, ESTADOS_OFERTA.PENDIENTE);
  assert.equal(segunda.oferta.id, primera.oferta.id);
  assert.equal((await kit.repositorioOfertas.listarPendientesPorViaje(viaje.id)).length, 1);
});

test('rechazar avanza al siguiente candidato y el último rechazo cierra el viaje', async () => {
  const kit = crearKitViajes();
  const primero = await kit.crearChofer();
  const segundo = await kit.crearChofer();
  const { viaje, oferta } = await kit.crearViajeConOferta({ chofer: primero });

  const trasRechazo = await kit.rechazarOferta({
    ofertaId: oferta.id,
    choferId: primero.usuarioId,
  });

  assert.equal(trasRechazo.viaje.estado, ESTADOS_VIAJE.SOLICITADO);
  assert.equal(trasRechazo.viaje.choferId, null);
  assert.equal(trasRechazo.oferta.estado, ESTADOS_OFERTA.RECHAZADA);

  const pendientes = await kit.repositorioOfertas.listarPendientesPorViaje(viaje.id);
  assert.equal(pendientes.length, 1);
  assert.equal(pendientes[0].choferId, segundo.usuarioId);
  assert.equal(pendientes[0].orden, 2);

  const ultimo = await kit.rechazarOferta({
    ofertaId: pendientes[0].id,
    choferId: segundo.usuarioId,
  });

  assert.equal(ultimo.viaje.estado, ESTADOS_VIAJE.SIN_CHOFERES_DISPONIBLES);
  assert.equal(ultimo.viaje.choferId, null);
  assert.notEqual(ultimo.viaje.cerradoEn, null);
  assert.equal(await kit.repositorioOfertas.buscarPendientePorViaje(viaje.id), null);
});

test('aceptar la oferta asigna el viaje, ocupa al chofer y cierra la búsqueda', async () => {
  const kit = crearKitViajes();
  const chofer = await kit.crearChofer();
  const { viaje, oferta } = await kit.crearViajeConOferta({ chofer });

  const aceptada = await kit.aceptarOferta({
    ofertaId: oferta.id,
    choferId: chofer.usuarioId,
  });

  assert.equal(aceptada.viaje.estado, ESTADOS_VIAJE.ASIGNADO);
  assert.equal(aceptada.viaje.choferId, chofer.usuarioId);
  assert.equal(aceptada.oferta.estado, ESTADOS_OFERTA.ACEPTADA);
  assert.notEqual(aceptada.oferta.respondidaEn, null);

  const perfil = await kit.repositorioChoferes.buscarPorUsuarioId(chofer.usuarioId);
  assert.equal(perfil.viajeActivoId, viaje.id);
  assert.equal(perfil.estado, 'OCUPADO');

  assert.deepEqual(await kit.listarOfertas({ choferId: chofer.usuarioId }), []);
  const aceptadas = await kit.listarOfertas({
    choferId: chofer.usuarioId,
    estado: ESTADOS_OFERTA.ACEPTADA,
  });
  assert.equal(aceptadas.length, 1);
  assert.equal(aceptadas[0].viaje.origen.lat, viaje.origen.lat);
  assert.equal(aceptadas[0].viaje.precioFijadoCentavos, viaje.precioFijadoCentavos);
});

test('el barrido del servidor vence la oferta y pasa al siguiente aunque el cliente no responda', async () => {
  const kit = crearKitViajes();
  const primero = await kit.crearChofer();
  const segundo = await kit.crearChofer();
  const { viaje, oferta } = await kit.crearViajeConOferta({ chofer: primero });

  kit.reloj.avanzar(OFERTA_VIGENCIA_MS);
  await kit.barridoOfertas();

  const vencida = await kit.repositorioOfertas.buscarPorId(oferta.id);
  assert.equal(vencida.estado, ESTADOS_OFERTA.VENCIDA);

  const pendientes = await kit.repositorioOfertas.listarPendientesPorViaje(viaje.id);
  assert.equal(pendientes.length, 1);
  assert.equal(pendientes[0].choferId, segundo.usuarioId);
  assert.equal((await kit.repositorioViajes.buscarPorId(viaje.id)).estado, 'SOLICITADO');

  kit.reloj.avanzar(OFERTA_VIGENCIA_MS);
  await kit.barridoOfertas();

  const cerrado = await kit.repositorioViajes.buscarPorId(viaje.id);
  assert.equal(cerrado.estado, ESTADOS_VIAJE.SIN_CHOFERES_DISPONIBLES);
  assert.notEqual(cerrado.cerradoEn, null);
  assert.equal(await kit.repositorioOfertas.buscarPendientePorViaje(viaje.id), null);
});

test('sin candidatos reintenta hasta el plazo total y recién ahí cierra el viaje', async () => {
  const kit = crearKitViajes();
  const { viaje } = await kit.crearViajeDePrueba();

  const inicio = await kit.iniciarBusquedaOferta({ viajeId: viaje.id });
  assert.equal(inicio.oferta, null);
  assert.equal(inicio.viaje.estado, ESTADOS_VIAJE.SOLICITADO);

  kit.reloj.avanzar(OFERTA_BUSQUEDA_TOTAL_MS - 1);
  await kit.barridoOfertas();
  assert.equal((await kit.repositorioViajes.buscarPorId(viaje.id)).estado, 'SOLICITADO');

  kit.reloj.avanzar(1);
  await kit.barridoOfertas();

  const cerrado = await kit.repositorioViajes.buscarPorId(viaje.id);
  assert.equal(cerrado.estado, ESTADOS_VIAJE.SIN_CHOFERES_DISPONIBLES);
  assert.notEqual(cerrado.cerradoEn, null);
});

test('un viaje sin ofertas toma un chofer que aparece antes del plazo total', async () => {
  const kit = crearKitViajes();
  const { viaje } = await kit.crearViajeDePrueba();

  kit.reloj.avanzar(10_000);
  const chofer = await kit.crearChofer();
  await kit.barridoOfertas();

  const pendientes = await kit.repositorioOfertas.listarPendientesPorViaje(viaje.id);
  assert.equal(pendientes.length, 1);
  assert.equal(pendientes[0].choferId, chofer.usuarioId);
  assert.equal((await kit.repositorioViajes.buscarPorId(viaje.id)).estado, 'SOLICITADO');
});

test('aceptar una oferta vencida devuelve OFERTA_VENCIDA y avanza al siguiente', async () => {
  const kit = crearKitViajes();
  const primero = await kit.crearChofer();
  const segundo = await kit.crearChofer();
  const { viaje, oferta } = await kit.crearViajeConOferta({ chofer: primero });

  kit.reloj.avanzar(OFERTA_VIGENCIA_MS);

  await assert.rejects(
    () => kit.aceptarOferta({ ofertaId: oferta.id, choferId: primero.usuarioId }),
    esError('OFERTA_VENCIDA'),
  );

  assert.equal(
    (await kit.repositorioOfertas.buscarPorId(oferta.id)).estado,
    ESTADOS_OFERTA.VENCIDA,
  );

  const pendientes = await kit.repositorioOfertas.listarPendientesPorViaje(viaje.id);
  assert.equal(pendientes.length, 1);
  assert.equal(pendientes[0].choferId, segundo.usuarioId);
  assert.equal((await kit.repositorioViajes.buscarPorId(viaje.id)).estado, 'SOLICITADO');
});

test('rechazar una oferta vencida devuelve OFERTA_VENCIDA y avanza al siguiente', async () => {
  const kit = crearKitViajes();
  const primero = await kit.crearChofer();
  const segundo = await kit.crearChofer();
  const { viaje, oferta } = await kit.crearViajeConOferta({ chofer: primero });

  kit.reloj.avanzar(OFERTA_VIGENCIA_MS);

  await assert.rejects(
    () => kit.rechazarOferta({ ofertaId: oferta.id, choferId: primero.usuarioId }),
    esError('OFERTA_VENCIDA'),
  );

  const pendientes = await kit.repositorioOfertas.listarPendientesPorViaje(viaje.id);
  assert.equal(pendientes.length, 1);
  assert.equal(pendientes[0].choferId, segundo.usuarioId);
});

test('la aceptación directa con oferta pendiente la marca ACEPTADA', async () => {
  const kit = crearKitViajes();
  const chofer = await kit.crearChofer();
  const { viaje, oferta } = await kit.crearViajeConOferta({ chofer });

  const asignado = await kit.aceptarViaje({
    viajeId: viaje.id,
    choferId: chofer.usuarioId,
  });

  assert.equal(asignado.estado, ESTADOS_VIAJE.ASIGNADO);
  assert.equal(
    (await kit.repositorioOfertas.buscarPorId(oferta.id)).estado,
    ESTADOS_OFERTA.ACEPTADA,
  );
});

test('la aceptación directa sin oferta anula la oferta pendiente de otro chofer', async () => {
  const kit = crearKitViajes();
  const ofertado = await kit.crearChofer();
  const directo = await kit.crearChofer();
  const { viaje, oferta } = await kit.crearViajeConOferta({ chofer: ofertado });

  const asignado = await kit.aceptarViaje({
    viajeId: viaje.id,
    choferId: directo.usuarioId,
  });

  assert.equal(asignado.choferId, directo.usuarioId);
  assert.equal(
    (await kit.repositorioOfertas.buscarPorId(oferta.id)).estado,
    ESTADOS_OFERTA.ANULADA,
  );
});

test('la aceptación directa con oferta vencida devuelve OFERTA_VENCIDA y avanza', async () => {
  const kit = crearKitViajes();
  const primero = await kit.crearChofer();
  const segundo = await kit.crearChofer();
  const { viaje, oferta } = await kit.crearViajeConOferta({ chofer: primero });

  kit.reloj.avanzar(OFERTA_VIGENCIA_MS);

  await assert.rejects(
    () => kit.aceptarViaje({ viajeId: viaje.id, choferId: primero.usuarioId }),
    esError('OFERTA_VENCIDA'),
  );

  assert.equal(
    (await kit.repositorioOfertas.buscarPorId(oferta.id)).estado,
    ESTADOS_OFERTA.VENCIDA,
  );

  const pendientes = await kit.repositorioOfertas.listarPendientesPorViaje(viaje.id);
  assert.equal(pendientes.length, 1);
  assert.equal(pendientes[0].choferId, segundo.usuarioId);
});

test('la aceptación directa con una oferta ya respondida devuelve OFERTA_NO_PENDIENTE', async () => {
  const kit = crearKitViajes();
  const chofer = await kit.crearChofer();
  const { viaje } = await kit.crearViajeDePrueba();
  await kit.crearOfertaDePrueba({
    viajeId: viaje.id,
    choferId: chofer.usuarioId,
    estado: ESTADOS_OFERTA.RECHAZADA,
  });

  await assert.rejects(
    () => kit.aceptarViaje({ viajeId: viaje.id, choferId: chofer.usuarioId }),
    esError('OFERTA_NO_PENDIENTE'),
  );
  assert.equal((await kit.repositorioViajes.buscarPorId(viaje.id)).estado, 'SOLICITADO');
});

test('cancelar el viaje anula la oferta pendiente', async () => {
  const kit = crearKitViajes();
  const chofer = await kit.crearChofer();
  const { viaje, oferta, pasajeroId } = await kit.crearViajeConOferta({ chofer });

  const cancelado = await kit.cancelarViaje({
    viajeId: viaje.id,
    actor: { usuarioId: pasajeroId },
    motivo: 'Cambio de planes',
  });

  assert.equal(cancelado.estado, ESTADOS_VIAJE.CANCELADO_POR_PASAJERO);
  assert.equal(
    (await kit.repositorioOfertas.buscarPorId(oferta.id)).estado,
    ESTADOS_OFERTA.ANULADA,
  );
});

test('listar ofertas informa el vencimiento efectivo sin esperar al barrido', async () => {
  const kit = crearKitViajes();
  const chofer = await kit.crearChofer();
  const { oferta } = await kit.crearViajeConOferta({ chofer });

  kit.reloj.avanzar(OFERTA_VIGENCIA_MS);
  const [vista] = await kit.listarOfertas({ choferId: chofer.usuarioId });

  assert.equal(vista.id, oferta.id);
  assert.equal(vista.estado, ESTADOS_OFERTA.VENCIDA);
  assert.equal(
    (await kit.repositorioOfertas.buscarPorId(oferta.id)).estado,
    ESTADOS_OFERTA.PENDIENTE,
  );
});

test('un chofer no puede responder la oferta de otro', async () => {
  const kit = crearKitViajes();
  const titular = await kit.crearChofer();
  const ajeno = await kit.crearChofer();
  const { oferta } = await kit.crearViajeConOferta({ chofer: titular });

  await assert.rejects(
    () => kit.aceptarOferta({ ofertaId: oferta.id, choferId: ajeno.usuarioId }),
    esError('NO_AUTORIZADO'),
  );
  await assert.rejects(
    () => kit.rechazarOferta({ ofertaId: oferta.id, choferId: ajeno.usuarioId }),
    esError('NO_AUTORIZADO'),
  );
});

test('el motor no crea ofertas para viajes que ya no están solicitados', async () => {
  const kit = crearKitViajes();
  const { viaje } = await kit.crearViajeAsignado();

  const resultado = await kit.iniciarBusquedaOferta({ viajeId: viaje.id });

  assert.equal(resultado.viaje.estado, ESTADOS_VIAJE.ASIGNADO);
  assert.equal(resultado.oferta, null);
  assert.deepEqual(await kit.repositorioOfertas.listarPorViaje(viaje.id), []);
});
