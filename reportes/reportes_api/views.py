from django.utils.dateparse import parse_datetime
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .cliente_node import (
    NodeNoDisponible,
    RangoInvalido,
    ZonaNoEncontrada,
    crear_cliente_node,
)
from .models import Reporte
from .servicio_reportes import actualizar_reporte


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def health(request):
    """Indica que el servicio está vivo (liveness).

    No consulta nada externo: si responde, el proceso anda. Es el mismo
    formato que el /health de la API de Node, para que se parezcan.
    No exige credencial: Docker y el monitoreo tienen que poder consultarlo.
    """
    return Response({"estado": "ok", "tipo": "liveness"})


def error(status, codigo, mensaje):
    """Respuesta de error con el mismo formato en todos los endpoints."""
    return Response({"error": {"codigo": codigo, "mensaje": mensaje}}, status=status)


def fecha_iso(valor):
    """Fecha en ISO-8601 UTC terminada en Z, como en el contrato."""
    return valor.isoformat().replace("+00:00", "Z")


def reporte_a_json(reporte):
    """Arma el JSON del reporte con los nombres del contrato (docs/python.md §3.2)."""
    multiplicador = reporte.multiplicador_promedio
    return {
        "zonaId": reporte.zona_id,
        "desde": fecha_iso(reporte.desde),
        "hasta": fecha_iso(reporte.hasta),
        "viajesFinalizados": reporte.viajes_finalizados,
        "sumaTarifasCentavos": reporte.suma_tarifas_centavos,
        "duracionPromedioS": reporte.duracion_promedio_s,
        # Texto con dos decimales, igual que en Node, para no perder precisión.
        "multiplicadorPromedio": None if multiplicador is None else format(multiplicador, ".2f"),
        "porcentajeConMultiplicador": reporte.porcentaje_con_multiplicador,
        "calculadoEn": fecha_iso(reporte.calculado_en),
    }


def leer_fecha(texto):
    """Convierte un texto ISO-8601 con zona horaria en fecha, o devuelve None."""
    if not texto:
        return None
    # En una URL, un "+" sin codificar llega como espacio; en una fecha válida
    # nunca hay espacios, así que lo restituimos.
    texto = texto.replace(" ", "+")
    try:
        fecha = parse_datetime(texto)
    except ValueError:
        return None
    # Sin zona horaria la misma fecha significaría otra hora: se rechaza.
    if fecha is None or fecha.tzinfo is None:
        return None
    return fecha


@api_view(["POST"])
def actualizar(request, zona_id):
    """POST /reportes/zonas/{zonaId}/actualizar?desde=...&hasta=...

    Pide los viajes a Node, calcula los indicadores y guarda el reporte.
    Si Node no responde devuelve 503 y deja intacto el reporte anterior.
    """
    desde = leer_fecha(request.query_params.get("desde"))
    hasta = leer_fecha(request.query_params.get("hasta"))

    if desde is None or hasta is None:
        return error(
            400,
            "DATOS_INVALIDOS",
            "Hay que indicar desde y hasta en ISO-8601 con zona horaria (por ejemplo 2026-11-01T00:00:00Z).",
        )
    if desde >= hasta:
        return error(400, "DATOS_INVALIDOS", "desde tiene que ser anterior a hasta.")

    try:
        reporte = actualizar_reporte(zona_id, desde, hasta, crear_cliente_node())
    except ZonaNoEncontrada:
        return error(404, "NO_ENCONTRADO", "La zona no existe.")
    except RangoInvalido:
        return error(400, "DATOS_INVALIDOS", "Node rechazó el rango de fechas.")
    except NodeNoDisponible:
        return error(
            503,
            "SERVICIO_NO_DISPONIBLE",
            "Node no respondió. Se conserva el reporte anterior.",
        )

    return Response(reporte_a_json(reporte))


@api_view(["GET"])
def consultar(request, zona_id):
    """GET /reportes/zonas/{zonaId}

    Devuelve el último reporte guardado. No llama a Node.
    """
    reporte = Reporte.objects.filter(zona_id=zona_id).first()

    if reporte is None:
        return error(404, "NO_ENCONTRADO", "Todavía no se calculó un reporte para esta zona.")

    return Response(reporte_a_json(reporte))
