"""Tests del cliente HTTP hacia Node, con una red falsa (sin levantar Node)."""

import httpx
import pytest

from reportes_api.cliente_node import (
    ClienteNode,
    NodeNoDisponible,
    RangoInvalido,
    ZonaNoEncontrada,
)

DESDE = "2026-11-01T00:00:00Z"
HASTA = "2026-11-08T00:00:00Z"


def cliente_con(manejador):
    """Arma un ClienteNode cuya 'red' es la función `manejador`."""
    return ClienteNode(
        url_base="http://node.test",
        credencial="token-de-prueba",
        timeout_s=1,
        transporte=httpx.MockTransport(manejador),
    )


def test_devuelve_los_viajes_y_manda_la_credencial():
    pedidos = []

    def manejador(pedido):
        pedidos.append(pedido)
        viaje = {"duracionS": 840, "tarifaFinalCentavos": 297500, "multiplicador": "1.2500"}
        return httpx.Response(200, json={"zonaId": "z1", "viajes": [viaje]})

    viajes = cliente_con(manejador).viajes_finalizados("z1", DESDE, HASTA)

    assert viajes == [{"duracionS": 840, "tarifaFinalCentavos": 297500, "multiplicador": "1.2500"}]
    assert pedidos[0].headers["Authorization"] == "Bearer token-de-prueba"
    assert pedidos[0].url.path == "/integracion/zonas/z1/viajes-finalizados"
    assert pedidos[0].url.params["desde"] == DESDE
    assert pedidos[0].url.params["hasta"] == HASTA


def test_zona_inexistente_levanta_zona_no_encontrada():
    cliente = cliente_con(lambda pedido: httpx.Response(404, json={}))

    with pytest.raises(ZonaNoEncontrada):
        cliente.viajes_finalizados("zx", DESDE, HASTA)


def test_rango_invalido_levanta_rango_invalido():
    cliente = cliente_con(lambda pedido: httpx.Response(400, json={}))

    with pytest.raises(RangoInvalido):
        cliente.viajes_finalizados("z1", DESDE, HASTA)


def test_error_de_node_levanta_node_no_disponible():
    cliente = cliente_con(lambda pedido: httpx.Response(500))

    with pytest.raises(NodeNoDisponible):
        cliente.viajes_finalizados("z1", DESDE, HASTA)


def test_timeout_levanta_node_no_disponible():
    def manejador(pedido):
        raise httpx.ConnectTimeout("sin respuesta", request=pedido)

    with pytest.raises(NodeNoDisponible):
        cliente_con(manejador).viajes_finalizados("z1", DESDE, HASTA)


def test_respuesta_que_rompe_el_contrato_levanta_node_no_disponible():
    cliente = cliente_con(lambda pedido: httpx.Response(200, json={"otra": "cosa"}))

    with pytest.raises(NodeNoDisponible):
        cliente.viajes_finalizados("z1", DESDE, HASTA)


def test_manda_a_node_el_id_del_pedido_en_curso():
    from reportes_api.contexto import fijar_id_de_pedido, olvidar_id_de_pedido

    pedidos = []

    def manejador(pedido):
        pedidos.append(pedido)
        return httpx.Response(200, json={"zonaId": "z1", "viajes": []})

    token = fijar_id_de_pedido("pedido-123")
    try:
        cliente_con(manejador).viajes_finalizados("z1", DESDE, HASTA)
    finally:
        olvidar_id_de_pedido(token)

    assert pedidos[0].headers["X-Request-Id"] == "pedido-123"


def test_sin_pedido_en_curso_no_manda_el_header():
    pedidos = []

    def manejador(pedido):
        pedidos.append(pedido)
        return httpx.Response(200, json={"zonaId": "z1", "viajes": []})

    cliente_con(manejador).viajes_finalizados("z1", DESDE, HASTA)

    assert "X-Request-Id" not in pedidos[0].headers
