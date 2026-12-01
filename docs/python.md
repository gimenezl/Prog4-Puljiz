# Parte Python — Servicio de reportes de precio dinámico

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
- Los dos se levantan con Docker Compose (un servicio `reportes` nuevo en
  `compose.yaml`).

## 3. Contrato entre las dos API (propuesta)

HTTP con JSON. Los nombres definitivos se acuerdan en `docs/api.md` antes de
programar. **El lado Node ya está implementado** (§3.1 y §3.3, detalle en
`docs/api.md` §5.10); los endpoints de Python de §3.2 siguen pendientes, salvo
`/health`.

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
      "multiplicador": "1.25"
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
- **Tiempo máximo de espera** en cada llamada (valor inicial a configurar, por
  ejemplo 3 segundos).
- **Node no depende de Python**: si Python está caído, pedir y asignar viajes sigue
  funcionando. Se prueba deteniendo el contenedor de Python.
- **Sin datos personales** en el endpoint de integración.
- Montos en **centavos enteros** y multiplicador como **texto decimal**, igual que en
  Node, para no perder precisión.
- Fechas en ISO-8601 con zona horaria (UTC).

## 5. Tecnología de la parte Python

Elegida al implementar (PR #12 y #13), versiones fijadas en `reportes/requirements.txt`:

- Python 3.12 o posterior.
- **Django 5.2** con **Django REST Framework 3.16** para la API. La credencial de
  servicio se aplica de forma global en `REST_FRAMEWORK` (`settings.py`), así todo
  endpoint nuevo nace protegido; solo `/health` la desactiva.
- **SQLite** como base propia, a través del ORM de Django (modelo `Reporte` y sus
  migraciones). Python nunca accede a la base de Node.
- **httpx** como cliente HTTP hacia Node, con tiempo máximo de espera.
- **pytest** con **pytest-django** para los tests.

Estructura actual, en una carpeta propia del repositorio:

```text
reportes/
├── manage.py                 # comandos de Django (runserver, migrate)
├── servicio/                 # proyecto Django: settings.py, urls.py
├── reportes_api/             # app: vistas, modelo Reporte, credencial de servicio
│   ├── autenticacion.py
│   ├── models.py
│   ├── views.py
│   └── migrations/
├── app/
│   └── indicadores.py        # cálculo puro de los indicadores
├── tests/
├── pytest.ini
└── requirements.txt
```

Falta agregar: el cliente HTTP hacia Node, los endpoints de reportes, el
`Dockerfile`, el `.env.example` del servicio y su README.

## 6. Qué tiene que existir antes en Node.js

El reporte usa datos que Node todavía no tiene:

- zonas de demanda y multiplicador fijado en cada viaje (RF-16, RF-17 y RF-18);
- inicio y fin del viaje, para calcular la duración, y tarifa final (RF-12 y RF-13);
- el endpoint de integración de la sección 3.1.

Mientras tanto, la parte Python se puede programar y probar con **respuestas
simuladas de Node**.

## 7. Tareas

1. Acordar el contrato de la sección 3 en `docs/api.md`.
2. Crear la carpeta `reportes/` con la API, el cálculo de indicadores y SQLite.
3. Tests de Python:
   - cálculo de los indicadores (lista vacía, un viaje y varios viajes);
   - actualización con respuestas simuladas de Node;
   - Node no disponible: responde 503 y conserva el reporte anterior;
   - consulta sin credencial de servicio: 401.
4. En Node: endpoint de integración, adaptador HTTP hacia Python (puerto nuevo) y
   endpoint `GET /reportes/zonas/{id}` para el administrador.
5. Servicio `reportes` en `compose.yaml` y documentación de arranque en el README.

## 8. Demostración

1. Levantar todo con Docker Compose y preparar una zona con dos o tres viajes
   finalizados.
2. Pedir a Python que actualice el reporte de esa zona y verificar en los logs que
   consultó a Node.
3. Consultar el reporte desde Node y comprobar los valores.
4. Detener el contenedor de Python: el reporte en Node responde 503 y el flujo de
   viajes sigue funcionando.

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
