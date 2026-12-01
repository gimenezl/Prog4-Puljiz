"""Tests de los endpoints de reportes, con un Node simulado."""

from datetime import datetime, timezone

import pytest
from rest_framework.test import APIClient

from reportes_api import views
from reportes_api.cliente_node import NodeNoDisponible, RangoInvalido, ZonaNoEncontrada
from reportes_api.models import Reporte

pytestmark = pytest.mark.django_db

TOKEN = "token-de-prueba"
CABECERA = {"HTTP_AUTHORIZATION": f"Bearer {TOKEN}"}
RANGO = "desde=2026-11-01T00:00:00Z&hasta=2026-11-08T00:00:00Z"
URL_ACTUALIZAR = f"/reportes/zonas/zona-centro/actualizar?{RANGO}"

VIAJES = [
    {"duracionS": 840, "tarifaFinalCentavos": 297500, "multiplicador": "1.2500"},
    {"duracionS": 900, "tarifaFinalCentavos": 214500, "multiplicador": "1.0000"},
    {"duracionS": 975, "tarifaFinalCentavos": 300000, "multiplicador": "1.2500"},
]


class NodeSimulado:
    def __init__(self, viajes=None, error=None):
        self.viajes = viajes or []
        self.error = error

    def viajes_finalizados(self, zona_id, desde, hasta):
        if self.error:
            raise self.error
        return self.viajes


@pytest.fixture
def cliente(settings):
    settings.REPORTES_SERVICE_TOKEN = TOKEN
    return APIClient()


@pytest.fixture
def con_node(monkeypatch):
    """Reemplaza al Node real por uno simulado dentro de las vistas."""

    def _usar(node):
        monkeypatch.setattr(views, "crear_cliente_node", lambda: node)

    return _usar


def guardar_reporte_previo():
    Reporte.objects.create(
        zona_id="zona-centro",
        desde=datetime(2026, 10, 1, tzinfo=timezone.utc),
        hasta=datetime(2026, 10, 8, tzinfo=timezone.utc),
        viajes_finalizados=7,
        suma_tarifas_centavos=1000,
        calculado_en=datetime(2026, 10, 8, tzinfo=timezone.utc),
    )


# --- Credencial -------------------------------------------------------------


def test_actualizar_sin_credencial_responde_401(cliente):
    assert cliente.post(URL_ACTUALIZAR).status_code == 401


def test_consultar_sin_credencial_responde_401(cliente):
    assert cliente.get("/reportes/zonas/zona-centro").status_code == 401


# --- POST actualizar --------------------------------------------------------


def test_actualizar_calcula_y_devuelve_el_reporte_del_contrato(cliente, con_node):
    con_node(NodeSimulado(VIAJES))

    respuesta = cliente.post(URL_ACTUALIZAR, **CABECERA)

    assert respuesta.status_code == 200
    cuerpo = respuesta.json()
    assert cuerpo["zonaId"] == "zona-centro"
    assert cuerpo["desde"] == "2026-11-01T00:00:00Z"
    assert cuerpo["hasta"] == "2026-11-08T00:00:00Z"
    assert cuerpo["viajesFinalizados"] == 3
    assert cuerpo["sumaTarifasCentavos"] == 812000
    assert cuerpo["duracionPromedioS"] == 905
    assert cuerpo["multiplicadorPromedio"] == "1.17"
    assert cuerpo["porcentajeConMultiplicador"] == 66.7
    assert cuerpo["calculadoEn"].endswith("Z")


def test_actualizar_acepta_el_mas_de_la_zona_horaria_sin_codificar(cliente, con_node):
    con_node(NodeSimulado(VIAJES))
    url = "/reportes/zonas/zona-centro/actualizar?desde=2026-11-01T00:00:00+00:00&hasta=2026-11-08T00:00:00+00:00"

    assert cliente.post(url, **CABECERA).status_code == 200


@pytest.mark.parametrize(
    "consulta",
    [
        "",
        "desde=2026-11-01T00:00:00Z",
        "desde=2026-11-01&hasta=2026-11-08",
        "desde=2026-11-01T00:00:00&hasta=2026-11-08T00:00:00",
        "desde=no-es-fecha&hasta=2026-11-08T00:00:00Z",
        "desde=2026-11-08T00:00:00Z&hasta=2026-11-01T00:00:00Z",
    ],
)
def test_actualizar_con_rango_invalido_responde_400(cliente, con_node, consulta):
    con_node(NodeSimulado(VIAJES))

    respuesta = cliente.post(f"/reportes/zonas/zona-centro/actualizar?{consulta}", **CABECERA)

    assert respuesta.status_code == 400
    assert respuesta.json()["error"]["codigo"] == "DATOS_INVALIDOS"


def test_actualizar_con_zona_inexistente_responde_404(cliente, con_node):
    con_node(NodeSimulado(error=ZonaNoEncontrada("zona-centro")))

    respuesta = cliente.post(URL_ACTUALIZAR, **CABECERA)

    assert respuesta.status_code == 404


def test_actualizar_si_node_rechaza_el_rango_responde_400(cliente, con_node):
    con_node(NodeSimulado(error=RangoInvalido("rango")))

    assert cliente.post(URL_ACTUALIZAR, **CABECERA).status_code == 400


def test_actualizar_con_node_caido_responde_503_y_conserva_el_reporte(cliente, con_node):
    guardar_reporte_previo()
    con_node(NodeSimulado(error=NodeNoDisponible("caído")))

    respuesta = cliente.post(URL_ACTUALIZAR, **CABECERA)

    assert respuesta.status_code == 503
    assert respuesta.json()["error"]["codigo"] == "SERVICIO_NO_DISPONIBLE"
    assert Reporte.objects.get(zona_id="zona-centro").viajes_finalizados == 7


# --- GET consultar ----------------------------------------------------------


def test_consultar_devuelve_el_ultimo_reporte_guardado(cliente, con_node):
    con_node(NodeSimulado(VIAJES))
    cliente.post(URL_ACTUALIZAR, **CABECERA)

    respuesta = cliente.get("/reportes/zonas/zona-centro", **CABECERA)

    assert respuesta.status_code == 200
    assert respuesta.json()["viajesFinalizados"] == 3


def test_consultar_no_llama_a_node(cliente, con_node):
    guardar_reporte_previo()
    con_node(NodeSimulado(error=NodeNoDisponible("caído")))

    respuesta = cliente.get("/reportes/zonas/zona-centro", **CABECERA)

    assert respuesta.status_code == 200
    assert respuesta.json()["viajesFinalizados"] == 7


def test_consultar_zona_sin_reporte_responde_404(cliente):
    respuesta = cliente.get("/reportes/zonas/otra-zona", **CABECERA)

    assert respuesta.status_code == 404
