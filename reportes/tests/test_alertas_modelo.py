"""Tests del modelo Alerta (anomalías de precio y su estado de revisión)."""

from datetime import datetime, timezone

import pytest
from django.db import IntegrityError, transaction

from alertas.models import Alerta

pytestmark = pytest.mark.django_db


def datos_de_alerta(**cambios):
    datos = {
        "viaje_id": "viaje-1",
        "zona_id": "zona-centro",
        "tipo": "MULTIPLICADOR_FUERA_DE_RANGO",
        "detalle": "Multiplicador 3.00 fuera del rango 1.00 a 2.00.",
        "detectada_en": datetime(2026, 12, 3, 10, 0, tzinfo=timezone.utc),
    }
    datos.update(cambios)
    return datos


def test_una_alerta_nueva_nace_abierta_y_sin_revisar():
    Alerta.objects.create(**datos_de_alerta())

    alerta = Alerta.objects.get(viaje_id="viaje-1")

    assert alerta.estado == Alerta.ABIERTA
    assert alerta.revisada_en is None
    assert alerta.nota == ""


def test_no_puede_haber_dos_alertas_del_mismo_tipo_para_el_mismo_viaje():
    Alerta.objects.create(**datos_de_alerta())

    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Alerta.objects.create(**datos_de_alerta())


def test_un_mismo_viaje_puede_tener_alertas_de_tipos_distintos():
    Alerta.objects.create(**datos_de_alerta())
    Alerta.objects.create(**datos_de_alerta(tipo="TARIFA_NO_POSITIVA"))

    assert Alerta.objects.filter(viaje_id="viaje-1").count() == 2
