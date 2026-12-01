"""Tests del ranking de zonas (GET /reportes/zonas), a partir de los reportes guardados."""

from datetime import datetime, timezone

import pytest
from rest_framework.test import APIClient

from reportes_api.models import Reporte

pytestmark = pytest.mark.django_db

TOKEN = "token-de-prueba"
CABECERA = {"HTTP_AUTHORIZATION": f"Bearer {TOKEN}"}


@pytest.fixture
def cliente(settings):
    settings.REPORTES_SERVICE_TOKEN = TOKEN
    return APIClient()


def guardar(zona_id, suma_tarifas, porcentaje, viajes=10):
    Reporte.objects.create(
        zona_id=zona_id,
        desde=datetime(2026, 11, 1, tzinfo=timezone.utc),
        hasta=datetime(2026, 11, 8, tzinfo=timezone.utc),
        viajes_finalizados=viajes,
        suma_tarifas_centavos=suma_tarifas,
        porcentaje_con_multiplicador=porcentaje,
        calculado_en=datetime(2026, 11, 8, 10, 0, tzinfo=timezone.utc),
    )


def zonas_en_orden(respuesta):
    return [zona["zonaId"] for zona in respuesta.json()["zonas"]]


def test_sin_credencial_responde_401(cliente):
    assert cliente.get("/reportes/zonas").status_code == 401


def test_sin_reportes_devuelve_una_lista_vacia(cliente):
    respuesta = cliente.get("/reportes/zonas", **CABECERA)

    assert respuesta.status_code == 200
    assert respuesta.json() == {"orden": "recaudacion", "zonas": []}


def test_por_defecto_ordena_por_recaudacion_de_mayor_a_menor(cliente):
    guardar("centro", suma_tarifas=500000, porcentaje=10.0)
    guardar("norte", suma_tarifas=900000, porcentaje=50.0)
    guardar("sur", suma_tarifas=100000, porcentaje=80.0)

    respuesta = cliente.get("/reportes/zonas", **CABECERA)

    assert zonas_en_orden(respuesta) == ["norte", "centro", "sur"]
    assert [z["posicion"] for z in respuesta.json()["zonas"]] == [1, 2, 3]
    assert respuesta.json()["zonas"][0]["sumaTarifasCentavos"] == 900000


def test_ordena_por_porcentaje_con_multiplicador(cliente):
    guardar("centro", suma_tarifas=500000, porcentaje=10.0)
    guardar("norte", suma_tarifas=900000, porcentaje=50.0)
    guardar("sur", suma_tarifas=100000, porcentaje=80.0)

    respuesta = cliente.get("/reportes/zonas?orden=multiplicador", **CABECERA)

    assert respuesta.json()["orden"] == "multiplicador"
    assert zonas_en_orden(respuesta) == ["sur", "norte", "centro"]


def test_las_zonas_sin_viajes_quedan_ultimas_en_el_ranking_por_multiplicador(cliente):
    guardar("vacia", suma_tarifas=0, porcentaje=None, viajes=0)
    guardar("centro", suma_tarifas=500000, porcentaje=10.0)

    respuesta = cliente.get("/reportes/zonas?orden=multiplicador", **CABECERA)

    assert zonas_en_orden(respuesta) == ["centro", "vacia"]


def test_con_empate_desempata_por_id_de_zona(cliente):
    guardar("b-zona", suma_tarifas=100, porcentaje=10.0)
    guardar("a-zona", suma_tarifas=100, porcentaje=10.0)

    assert zonas_en_orden(cliente.get("/reportes/zonas", **CABECERA)) == ["a-zona", "b-zona"]


def test_con_un_orden_desconocido_responde_400(cliente):
    respuesta = cliente.get("/reportes/zonas?orden=popularidad", **CABECERA)

    assert respuesta.status_code == 400
    assert respuesta.json()["error"]["codigo"] == "DATOS_INVALIDOS"
