/**
 * Canal de tiempo real con Server-Sent Events (RF-11, ADR-0009). Implementa el
 * puerto Notificador.
 *
 * - Cada usuario puede tener varias conexiones (dos pestañas, dos dispositivos).
 * - Cada evento lleva un `id` creciente. El navegador lo recuerda y, si se
 *   corta la conexión, al reconectarse manda `Last-Event-ID`: se le reenvían
 *   los eventos que se perdió, si siguen en el historial del usuario.
 * - El historial vive en memoria, por usuario y acotado. Si se perdió más que
 *   eso (o el servidor se reinició), el snapshot `estado.actual` que se manda
 *   al conectar igual deja al cliente con el estado correcto.
 * - Un comentario de latido cada `latidoMs` evita que un proxy corte una
 *   conexión «inactiva» y permite detectar clientes que ya no están.
 *
 * Con varias instancias del servidor, el canal tendría que pasar a un bus
 * compartido (por ejemplo PostgreSQL LISTEN/NOTIFY). Ver ADR-0009.
 */
export class CanalSse {
  #conexiones = new Map(); // usuarioId → Set<res>
  #historial = new Map(); // usuarioId → [{ id, texto }]
  #latidos = new Map(); // res → temporizador
  #siguienteId = 1;
  #maxHistorial;
  #latidoMs;
  #reloj;

  constructor({ reloj, maxHistorial = 50, latidoMs = 15_000 }) {
    this.#reloj = reloj;
    this.#maxHistorial = maxHistorial;
    this.#latidoMs = latidoMs;
  }

  /** Id del último evento publicado. Se toma ANTES de leer el snapshot. */
  ultimoId() {
    return this.#siguienteId - 1;
  }

  /**
   * Abre el stream de un usuario. Todo se escribe de forma sincrónica, sin
   * ceder el event loop, en este orden:
   *
   * 1. los eventos que se perdió desde `ultimoIdRecibido` hasta `marca`;
   * 2. el snapshot `estado.actual`, leído después de tomar `marca`, así que ya
   *    incluye todo lo publicado hasta ahí;
   * 3. los eventos posteriores a `marca`, publicados mientras se leía el
   *    snapshot.
   *
   * Así el cliente nunca recibe un estado más viejo después de uno más nuevo.
   */
  conectar({ usuarioId, res, ultimoIdRecibido = null, marca, snapshot }) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no', // que un proxy nginx no acumule los eventos
    });
    // Le indica al cliente cuánto esperar antes de reconectarse.
    res.write('retry: 2000\n\n');

    const historial = this.#historial.get(usuarioId) ?? [];

    if (ultimoIdRecibido !== null) {
      for (const evento of historial) {
        if (evento.id > ultimoIdRecibido && evento.id <= marca) res.write(evento.texto);
      }
    }

    res.write(this.#formatear(null, 'estado.actual', snapshot));

    for (const evento of historial) {
      if (evento.id > marca) res.write(evento.texto);
    }

    if (!this.#conexiones.has(usuarioId)) this.#conexiones.set(usuarioId, new Set());
    this.#conexiones.get(usuarioId).add(res);

    const latido = setInterval(() => res.write(': latido\n\n'), this.#latidoMs);
    latido.unref?.();
    this.#latidos.set(res, latido);

    res.on('close', () => this.#desconectar(usuarioId, res));
  }

  publicar({ tipo, destinatarios, datos }) {
    const id = this.#siguienteId;
    this.#siguienteId += 1;
    const texto = this.#formatear(id, tipo, datos);

    for (const usuarioId of new Set(destinatarios)) {
      const historial = this.#historial.get(usuarioId) ?? [];
      historial.push({ id, texto });
      if (historial.length > this.#maxHistorial) historial.shift();
      this.#historial.set(usuarioId, historial);

      for (const res of this.#conexiones.get(usuarioId) ?? []) {
        res.write(texto);
      }
    }
  }

  cantidadDeConexiones() {
    let total = 0;
    for (const conexiones of this.#conexiones.values()) total += conexiones.size;
    return total;
  }

  /**
   * Cierre ordenado: avisa y corta todas las conexiones. Sin esto, el
   * servidor HTTP esperaría a que terminen streams que no terminan nunca.
   */
  cerrarTodas() {
    for (const conexiones of this.#conexiones.values()) {
      for (const res of conexiones) {
        res.write(this.#formatear(null, 'cierre', { motivo: 'El servidor se está apagando.' }));
        res.end();
      }
    }
  }

  #formatear(id, tipo, datos) {
    const cuerpo = JSON.stringify({ tipo, ocurridoEn: this.#reloj.ahora().toISOString(), datos });
    return `${id === null ? '' : `id: ${id}\n`}event: ${tipo}\ndata: ${cuerpo}\n\n`;
  }

  #desconectar(usuarioId, res) {
    clearInterval(this.#latidos.get(res));
    this.#latidos.delete(res);

    const conexiones = this.#conexiones.get(usuarioId);
    conexiones?.delete(res);
    if (conexiones?.size === 0) this.#conexiones.delete(usuarioId);
  }
}
