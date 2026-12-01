# syntax=docker/dockerfile:1

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY manage.py ./
COPY servicio ./servicio
COPY reportes_api ./reportes_api
COPY app ./app

# Usuario sin privilegios. /data es donde queda la base SQLite (un volumen).
RUN useradd --create-home --uid 10001 reportes \
    && mkdir /data \
    && chown reportes:reportes /data

USER reportes
ENV REPORTES_DB_PATH=/data/db.sqlite3
EXPOSE 8000
STOPSIGNAL SIGTERM

# Crea las tablas si faltan y arranca gunicorn. "exec" hace que gunicorn reciba
# SIGTERM (cierre ordenado) cuando se detiene el contenedor.
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn servicio.wsgi:application --bind 0.0.0.0:8000"]
