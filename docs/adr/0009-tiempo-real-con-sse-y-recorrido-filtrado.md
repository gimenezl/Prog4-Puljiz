# ADR-0009: Tiempo real con Server-Sent Events y recorrido filtrado con retención

- **Estado:** Aceptado (2026-11-30)
- **Fecha:** 2026-11-30
- **Participantes:** Lucas Gimenez, Guido Ayala, Enzo Vernet
- **Tarjeta:** E4 · RF-21 + RF-11 + RF-20 — Ubicación, tiempo real y recorrido

## Contexto

Tres requerimientos que comparten la ubicación del chofer:

- **RF-11:** el pasajero y el chofer reciben en tiempo real el estado del viaje y la
  posición del chofer. Tras una desconexión, el cliente tiene que recuperar el estado
  actual.
- **RF-20:** hay que guardar las ubicaciones para reconstruir el recorrido de cada
  viaje, sin que el volumen crezca sin control. Con 500 choferes cada 2 s son unos
  21 millones de puntos por día si se guardan todos.
- **RF-21:** solo los participantes del viaje ven sus ubicaciones; cualquier otro,
  incluidos soporte y el administrador, recibe un rechazo.

Restricciones: el chofer ya envía su posición por `PUT /choferes/yo/ubicacion`; la
autenticación es un JWT por `Authorization`; el sistema corre en una sola instancia;
hay un apagado ordenado con `SIGTERM` que espera los pedidos en curso.

## Alternativas consideradas

### Transporte del tiempo real

| Alternativa | Ventajas | Desventajas | Veredicto |
|---|---|---|---|
| A. Polling (`GET` cada N segundos) | Lo más simple. | La latencia es el período; con 500 choferes y sus pasajeros, multiplica los pedidos aunque no haya cambios. La medición de E4 mostró que la asignación tarda lo que tarda el polling del chofer (2 s). | Descartada. |
| B. **Server-Sent Events** | HTTP común: pasa por el mismo Express, el mismo JWT, el mismo middleware de errores y de logs. Reconexión automática del lado del cliente con `Last-Event-ID`. Sin dependencias nuevas. | Solo servidor → cliente. El `EventSource` del navegador no deja mandar `Authorization` (ver Consecuencias). | **Elegida.** |
| C. WebSocket (`ws`) | Bidireccional. | El upgrade queda fuera de Express: autenticación, errores y límites a mano. Pings, reconexión y recuperación del estado también a mano. Una dependencia más y más superficie para el ataque cruzado (E6). Lo bidireccional no hace falta: el chofer ya manda su ubicación por HTTP. | Descartada. |

### Volumen del recorrido

| Alternativa | Veredicto |
|---|---|
| Guardar todo para siempre | Descartada: crece sin límite. |
| Guardar todo, borrar a los 90 días | Descartada: guarda miles de puntos repetidos con el chofer parado o en el tráfico. |
| **Descartar puntos a menos de 20 m del anterior + borrar a los 90 días** | **Elegida.** |
| Guardar solo una polilínea simplificada al terminar el viaje | Descartada por ahora: durante el viaje no habría recorrido y suma un algoritmo de simplificación. |

## Decisión

### Tiempo real (RF-11)

1. **`GET /eventos`** con `text/event-stream` y el mismo JWT. Cada usuario tiene su
   stream; puede tener varios (pestañas, dispositivos).
2. **Quién recibe qué lo decide la capa de aplicación** (`application/services/
   eventos-de-viaje.js`): siempre los participantes del recurso, con las mismas
   reglas que la API HTTP. El canal (`infrastructure/realtime/canal-sse.js`)
   implementa el puerto `Notificador` y solo entrega.
3. **Los eventos se publican después del commit**, nunca dentro de la transacción ni
   con filas bloqueadas (ADR-0004). Para no tocar los casos de uso de transición, el
   composition root los **decora**: cuando el caso de uso termina bien, publica.
4. **Recuperación tras una desconexión:**
   - cada evento lleva un `id` creciente y cada usuario tiene un historial acotado
     (`EVENTOS_HISTORIAL`, 50);
   - al conectar siempre se manda `estado.actual`: viajes activos, ubicación del
     chofer y ofertas pendientes;
   - al reconectar con `Last-Event-ID` se reenvían los eventos perdidos.
5. **Sin carreras entre el snapshot y los eventos:** antes de leer el snapshot se toma
   una **marca** (el último id). Después, de forma sincrónica, se escriben los eventos
   perdidos hasta la marca, el snapshot y los posteriores a la marca. El cliente nunca
   recibe un estado más viejo después de uno más nuevo.
6. **Latido** cada `EVENTOS_LATIDO_MS` (15 s), para que un proxy no corte la conexión.
7. **Apagado:** los streams no terminan solos; `server.close` los esperaría hasta el
   tiempo límite. El cierre ordenado primero los corta (evento `cierre`) y después
   cierra el servidor.

### Ubicación (RF-21)

8. `GET /viajes/{id}/ubicacion`: solo los participantes y solo con el viaje activo.
   `GET /viajes/{id}/recorrido`: solo los participantes, también después de terminado.
   Soporte y el administrador se rechazan (I10; se cierra Q14 con la propuesta del
   modelo). No hay ubicación en vivo del pasajero (Q13): el chofer ve el origen.

### Recorrido (RF-20)

9. Tabla `puntos_recorrido`, separada de `ubicaciones_vigentes` para no agrandar su
   índice GiST.
10. **Agregación:** se guarda un punto si es el primero, si cambió la fase
    (`ACERCAMIENTO` → `EN_CURSO`) o si se alejó al menos `RECORRIDO_DISTANCIA_MINIMA_M`
    (20 m) del anterior.
11. **Retención:** un barrido cada `RECORRIDO_BARRIDO_MS` (1 h) borra los puntos de los
    viajes cerrados hace más de `RECORRIDO_RETENCION_DIAS` (90).

## Consecuencias

- La oferta le llega al chofer **en el momento**, sin esperar su consulta: el cuello de
  botella de 2 s que mostró la medición de E4 deja de ser obligatorio. El polling de
  `GET /ofertas` sigue funcionando para clientes sin SSE.
- **`EventSource` y el JWT:** el `EventSource` del navegador no permite mandar
  `Authorization`. Los clientes de esta API (tests, colección, apps) usan `fetch` con
  el stream de la respuesta, que sí lo permite. Para un frontend web habría dos
  opciones a futuro: un ticket de un solo uso intercambiado por el JWT, o una cookie.
  Nunca el token en la URL, porque queda en los logs.
- **Una sola instancia:** el historial y las conexiones viven en memoria. Con varias
  instancias, un evento publicado en una no llegaría a los streams de otra: habría que
  pasar a un bus compartido (PostgreSQL `LISTEN/NOTIFY` o Redis). El puerto
  `Notificador` aísla ese cambio.
- Un reinicio borra el historial: el cliente que reconecta pierde el reenvío, pero
  recibe igual el `estado.actual`.
- Con el filtro de 20 m, un chofer parado no genera puntos. Un recorrido urbano típico
  queda en decenas o cientos de puntos por viaje, no en miles.
- La ofertas que vencen o se anulan todavía no tienen evento propio: el chofer se entera
  por `estado.actual` o por `GET /ofertas`. Si al rechazar hay otro candidato, su oferta
  se anuncia en el próximo barrido (5 s).
- **RF-12 usa este recorrido para la tarifa final** (ADR-0010): suma Haversine de los
  puntos `EN_CURSO`; con menos de dos puntos usa `distanciaEstimadaM`. El umbral de 20 m
  puede subestimar unos metros por curva, y se acepta a cambio de no guardar miles de
  puntos por viaje.

## Condición de revisión

- Si se despliega más de una instancia: mover el canal a un bus compartido.
- Si aparece un frontend web: agregar el ticket de un solo uso para `EventSource`.
- Si la tarifa final (RF-12) necesita más precisión que el recorrido filtrado a 20 m:
  bajar el umbral o calcular la longitud con `ST_Length` sobre los puntos guardados.
