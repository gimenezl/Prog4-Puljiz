# Servicio Python: reportes y alertas

Servicio aparte, hecho con **Django 5.2 y Django REST Framework**, que calcula un
reporte del precio dinámico por zona: viajes finalizados, suma de tarifas,
duración promedio, multiplicador promedio y porcentaje de viajes con
multiplicador mayor que 1. Además ofrece análisis de los viajes (ranking,
demanda por hora, simulador de reglas, auditoría de precios) y **alertas de
precio** con estado de revisión. Se comunica con el backend de Node **solo por
HTTP** y tiene su propia base SQLite. El contrato completo está en
[`docs/python.md`](../docs/python.md) y la decisión en
[ADR-0007](../docs/adr/0007-servicio-python-integrado-por-http.md).

## Cómo funciona

1. Un cliente con la credencial de servicio llama a `POST /reportes/zonas/{zonaId}/actualizar`.
2. Python le pide a Node los viajes finalizados de la zona
   (`GET /integracion/zonas/{zonaId}/viajes-finalizados`).
3. Calcula los indicadores (`app/indicadores.py`, función pura) y guarda el
   último reporte de la zona en SQLite.
4. Node lo consulta con `GET /reportes/zonas/{zonaId}` de su propia API (solo
   administrador), que lee el reporte guardado en Python **sin volver a llamar a Node**.

Si Node no responde, `actualizar` devuelve **503** y conserva el reporte anterior.
Si Python no responde, el `GET /reportes/zonas/{id}` de Node devuelve **503** y
el resto de la API sigue funcionando.

## Endpoints

| Método y ruta | Credencial | Qué hace |
|---|---|---|
| `GET /health` | No | Indica que el servicio está vivo. |
| `POST /reportes/zonas/{zonaId}/actualizar?desde&hasta` | Sí | Calcula y guarda el reporte. `200`, `400` (rango inválido), `404` (zona inexistente), `503` (Node no responde). |
| `GET /reportes/zonas/{zonaId}` | Sí | Devuelve el último reporte guardado. `404` si nunca se calculó. |
| `GET /reportes/zonas?orden=recaudacion\|multiplicador` | Sí | Ranking de las zonas con reporte guardado. `400` si el orden es desconocido. |
| `GET /reportes/zonas/{zonaId}/demanda-por-hora?desde&hasta` | Sí | Viajes, recaudación y multiplicador promedio por hora del día (24 franjas). |
| `POST /simulaciones/regla-multiplicador` | Sí | Cuánto se habría recaudado con un piso y un tope del multiplicador. No guarda nada. |
| `GET /auditoria/precios?zonaId&desde&hasta` | Sí | Viajes con datos de precio sospechosos. Solo informa. |
| `POST /alertas/escanear` | Sí | Audita una zona y guarda una alerta `ABIERTA` por cada anomalía nueva, sin duplicar. |
| `GET /alertas?estado&zonaId` | Sí | Lista las alertas, las más nuevas primero. |
| `POST /alertas/{id}/revisar` | Sí | Pasa una alerta a `REVISADA` con una nota, una sola vez (`404` si no existe, `409` si ya estaba revisada). |

El detalle de los análisis y de las alertas está en [`docs/python.md`](../docs/python.md), §9.

La credencial se manda como `Authorization: Bearer <REPORTES_SERVICE_TOKEN>`. Sin
ella, o con una incorrecta, responde `401`. Si el servicio no tiene token
configurado, rechaza todo (falla cerrado). `desde` y `hasta` van en ISO-8601
**con zona horaria** (por ejemplo `2026-11-01T00:00:00Z`).

## Variables de entorno

| Variable | Para qué sirve | Por defecto |
|---|---|---|
| `REPORTES_SERVICE_TOKEN` | Credencial compartida con Node (mínimo 32 caracteres en Node). | vacío: rechaza todo |
| `REPORTES_NODE_URL` | URL de la API de Node. | `http://localhost:3000` |
| `REPORTES_NODE_TIMEOUT_S` | Segundos máximos de espera a Node. | `3` |
| `REPORTES_ZONA_HORARIA` | Zona horaria para agrupar por hora del día. | `America/Argentina/Buenos_Aires` |
| `REPORTES_MULTIPLICADOR_MIN` | Piso del multiplicador que usa la auditoría y las alertas. | `1.00` |
| `REPORTES_MULTIPLICADOR_MAX` | Tope del multiplicador que usa la auditoría y las alertas. | `2.00` |
| `REPORTES_DB_PATH` | Ruta del archivo SQLite. | `db.sqlite3` junto a `manage.py` |
| `REPORTES_SECRET_KEY` | Clave interna de Django. | valor de desarrollo |
| `REPORTES_DEBUG` | `true` activa el modo debug de Django. | `true` |
| `REPORTES_ALLOWED_HOSTS` | Hosts permitidos, separados por coma. | vacío |

En Docker Compose las define `compose.yaml`; los valores de desarrollo están en
`.env.example`.

## Con Docker Compose (recomendado)

Desde la raíz del repositorio:

```bash
cp .env.example .env
docker compose up -d --build
docker compose exec app pnpm db:seed
```

Node queda en `http://localhost:3000` y Python en `http://localhost:8000`.

## Sin Docker

Desde esta carpeta, con Python 3.12 o posterior:

```bash
python -m venv .venv
# Windows: .venv\Scripts\Activate.ps1   |   Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
python manage.py migrate
REPORTES_SERVICE_TOKEN=un-token python manage.py runserver
```

## Tests

```bash
python -m pytest -q
```

Los tests no necesitan Node: el cliente HTTP se prueba con una red falsa y los
endpoints con un Node simulado. Cubren el cálculo de indicadores, la credencial
de servicio, el modelo, el cliente hacia Node y los endpoints (reportes, análisis y
alertas), incluido el caso de Node caído. Son 128 tests.

## Recorrido completo (demo)

Con todo levantado con Docker Compose y el seed cargado:

1. Iniciar sesión como administrador en Node: `POST http://localhost:3000/auth/login`
   con `{"email":"admin@prog4.test","contrasena":"Admin1234!"}` y guardar el `token`.
2. Obtener el id de una zona: `GET http://localhost:3000/admin/configuracion/zonas`
   con `Authorization: Bearer <token del administrador>`.
3. Calcular el reporte: `POST http://localhost:8000/reportes/zonas/{zonaId}/actualizar?desde=2026-11-01T00:00:00Z&hasta=2026-12-31T00:00:00Z`
   con `Authorization: Bearer <REPORTES_SERVICE_TOKEN>`.
4. Consultarlo a través de Node: `GET http://localhost:3000/reportes/zonas/{zonaId}`
   con el token del administrador.
5. Probar la caída: `docker compose stop reportes` y repetir el paso 4. Node
   responde `503` con un mensaje claro y el resto de la API sigue andando.
   Con `docker compose start reportes` vuelve a responder el último reporte guardado.

Si la zona no tiene viajes finalizados en el período, el reporte sale con cero
viajes y los promedios vacíos.

## Estructura

```text
reportes/
├── manage.py
├── servicio/               # proyecto Django: settings.py, urls.py
├── reportes_api/           # app: vistas, modelo Reporte, credencial, cliente de Node
│   ├── autenticacion.py    # credencial de servicio
│   ├── cliente_node.py     # llamadas HTTP a Node
│   ├── servicio_reportes.py# pide los viajes, calcula y guarda
│   ├── models.py           # Reporte (una fila por zona)
│   └── views.py            # /health, reportes y análisis
├── alertas/                # app aparte: alertas de precio con estados
│   ├── models.py           # Alerta (ABIERTA / REVISADA)
│   ├── logica.py           # escanear una zona y revisar una alerta
│   └── views.py            # los tres endpoints de /alertas
├── app/                    # cálculos puros, sin Django (indicadores, análisis, simulador, auditoría)
├── tests/
├── Dockerfile
└── requirements.txt
```
