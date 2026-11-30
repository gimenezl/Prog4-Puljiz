import assert from 'node:assert/strict';
import test from 'node:test';

import { ESTADOS_OFERTA, Oferta } from '../../../src/domain/entities/oferta.js';

const VIAJE_ID = '00000000-0000-4000-8000-000000000010';
const CHOFER_ID = '00000000-0000-4000-8000-000000000020';
const CREADA_EN = new Date('2026-01-01T00:00:00.000Z');
const VENCE_EN = new Date('2026-01-01T00:00:30.000Z');

function crearOferta(sobrescrituras = {}) {
  return new Oferta({
    id: '00000000-0000-4000-8000-000000000030',
    viajeId: VIAJE_ID,
    choferId: CHOFER_ID,
    orden: 1,
    creadaEn: CREADA_EN,
    venceEn: VENCE_EN,
    ...sobrescrituras,
  });
}

function esError(codigo) {
  return (error) => error.codigo === codigo;
}

test('crea una oferta pendiente con vencimiento posterior a su creación', () => {
  const oferta = crearOferta();

  assert.equal(oferta.estado, ESTADOS_OFERTA.PENDIENTE);
  assert.equal(oferta.orden, 1);
  assert.equal(oferta.respondidaEn, null);
  assert.equal(oferta.venceEn.toISOString(), VENCE_EN.toISOString());
  assert.deepEqual(oferta.aVistaPublica(), {
    id: '00000000-0000-4000-8000-000000000030',
    viajeId: VIAJE_ID,
    choferId: CHOFER_ID,
    orden: 1,
    estado: ESTADOS_OFERTA.PENDIENTE,
    creadaEn: CREADA_EN.toISOString(),
    venceEn: VENCE_EN.toISOString(),
    respondidaEn: null,
  });
});

test('la oferta pendiente se informa vencida desde su plazo sin mutar el estado guardado', () => {
  const oferta = crearOferta();

  assert.equal(oferta.estadoEfectivo(new Date('2026-01-01T00:00:29.999Z')), 'PENDIENTE');
  assert.equal(oferta.estadoEfectivo(VENCE_EN), 'VENCIDA');
  assert.equal(oferta.estado, 'PENDIENTE');
  assert.equal(oferta.aVistaPublica(VENCE_EN).estado, 'VENCIDA');
});

test('aceptar y rechazar solo aplican a una oferta pendiente y vigente', () => {
  const aceptada = crearOferta().aceptar(new Date('2026-01-01T00:00:10.000Z'));
  const rechazada = crearOferta().rechazar(new Date('2026-01-01T00:00:10.000Z'));

  assert.equal(aceptada.estado, ESTADOS_OFERTA.ACEPTADA);
  assert.equal(aceptada.respondidaEn.toISOString(), '2026-01-01T00:00:10.000Z');
  assert.equal(rechazada.estado, ESTADOS_OFERTA.RECHAZADA);
  assert.equal(rechazada.respondidaEn.toISOString(), '2026-01-01T00:00:10.000Z');

  assert.throws(() => crearOferta().aceptar(VENCE_EN), esError('OFERTA_VENCIDA'));
  assert.throws(
    () => crearOferta().rechazar(new Date('2026-01-01T00:00:31.000Z')),
    esError('OFERTA_VENCIDA'),
  );
  assert.throws(
    () => aceptada.aceptar(new Date('2026-01-01T00:00:10.000Z')),
    esError('OFERTA_NO_PENDIENTE'),
  );
  assert.throws(
    () => rechazada.rechazar(new Date('2026-01-01T00:00:10.000Z')),
    esError('OFERTA_NO_PENDIENTE'),
  );
});

test('vencer exige una oferta pendiente cuyo plazo ya terminó', () => {
  const vencida = crearOferta().vencer(new Date('2026-01-01T00:00:30.000Z'));

  assert.equal(vencida.estado, ESTADOS_OFERTA.VENCIDA);
  assert.equal(vencida.respondidaEn.toISOString(), '2026-01-01T00:00:30.000Z');

  assert.throws(
    () => crearOferta().vencer(new Date('2026-01-01T00:00:29.999Z')),
    esError('OFERTA_NO_PENDIENTE'),
  );
  assert.throws(
    () => vencida.vencer(new Date('2026-01-01T00:00:31.000Z')),
    esError('OFERTA_NO_PENDIENTE'),
  );
});

test('anular cierra una oferta pendiente sin exigir que haya vencido', () => {
  const anulada = crearOferta().anular(new Date('2026-01-01T00:00:05.000Z'));

  assert.equal(anulada.estado, ESTADOS_OFERTA.ANULADA);
  assert.equal(anulada.respondidaEn.toISOString(), '2026-01-01T00:00:05.000Z');
  assert.throws(
    () => anulada.anular(new Date('2026-01-01T00:00:06.000Z')),
    esError('OFERTA_NO_PENDIENTE'),
  );
});

test('rechaza ofertas con orden inválido, vigencia incoherente o respuesta incoherente', () => {
  const casos = [
    { orden: 0 },
    { orden: 1.5 },
    { venceEn: CREADA_EN },
    { venceEn: new Date('2025-12-31T23:59:59.000Z') },
    { respondidaEn: new Date('2026-01-01T00:00:01.000Z') },
    { estado: ESTADOS_OFERTA.ACEPTADA },
    { estado: 'DESCONOCIDO' },
  ];

  for (const sobrescrituras of casos) {
    assert.throws(
      () => crearOferta(sobrescrituras),
      esError('DATOS_INVALIDOS'),
      JSON.stringify(sobrescrituras),
    );
  }
});

test('las respuestas devuelven copias y no mutan la oferta original', () => {
  const oferta = crearOferta();
  const aceptada = oferta.aceptar(new Date('2026-01-01T00:00:10.000Z'));

  assert.notEqual(aceptada, oferta);
  assert.equal(oferta.estado, ESTADOS_OFERTA.PENDIENTE);
  assert.equal(aceptada.estado, ESTADOS_OFERTA.ACEPTADA);

  const vista = oferta.venceEn;
  vista.setFullYear(2030);

  assert.equal(oferta.venceEn.toISOString(), VENCE_EN.toISOString());
});
