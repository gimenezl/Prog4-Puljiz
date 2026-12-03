"""Tests del middleware que le pone un id a cada pedido y lo registra."""

import json
import logging
import re

import pytest
from rest_framework.test import APIClient

from reportes_api.contexto import id_de_pedido_actual, normalizar_id_de_pedido

UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


@pytest.fixture
def cliente(settings):
    settings.REPORTES_SERVICE_TOKEN = "token-de-prueba"
    return APIClient()


@pytest.fixture
def lineas_de_log(caplog):
    """Devuelve una función que lista los logs de pedido ya convertidos de JSON."""
    caplog.set_level(logging.INFO, logger="reportes.pedidos")

    def leer():
        return [
            json.loads(r.getMessage())
            for r in caplog.records
            if r.name == "reportes.pedidos"
        ]

    return leer


# --- normalizar_id_de_pedido (la regla pura) -------------------------------


def test_un_id_con_formato_seguro_se_respeta():
    assert normalizar_id_de_pedido("abc-123_X.y:z") == "abc-123_X.y:z"


@pytest.mark.parametrize("valor", [None, "", "con espacios", "raro!", "a" * 129, 123])
def test_un_id_inseguro_o_ausente_se_reemplaza_por_uno_nuevo(valor):
    assert UUID.match(normalizar_id_de_pedido(valor))


# --- el header de la respuesta --------------------------------------------


def test_sin_id_en_el_pedido_la_respuesta_trae_uno_generado(cliente):
    respuesta = cliente.get("/health")

    assert UUID.match(respuesta["X-Request-Id"])


def test_si_el_cliente_manda_un_id_valido_se_devuelve_el_mismo(cliente):
    respuesta = cliente.get("/health", HTTP_X_REQUEST_ID="pedido-123")

    assert respuesta["X-Request-Id"] == "pedido-123"


def test_si_el_cliente_manda_un_id_invalido_se_genera_otro(cliente):
    respuesta = cliente.get("/health", HTTP_X_REQUEST_ID="no vale!")

    assert UUID.match(respuesta["X-Request-Id"])


def test_tambien_las_respuestas_de_error_traen_el_id(cliente):
    respuesta = cliente.get("/reportes/zonas")  # sin credencial: 401

    assert respuesta.status_code == 401
    assert UUID.match(respuesta["X-Request-Id"])


def test_cada_pedido_recibe_un_id_distinto(cliente):
    primero = cliente.get("/health")["X-Request-Id"]
    segundo = cliente.get("/health")["X-Request-Id"]

    assert primero != segundo


def test_el_id_no_queda_guardado_al_terminar_el_pedido(cliente):
    cliente.get("/health", HTTP_X_REQUEST_ID="pedido-123")

    assert id_de_pedido_actual() is None


# --- el log ---------------------------------------------------------------


def test_cada_pedido_escribe_una_linea_de_log_con_su_id(cliente, lineas_de_log):
    respuesta = cliente.get("/reportes/zonas?orden=recaudacion", HTTP_X_REQUEST_ID="pedido-9")

    (linea,) = lineas_de_log()
    assert linea["msg"] == "pedido"
    assert linea["idPedido"] == "pedido-9" == respuesta["X-Request-Id"]
    assert linea["metodo"] == "GET"
    assert linea["estado"] == 401
    assert linea["duracionMs"] >= 0


@pytest.mark.django_db
def test_el_log_no_incluye_la_query_ni_la_credencial(cliente, lineas_de_log):
    cliente.get(
        "/reportes/zonas?orden=recaudacion",
        HTTP_AUTHORIZATION="Bearer token-de-prueba",
    )

    (linea,) = lineas_de_log()
    assert linea["ruta"] == "/reportes/zonas"
    assert "token-de-prueba" not in json.dumps(linea)
    assert "recaudacion" not in json.dumps(linea)


def test_el_health_no_se_registra(cliente, lineas_de_log):
    cliente.get("/health")

    assert lineas_de_log() == []


def test_hasta_un_pedido_rechazado_por_otro_middleware_lleva_id(cliente, lineas_de_log):
    # Un host no permitido lo rechaza CommonMiddleware con 400, antes de llegar a la vista.
    respuesta = cliente.get("/health", HTTP_HOST="host-raro.example")

    assert respuesta.status_code == 400
    assert UUID.match(respuesta["X-Request-Id"])


# --- el id viaja hacia Node -------------------------------------------------


def test_el_id_del_pedido_llega_hasta_node(cliente, monkeypatch):
    """De punta a punta: pedido a Python con un id, y Node recibe el mismo id."""
    import httpx

    from reportes_api import views
    from reportes_api.cliente_node import ClienteNode

    recibidos = []

    def node_falso(pedido):
        recibidos.append(pedido.headers.get("X-Request-Id"))
        return httpx.Response(200, json={"zonaId": "z1", "viajes": []})

    monkeypatch.setattr(
        views,
        "crear_cliente_node",
        lambda: ClienteNode("http://node.test", "t", 1, httpx.MockTransport(node_falso)),
    )

    respuesta = cliente.get(
        "/auditoria/precios?zonaId=z1&desde=2026-11-01T00:00:00Z&hasta=2026-11-08T00:00:00Z",
        HTTP_AUTHORIZATION="Bearer token-de-prueba",
        HTTP_X_REQUEST_ID="seguime-42",
    )

    assert respuesta.status_code == 200
    assert respuesta["X-Request-Id"] == "seguime-42"
    assert recibidos == ["seguime-42"]
