# Historial de desarrollo

Notas de trabajo escritas durante cada etapa del proyecto: análisis de
requerimientos, planes de implementación por bloque y verificaciones parciales.
Se conservan como registro de cómo se llegó a cada decisión.

**Son fotos de un momento.** Varias describen cosas que en esa fecha todavía no
existían o que después cambiaron (por ejemplo, la tarea pesada, el tiempo real o
la tarifa final). Para el estado actual del sistema, la referencia es:

- [`README.md`](../../README.md): qué es, cómo se levanta y cómo se prueba.
- [`docs/api.md`](../api.md): contrato completo de la API y tabla de permisos.
- [`docs/modelo.md`](../modelo.md): modelo de dominio, estados e invariantes.
- [`docs/adr/`](../adr/README.md): decisiones de arquitectura.
- [`docs/mediciones.md`](../mediciones.md): mediciones de búsqueda y de carga.
- [`docs/auditoria-final.md`](../auditoria-final.md): auditoría de cierre.

| Documento | Etapa |
|---|---|
| `implementacion-bloque-1-y-3.md` | E0–E1: Docker, arranque, configuración y ciclo de vida. |
| `implementacion-bloque-5.md` | E1: viajes, concurrencia e idempotencia. |
| `implementacion-bloque-6.md` | E1: PostgreSQL real en los tests. |
| `implementacion-completa.md` | Resumen de los bloques 1 a 6 al 27/11. |
| `verificacion-bloques-1-a-8.md` | Verificación contra la consigna al 27/11. |
| `rf23-rf16-requerimientos-y-cambios.md` | E2: tarifas, zonas y multiplicador. |
| `migraciones-configuracion-administrativa.md` | E2: esquema de zonas, tarifas, reglas y cotizaciones. |
| `rf09-rf07-rf22-rf08-rf10-requerimientos-y-cambios.md` | E3: estados, ofertas y asignación. |
| `rf07-rf22-ofertas-con-vencimiento-y-sin-choferes-disponibles.md` | E3: ofertas con vencimiento. |
| `analisis-del-requerimiento-rf08-rf10.md` | E3: análisis de aceptación y cancelación concurrentes. |
| `propuesta-nuevo-requerimiento-rf10-cobertura-postgres.md` | E3: propuesta de cobertura con PostgreSQL. |
| `analisis-rf12-rf13-tarifa-final-y-cobro-simulado.md` | E4: tarifa final y cobro simulado. |
| `guia-de-prueba-y-rutas.md` | Recorrido manual con `curl` al 29/11. |
| `prueba-manual-requerimientos.md` | Verificación manual por requerimiento al 30/11. |
