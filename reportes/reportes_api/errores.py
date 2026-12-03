from rest_framework.response import Response
from rest_framework.views import exception_handler as manejador_por_defecto

from .cliente_node import NodeNoDisponible, RangoInvalido, ZonaNoEncontrada
from alertas.logica import AlertaNoEncontrada, AlertaYaRevisada


class DatosInvalidos(Exception):
    """El pedido trae parámetros inválidos (por ejemplo, un rango de fechas mal armado)."""


def error(status, codigo, mensaje):
    """Respuesta de error con el mismo formato en todos los endpoints."""
    return Response({"error": {"codigo": codigo, "mensaje": mensaje}}, status=status)


def manejador_de_excepciones(excepcion, contexto):
    """Traduce las excepciones del servicio a respuestas HTTP, en un solo lugar.

    Las vistas dejan que las excepciones suban y este manejador decide qué
    responder. Los errores propios de DRF (como el 401 de la credencial) se
    siguen resolviendo con su manejador por defecto.
    """
    respuesta = manejador_por_defecto(excepcion, contexto)
    if respuesta is not None:
        return respuesta

    if isinstance(excepcion, DatosInvalidos):
        return error(400, "DATOS_INVALIDOS", str(excepcion))
    if isinstance(excepcion, RangoInvalido):
        return error(400, "DATOS_INVALIDOS", "Node rechazó el rango de fechas.")
    if isinstance(excepcion, ZonaNoEncontrada):
        return error(404, "NO_ENCONTRADO", "La zona no existe.")
    if isinstance(excepcion, AlertaNoEncontrada):
        return error(404, "NO_ENCONTRADO", "La alerta no existe.")
    if isinstance(excepcion, AlertaYaRevisada):
        return error(409, "ALERTA_YA_REVISADA", "La alerta ya fue revisada.")
    if isinstance(excepcion, NodeNoDisponible):
        return error(
            503,
            "SERVICIO_NO_DISPONIBLE",
            "Node no respondió. Reintentá más tarde: los reportes ya guardados se conservan.",
        )

    # Cualquier otra excepción es un error inesperado: que lo maneje Django (500).
    return None
