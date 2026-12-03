# Parte Python — Reportes y alertas de precio dinámico

La cátedra pide que una parte del proyecto esté hecha en Python. La vamos a hacer
como un **servicio aparte**, con su propio código, base y tests, que se comunica
con el backend de Node.js **solamente por API HTTP**. La decisión y sus
alternativas están en [ADR-0007](adr/0007-servicio-python-integrado-por-http.md).

> Estado: **implementado**. El servicio está en `reportes/` (Django + Django REST
> Framework) y se levanta junto con Node con Docker Compose. Cómo correrlo y
> probarlo: [`reportes/README.md`](../reportes/README.md).

## 1. Qué hace y qué no hace

El servicio Python produce un **reporte operativo del precio dinámico por zona de
demanda**. Para una zona y un período calcula:

1. **Cantidad de viajes finalizados.**
2. **Suma de las tarifas finales** (cobro simulado).
3. **Duración promedio** de los viajes.
4. **Multiplicador promedio aplicado** y **porcentaje de viajes con multiplicador
   mayor que 1**, para ver cuánto pesó la demanda en esa zona.

No hace:

- nada del flujo principal: pedir, cotizar, asignar, cancelar o cobrar viajes sigue
  siendo de Node.js;
- predicciones, mapas, inteligencia de rutas ni recálculo de precios;
- acceso a la base PostgreSQL de Node.

Node.js sigue siendo la **fuente oficial** de viajes, cotizaciones, zonas y
precios. Python solo guarda una copia de los indicadores que calculó.

## 2. Arquitectura

```mermaid
sequenceDiagram
    participant Admin as Administrador
    participant Node as API Node.js (Express)
    participant Py as Servicio Python
    participant SQLite as SQLite (Python)

    Admin->>Py: POST /reportes/zonas/{id}/actualizar?desde&hasta
    Py->>Node: GET /integracion/zonas/{id}/viajes-finalizados?desde&hasta
    Node-->>Py: viajes (fecha, duración, tarifa final, multiplicador)
    Py->>Py: calcula indicadores
    Py->>SQLite: guarda el último reporte
    Py-->>Admin: reporte calculado

    Admin->>Node: GET /reportes/zonas/{id}
    Node->>Py: GET /reportes/zonas/{id}
    Py->>SQLite: lee el último reporte
    Py-->>Node: reporte guardado
    Node-->>Admin: reporte (o error claro si Python no responde)
```

- Dos servicios separados, cada uno con su base: PostgreSQL para Node y SQLite para
  Python.
- La consulta de Node a Python **no** vuelve a llamar a Node: lee lo guardado. Así
  no hay una cadena circular de pedidos.
- Los dos se levantan con Docker Compose (servicio `reportes` en `compose.yaml`).
  No hay `depends_on` en ningún sentido: cada uno arranca y sigue andando aunque
  el otro esté caído.

## 3. Contrato entre las dos API

HTTP con JSON. Los dos lados están implementados: el de Node está detallado en
`docs/api.md` §5.10 y el de Python en [`reportes/README.md`](../reportes/README.md).

### 3.1 Node.js → expone para Python

`GET /integracion/zonas/{zonaId}/viajes-finalizados?desde=<ISO-8601>&hasta=<ISO-8601>`

- Autenticación: cabecera `Authorization: Bearer <credencial de servicio>` (no es un
  JWT de usuario).
- Devuelve solo lo necesario, **sin nombres, emails ni ubicaciones**:

```json
{
  "zonaId": "…",
  "desde": "2026-11-01T00:00:00Z",
  "hasta": "2026-11-08T00:00:00Z",
  "viajes": [
    {
      "id": "…",
      "finalizadoEn": "2026-11-02T14:10:00Z",
      "duracionS": 840,
      "tarifaFinalCentavos": 297500,
      "multiplicador": "1.2500"
    }
  ]
}
```

- Errores: 401 sin credencial, 404 zona inexistente, 400 rango inválido (por ejemplo,
  `desde` posterior a `hasta` o un rango mayor que el máximo configurado).

### 3.2 Python → expone

| Método y ruta                                          | Quién lo llama                          | Qué hace                                                                                                                                                          |
| ------------------------------------------------------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /reportes/zonas/{zonaId}/actualizar?desde&hasta` | Administrador (o un proceso programado) | Pide los viajes a Node, calcula los indicadores y guarda el resultado. Si Node no responde, devuelve **503** con un mensaje claro y conserva el reporte anterior. |
| `GET /reportes/zonas/{zonaId}`                         | Node.js                                 | Devuelve el último reporte guardado, con la fecha en que se calculó. **No** llama a Node. 404 si nunca se calculó.                                                |
| `GET /health`                                          | Docker y monitoreo                      | Indica si el servicio está vivo.                                                                                                                                  |

Respuesta del reporte:

```json
{
  "zonaId": "…",
  "desde": "2026-11-01T00:00:00Z",
  "hasta": "2026-11-08T00:00:00Z",
  "viajesFinalizados": 3,
  "sumaTarifasCentavos": 812000,
  "duracionPromedioS": 905,
  "multiplicadorPromedio": "1.17",
  "porcentajeConMultiplicador": 66.7,
  "calculadoEn": "2026-11-08T10:00:00Z"
}
```

### 3.3 Node.js → consume de Python

`GET /reportes/zonas/{zonaId}` en Node, solo para el rol administrador. Node
reenvía la consulta a Python con tiempo máximo de espera y, si Python no responde,
devuelve **503** con un mensaje claro. El resto de la API no se ve afectado.

## 4. Reglas que tienen que cumplir los dos lados

- **Credencial de servicio** por variable de entorno en cada servicio (por ejemplo
  `REPORTES_SERVICE_TOKEN` en los dos `.env`), nunca en el código ni en el repositorio.
- **Tiempo máximo de espera** en cada llamada: 3 segundos en los dos sentidos
  (`REPORTES_TIMEOUT_MS` en Node, `REPORTES_NODE_TIMEOUT_S` en Python).
- **Node no depende de Python**: si Python está caído, pedir y asignar viajes sigue
  funcionando. Se prueba deteniendo el contenedor de Python.
- **Sin datos personales** en el endpoint de integración.
- Montos en **centavos enteros** y multiplicador como **texto decimal**, igual que en
  Node, para no perder precisión.
- Fechas en ISO-8601 con zona horaria (UTC).

## 5. Tecnología de la parte Python

Versiones fijadas en `reportes/requirements.txt`:

- Python 3.12 o posterior.
- **Django 5.2** con **Django REST Framework 3.16** para la API. La credencial de
  servicio se aplica de forma global en `REST_FRAMEWORK` (`settings.py`), así todo
  endpoint nuevo nace protegido; solo `/health` la desactiva.
- **SQLite** como base propia, a través del ORM de Django (modelo `Reporte` y sus
  migraciones). Python nunca accede a la base de Node.
- **httpx** como cliente HTTP hacia Node, con tiempo máximo de espera.
- **gunicorn** para servir la API en el contenedor.
- **pytest** con **pytest-django** para los tests (128).

Estructura:

```text
reportes/
├── manage.py                 # comandos de Django (runserver, migrate)
├── Dockerfile                # imagen del servicio (usuario sin privilegios)
├── servicio/                 # proyecto Django: settings.py, urls.py
├── reportes_api/             # vistas, modelo Reporte, credencial, cliente de Node
│   ├── autenticacion.py      # credencial de servicio (comparación en tiempo constante)
│   ├── cliente_node.py       # GET /integracion/... con tiempo máximo
│   ├── servicio_reportes.py  # pide, calcula y guarda el reporte
│   ├── errores.py            # 400 / 404 / 503 en un solo lugar
│   ├── middleware.py         # id de cada pedido y log JSON por pedido
│   ├── contexto.py           # regla del id y su almacén por pedido
│   ├── models.py
│   ├── views.py
│   └── migrations/
├── alertas/                  # app aparte: alertas de precio con estados
│   ├── models.py             # Alerta (ABIERTA / REVISADA)
│   ├── logica.py             # escanear una zona y revisar una alerta
│   ├── views.py              # los tres endpoints de /alertas
│   └── migrations/
├── app/                      # cálculos puros, sin Django
│   ├── indicadores.py
│   ├── analisis.py           # demanda por hora
│   ├── simulador.py          # piso y tope del multiplicador
│   └── auditoria.py
├── tests/
├── pytest.ini
└── requirements.txt
```

## 6. Pruebas

```powershell
cd reportes
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m pytest -q
```

Cubren: los indicadores (sin viajes, uno y varios), la actualización con Node
simulado, Node caído (503 y se conserva el reporte anterior), la llamada sin
credencial (401), el ranking, la demanda por hora, el simulador, la auditoría y
las alertas.

## 7. Demostración

Comprobado el 2026-12-01 con el sistema levantado por Docker Compose:

1. `POST /reportes/zonas/{id}/actualizar` en Python: Python le pide los viajes a
   Node por la red de Docker (`http://app:3000`), calcula y guarda el reporte.
2. `GET /reportes/zonas/{id}` en Node, como administrador: Node se lo pide a
   Python y lo devuelve.
3. Con el contenedor `reportes` detenido: `/reportes` en Node responde 503,
   `/health` sigue en 200 y un pasajero cotiza un viaje normalmente.
4. Con Node detenido: Python responde 503 al actualizar y conserva el reporte que
   ya tenía.

La escena 8 de `pnpm demo` (README, sección «Demo») hace los pasos 1 y 2 con el
historial de la demo. Con 200 000 viajes en 30 días, la actualización tarda unos
2,2 s, cerca del tiempo máximo de 3 s: si el historial crece, conviene paginar.

## 8. Trazabilidad: id de pedido y logs

Node ya le pone un id a cada pedido y escribe logs JSON (`X-Request-Id`, `pino-http`).
El servicio Python hace lo mismo con un **middleware de Django** propio,
`IdDePedidoMiddleware` (`reportes_api/middleware.py`), y además le pasa ese id a
Node, para poder seguir un pedido a través de los dos servicios.

Qué hace con cada pedido:

1. **Id.** Si el cliente manda un `X-Request-Id` con formato seguro (letras, números y
   `. _ : -`, de 1 a 128 caracteres, el mismo patrón que valida Node), lo respeta. Si
   falta o es inválido, genera un UUID nuevo. Un id inseguro se descarta para que no
   se pueda inyectar texto arbitrario en los logs.
2. **Respuesta.** Devuelve el id en el header `X-Request-Id`, también en las respuestas
   de error (401, 404, 503...).
3. **Log.** Al terminar escribe una línea JSON por pedido a la salida estándar (la
   recoge Docker): `msg`, `idPedido`, `metodo`, `ruta`, `estado` y `duracionMs`. No
   registra la query ni la credencial, y se saltea `/health`, igual que Node.
4. **Hacia Node.** Mientras dura el pedido, el id queda guardado en una variable de
   contexto (`contexto.py`, el equivalente al `AsyncLocalStorage` de Node). El cliente
   que le pide los viajes a Node lo manda en el header `X-Request-Id`, y Node lo
   adopta si es válido. Así un mismo pedido lleva el mismo id en los logs de los dos
   servicios. Si no hay pedido en curso, no manda nada.

Es el primero de la lista `MIDDLEWARE`, así envuelve a todos los demás: hasta un pedido
que otro middleware rechaza (por ejemplo, con un host no permitido) lleva id y queda
registrado. Lo demás de la lista es el middleware que trae Django (seguridad,
sesiones, CSRF, autenticación, mensajes y clickjacking).

Ejemplo de línea de log:

```json
{"msg": "pedido", "idPedido": "seguime-42", "metodo": "GET", "ruta": "/auditoria/precios", "estado": 200, "duracionMs": 31.4}
```

## 9. Análisis ampliado

Además del reporte por zona, el servicio ofrece consultas de análisis. Todas
exigen la credencial de servicio (`Authorization: Bearer ...`) y responden 401
sin ella. Los errores usan el mismo formato `{"error": {"codigo", "mensaje"}}`.

### 9.1 Ranking de zonas

`GET /reportes/zonas?orden=recaudacion|multiplicador`

Ordena los reportes que ya están guardados. No llama a Node, así que solo
compara las zonas que tienen un reporte calculado, cada una con su propio
período (`desde` y `hasta` van en cada fila).

- `recaudacion` (por defecto): mayor suma de tarifas primero.
- `multiplicador`: mayor porcentaje de viajes con multiplicador primero; las
  zonas sin viajes quedan al final.
- Si hay empate, desempata el id de la zona. Un `orden` desconocido responde 400.

Cada fila trae `posicion`, `zonaId`, `viajesFinalizados`,
`sumaTarifasCentavos`, `porcentajeConMultiplicador`, `desde`, `hasta` y
`calculadoEn`.

### 9.2 Demanda por hora

`GET /reportes/zonas/{zonaId}/demanda-por-hora?desde=...&hasta=...`

Pide a Node los viajes finalizados de la zona y los agrupa por hora del día.
Devuelve siempre 24 franjas (de 0 a 23), aunque no haya viajes en alguna. Cada
franja trae `hora`, `viajesFinalizados`, `sumaTarifasCentavos` y
`multiplicadorPromedio`. La hora se calcula en la zona horaria del servicio
(`REPORTES_ZONA_HORARIA`, por defecto `America/Argentina/Buenos_Aires`), que va
en el campo `zonaHoraria` de la respuesta. Las fechas llevan zona horaria (`Z` o
`±hh:mm`); un rango inválido responde 400, una zona inexistente 404 y Node caído
503.

### 9.3 Simulador de reglas del multiplicador

`POST /simulaciones/regla-multiplicador`

Responde "¿cuánto se habría recaudado si el multiplicador hubiera tenido este
piso y este tope?" sobre viajes reales. No guarda nada. No repite el simulador de
Node (que reproduce la demanda para recalcular el multiplicador): acá el
multiplicador de cada viaje ya está fijado y solo se limita al rango pedido.

Cuerpo (JSON):

```json
{
  "zonaId": "zona-centro",
  "desde": "2026-11-01T00:00:00Z",
  "hasta": "2026-11-08T00:00:00Z",
  "piso": 1.0,
  "tope": 2.0
}
```

- `piso` y `tope` son opcionales, pero hay que indicar al menos uno. Tienen que ser
  mayores que 0 y como máximo 10, y el piso no puede superar al tope.
- Pide a Node los viajes finalizados de la zona. La tarifa base de cada viaje se
  deduce como `tarifa / multiplicador`; la tarifa simulada es la base por el
  multiplicador limitado, redondeada al centavo.
- La respuesta trae `viajes`, `viajesAfectados` (los que cambian), `real` y
  `simulado` (cada uno con `recaudacionCentavos` y `multiplicadorPromedio`) y
  `diferenciaCentavos` (simulado menos real).
- Datos inválidos responden 400, zona inexistente 404 y Node caído 503.

### 9.4 Auditoría de precios

`GET /auditoria/precios?zonaId=...&desde=...&hasta=...`

Revisa los viajes finalizados de una zona y señala los que tienen datos de precio
sospechosos, para que alguien los mire. Solo informa: no corrige ni guarda nada.

Pide los viajes a Node y marca estas anomalías (un viaje puede tener más de una):

| Tipo | Cuándo aparece |
|------|----------------|
| `MULTIPLICADOR_FUERA_DE_RANGO` | el multiplicador está por debajo del mínimo o por encima del máximo |
| `TARIFA_NO_POSITIVA` | la tarifa final es 0 o negativa |
| `DURACION_NO_POSITIVA` | la duración es 0 o negativa |
| `DATO_INVALIDO` | faltan datos del viaje o no tienen el formato esperado |

Los límites del multiplicador se configuran con `REPORTES_MULTIPLICADOR_MIN` y
`REPORTES_MULTIPLICADOR_MAX` (por defecto 1.00 y 2.00, los de la configuración
inicial de Node). El servicio no lee la regla vigente en Node: si el administrador
cambia los límites allá, hay que ajustar estas dos variables.

La respuesta trae `limitesMultiplicador`, `viajesRevisados`, `viajesConAnomalias`,
un `resumen` con la cantidad por tipo y la lista `anomalias`, donde cada elemento
tiene `viajeId`, `tipo` y `detalle`. Sin `zonaId` o con fechas inválidas responde
400, zona inexistente 404 y Node caído 503.

### 9.5 Alertas de precio

La auditoría (§9.4) solo informa: cada vez que se la consulta, vuelve a calcular y no
recuerda nada. Las **alertas** son lo que la completa: guardan cada anomalía como un
registro con estado, para que una persona la revise una sola vez y quede constancia.
Viven en una app aparte del servicio, `alertas/`, con su propio modelo (`Alerta`).
Todas las rutas exigen la credencial de servicio.

**Ciclo de vida.** Una alerta nace `ABIERTA` y pasa a `REVISADA` cuando alguien la
revisa y deja una nota. No vuelve atrás: revisarla de nuevo responde 409.

**Sin duplicados.** Hay una sola alerta por viaje y tipo de anomalía (restricción
única en la base). Escanear dos veces el mismo período no crea alertas repetidas, y
una alerta ya revisada no se reabre.

#### `POST /alertas/escanear`

Cuerpo: `{"zonaId", "desde", "hasta"}` (fechas en ISO-8601 con zona horaria).

Pide a Node los viajes finalizados de la zona, les aplica la auditoría de §9.4 (con los
mismos límites `REPORTES_MULTIPLICADOR_MIN` y `REPORTES_MULTIPLICADOR_MAX`) y guarda
una alerta `ABIERTA` por cada anomalía nueva. Todo se guarda en una sola transacción:
o se guardan todas o ninguna. Si Node no responde (503), no se guarda nada.

La respuesta trae `viajesRevisados`, `anomaliasEncontradas`, `alertasNuevas`,
`alertasYaExistentes` y `anomaliasSinIdDeViaje`. Esta última cuenta las anomalías de
datos a las que no se les pudo leer el id del viaje: se cuentan pero no se guardan,
porque una alerta tiene que poder atarse a un viaje.

#### `GET /alertas?estado=ABIERTA|REVISADA&zonaId=...`

Lista las alertas, las más nuevas primero, con un máximo de 200 por respuesta. Los dos
filtros son opcionales; un `estado` desconocido responde 400. La respuesta es
`{"cantidad", "alertas": [...]}` y cada alerta trae `id`, `viajeId`, `zonaId`, `tipo`
(los mismos de §9.4), `detalle`, `estado`, `detectadaEn`, `revisadaEn` (null si sigue
abierta) y `nota`.

#### `POST /alertas/{id}/revisar`

Cuerpo: `{"nota"}`, un texto obligatorio de hasta 500 caracteres. Pasa la alerta a
`REVISADA`, guarda la nota y la fecha de revisión y devuelve la alerta actualizada.
Responde 400 si la nota falta o es inválida, 404 si la alerta no existe y 409
(`ALERTA_YA_REVISADA`) si ya estaba revisada.

La actualización es un único `UPDATE ... WHERE estado = 'ABIERTA'`: si dos personas
revisan la misma alerta a la vez, una sola gana y la otra recibe 409, sin pisar la
nota de la primera.

#### Por qué así

- **Una app aparte** porque no es un reporte: no calcula números para mirar, sino que
  guarda un estado que cambia. Mantenerla separada de `reportes_api` deja claro qué
  hace cada parte.
- **No reabre alertas revisadas** y **no duplica**, para que escanear sea seguro de
  repetir (por ejemplo, desde un proceso programado).
- **Node sigue siendo la fuente de los viajes**: Python solo guarda la alerta, no
  corrige ni modifica ningún precio.
