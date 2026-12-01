# Auditoría de dependencias

- **Fecha:** 1 de diciembre de 2026 (la anterior, del 12 de noviembre, solo cubría Node).
- **Alcance:** dependencias de Node (producción y desarrollo) y del servicio Python.
- **Resultado:** sin vulnerabilidades conocidas en ninguno de los dos, después de
  las correcciones de la sección 3.

## 1. Comandos

El proyecto usa pnpm, así que `npm audit` no aplica (no hay `package-lock.json`).

```powershell
pnpm audit --prod          # dependencias que van a producción
pnpm audit                 # incluye las de desarrollo (ESLint, Prettier…)

cd reportes
python -m pip install pip-audit
python -m pip_audit -r requirements.txt
```

## 2. Hallazgos

| Dónde | Paquete | Severidad | Aviso | Alcance real |
|---|---|---|---|---|
| Python | `djangorestframework` 3.16.1 | Alta | CVE-2026-114138 | **Explotable sin credencial.** DRF negocia el contenido (lee `Accept`) antes de autenticar, y un `Accept` armado a propósito tarda un tiempo cuadrático en procesarse: denegación de servicio del servicio de reportes. |
| Python | `djangorestframework` 3.16.1 | Alta | CVE-2026-114136, PYSEC-2026-3827 | Un cuerpo comprimido puede saltar `DATA_UPLOAD_MAX_MEMORY_SIZE`. Acá el cuerpo se lee después de autenticar, así que haría falta la credencial de servicio. |
| Python | `djangorestframework` 3.16.1 | Media | PYSEC-2026-3828, CVE-2026-114137 | `AdminRenderer` y `TokenProxy`. El servicio no usa ninguno de los dos. |
| Node (desarrollo) | `cross-spawn` 7.0.6 | Crítica | GHSA-ghv9-86vm-4v8m | Inyección de comandos en Windows al ejecutar archivos `.bat`. Entra solo por ESLint; no llega a la imagen de producción ni a la API. |
| Node (desarrollo) | `minimatch` 10.2.6 | Moderada | GHSA-g3hv-75wg-m249 | Denegación de servicio con patrones glob armados. Entra solo por ESLint, con patrones de la configuración versionada. |

`pnpm audit --prod` ya estaba limpio: **ninguna dependencia de producción de Node
tenía avisos**.

## 3. Correcciones

- **Python:** `djangorestframework` pasa de `3.16.*` a `3.18.*` en
  `reportes/requirements.txt` (queda 3.18.3, compatible con Django 5.2). Los 96
  tests de Python pasan sin cambios.
- **Node:** `pnpm-workspace.yaml` fuerza `cross-spawn >=7.1.0` y
  `minimatch >=11.0.1` (`overrides`). Desde pnpm 10 esa configuración va en ese
  archivo y no en `package.json`. ESLint funciona igual. El `Dockerfile` copia
  también `pnpm-workspace.yaml`, porque el lockfile registra los overrides y la
  instalación con `--frozen-lockfile` los exige.

Resultado después de corregir:

```text
$ pnpm audit --prod
No known vulnerabilities found
$ pnpm audit
No known vulnerabilities found
$ python -m pip_audit -r requirements.txt
No known vulnerabilities found
```

## 4. Revisión de código complementaria

Además del análisis automático se revisó que:

- las consultas SQL usen parámetros (`$1`, `$2`, …) y nunca interpolen valores;
- las contraseñas se guarden con bcrypt y nunca en texto plano;
- los errores 500 no expongan stack traces ni mensajes internos;
- los cuerpos y las consultas HTTP se validen con esquemas Zod estrictos;
- las claves de idempotencia y los cobros tengan restricciones únicas en la base;
- las credenciales de servicio se comparen en tiempo constante, en Node y en Python;
- el contenedor de Python corra con un usuario sin privilegios.

## 5. Conclusión

No quedan vulnerabilidades conocidas. El único hallazgo explotable en este sistema
era la denegación de servicio de DRF sobre el servicio de reportes, y quedó
corregido con la actualización.
