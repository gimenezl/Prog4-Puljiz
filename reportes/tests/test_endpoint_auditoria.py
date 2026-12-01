"""Tests de GET /auditoria/precios (con Node simulado)."""

import pytest
from rest_framework.test import APIClient

from reportes_api import views
from reportes_api.cliente_node import NodeNoDisponible, ZonaNoEncontrada

TOKEN = "token-de-prueba"
CABECERA = {"HTTP_AUTHORIZATION": f"Bearer {TOKEN}"}
URL = "/auditoria/precios?zonaId=zona-centro&desde=2026-11-01T00:00:00Z&hasta=2026-11-08T00:00:00Z"

VIAJES = [
    {"id": "v1", "finalizadoEn": "2026-11-02T14:10:00.000Z", "duracionS": 840, "tarifaFinalCentavos": 2500, "multiplicador": "1.2500"},
    {"id": "v2", "finalizadoEn": "2026-11-03T14:50:00.000Z", "duracionS": 900, "tarifaFinalCentavos": 9000, "multiplicador": "3.0000"},
]


class NodeSimulado:
    def __init__(self, viajes=None, error=None):
        self.viajes = viajes or []
        self.error = error
        self.pedidos = []

    def viajes_finalizados(self, zona_id, desde, hasta):
        self.pedidos.append((zona_id, desde, hasta))
        if self.error:
            raise self.error
        return self.viajes


@pytest.fixture
def cliente(settings):
    settings.REPORTES_SERVICE_TOKEN = TOKEN
    settings.REPORTES_MULTIPLICADOR_MIN = "1.00"
    settings.REPORTES_MULTIPLICADOR_MAX = "2.00"
    return APIClient()


@pytest.fixture
def con_node(monkeypatch):
    def _usar(node):
        monkeypatch.setattr(views, "crear_cliente_node", lambda: node)

    return _usar


def test_sin_credencial_responde_401(cliente):
    assert cliente.get(URL).status_code == 401


def test_señala_los_viajes_con_datos_sospechosos(cliente, con_node):
    con_node(NodeSimulado(VIAJES))

    respuesta = cliente.get(URL, **CABECERA)

    assert respuesta.status_code == 200
    datos = respuesta.json()
    assert datos["zonaId"] == "zona-centro"
    assert datos["limitesMultiplicador"] == {"minimo": "1.00", "maximo": "2.00"}
    assert datos["viajesRevisados"] == 2
    assert datos["viajesConAnomalias"] == 1
    assert datos["resumen"] == {"MULTIPLICADOR_FUERA_DE_RANGO": 1}
    assert datos["anomalias"][0]["viajeId"] == "v2"


def test_usa_los_limites_configurados(cliente, con_node, settings):
    settings.REPORTES_MULTIPLICADOR_MAX = "3.50"
    con_node(NodeSimulado(VIAJES))

    datos = cliente.get(URL, **CABECERA).json()

    assert datos["limitesMultiplicador"]["maximo"] == "3.50"
    assert datos["anomalias"] == []


def test_le_pide_a_node_las_fechas_como_texto_iso(cliente, con_node):
    node = NodeSimulado(VIAJES)
    con_node(node)

    cliente.get(URL, **CABECERA)

    assert node.pedidos == [("zona-centro", "2026-11-01T00:00:00+00:00", "2026-11-08T00:00:00+00:00")]


@pytest.mark.parametrize(
    "url",
    [
        "/auditoria/precios?desde=2026-11-01T00:00:00Z&hasta=2026-11-08T00:00:00Z",  # sin zonaId
        "/auditoria/precios?zonaId=z&desde=ayer&hasta=2026-11-08T00:00:00Z",
        "/auditoria/precios?zonaId=z&desde=2026-11-09T00:00:00Z&hasta=2026-11-08T00:00:00Z",
    ],
)
def test_datos_invalidos_responden_400(cliente, con_node, url):
    con_node(NodeSimulado(VIAJES))

    respuesta = cliente.get(url, **CABECERA)

    assert respuesta.status_code == 400
    assert respuesta.json()["error"]["codigo"] == "DATOS_INVALIDOS"


def test_zona_inexistente_responde_404(cliente, con_node):
    con_node(NodeSimulado(error=ZonaNoEncontrada()))

    assert cliente.get(URL, **CABECERA).status_code == 404


def test_node_caido_responde_503(cliente, con_node):
    con_node(NodeSimulado(error=NodeNoDisponible("sin respuesta")))

    assert cliente.get(URL, **CABECERA).status_code == 503
