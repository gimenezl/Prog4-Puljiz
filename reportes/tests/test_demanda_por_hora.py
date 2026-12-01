"""Tests del endpoint GET /reportes/zonas/{id}/demanda-por-hora (con Node simulado)."""

import pytest
from rest_framework.test import APIClient

from reportes_api import views
from reportes_api.cliente_node import NodeNoDisponible, ZonaNoEncontrada

TOKEN = "token-de-prueba"
CABECERA = {"HTTP_AUTHORIZATION": f"Bearer {TOKEN}"}
URL = "/reportes/zonas/zona-centro/demanda-por-hora?desde=2026-11-01T00:00:00Z&hasta=2026-11-08T00:00:00Z"

VIAJES = [
    {
        "finalizadoEn": "2026-11-02T14:10:00.000Z",
        "duracionS": 840,
        "tarifaFinalCentavos": 297500,
        "multiplicador": "1.2500",
    },
    {
        "finalizadoEn": "2026-11-03T14:50:00.000Z",
        "duracionS": 900,
        "tarifaFinalCentavos": 200000,
        "multiplicador": "1.0000",
    },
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
    def _usar(node):
        monkeypatch.setattr(views, "crear_cliente_node", lambda: node)

    return _usar


def test_sin_credencial_responde_401(cliente):
    assert cliente.get(URL).status_code == 401


def test_devuelve_las_24_franjas_con_los_datos_de_node(cliente, con_node):
    con_node(NodeSimulado(VIAJES))

    respuesta = cliente.get(URL, **CABECERA)

    assert respuesta.status_code == 200
    cuerpo = respuesta.json()
    assert cuerpo["zonaId"] == "zona-centro"
    assert cuerpo["zonaHoraria"] == "America/Argentina/Buenos_Aires"
    assert len(cuerpo["franjas"]) == 24
    assert cuerpo["franjas"][11] == {
        "hora": 11,
        "viajesFinalizados": 2,
        "sumaTarifasCentavos": 497500,
        "multiplicadorPromedio": "1.13",
    }


def test_con_un_rango_invalido_responde_400(cliente, con_node):
    con_node(NodeSimulado(VIAJES))

    respuesta = cliente.get("/reportes/zonas/zona-centro/demanda-por-hora", **CABECERA)

    assert respuesta.status_code == 400


def test_con_zona_inexistente_responde_404(cliente, con_node):
    con_node(NodeSimulado(error=ZonaNoEncontrada("zona-centro")))

    assert cliente.get(URL, **CABECERA).status_code == 404


def test_con_node_caido_responde_503(cliente, con_node):
    con_node(NodeSimulado(error=NodeNoDisponible("caído")))

    assert cliente.get(URL, **CABECERA).status_code == 503
