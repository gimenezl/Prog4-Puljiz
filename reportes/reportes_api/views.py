from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .cliente_node import crear_cliente_node
from .errores import error
from .models import Reporte
from .rangos import leer_rango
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


@api_view(["POST"])
def actualizar(request, zona_id):
    """POST /reportes/zonas/{zonaId}/actualizar?desde=...&hasta=...

    Pide los viajes a Node, calcula los indicadores y guarda el reporte.
    Si Node no responde devuelve 503 y deja intacto el reporte anterior.
    """
    desde, hasta = leer_rango(request)
    reporte = actualizar_reporte(zona_id, desde, hasta, crear_cliente_node())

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
