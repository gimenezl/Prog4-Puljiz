from urllib.parse import quote

import httpx
from django.conf import settings

from .contexto import id_de_pedido_actual


class NodeNoDisponible(Exception):
    """Node no respondió a tiempo, rechazó la conexión o respondió algo inválido."""


class ZonaNoEncontrada(Exception):
    """Node dice que la zona no existe."""


class RangoInvalido(Exception):
    """Node rechazó el rango de fechas (por ejemplo, mayor al máximo permitido)."""


class ClienteNode:
    """Pide a la API de Node los viajes finalizados de una zona.

    Usa la credencial de servicio y un tiempo máximo de espera. `transporte`
    permite reemplazar la red por una falsa en los tests.
    """

    def __init__(self, url_base, credencial, timeout_s, transporte=None):
        self._http = httpx.Client(
            base_url=url_base.rstrip("/"),
            headers={"Authorization": f"Bearer {credencial}"},
            timeout=timeout_s,
            transport=transporte,
        )

    def viajes_finalizados(self, zona_id, desde, hasta):
        """Devuelve la lista de viajes de la zona entre `desde` y `hasta` (ISO-8601)."""
        ruta = f"/integracion/zonas/{quote(zona_id, safe='')}/viajes-finalizados"

        # Si hay un pedido en curso, Node recibe el mismo id: así el pedido se puede
        # seguir en los logs de los dos servicios. Node valida el formato del id.
        cabeceras = {}
        id_de_pedido = id_de_pedido_actual()
        if id_de_pedido:
            cabeceras["X-Request-Id"] = id_de_pedido

        try:
            respuesta = self._http.get(
                ruta, params={"desde": desde, "hasta": hasta}, headers=cabeceras
            )
        except httpx.HTTPError as error:
            # Timeout, conexión rechazada, etc.
            raise NodeNoDisponible("Node no respondió.") from error

        if respuesta.status_code == 404:
            raise ZonaNoEncontrada(zona_id)
        if respuesta.status_code == 400:
            raise RangoInvalido("Node rechazó el rango de fechas.")
        if respuesta.status_code != 200:
            raise NodeNoDisponible(f"Node respondió {respuesta.status_code}.")

        try:
            return respuesta.json()["viajes"]
        except (ValueError, KeyError, TypeError) as error:
            raise NodeNoDisponible("Node rompió el contrato.") from error


def crear_cliente_node():
    """Arma el cliente con la configuración del servicio (settings.py)."""
    return ClienteNode(
        url_base=settings.REPORTES_NODE_URL,
        credencial=settings.REPORTES_SERVICE_TOKEN,
        timeout_s=settings.REPORTES_NODE_TIMEOUT_S,
    )
