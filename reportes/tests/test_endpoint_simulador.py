"""Tests de POST /simulaciones/regla-multiplicador (con Node simulado)."""

import pytest
from rest_framework.test import APIClient

from reportes_api import views
from reportes_api.cliente_node import NodeNoDisponible, ZonaNoEncontrada

TOKEN = "token-de-prueba"
CABECERA = {"HTTP_AUTHORIZATION": f"Bearer {TOKEN}"}
URL = "/simulaciones/regla-multiplicador"

CUERPO = {
    "zonaId": "zona-centro",
    "desde": "2026-11-01T00:00:00Z",
    "hasta": "2026-11-08T00:00:00Z",
    "piso": 1,
    "tope": 2,
}

VIAJES = [
    {"finalizadoEn": "2026-11-02T14:10:00.000Z", "duracionS": 840, "tarifaFinalCentavos": 2500, "multiplicador": "2.5000"},
    {"finalizadoEn": "2026-11-03T14:50:00.000Z", "duracionS": 900, "tarifaFinalCentavos": 1000, "multiplicador": "1.0000"},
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
    return APIClient()


@pytest.fixture
def con_node(monkeypatch):
    def _usar(node):
        monkeypatch.setattr(views, "crear_cliente_node", lambda: node)

    return _usar


def pedir(cliente, cuerpo):
    return cliente.post(URL, cuerpo, format="json", **CABECERA)


def test_sin_credencial_responde_401(cliente):
    assert cliente.post(URL, CUERPO, format="json").status_code == 401


def test_simula_la_regla_sobre_los_viajes_de_node(cliente, con_node):
    con_node(NodeSimulado(VIAJES))

    respuesta = pedir(cliente, CUERPO)

    assert respuesta.status_code == 200
    datos = respuesta.json()
    assert datos["zonaId"] == "zona-centro"
    assert datos["regla"] == {"piso": "1.00", "tope": "2.00"}
    assert datos["viajes"] == 2
    assert datos["viajesAfectados"] == 1
    assert datos["real"]["recaudacionCentavos"] == 3500
    assert datos["simulado"]["recaudacionCentavos"] == 3000
    assert datos["diferenciaCentavos"] == -500


def test_le_pide_a_node_las_fechas_como_texto_iso(cliente, con_node):
    node = NodeSimulado(VIAJES)
    con_node(node)

    pedir(cliente, CUERPO)

    assert node.pedidos == [("zona-centro", "2026-11-01T00:00:00+00:00", "2026-11-08T00:00:00+00:00")]


def test_alcanza_con_indicar_solo_el_tope(cliente, con_node):
    con_node(NodeSimulado(VIAJES))
    cuerpo = {k: v for k, v in CUERPO.items() if k != "piso"}

    respuesta = pedir(cliente, cuerpo)

    assert respuesta.status_code == 200
    assert respuesta.json()["regla"] == {"piso": None, "tope": "2.00"}


@pytest.mark.parametrize(
    "cambios",
    [
        {"zonaId": None},
        {"desde": "no-es-fecha"},
        {"desde": "2026-11-01T00:00:00"},  # sin zona horaria
        {"desde": "2026-11-09T00:00:00Z"},  # desde posterior a hasta
        {"piso": None, "tope": None},  # ninguna regla
        {"piso": 3, "tope": 2},  # piso mayor que tope
        {"tope": 0},
        {"tope": -1},
        {"tope": 11},
        {"tope": "abc"},
        {"tope": True},
    ],
)
def test_datos_invalidos_responden_400(cliente, con_node, cambios):
    con_node(NodeSimulado(VIAJES))

    respuesta = pedir(cliente, {**CUERPO, **cambios})

    assert respuesta.status_code == 400
    assert respuesta.json()["error"]["codigo"] == "DATOS_INVALIDOS"


def test_zona_inexistente_responde_404(cliente, con_node):
    con_node(NodeSimulado(error=ZonaNoEncontrada()))

    assert pedir(cliente, CUERPO).status_code == 404


def test_node_caido_responde_503(cliente, con_node):
    con_node(NodeSimulado(error=NodeNoDisponible("sin respuesta")))

    assert pedir(cliente, CUERPO).status_code == 503
