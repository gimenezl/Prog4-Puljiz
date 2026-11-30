/**
 * Cliente SSE mínimo para los tests: abre `GET /eventos` con fetch, lee el
 * stream y deja esperar eventos concretos.
 */
export async function abrirEventos(url, { token, ultimoId } = {}) {
  const controlador = new AbortController();
  const respuesta = await fetch(url, {
    headers: {
      accept: 'text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(ultimoId === undefined ? {} : { 'last-event-id': String(ultimoId) }),
    },
    signal: controlador.signal,
  });

  const eventos = [];
  const esperas = [];
  let pendiente = '';
  let cerrado = false;

  function revisarEsperas() {
    for (const espera of [...esperas]) {
      const encontrado = eventos.find((evento, i) => i >= espera.desde && espera.cumple(evento));
      if (encontrado) {
        esperas.splice(esperas.indexOf(espera), 1);
        clearTimeout(espera.temporizador);
        espera.resolver(encontrado.datos);
      }
    }
  }

  if (respuesta.ok) {
    const lector = respuesta.body.getReader();
    const decodificador = new TextDecoder();

    (async () => {
      try {
        while (true) {
          const { value, done } = await lector.read();
          if (done) break;
          pendiente += decodificador.decode(value, { stream: true });

          let corte;
          while ((corte = pendiente.indexOf('\n\n')) !== -1) {
            const bloque = pendiente.slice(0, corte);
            pendiente = pendiente.slice(corte + 2);
            const data = /^data: (.*)$/m.exec(bloque);
            if (!data) continue; // latidos, retry
            const id = /^id: (\d+)$/m.exec(bloque)?.[1];
            eventos.push({ id: id ? Number(id) : null, ...JSON.parse(data[1]) });
          }
          revisarEsperas();
        }
      } catch {
        // abortado por el test
      } finally {
        cerrado = true;
      }
    })();
  }

  return {
    status: respuesta.status,
    eventos,
    get cerrado() {
      return cerrado;
    },
    /**
     * Espera el primer evento (desde la posición `desde`) que cumpla la
     * condición y devuelve sus `datos`.
     */
    esperar(tipo, condicion = () => true, { desde = 0, timeoutMs = 3000 } = {}) {
      return new Promise((resolver, rechazar) => {
        const espera = {
          desde,
          cumple: (evento) => evento.tipo === tipo && condicion(evento.datos),
          resolver,
          temporizador: setTimeout(() => {
            esperas.splice(esperas.indexOf(espera), 1);
            rechazar(new Error(`No llegó «${tipo}». Llegaron: ${eventos.map((e) => e.tipo)}`));
          }, timeoutMs),
        };
        esperas.push(espera);
        revisarEsperas();
      });
    },
    cerrar() {
      controlador.abort();
    },
  };
}
