# Plataforma de viajes con precio dinámico

Trabajo final de **Programación IV** · Universidad Tecnológica Nacional · Grupo 7.

Backend de una plataforma de viajes urbanos, en la variante de **precio dinámico**:

1. Pasajeros, choferes, soporte y administración se autentican con JWT y cada uno ve solo lo que le corresponde.
2. El pasajero cotiza y el servidor calcula el precio con un multiplicador según la demanda de su zona; si confirma, paga exactamente lo que vio, aunque la demanda cambie después.
3. El viaje se le ofrece al chofer más cercano (búsqueda con PostGIS); si no responde, la oferta vence y pasa al siguiente.
4. Pasajero y chofer siguen el viaje en tiempo real (SSE); al terminar se cobra una sola vez, sobre el recorrido real.
5. Un servicio aparte en Python calcula reportes por zona y se comunica con Node solo por HTTP.

- **Integrantes:** Lucas Gimenez, Guido Ayala y Enzo Vernet.
- **Tablero:** https://trello.com/b/88WLBizE/prog4-tp-puljizzz

---

## Índice

1. [Stack y arquitectura](#1-stack-y-arquitectura)
2. [Puesta en marcha](#2-puesta-en-marcha)
3. [Cómo probar todo, paso a paso](#3-cómo-probar-todo-paso-a-paso)
4. [Requerimientos y dónde se prueba cada uno](#4-requerimientos-y-dónde-se-prueba-cada-uno)
5. [Endpoints](#5-endpoints)
6. [Decisiones de arquitectura](#6-decisiones-de-arquitectura)
7. [Configuración](#7-configuración)
8. [Documentación](#8-documentación)
9. [Comandos](#9-comandos)

---

## 1. Stack y arquitectura

| Parte | Tecnología |
|---|---|
| API principal | Node.js 22 (ESM), Express 5, Zod, pino, jsonwebtoken, bcrypt |
| Base de datos | PostgreSQL 15 + PostGIS 3.4, SQL parametrizado sin ORM |
| Tiempo real | Server-Sent Events |
| Tarea pesada | `worker_threads` |
| Servicio de reportes | Python 3.12, Django 5.2, Django REST Framework 3.18, SQLite |
| Contenedores | Docker Compose: `db`, `app` y `reportes` |
| Tests | `node:test`, PostgreSQL real descartable, pytest |

**Arquitectura hexagonal.** El dominio no conoce Express, PostgreSQL ni ninguna
librería: cada dependencia externa entra por un **puerto** con dos adaptadores,
uno real y otro en memoria. El único archivo que decide cuál usar es
`src/composition-root.js`, según `ADAPTERS_MODE` (`real` o `fake`). La regla se
verifica con un test (`tests/architecture/boundaries.test.js`).

```text
src/
├── domain/                  # entidades (Viaje, Chofer, Oferta…), reglas puras y errores
├── application/
│   ├── use-cases/           # un caso de uso por operación
│   ├── services/            # lógica de aplicación compartida (idempotencia, eventos…)
│   └── ports/out/           # contratos que implementa la infraestructura
├── infrastructure/
│   ├── adapters/in/http/    # Express: rutas, esquemas, errores, límites
│   ├── adapters/out/        # PostgreSQL, PostGIS, worker threads, cliente de Python…
│   ├── realtime/            # canal SSE
│   ├── observability/       # monitor del event loop
│   ├── config/              # validación del entorno al arrancar
│   └── lifecycle/           # arranque y apagado ordenado
├── composition-root.js      # arma todo e inyecta los adaptadores
└── main.js
reportes/                    # servicio Python (Django)
db/migrations/               # migraciones SQL (se aplican al arrancar)
scripts/                     # migraciones, seed, verificador, carga y demo
tests/                       # unitarios, integración, arquitectura y PostgreSQL real
```

---

## 2. Puesta en marcha

Requisitos: **Docker** con Docker Compose. Para correr los tests y los scripts
desde la máquina, además **Node.js 22** y **pnpm** (`corepack enable`), y
**Python 3.12** para los tests del servicio de reportes.

```bash
git clone https://github.com/gimenezl/Prog4-Puljiz.git
cd Prog4-Puljiz
cp .env.example .env
docker compose up -d --build
```

Eso levanta tres contenedores:

| Servicio | Puerto | Qué es |
|---|---|---|
| `db` | 5432 | PostgreSQL + PostGIS |
| `app` | 3000 | API de Node. Aplica las migraciones al arrancar. |
| `reportes` | 8000 | Servicio Python de reportes |

Comprobar que están sanos y cargar los usuarios de prueba:

```bash
docker compose ps                     # los tres en «healthy»
curl http://localhost:3000/health     # {"estado":"ok",...}
curl http://localhost:3000/ready      # verifica la base y las tablas
docker compose exec app node scripts/seed.js
```

| Rol | Email | Contraseña |
|---|---|---|
| Administrador | `admin@prog4.test` | `Admin1234!` |
| Operador de soporte | `soporte@prog4.test` | `Soporte1234!` |
| Pasajero | `pasajero@prog4.test` | `Pasajero1234!` |
| Chofer | `chofer1@prog4.test` | `Chofer1234!` |
| Chofer | `chofer2@prog4.test` | `Chofer1234!` |

Los dos choferes nacen habilitados y con vehículo, pero antes de recibir viajes
tienen que informar su ubicación (y repetirla al menos una vez por minuto).

Para bajar todo: `docker compose down` (con `-v` también borra los datos).

---

## 3. Cómo probar todo, paso a paso

Cada paso dice qué comando correr, qué prueba y qué resultado esperar. Los
números son los de la entrega (1/12/2026).

### 3.1 Instalar y revisar el código

```bash
pnpm install --frozen-lockfile
pnpm lint            # ESLint: sin errores
pnpm format:check    # Prettier: sin diferencias
```

### 3.2 Tests en memoria — `pnpm test` (359 tests)

```bash
pnpm test
```

Corren sin base de datos, con los adaptadores en memoria. Incluyen:

- **unitarios** (`tests/unit/`): entidades y reglas del dominio (máquina de
  estados del viaje, multiplicador, precio, tarifa final, ofertas, recorrido),
  casos de uso, idempotencia, canal SSE, worker threads, configuración;
- **integración HTTP** (`tests/integration/`): la API completa levantada en un
  puerto efímero: autenticación, permisos por rol y por recurso con los cuatro
  roles, límites de solicitudes, cotizaciones, ofertas, tiempo real con un
  cliente SSE real, apagado con `SIGTERM`, prototype pollution, errores;
- **arquitectura** (`tests/architecture/`): que el dominio y la aplicación no
  importen frameworks ni adaptadores.

Los tests que necesitan PostgreSQL se omiten acá y se corren en el paso 3.3.
`pnpm test:unit` y `pnpm test:integration` corren cada grupo por separado.

### 3.3 Tests contra PostgreSQL real — `pnpm test:integration:db` (70 tests)

```bash
pnpm test:integration:db
```

Levanta una base descartable en Docker (`compose.test.yaml`, puerto 5433, en
memoria), aplica las migraciones, corre `tests/integration/postgres/` y la
borra. Es donde se prueban las **carreras** con transacciones y bloqueos reales:

- 50 aceptaciones simultáneas del mismo viaje: gana exactamente una;
- aceptar contra cancelar, en los dos órdenes posibles;
- 8 finalizaciones simultáneas con la misma clave: un solo cobro;
- recálculo de la regla contra confirmación de la cotización (el precio visto no cambia);
- búsqueda de choferes cercanos con el índice GiST (y su `EXPLAIN`);
- migraciones idempotentes, restricciones SQL, recorrido y su retención.

Para dejar la base levantada y correr otras cosas contra ella:
`pnpm test:db:up` y, al terminar, `pnpm test:db:down`.

### 3.4 Tests del servicio Python — pytest (96 tests)

```powershell
cd reportes
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m pytest -q
```

En Linux o macOS: `.venv/bin/python` en lugar de `.venv\Scripts\python`.
Cubren los indicadores, la actualización con Node simulado, Node caído (503 y
se conserva el reporte anterior), el 401 sin credencial, el ranking, la demanda
por hora, el simulador y la auditoría de precios.

### 3.5 Verificador de requerimientos por HTTP

```bash
pnpm verificar                 # en memoria: 15 OK, 3 omitidos
pnpm test:db:up
pnpm verificar:postgres        # contra PostgreSQL: 16 OK, 2 omitidos
pnpm test:db:down
```

Levanta la aplicación real y recorre por HTTP, como lo haría un cliente, los
casos de `docs/verificacion-local-automatica.md`.

### 3.6 Demo con datos de Buenos Aires (33 verificaciones)

La demo corre contra el sistema levantado con Docker y muestra, con personas,
autos y lugares reales de la ciudad, los escenarios que pide el trabajo:

```bash
docker compose -f compose.yaml -f compose.demo.yaml up -d --build
docker compose -f compose.yaml -f compose.demo.yaml exec app node scripts/demo/preparar.js --confirmar
docker compose -f compose.yaml -f compose.demo.yaml exec -e REPORTES_URL=http://reportes:8000 app node scripts/demo/ejecutar.js
```

- `compose.demo.yaml` sube los límites por IP (todos los clientes de la demo
  salen de la misma máquina) y hace que las ofertas venzan a los 10 s.
- `preparar.js` **borra la base** y carga 500 choferes, 30 pasajeros, las zonas
  Microcentro, Palermo y Belgrano, una tarifa, una regla y 2600 viajes
  finalizados de la última semana.
- Con Node instalado se puede correr desde la máquina: `pnpm demo`.

| Escena | Qué muestra |
|---|---|
| 0 | Inician sesión 500 choferes, 30 pasajeros, soporte y administración. |
| 1 | **Oferta que vence:** en Belgrano, el chofer más cercano no responde, la oferta vence y pasa al siguiente; cuando este la rechaza, el viaje queda `SIN_CHOFERES_DISPONIBLES`. |
| 2 | **Precio dinámico visible:** con 12 pedidos y 3 choferes, Palermo cotiza con multiplicador x2.00; Microcentro, con 40 choferes, x1.00. |
| 3 | **Carrera de recálculo:** una pasajera cotiza, administración publica una regla más cara y las cotizaciones nuevas salen más caras, pero ella confirma al precio que vio. |
| 4 | **Viaje completo** del Obelisco a Plaza de Mayo: oferta, aceptación, seguimiento, recorrido real, tarifa final y cobro; un reintento no cobra dos veces. **Ubicación ajena rechazada:** otro pasajero y soporte reciben 403. |
| 5 | **50 aceptaciones simultáneas** del mismo viaje: 1 ganador y 49 `409 VIAJE_NO_DISPONIBLE`. |
| 6 | **Cancelación concurrente:** cinco veces, la pasajera cancela justo cuando el chofer acepta; siempre queda cancelado y con el chofer libre. |
| 7 | **Tarea pesada:** simulación de una regla sobre el historial en un worker thread, sin frenar al servidor. |
| 8 | **Reporte de Python:** Python le pide los viajes a Node y calcula el reporte de Palermo; administración lo consulta por la API de Node. |
| 9 | **500 choferes** envían su ubicación cada 2 segundos durante 10 s: sin rechazos y con `/health` respondiendo en milisegundos. |

Salida real de la escena 5:

```text
== 5. 50 choferes aceptan el mismo viaje al mismo tiempo =====================
   Respuestas: 1 x 200, 49 x 409 VIAJE_NO_DISPONIBLE
   OK     exactamente un chofer se queda con el viaje
   OK     el viaje quedó asignado a Camila Rodríguez
   OK     y solo ese chofer figura ocupado; los otros 49 siguen libres
```

Al final imprime `Resultado: 33 verificaciones OK, 0 con falla.` y sale con
código 1 si alguna falla.

### 3.7 Recorrido manual con `curl`

Con el sistema levantado (paso 2) y el seed cargado. Los comandos están en
sintaxis de bash (Git Bash, WSL, Linux o macOS).

```bash
API=http://localhost:3000
login() { curl -s $API/auth/login -H 'Content-Type: application/json' \
  -d "{\"email\":\"$1\",\"contrasena\":\"$2\"}" | sed 's/.*"token":"\([^"]*\)".*/\1/'; }
ADMIN=$(login admin@prog4.test Admin1234!)
PASAJERO=$(login pasajero@prog4.test Pasajero1234!)
CHOFER=$(login chofer1@prog4.test Chofer1234!)

# 1. El chofer informa dónde está (cerca del Obelisco).
curl -s -X PUT $API/choferes/yo/ubicacion -H "Authorization: Bearer $CHOFER" \
  -H 'Content-Type: application/json' -d '{"lat":-34.6037,"lng":-58.3816}'

# 2. El pasajero cotiza: el precio y el multiplicador los calcula el servidor.
curl -s -X POST $API/cotizaciones -H "Authorization: Bearer $PASAJERO" \
  -H 'Content-Type: application/json' \
  -d '{"origen":{"lat":-34.6037,"lng":-58.3816},"destino":{"lat":-34.6083,"lng":-58.3712}}'

# 3. Confirma esa cotización (reemplazar <cotizacionId>). La clave evita viajes duplicados.
curl -s -X POST $API/cotizaciones/<cotizacionId>/confirmar -H "Authorization: Bearer $PASAJERO" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: mi-primer-viaje' -d '{}'

# 4. El chofer ve la oferta y la acepta (reemplazar <ofertaId>).
curl -s $API/ofertas -H "Authorization: Bearer $CHOFER"
curl -s -X POST $API/ofertas/<ofertaId>/aceptar -H "Authorization: Bearer $CHOFER"

# 5. En camino, inicio y fin (reemplazar <viajeId>).
curl -s -X POST $API/viajes/<viajeId>/en-camino -H "Authorization: Bearer $CHOFER"
curl -s -X POST $API/viajes/<viajeId>/iniciar -H "Authorization: Bearer $CHOFER"
curl -s -X POST $API/viajes/<viajeId>/finalizar -H "Authorization: Bearer $CHOFER" \
  -H 'Idempotency-Key: fin-1'

# 6. Cobro, recorrido e historial.
curl -s $API/viajes/<viajeId>/cobro -H "Authorization: Bearer $PASAJERO"
curl -s $API/viajes/<viajeId>/recorrido -H "Authorization: Bearer $PASAJERO"
curl -s "$API/viajes?limite=5" -H "Authorization: Bearer $PASAJERO"
```

Para ver el **tiempo real**, en otra terminal, antes del paso 3:

```bash
curl -N $API/eventos -H "Authorization: Bearer $PASAJERO"
```

Ahí van apareciendo `estado.actual`, `viaje.estado_cambiado`,
`viaje.ubicacion_chofer` y `cobro.registrado`. El contrato completo de cada
endpoint, con ejemplos de respuesta, está en `docs/api.md`.

### 3.8 Mediciones

```bash
pnpm test:db:up
$env:TEST_DATABASE_URL = "postgresql://admin:password@127.0.0.1:5433/proy_db_test"   # PowerShell
pnpm medir:busqueda                          # PostGIS contra JavaScript (RF-06)
pnpm carga:preparar                          # 500 choferes y 200 000 viajes
pnpm carga:medir -- --repeticiones 3         # 3 variantes x 3 corridas de 40 s
pnpm test:db:down
```

En bash: `export TEST_DATABASE_URL=...`. Los resultados, el entorno y la
conclusión contra la hipótesis están en `docs/mediciones.md`.

### 3.9 Robustez: apagado y configuración

```bash
docker compose stop app      # SIGTERM: termina los pedidos en curso, corta los streams SSE y cierra la base
docker compose logs app      # «Cierre ordenado iniciado» y «Cierre ordenado completado»
```

Una configuración inválida corta el arranque con código 1 y dice qué variable
está mal, por ejemplo: `Configuración de entorno inválida: JWT_SECRET: JWT_SECRET
debe tener al menos 32 caracteres.`

### 3.10 Auditoría de dependencias

```bash
pnpm audit:all                                               # Node: sin vulnerabilidades
cd reportes && .venv\Scripts\python -m pip install pip-audit
.venv\Scripts\python -m pip_audit -r requirements.txt        # Python: sin vulnerabilidades
```

Detalle en `docs/auditoria-dependencias.md`.

---

## 4. Requerimientos y dónde se prueba cada uno

| RF | Qué | Tests principales |
|---|---|---|
| RF-01 | Registro, login y permisos por rol | `integration/auth`, `integration/authorization`, `unit/application/auth/*` |
| RF-02, RF-03 | Vehículo, habilitación, disponibilidad y ubicación vigente | `integration/vehiculos`, `integration/ubicaciones`, `unit/domain/chofer` |
| RF-04, RF-05, RF-17 | Cotizar con precio visible y solicitar el viaje | `integration/cotizaciones`, `unit/application/cotizaciones/*` |
| RF-06 | Búsqueda de choferes cercanos con PostGIS | `postgres/busqueda-cercanos`, `integration/viajes-cercanos` |
| RF-07, RF-22 | Ofertas con vencimiento y viaje sin choferes | `integration/ofertas`, `postgres/ofertas`, `unit/domain/oferta` |
| RF-08 | Aceptación exclusiva (50 simultáneas) | `postgres/postgres` |
| RF-09 | Estados del viaje y transiciones válidas | `unit/domain/viaje`, `integration/viajes` |
| RF-10 | Aceptar contra cancelar | `postgres/postgres`, `unit/application/viajes/cancelar-viaje` |
| RF-11 | Tiempo real (SSE) | `integration/tiempo-real`, `unit/realtime/canal-sse` |
| RF-12, RF-13 | Tarifa final y cobro simulado idempotente | `unit/domain/tarifa-final`, `integration/cobros`, `postgres/postgres` |
| RF-14, RF-15 | Historial propio y operador de soporte | `integration/historial`, `postgres/historial` |
| RF-16, RF-23 | Zonas, tarifas y reglas versionadas; multiplicador | `postgres/configuracion-administrativa`, `unit/domain/multiplicador` |
| RF-18, RF-19 | Precio confirmado y carrera de recálculo | `postgres/cotizaciones`, `unit/application/cotizaciones/confirmar-cotizacion` |
| RF-20, RF-21 | Recorrido y acceso a la ubicación solo para participantes | `integration/ubicacion-y-recorrido`, `postgres/recorridos` |
| Tarea pesada | Simulación de reglas en worker thread | `unit/simulacion/ejecutores`, `integration/simulaciones` |
| Python | Reportes, análisis e integración | `reportes/tests/*`, `integration/integracion-reportes` |

Todos los tests están en `tests/`; los de Python, en `reportes/tests/`.

---

## 5. Endpoints

Resumen. El contrato completo (cuerpos, respuestas, errores y ejemplos reales)
está en **`docs/api.md`**, y la tabla de permisos por rol en su §6.

| Grupo | Endpoints |
|---|---|
| Salud | `GET /health`, `GET /ready` |
| Autenticación | `POST /auth/registro`, `POST /auth/login`, `GET /auth/yo`, `GET` y `PATCH /usuarios/{id}` |
| Choferes | `GET` y `PATCH /choferes/yo`, `GET` y `PUT /choferes/yo/vehiculo`, `PUT /choferes/yo/ubicacion`, `PATCH /choferes/{id}/habilitacion` |
| Cotizaciones | `POST /cotizaciones`, `GET /cotizaciones`, `GET /cotizaciones/{id}`, `POST /cotizaciones/{id}/confirmar` |
| Ofertas | `GET /ofertas`, `POST /ofertas/{id}/aceptar`, `POST /ofertas/{id}/rechazar` |
| Viajes | `POST /viajes`, `GET /viajes` (historial), `GET /viajes/activos`, `GET /viajes/disponibles`, `GET /viajes/{id}`, `POST /viajes/{id}/aceptar`, `/en-camino`, `/iniciar`, `/finalizar`, `/cancelar`, `GET /viajes/{id}/cobro`, `/ubicacion`, `/recorrido` |
| Tiempo real | `GET /eventos` (SSE) |
| Administración | `/admin/configuracion/zonas`, `/tarifas`, `/reglas` (crear, editar, publicar), `POST /admin/simulaciones/regla-multiplicador`, `GET /admin/metricas`, `POST /admin/metricas/reiniciar` |
| Reportes | `GET /reportes/zonas/{id}` (admin, vía Python), `GET /integracion/zonas/{id}/viajes-finalizados` (solo Python) |

Todas las respuestas de error tienen la misma forma, con un código estable y el
`requestId` que también aparece en los logs:

```json
{ "error": { "codigo": "OFERTA_VENCIDA", "mensaje": "La oferta ya venció." }, "requestId": "8f14e45f-…" }
```

---

## 6. Decisiones de arquitectura

| ADR | Decisión |
|---|---|
| [0001](docs/adr/0001-usar-modulos-esm.md) | Módulos ESM en todo el backend |
| [0002](docs/adr/0002-postgresql-con-sql-parametrizado-sin-orm.md) | PostgreSQL con SQL parametrizado y sin ORM |
| [0003](docs/adr/0003-jwt-y-bcrypt-para-autenticacion.md) | JWT y bcrypt; permisos por rol y por recurso |
| [0004](docs/adr/0004-bloqueo-de-filas-para-asignacion-y-cancelacion.md) | Bloqueo de filas en orden fijo para asignar y cancelar |
| [0005](docs/adr/0005-cotizacion-inmutable-para-precio-dinamico.md) | Cotización inmutable para el precio dinámico |
| [0006](docs/adr/0006-postgis-para-busqueda-geografica.md) | PostGIS con índice espacial para buscar choferes |
| [0007](docs/adr/0007-servicio-python-integrado-por-http.md) | Reportes en un servicio Python integrado por HTTP |
| [0008](docs/adr/0008-simulacion-de-reglas-en-worker-threads.md) | Simulación de reglas en un worker thread |
| [0009](docs/adr/0009-tiempo-real-con-sse-y-recorrido-filtrado.md) | Tiempo real con SSE y recorrido filtrado con retención |
| [0010](docs/adr/0010-tarifa-final-recorrido-real.md) | Tarifa final sobre el recorrido real, acotada por el precio visto |

---

## 7. Configuración

Todas las variables están en `.env.example`, con su explicación, y se validan al
arrancar (`src/infrastructure/config/env.js`): si alguna es inválida, el proceso
no arranca. Las más importantes:

| Variable | Para qué |
|---|---|
| `ADAPTERS_MODE` | `real` (PostgreSQL) o `fake` (todo en memoria, sin base) |
| `DATABASE_URL`, `JWT_SECRET` | Obligatorias con `ADAPTERS_MODE=real`; el secreto, de 32 caracteres o más |
| `OFERTA_VIGENCIA_MS`, `OFERTA_BUSQUEDA_TOTAL_MS` | Cuánto dura cada oferta y la búsqueda completa |
| `UBICACION_VIGENCIA_MS`, `BUSQUEDA_RADIO_M` | Antigüedad máxima de la ubicación y radio de búsqueda |
| `DEMANDA_VENTANA_MS`, `COTIZACION_VIGENCIA_MS` | Ventana de demanda y vigencia de una cotización |
| `RECORRIDO_DISTANCIA_MINIMA_M`, `RECORRIDO_RETENCION_DIAS` | Filtro y retención del recorrido |
| `REPORTES_URL`, `REPORTES_SERVICE_TOKEN` | Conexión con el servicio Python |
| `RATE_LIMIT_MAX`, `VIAJES_RATE_LIMIT_MAX`, `UBICACION_RATE_LIMIT_MAX` | Límites de solicitudes (`docs/api.md` §7) |

---

## 8. Documentación

| Documento | Contenido |
|---|---|
| [`docs/api.md`](docs/api.md) | Contrato de la API, errores, idempotencia, permisos y límites |
| [`docs/modelo.md`](docs/modelo.md) | Modelo de dominio, estados, invariantes, carreras y decisiones |
| [`docs/adr/`](docs/adr/README.md) | Las diez decisiones de arquitectura |
| [`docs/mediciones.md`](docs/mediciones.md) | Búsqueda geográfica y carga con 500 choferes, con hipótesis y conclusión |
| [`docs/python.md`](docs/python.md) | Servicio de reportes: contrato, pruebas y demostración |
| [`docs/politica-de-idempotencia.md`](docs/politica-de-idempotencia.md) | Claves, reintentos, conflictos y cobros |
| [`docs/verificacion-local-automatica.md`](docs/verificacion-local-automatica.md) | El verificador por HTTP |
| [`docs/auditoria-dependencias.md`](docs/auditoria-dependencias.md) | Auditoría de dependencias de Node y Python |
| [`docs/auditoria-final.md`](docs/auditoria-final.md) | Auditoría de cierre de la entrega |
| [`docs/historial/`](docs/historial/README.md) | Notas de trabajo de cada etapa |
| [`reportes/README.md`](reportes/README.md) | Cómo correr el servicio Python por separado |

---

## 9. Comandos

```bash
pnpm dev                   # servidor con recarga automática
pnpm start                 # servidor
pnpm lint                  # ESLint
pnpm format:check          # Prettier
pnpm test                  # tests en memoria (unitarios, integración y arquitectura)
pnpm test:unit             # solo unitarios
pnpm test:integration      # solo integración y arquitectura
pnpm test:integration:db   # tests contra PostgreSQL real descartable
pnpm test:db:up            # deja la base de tests levantada (puerto 5433)
pnpm test:db:down          # la baja y la borra
pnpm verificar             # verificador por HTTP en memoria
pnpm verificar:postgres    # verificador por HTTP contra PostgreSQL
pnpm demo:preparar         # carga los datos de la demo (borra la base)
pnpm demo                  # corre la demo
pnpm medir:busqueda        # medición de la búsqueda geográfica
pnpm carga:preparar        # datos para la medición de carga
pnpm carga:medir           # medición de carga
pnpm audit:prod            # auditoría de dependencias de producción
pnpm audit:all             # auditoría completa
pnpm db:prepare            # levanta PostgreSQL y aplica migraciones
pnpm db:migrate            # aplica las migraciones
pnpm db:seed               # usuarios de prueba
pnpm docker:up             # construye y levanta todo
pnpm docker:down           # baja los contenedores
pnpm docker:logs           # logs de la API
```
