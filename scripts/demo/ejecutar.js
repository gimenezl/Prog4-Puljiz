/**
 * Demo ejecutable (README, sección «Demo»). Corre contra la API real:
 *
 *   node scripts/demo/ejecutar.js
 *
 * Variables (con sus valores por defecto para Docker Compose):
 *   API_URL=http://localhost:3000
 *   REPORTES_URL=http://localhost:8000
 *   REPORTES_SERVICE_TOKEN=credencial-de-servicio-de-desarrollo-de-32-caracteres
 *   OFERTA_VIGENCIA_MS=10000        (la de compose.demo.yaml)
 *
 * Antes: levantar con compose.demo.yaml y correr scripts/demo/preparar.js.
 * Cada escena verifica lo que muestra; al final informa cuántas
 * verificaciones pasaron y sale con código 1 si alguna falló.
 */
import { randomUUID } from 'node:crypto';

import { CONTRASENA_DEMO, LUGARES, choferes, pasajeros } from './datos.js';

const API = process.env.API_URL ?? 'http://localhost:3000';
const PYTHON = process.env.REPORTES_URL ?? 'http://localhost:8000';
const CREDENCIAL_SERVICIO =
  process.env.REPORTES_SERVICE_TOKEN ?? 'credencial-de-servicio-de-desarrollo-de-32-caracteres';
const VIGENCIA_OFERTA_MS = Number(process.env.OFERTA_VIGENCIA_MS ?? 10_000);

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));
const linea = (texto = '') => process.stdout.write(`${texto}\n`);
const pesos = (centavos) =>
  `$${(centavos / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

let pasaron = 0;
let fallaron = 0;

function verificar(condicion, texto) {
  if (condicion) {
    pasaron += 1;
    linea(`   OK     ${texto}`);
  } else {
    fallaron += 1;
    linea(`   FALLA  ${texto}`);
  }
  return condicion;
}

function escena(numero, titulo) {
  linea();
  linea(`== ${numero}. ${titulo} `.padEnd(78, '='));
}

async function pedir(metodo, ruta, { token, cuerpo, cabeceras = {}, base = API } = {}) {
  const inicio = performance.now();
  try {
    const respuesta = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: {
        ...(cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...cabeceras,
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await respuesta.text();
    return {
      status: respuesta.status,
      datos: texto ? JSON.parse(texto) : null,
      ms: performance.now() - inicio,
      repetida: respuesta.headers.get('idempotency-replayed') === 'true',
    };
  } catch {
    return { status: 0, datos: null, ms: performance.now() - inicio };
  }
}

function percentil(valores, p) {
  const ordenados = [...valores].sort((a, b) => a - b);
  return ordenados.length
    ? Math.round(
        ordenados[Math.min(ordenados.length - 1, Math.ceil((p / 100) * ordenados.length) - 1)],
      )
    : 0;
}

/** Corre `tarea` sobre `elementos` con como máximo `limite` pedidos a la vez. */
async function enTandas(elementos, limite, tarea) {
  const resultados = [];
  for (let i = 0; i < elementos.length; i += limite) {
    resultados.push(...(await Promise.all(elementos.slice(i, i + limite).map(tarea))));
  }
  return resultados;
}

async function iniciarSesion(email, contrasena = CONTRASENA_DEMO) {
  const { status, datos } = await pedir('POST', '/auth/login', { cuerpo: { email, contrasena } });
  if (status !== 200) throw new Error(`No pudo iniciar sesión ${email} (${status}).`);
  return { token: datos.token, id: datos.usuario.id, nombre: datos.usuario.nombre, email };
}

/** Un punto a `metros` al norte y `metrosEste` al este de `lugar`. */
function cerca(lugar, metros, metrosEste = 0) {
  return {
    lat: lugar.lat + metros / 111_195,
    lng: lugar.lng + metrosEste / (111_195 * Math.cos((lugar.lat * Math.PI) / 180)),
  };
}

const enviarUbicacion = (chofer, punto) =>
  pedir('PUT', '/choferes/yo/ubicacion', { token: chofer.token, cuerpo: punto });

async function pedirViaje(pasajero, origen, destino) {
  const cotizacion = await pedir('POST', '/cotizaciones', {
    token: pasajero.token,
    cuerpo: { origen, destino },
  });
  if (cotizacion.status !== 201) {
    throw new Error(
      `No se pudo cotizar (${cotizacion.status}): ${JSON.stringify(cotizacion.datos)}`,
    );
  }
  const confirmacion = await pedir(
    'POST',
    `/cotizaciones/${cotizacion.datos.cotizacion.id}/confirmar`,
    {
      token: pasajero.token,
      cuerpo: {},
      cabeceras: { 'idempotency-key': randomUUID() },
    },
  );
  if (confirmacion.status !== 201) {
    throw new Error(`No se pudo confirmar (${confirmacion.status}).`);
  }
  return { cotizacion: cotizacion.datos.cotizacion, viaje: confirmacion.datos.viaje };
}

/** Espera hasta que `condicion` devuelva algo distinto de null o se cumpla el plazo. */
async function esperarA(condicion, plazoMs, cadaMs = 300) {
  const limite = Date.now() + plazoMs;
  while (Date.now() < limite) {
    const resultado = await condicion();
    if (resultado) return resultado;
    await esperar(cadaMs);
  }
  return null;
}

async function ofertaPendiente(chofer, viajeId) {
  const { datos } = await pedir('GET', '/ofertas', { token: chofer.token });
  return datos?.ofertas?.find((oferta) => oferta.viajeId === viajeId) ?? null;
}

const estadoDe = async (viajeId, token) =>
  (await pedir('GET', `/viajes/${viajeId}`, { token })).datos?.viaje;

// ---------------------------------------------------------------------------

async function sesiones() {
  escena(0, 'Inicio de sesión de 500 choferes, 30 pasajeros, soporte y administración');
  const inicio = performance.now();
  const admin = await iniciarSesion('admin@prog4.test', 'Admin1234!');
  const soporte = await iniciarSesion('soporte@prog4.test', 'Soporte1234!');
  // De a 4: el límite de login cuenta cada pedido al entrar y lo descuenta al
  // responder bien, así que muchos logins simultáneos desde una IP lo superan.
  const listaPasajeros = await enTandas(pasajeros(30), 4, (p) => iniciarSesion(p.email));
  const listaChoferes = await enTandas(choferes(500), 4, (c) => iniciarSesion(c.email));
  linea(
    `   ${listaChoferes.length + listaPasajeros.length + 2} sesiones en ${Math.round(performance.now() - inicio)} ms`,
  );
  verificar(listaChoferes.length === 500, '500 choferes con sesión iniciada');

  const { datos } = await pedir('GET', '/admin/configuracion/zonas', { token: admin.token });
  const zonas = Object.fromEntries(datos.zonas.map((zona) => [zona.nombre, zona.id]));
  verificar(
    zonas.Palermo && zonas.Microcentro && zonas.Belgrano,
    'zonas Microcentro, Palermo y Belgrano',
  );

  return {
    admin,
    soporte,
    pasajeros: listaPasajeros,
    zonas,
    belgrano: listaChoferes.slice(0, 2),
    palermo: listaChoferes.slice(2, 5),
    microcentro: listaChoferes.slice(5),
    todos: listaChoferes,
  };
}

async function ofertaQueVence({ pasajeros: [pasajera], belgrano: [primero, segundo] }) {
  escena(1, 'Oferta que vence y pasa al siguiente chofer (Belgrano)');
  await enviarUbicacion(primero, cerca(LUGARES.barrancasDeBelgrano, 50));
  await enviarUbicacion(segundo, cerca(LUGARES.barrancasDeBelgrano, 600));
  linea(`   ${primero.nombre} está a 50 m de Barrancas de Belgrano; ${segundo.nombre}, a 600 m.`);

  const { viaje } = await pedirViaje(
    pasajera,
    LUGARES.barrancasDeBelgrano,
    LUGARES.juramentoYCabildo,
  );
  linea(`   ${pasajera.nombre} pide un viaje de Barrancas de Belgrano a Juramento y Cabildo.`);

  const oferta = await esperarA(() => ofertaPendiente(primero, viaje.id), 5000);
  verificar(oferta, `la oferta le llega primero a ${primero.nombre} (el más cercano)`);
  linea(`   ${primero.nombre} no responde. La oferta vence a los ${VIGENCIA_OFERTA_MS / 1000} s…`);

  const siguiente = await esperarA(
    () => ofertaPendiente(segundo, viaje.id),
    VIGENCIA_OFERTA_MS + 10_000,
    1000,
  );
  verificar(siguiente, `vencida la primera, el servidor se la ofrece a ${segundo.nombre}`);
  const vencidas = await pedir('GET', '/ofertas?estado=VENCIDA', { token: primero.token });
  verificar(
    vencidas.datos?.ofertas?.some((o) => o.viajeId === viaje.id),
    `la oferta de ${primero.nombre} figura VENCIDA`,
  );

  if (siguiente) {
    await pedir('POST', `/ofertas/${siguiente.id}/rechazar`, { token: segundo.token, cuerpo: {} });
    linea(`   ${segundo.nombre} la rechaza y no quedan más choferes cerca.`);
  }
  const cerrado = await esperarA(async () => {
    const estado = (await estadoDe(viaje.id, pasajera.token))?.estado;
    return estado === 'SIN_CHOFERES_DISPONIBLES' ? estado : null;
  }, 10_000);
  verificar(cerrado, 'el viaje queda SIN_CHOFERES_DISPONIBLES');
}

async function precioDinamico({ pasajeros: lista, palermo, microcentro }) {
  escena(2, 'Precio dinámico visible: Palermo con mucha demanda, Microcentro tranquilo');
  await Promise.all(
    palermo.map((c, i) => enviarUbicacion(c, cerca(LUGARES.plazaSerrano, 200 * i))),
  );
  await Promise.all(
    microcentro
      .slice(0, 40)
      .map((c, i) => enviarUbicacion(c, cerca(LUGARES.obelisco, 100 + 20 * i, 30 * (i % 5)))),
  );
  linea('   Palermo: 3 choferes disponibles. Microcentro: 40.');

  const demandantes = lista.slice(1, 13);
  const pedidos = await Promise.all(
    demandantes.map((p, i) =>
      pedirViaje(p, cerca(LUGARES.plazaSerrano, 40 * i, 20), LUGARES.plazaItalia),
    ),
  );
  linea(`   ${pedidos.length} pasajeros piden viajes desde Plaza Serrano al mismo tiempo.`);

  const consulta = lista[13];
  const enPalermo = (
    await pedir('POST', '/cotizaciones', {
      token: consulta.token,
      cuerpo: { origen: LUGARES.palermoHollywood, destino: LUGARES.plazaItalia },
    })
  ).datos.cotizacion;
  const enMicrocentro = (
    await pedir('POST', '/cotizaciones', {
      token: consulta.token,
      cuerpo: { origen: LUGARES.floridaYCorrientes, destino: LUGARES.plazaDeMayo },
    })
  ).datos.cotizacion;

  linea('   Zona         Pedidos  Choferes  Multiplicador  Precio');
  for (const [nombre, c] of [
    ['Palermo', enPalermo],
    ['Microcentro', enMicrocentro],
  ]) {
    linea(
      `   ${nombre.padEnd(12)} ${String(c.solicitudesUsadas).padStart(7)}  ${String(c.choferesDisponiblesUsados).padStart(8)}  ${c.multiplicador.padStart(13)}  ${pesos(c.precioCentavos)}`,
    );
  }
  verificar(
    Number(enPalermo.multiplicador) > 1,
    `en Palermo el multiplicador sube (x${enPalermo.multiplicador})`,
  );
  verificar(Number(enMicrocentro.multiplicador) === 1, 'en Microcentro no hay recargo (x1.00)');

  await Promise.all(
    pedidos.map(({ viaje }, i) =>
      pedir('POST', `/viajes/${viaje.id}/cancelar`, {
        token: demandantes[i].token,
        cuerpo: { motivo: 'Consiguió otro medio de transporte' },
      }),
    ),
  );
  linea('   (Los 12 viajes de prueba se cancelan para no afectar las escenas siguientes.)');
}

async function carreraDeRecalculo({ admin, pasajeros: lista }) {
  escena(3, 'Carrera de recálculo: cambia la regla, el precio visto no cambia');
  const [laura, otro] = [lista[14], lista[15]];
  const vista = (
    await pedir('POST', '/cotizaciones', {
      token: laura.token,
      cuerpo: { origen: LUGARES.obelisco, destino: LUGARES.plazaDeMayo },
    })
  ).datos.cotizacion;
  linea(
    `   ${laura.nombre} cotiza Obelisco → Plaza de Mayo: ${pesos(vista.precioCentavos)} (x${vista.multiplicador}).`,
  );

  async function publicarRegla(valores, motivo) {
    const borrador = await pedir('POST', '/admin/configuracion/reglas', {
      token: admin.token,
      cuerpo: valores,
    });
    return pedir('POST', `/admin/configuracion/reglas/${borrador.datos.regla.id}/publicar`, {
      token: admin.token,
      cuerpo: { motivo },
    });
  }

  const publicada = await publicarRegla(
    {
      umbralInferior: '0',
      umbralSuperior: '1',
      multiplicadorMinimo: '1.5',
      multiplicadorMaximo: '2.5',
      escalaMultiplicador: 2,
    },
    'Tormenta en el centro: recargo mínimo de 1,5',
  );
  verificar(publicada.status === 200, 'administración publica una regla más cara mientras tanto');

  const nueva = (
    await pedir('POST', '/cotizaciones', {
      token: otro.token,
      cuerpo: { origen: LUGARES.obelisco, destino: LUGARES.plazaDeMayo },
    })
  ).datos.cotizacion;
  linea(
    `   Una cotización nueva del mismo trayecto ya sale ${pesos(nueva.precioCentavos)} (x${nueva.multiplicador}).`,
  );
  verificar(
    nueva.precioCentavos > vista.precioCentavos,
    'las cotizaciones nuevas usan la regla nueva',
  );

  const confirmacion = await pedir('POST', `/cotizaciones/${vista.id}/confirmar`, {
    token: laura.token,
    cuerpo: {},
    cabeceras: { 'idempotency-key': randomUUID() },
  });
  const viaje = confirmacion.datos?.viaje;
  verificar(
    viaje?.precioFijadoCentavos === vista.precioCentavos,
    `${laura.nombre} confirma lo que vio: ${pesos(viaje?.precioFijadoCentavos ?? 0)}, no ${pesos(nueva.precioCentavos)}`,
  );
  verificar(
    Number(viaje?.multiplicadorFijado) === Number(vista.multiplicador),
    'y con el multiplicador que vio',
  );

  await publicarRegla(
    {
      umbralInferior: '0.5',
      umbralSuperior: '3',
      multiplicadorMinimo: '1',
      multiplicadorMaximo: '2',
      escalaMultiplicador: 2,
    },
    'Pasó la tormenta: vuelve la regla habitual',
  );
  await pedir('POST', `/viajes/${viaje.id}/cancelar`, {
    token: laura.token,
    cuerpo: { motivo: 'Era una prueba' },
  });
  linea('   (Se vuelve a publicar la regla habitual y se cancela el viaje de prueba.)');
}

async function viajeCompleto({ pasajeros: lista, soporte, microcentro }) {
  escena(4, 'Viaje completo Obelisco → Plaza de Mayo, con ubicación ajena rechazada');
  const [pasajera, curioso] = [lista[16], lista[17]];
  const chofer = microcentro[0];
  await enviarUbicacion(chofer, cerca(LUGARES.obelisco, 30));
  await Promise.all(
    microcentro
      .slice(1, 10)
      .map((c, i) => enviarUbicacion(c, cerca(LUGARES.obelisco, 400 + 50 * i))),
  );

  const { cotizacion, viaje } = await pedirViaje(pasajera, LUGARES.obelisco, LUGARES.plazaDeMayo);
  linea(
    `   ${pasajera.nombre} confirma el viaje: ${pesos(cotizacion.precioCentavos)} (x${cotizacion.multiplicador}).`,
  );

  const oferta = await esperarA(() => ofertaPendiente(chofer, viaje.id), 5000);
  verificar(oferta, `${chofer.nombre}, el más cercano, recibe la oferta`);
  const aceptada = await pedir('POST', `/ofertas/${oferta?.id}/aceptar`, { token: chofer.token });
  verificar(aceptada.datos?.viaje?.estado === 'ASIGNADO', 'acepta y el viaje queda ASIGNADO');

  const propia = await pedir('GET', `/viajes/${viaje.id}/ubicacion`, { token: pasajera.token });
  verificar(propia.status === 200, `${pasajera.nombre} ve dónde está su chofer`);
  for (const [quien, sesion] of [
    [`otro pasajero (${curioso.nombre})`, curioso],
    ['soporte', soporte],
  ]) {
    const ajena = await pedir('GET', `/viajes/${viaje.id}/ubicacion`, { token: sesion.token });
    verificar(ajena.status === 403, `${quien} pide esa ubicación y recibe 403`);
  }

  await pedir('POST', `/viajes/${viaje.id}/en-camino`, { token: chofer.token });
  await pedir('POST', `/viajes/${viaje.id}/iniciar`, { token: chofer.token });
  // Por Av. de Mayo, del Obelisco a Plaza de Mayo.
  const trayecto = [
    LUGARES.obelisco,
    { lat: -34.6056, lng: -58.3797 },
    { lat: -34.6083, lng: -58.3801 },
    { lat: -34.6086, lng: -58.3767 },
    { lat: -34.6085, lng: -58.3735 },
    LUGARES.plazaDeMayo,
  ];
  for (const punto of trayecto) await enviarUbicacion(chofer, punto);

  const clave = randomUUID();
  const final = await pedir('POST', `/viajes/${viaje.id}/finalizar`, {
    token: chofer.token,
    cabeceras: { 'idempotency-key': clave },
  });
  const reintento = await pedir('POST', `/viajes/${viaje.id}/finalizar`, {
    token: chofer.token,
    cabeceras: { 'idempotency-key': clave },
  });
  const v = final.datos?.viaje;
  linea(
    `   Distancia real recorrida: ${v?.distanciaRealM} m. Precio visto: ${pesos(v?.precioFijadoCentavos ?? 0)}. Tarifa final: ${pesos(v?.tarifaFinalCentavos ?? 0)}.`,
  );
  verificar(v?.estado === 'FINALIZADO', 'el viaje termina FINALIZADO');
  verificar(
    v?.tarifaFinalCentavos <= v?.precioFijadoCentavos,
    'la tarifa final nunca supera el precio visto',
  );
  verificar(
    reintento.repetida && reintento.datos?.cobro?.id === final.datos?.cobro?.id,
    'un reintento con la misma clave devuelve el mismo cobro (no cobra dos veces)',
  );

  const recorrido = await pedir('GET', `/viajes/${viaje.id}/recorrido`, { token: pasajera.token });
  const fases = recorrido.datos?.puntos?.map((p) => p.fase) ?? [];
  verificar(
    fases.includes('EN_CURSO'),
    `el recorrido se reconstruye: ${fases.length} puntos guardados`,
  );
  const historial = await pedir('GET', '/viajes?limite=5', { token: pasajera.token });
  verificar(
    historial.datos?.viajes?.some((h) => h.id === viaje.id),
    'el viaje aparece en el historial de la pasajera',
  );
}

async function cincuentaAceptaciones({ pasajeros: lista, microcentro }) {
  escena(5, '50 choferes aceptan el mismo viaje al mismo tiempo');
  const pasajero = lista[18];
  const grupo = microcentro.slice(40, 90);
  await Promise.all(
    grupo.map((c, i) => enviarUbicacion(c, cerca(LUGARES.galeriasPacifico, 20 + 10 * i))),
  );

  const { viaje } = await pedirViaje(pasajero, LUGARES.galeriasPacifico, LUGARES.plazaDeMayo);
  const respuestas = await Promise.all(
    grupo.map((c) => pedir('POST', `/viajes/${viaje.id}/aceptar`, { token: c.token })),
  );
  const ganadores = respuestas.filter((r) => r.status === 200);
  const codigos = {};
  for (const r of respuestas.filter((x) => x.status !== 200)) {
    const codigo = `${r.status} ${r.datos?.error?.codigo}`;
    codigos[codigo] = (codigos[codigo] ?? 0) + 1;
  }
  linea(
    `   Respuestas: 1 x 200, ${Object.entries(codigos)
      .map(([c, n]) => `${n} x ${c}`)
      .join(', ')}`,
  );
  verificar(ganadores.length === 1, 'exactamente un chofer se queda con el viaje');

  const final = await estadoDe(viaje.id, pasajero.token);
  const ganador = grupo.find((c) => c.id === final?.choferId);
  verificar(
    final?.estado === 'ASIGNADO' && ganador,
    `el viaje quedó asignado a ${ganador?.nombre}`,
  );
  const ocupados = await Promise.all(
    grupo.map(
      async (c) =>
        (await pedir('GET', '/choferes/yo', { token: c.token })).datos?.chofer?.viajeActivoId,
    ),
  );
  verificar(
    ocupados.filter(Boolean).length === 1,
    'y solo ese chofer figura ocupado; los otros 49 siguen libres',
  );

  await pedir('POST', `/viajes/${viaje.id}/cancelar`, {
    token: pasajero.token,
    cuerpo: { motivo: 'Fin de la prueba' },
  });
}

async function cancelacionConcurrente({ pasajeros: lista, microcentro }) {
  escena(6, 'La pasajera cancela justo cuando el chofer acepta (5 veces)');
  const resultados = { 'ganó la cancelación': 0, 'ganó la aceptación y después se canceló': 0 };
  let coherente = true;

  for (let ronda = 0; ronda < 5; ronda += 1) {
    const pasajera = lista[19 + ronda];
    const chofer = microcentro[90 + ronda];
    await enviarUbicacion(chofer, cerca(LUGARES.floridaYCorrientes, 30));
    const { viaje } = await pedirViaje(pasajera, LUGARES.floridaYCorrientes, LUGARES.plazaDeMayo);

    const [cancelacion, aceptacion] = await Promise.all([
      pedir('POST', `/viajes/${viaje.id}/cancelar`, {
        token: pasajera.token,
        cuerpo: { motivo: 'Me arrepentí' },
      }),
      pedir('POST', `/viajes/${viaje.id}/aceptar`, { token: chofer.token }),
    ]);
    const final = await estadoDe(viaje.id, pasajera.token);
    const libre = !(await pedir('GET', '/choferes/yo', { token: chofer.token })).datos?.chofer
      ?.viajeActivoId;

    if (aceptacion.status === 200) resultados['ganó la aceptación y después se canceló'] += 1;
    else resultados['ganó la cancelación'] += 1;
    coherente &&= cancelacion.status === 200 && final?.estado === 'CANCELADO_POR_PASAJERO' && libre;
  }

  for (const [resultado, veces] of Object.entries(resultados)) linea(`   ${resultado}: ${veces}`);
  verificar(coherente, 'siempre termina CANCELADO_POR_PASAJERO y con el chofer libre');
}

async function quinientosChoferes({ todos }) {
  escena(9, '500 choferes envían su ubicación cada 2 segundos (10 s)');
  const latencias = [];
  const salud = [];
  let errores = 0;
  let activo = true;

  const sondeo = (async () => {
    while (activo) {
      salud.push((await pedir('GET', '/health')).ms);
      await esperar(100);
    }
  })();

  // Como los celulares reales, cada chofer manda en su propio momento de la
  // ventana de 2 s (y no los 500 en el mismo milisegundo).
  for (let ronda = 0; ronda < 5; ronda += 1) {
    const inicio = Date.now();
    const respuestas = await Promise.all(
      todos.map(async (c, i) => {
        await esperar((i * 2000) / todos.length);
        return enviarUbicacion(c, cerca(LUGARES.obelisco, (i % 40) * 50, Math.floor(i / 40) * 50));
      }),
    );
    for (const r of respuestas) {
      latencias.push(r.ms);
      if (r.status !== 200) errores += 1;
    }
    await esperar(Math.max(0, 2000 - (Date.now() - inicio)));
  }
  activo = false;
  await sondeo;

  linea(
    `   ${latencias.length} envíos. Latencia p50 ${percentil(latencias, 50)} ms, p95 ${percentil(latencias, 95)} ms.`,
  );
  linea(
    `   GET /health durante la carga: p99 ${percentil(salud, 99)} ms (${salud.length} consultas).`,
  );
  verificar(errores === 0, 'ningún envío rechazado');
  verificar(percentil(salud, 99) < 200, 'el endpoint liviano sigue respondiendo rápido');
}

async function tareaPesada({ admin }) {
  escena(7, 'Simulación de una regla sobre el historial, sin frenar al servidor');
  const salud = [];
  let activo = true;
  const sondeo = (async () => {
    while (activo) {
      salud.push((await pedir('GET', '/health')).ms);
      await esperar(20);
    }
  })();

  const ahora = Date.now();
  const simulacion = await pedir('POST', '/admin/simulaciones/regla-multiplicador', {
    token: admin.token,
    cuerpo: {
      regla: {
        umbralInferior: '0.5',
        umbralSuperior: '2',
        multiplicadorMinimo: '1',
        multiplicadorMaximo: '2.5',
        escalaMultiplicador: 2,
      },
      desde: new Date(ahora - 30 * 86_400_000).toISOString(),
      hasta: new Date(ahora).toISOString(),
    },
  });
  activo = false;
  await sondeo;

  const s = simulacion.datos?.simulacion;
  if (
    verificar(simulacion.status === 200, `simulación en worker thread sobre ${s?.viajes} viajes`)
  ) {
    linea(
      `   Recaudación real ${pesos(s.recaudacionActualCentavos)} → con la regla propuesta ${pesos(s.recaudacionSimuladaCentavos)}.`,
    );
    linea(
      `   Viajes con recargo: ${s.viajesConMultiplicadorActual} → ${s.viajesConMultiplicadorSimulado}. Cálculo: ${s.duracionMs} ms.`,
    );
  }
  verificar(percentil(salud, 99) < 200, `/health mientras tanto: p99 ${percentil(salud, 99)} ms`);
}

async function reportePython({ admin, zonas }) {
  escena(8, 'Reporte por zona del servicio Python');
  const hasta = new Date();
  const desde = new Date(hasta.getTime() - 7 * 86_400_000);
  const rango = new URLSearchParams({ desde: desde.toISOString(), hasta: hasta.toISOString() });

  const calculo = await pedir('POST', `/reportes/zonas/${zonas.Palermo}/actualizar?${rango}`, {
    base: PYTHON,
    token: CREDENCIAL_SERVICIO,
  });
  if (
    !verificar(
      calculo.status === 200,
      'Python le pide los viajes a Node y calcula el reporte de Palermo',
    )
  ) {
    linea(`   (Python respondió ${calculo.status}. ¿Está levantado el servicio «reportes»?)`);
    return;
  }

  const reporte = (await pedir('GET', `/reportes/zonas/${zonas.Palermo}`, { token: admin.token }))
    .datos?.reporte;
  verificar(reporte?.zonaId === zonas.Palermo, 'administración lo consulta por la API de Node');
  linea(
    `   Palermo, última semana: ${reporte.viajesFinalizados} viajes, ${pesos(reporte.sumaTarifasCentavos)} recaudados.`,
  );
  linea(
    `   Duración promedio ${Math.round(reporte.duracionPromedioS / 60)} min, multiplicador promedio x${reporte.multiplicadorPromedio}, ${reporte.porcentajeConMultiplicador}% con recargo.`,
  );

  for (const zona of ['Microcentro', 'Belgrano']) {
    await pedir('POST', `/reportes/zonas/${zonas[zona]}/actualizar?${rango}`, {
      base: PYTHON,
      token: CREDENCIAL_SERVICIO,
    });
  }
  const ranking = await pedir('GET', '/reportes/zonas?orden=multiplicador', {
    base: PYTHON,
    token: CREDENCIAL_SERVICIO,
  });
  const nombres = Object.fromEntries(Object.entries(zonas).map(([nombre, id]) => [id, nombre]));
  linea('   Ranking por porcentaje de viajes con recargo:');
  for (const z of ranking.datos?.zonas ?? []) {
    linea(`     ${z.posicion}. ${nombres[z.zonaId] ?? z.zonaId}: ${z.porcentajeConMultiplicador}%`);
  }
  verificar(
    nombres[ranking.datos?.zonas?.[0]?.zonaId] === 'Palermo',
    'Palermo encabeza el ranking de recargos',
  );
}

async function principal() {
  linea(`Demo contra ${API} (Python en ${PYTHON})`);
  const salud = await pedir('GET', '/health');
  if (salud.status !== 200) {
    linea('No responde la API. Levantá el sistema con compose.demo.yaml (ver README).');
    process.exitCode = 1;
    return;
  }

  const contexto = await sesiones();
  await ofertaQueVence(contexto);
  await precioDinamico(contexto);
  await carreraDeRecalculo(contexto);
  await viajeCompleto(contexto);
  await cincuentaAceptaciones(contexto);
  await cancelacionConcurrente(contexto);
  await tareaPesada(contexto);
  await reportePython(contexto);
  // Última: el límite de ubicación es por chofer (10 cada 10 s) y en las
  // escenas anteriores algunos ya mandaron varias. Se espera a que se renueve.
  linea();
  linea('(10 s de pausa para que se renueven los límites por chofer…)');
  await esperar(10_000);
  await quinientosChoferes(contexto);

  linea();
  linea(`Resultado: ${pasaron} verificaciones OK, ${fallaron} con falla.`);
  if (fallaron > 0) process.exitCode = 1;
}

await principal();
