import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { crearPublicadorDeEventos } from '../../../src/application/services/eventos-de-viaje.js';
import { FixedClock } from '../../../src/infrastructure/adapters/out/clock/fixed-clock.js';
import { CanalSse } from '../../../src/infrastructure/realtime/canal-sse.js';

/** Respuesta HTTP falsa: guarda lo escrito y emite 'close' al terminar. */
class RespuestaFalsa extends EventEmitter {
  escrito = '';
  terminada = false;
  writeHead() {}
  write(texto) {
    this.escrito += texto;
  }
  end() {
    this.terminada = true;
    this.emit('close');
  }

  /** Eventos `{ id, tipo, datos }` en el orden en que se escribieron. */
  eventos() {
    return this.escrito
      .split('\n\n')
      .filter((bloque) => bloque.includes('data: '))
      .map((bloque) => {
        const id = /^id: (\d+)$/m.exec(bloque)?.[1];
        const { tipo, datos } = JSON.parse(/^data: (.*)$/m.exec(bloque)[1]);
        return { id: id ? Number(id) : null, tipo, datos };
      });
  }
}

const reloj = new FixedClock(new Date('2026-01-01T00:00:00Z'));

test('cada evento llega solo a sus destinatarios', () => {
  const canal = new CanalSse({ reloj });
  const [ana, beto, carla] = [new RespuestaFalsa(), new RespuestaFalsa(), new RespuestaFalsa()];
  for (const [usuarioId, res] of [
    ['ana', ana],
    ['beto', beto],
    ['carla', carla],
  ]) {
    canal.conectar({ usuarioId, res, marca: canal.ultimoId(), snapshot: {} });
  }

  canal.publicar({
    tipo: 'viaje.estado_cambiado',
    destinatarios: ['ana', 'beto'],
    datos: { n: 1 },
  });

  assert.deepEqual(
    ana.eventos().map((e) => e.tipo),
    ['estado.actual', 'viaje.estado_cambiado'],
  );
  assert.deepEqual(
    beto.eventos().map((e) => e.tipo),
    ['estado.actual', 'viaje.estado_cambiado'],
  );
  assert.deepEqual(
    carla.eventos().map((e) => e.tipo),
    ['estado.actual'],
  );
});

test('al reconectar: perdidos hasta la marca, después el snapshot, después lo posterior', () => {
  const canal = new CanalSse({ reloj });

  canal.publicar({ tipo: 'a', destinatarios: ['ana'], datos: {} }); // id 1, ya lo tenía
  canal.publicar({ tipo: 'b', destinatarios: ['ana'], datos: {} }); // id 2, se lo perdió
  const marca = canal.ultimoId(); // 2: lo que sigue sale mientras se lee el snapshot
  canal.publicar({ tipo: 'c', destinatarios: ['ana'], datos: {} }); // id 3

  const res = new RespuestaFalsa();
  canal.conectar({ usuarioId: 'ana', res, ultimoIdRecibido: 1, marca, snapshot: { s: 1 } });

  assert.deepEqual(
    res.eventos().map((e) => [e.id, e.tipo]),
    [
      [2, 'b'],
      [null, 'estado.actual'],
      [3, 'c'],
    ],
  );
});

test('el historial por usuario está acotado', () => {
  const canal = new CanalSse({ reloj, maxHistorial: 2 });
  for (let i = 0; i < 5; i += 1)
    canal.publicar({ tipo: `e${i}`, destinatarios: ['ana'], datos: {} });

  const res = new RespuestaFalsa();
  canal.conectar({ usuarioId: 'ana', res, ultimoIdRecibido: 0, marca: 0, snapshot: {} });

  assert.deepEqual(
    res.eventos().map((e) => e.tipo),
    ['estado.actual', 'e3', 'e4'],
  );
});

test('cerrarTodas avisa y corta las conexiones, que dejan de recibir', () => {
  const canal = new CanalSse({ reloj });
  const res = new RespuestaFalsa();
  canal.conectar({ usuarioId: 'ana', res, marca: 0, snapshot: {} });
  assert.equal(canal.cantidadDeConexiones(), 1);

  canal.cerrarTodas();

  assert.equal(res.terminada, true);
  assert.equal(res.eventos().at(-1).tipo, 'cierre');
  assert.equal(canal.cantidadDeConexiones(), 0);
});

test('el publicador avisa a los participantes y anuncia cada oferta una sola vez', () => {
  const publicados = [];
  const publicador = crearPublicadorDeEventos({
    notificador: { publicar: (evento) => publicados.push(evento) },
  });
  const viaje = { id: 'v1', pasajeroId: 'pasajero', choferId: 'chofer', estado: 'ASIGNADO' };
  const oferta = { id: 'o1', choferId: 'chofer' };

  publicador.cambioDeViaje(viaje);
  publicador.avanceDeBusqueda({ viaje, oferta }, () => ({ id: 'o1' }));
  publicador.avanceDeBusqueda({ viaje, oferta }, () => ({ id: 'o1' }));
  publicador.cambioDeViaje({ ...viaje, choferId: null, estado: 'SIN_CHOFERES_DISPONIBLES' });

  assert.deepEqual(
    publicados.map((e) => [e.tipo, e.destinatarios]),
    [
      ['viaje.estado_cambiado', ['pasajero', 'chofer']],
      ['oferta.creada', ['chofer']],
      ['viaje.estado_cambiado', ['pasajero']],
      ['viaje.sin_choferes', ['pasajero']],
    ],
  );
});

test('si el notificador falla, el publicador no lanza', () => {
  const publicador = crearPublicadorDeEventos({
    notificador: {
      publicar() {
        throw new Error('caído');
      },
    },
  });

  assert.doesNotThrow(() =>
    publicador.cambioDeViaje({ id: 'v', pasajeroId: 'p', choferId: null, estado: 'ASIGNADO' }),
  );
});
