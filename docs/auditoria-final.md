# Auditoría de cierre de la entrega

Fecha: 1/12/2026 · Rama auditada: `docs/entrega-final` (sobre `main`).

Este documento repasa, punto por punto, la lista de control de la entrega final.
Cada punto indica cómo se verificó y el resultado. Los comandos se pueden repetir
siguiendo el README (§3).

## 1. Funciona desde un clon limpio

| Verificación | Cómo | Resultado |
|---|---|---|
| Instalación reproducible | Clon nuevo, `pnpm install --frozen-lockfile` | OK, sin cambios en el lockfile |
| Lint y formato | `pnpm lint`, `pnpm format:check` | Sin errores ni diferencias |
| Tests en memoria | `pnpm test` | 359 OK (271 unitarios, 88 de integración y arquitectura) |
| Tests contra PostgreSQL | `pnpm test:integration:db` | 70 OK |
| Tests de Python | `pytest` en `reportes/` | 96 OK |
| Verificador por HTTP | `pnpm verificar` / `pnpm verificar:postgres` | 15 OK / 16 OK, ninguno con falla |
| Sistema completo con Docker | `docker compose up -d --build` | `db`, `app` y `reportes` en estado `healthy` |
| Demo con datos de Buenos Aires | `scripts/demo/preparar.js` y `ejecutar.js` | 33 verificaciones OK, en dos corridas seguidas |

## 2. Requerimientos críticos

Las carreras se prueban con PostgreSQL real, transacciones y bloqueos de fila, no
con dobles en memoria.

| Requerimiento | Dónde se prueba | Qué se comprueba |
|---|---|---|
| Aceptación exclusiva (RF-08) | `tests/integration/postgres/postgres.test.js`, demo escena 5 | 50 aceptaciones simultáneas: 1 gana, 49 reciben `409`; solo un chofer queda ocupado |
| Aceptar contra cancelar (RF-10) | `postgres.test.js`, demo escena 6 | En cualquier orden el resultado es coherente: cancelado con chofer libre, o asignado sin cancelación |
| Cobro único (RF-13) | `postgres.test.js`, `tests/integration/cobros.test.js` | 8 finalizaciones simultáneas con la misma clave generan un solo cobro |
| Precio confirmado (RF-18, RF-19) | `tests/integration/postgres/cotizaciones.test.js`, demo escena 3 | Publicar una regla nueva no cambia el precio de una cotización ya vista |
| Oferta que vence (RF-07, RF-22) | `tests/integration/postgres/ofertas.test.js`, demo escena 1 | La oferta vence, pasa al siguiente chofer y, sin más candidatos, el viaje queda `SIN_CHOFERES_DISPONIBLES` |
| Ubicación solo para participantes (RF-21) | `tests/integration/ubicacion-y-recorrido.test.js`, demo escena 4 | Otro pasajero y soporte reciben `403` |
| Idempotencia | `tests/unit/application/idempotencia.test.js`, `tests/integration/rate-limit.test.js` | Reintento con la misma clave devuelve la misma respuesta; otra carga con la misma clave da `409`; una clave de más de 255 caracteres da `400` |

## 3. Robustez

| Verificación | Cómo | Resultado |
|---|---|---|
| Configuración inválida | Arrancar con `JWT_SECRET` corto | El proceso termina con código 1 y un mensaje que nombra la variable |
| Apagado ordenado | `docker compose stop app` (envía `SIGTERM`) | «Cierre ordenado iniciado» y «Cierre ordenado completado» en los logs, código de salida 0; los streams SSE se cierran y la base se libera |
| Primer arranque | `docker compose up -d --build --wait` con el volumen vacío | La app arranca sin reinicios (ver hallazgo en §7) |
| Tarea pesada sin bloquear | Demo escena 7 y `docs/mediciones.md` | La simulación corre en un worker thread y `/health` sigue respondiendo |
| Carga de ubicaciones | Demo escena 9 y `docs/mediciones.md` | 500 choferes cada 2 s sin rechazos |

## 4. Seguridad

| Verificación | Cómo | Resultado |
|---|---|---|
| Secretos en el historial | Búsqueda en todo el historial de git (`git log -p --all`) de claves, tokens y contraseñas | Solo aparecen `.env.example` y valores de desarrollo o de los usuarios de prueba; ningún secreto real |
| `.env` fuera del repositorio | `.gitignore` y `git ls-files` | `.env` nunca se versionó |
| Dependencias de Node | `pnpm audit` | Sin vulnerabilidades (ver `docs/auditoria-dependencias.md`) |
| Dependencias de Python | `pip-audit -r requirements.txt` | Sin vulnerabilidades, después de actualizar Django REST Framework a 3.18 |
| Errores sin detalles internos | `tests/integration/error-handling.test.js` | El cliente recibe código y mensaje; la traza queda solo en el log |
| Prototype pollution | `tests/integration/prototype-pollution.test.js` | `__proto__` y `constructor` se rechazan con `400` |

## 5. Documentación

| Documento | Estado |
|---|---|
| `README.md` | Puesta en marcha, prueba paso a paso, requerimientos con sus tests, endpoints y comandos |
| `docs/api.md` | Contrato completo, sin endpoints propuestos; todas las diferencias de §8 resueltas o aceptadas con su motivo |
| `docs/modelo.md` | Modelo, estados, invariantes y decisiones tomadas (§11) |
| `docs/adr/` | 10 ADR |
| `docs/mediciones.md` | Dos mediciones con hipótesis, entorno, resultados y conclusión |
| `docs/python.md` | Servicio de reportes, contrato, pruebas y demostración |
| `docs/auditoria-dependencias.md` | Hallazgos y correcciones del 1/12/2026 |
| `docs/historial/` | Notas de trabajo de cada etapa, que ya no describen el estado actual |

## 6. Autoría

| Verificación | Resultado |
|---|---|
| Autores de los commits | Solo los tres integrantes del grupo |
| Ramas y PR | Todo el trabajo entró a `main` por pull request con revisión |

## 7. Hallazgos de esta auditoría

| Hallazgo | Estado |
|---|---|
| Una `Idempotency-Key` de más de 255 caracteres llegaba a la base y respondía `500` | **Corregido:** se valida antes y responde `400 DATOS_INVALIDOS` |
| En el primer arranque, con el volumen vacío, la app se caía tres veces con `ECONNREFUSED` antes de conectarse. El healthcheck de la base usaba el socket Unix, donde también responde el servidor temporal que la imagen levanta para inicializar PostGIS, así que la base figuraba lista antes de aceptar conexiones por TCP | **Corregido:** `pg_isready -h 127.0.0.1` en `compose.yaml` y `compose.test.yaml`; ahora arranca sin reinicios |
| Los mensajes de validación de Zod salían en inglés | **Corregido:** la API responde en español en todos los casos |
| Django REST Framework 3.16 tenía una vulnerabilidad de denegación de servicio por la cabecera `Accept`, explotable sin autenticarse | **Corregido:** actualizado a 3.18 |
| `cross-spawn` y `minimatch` vulnerables, solo en dependencias de desarrollo | **Corregido:** versiones forzadas en `pnpm-workspace.yaml` |
| Varios inicios de sesión correctos y simultáneos desde la misma IP pueden recibir `429` | **Aceptado (D19 en `docs/api.md`):** el límite cuenta cada pedido al llegar y lo descuenta recién cuando la respuesta sale bien; con muchos pedidos en paralelo el contador se adelanta. Para usuarios reales no ocurre; en la demo los inicios de sesión se hacen de a cuatro |

## 8. Pendiente fuera del código

- Crear la etiqueta `entrega-final` sobre `main` una vez integrada esta rama.
