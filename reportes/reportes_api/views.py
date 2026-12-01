from zoneinfo import ZoneInfo

from django.conf import settings
from django.db.models import F
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from app.analisis import calcular_demanda_por_hora

from .cliente_node import crear_cliente_node
from .errores import DatosInvalidos, error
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


@api_view(["GET"])
def demanda_por_hora(request, zona_id):
    """GET /reportes/zonas/{zonaId}/demanda-por-hora?desde=...&hasta=...

    Pide los viajes a Node y los agrupa por hora del día: cuántos viajes hubo,
    cuánto se cobró y qué multiplicador promedio se aplicó en cada franja.
    No guarda nada.
    """
    desde, hasta = leer_rango(request)
    viajes = crear_cliente_node().viajes_finalizados(
        zona_id, desde.isoformat(), hasta.isoformat()
    )
    nombre_zona_horaria = settings.REPORTES_ZONA_HORARIA

    return Response(
        {
            "zonaId": zona_id,
            "desde": fecha_iso(desde),
            "hasta": fecha_iso(hasta),
            "zonaHoraria": nombre_zona_horaria,
            "franjas": calcular_demanda_por_hora(viajes, ZoneInfo(nombre_zona_horaria)),
        }
    )


# Cómo se ordena cada ranking. Si hay empate, desempata el id de la zona.
ORDENES_DE_RANKING = {
    "recaudacion": [F("suma_tarifas_centavos").desc(), "zona_id"],
    "multiplicador": [F("porcentaje_con_multiplicador").desc(nulls_last=True), "zona_id"],
}


@api_view(["GET"])
def ranking(request):
    """GET /reportes/zonas?orden=recaudacion|multiplicador

    Ordena los reportes ya guardados: por recaudación (suma de tarifas) o por
    porcentaje de viajes con multiplicador. No llama a Node: compara las zonas
    que ya tienen un reporte calculado, cada una con su propio período.
    """
    orden = request.query_params.get("orden", "recaudacion")
    if orden not in ORDENES_DE_RANKING:
        raise DatosInvalidos("orden tiene que ser recaudacion o multiplicador.")

    reportes = Reporte.objects.order_by(*ORDENES_DE_RANKING[orden])

    zonas = [
        {
            "posicion": posicion,
            "zonaId": reporte.zona_id,
            "viajesFinalizados": reporte.viajes_finalizados,
            "sumaTarifasCentavos": reporte.suma_tarifas_centavos,
            "porcentajeConMultiplicador": reporte.porcentaje_con_multiplicador,
            "desde": fecha_iso(reporte.desde),
            "hasta": fecha_iso(reporte.hasta),
            "calculadoEn": fecha_iso(reporte.calculado_en),
        }
        for posicion, reporte in enumerate(reportes, start=1)
    ]
    return Response({"orden": orden, "zonas": zonas})
