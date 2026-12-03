from decimal import Decimal

from django.conf import settings
from rest_framework.decorators import api_view
from rest_framework.response import Response

from reportes_api.cliente_node import crear_cliente_node
from reportes_api.errores import DatosInvalidos
from reportes_api.rangos import leer_zona_y_rango
from reportes_api.views import fecha_iso

from .logica import escanear_zona, revisar_alerta
from .models import Alerta

# Tope de alertas por respuesta: evita devolver una lista enorme.
MAXIMO_DE_ALERTAS = 200
LARGO_MAXIMO_DE_NOTA = 500


def alerta_a_json(alerta):
    """Una alerta como la devuelve la API (nombres en camelCase, fechas ISO)."""
    return {
        "id": alerta.id,
        "viajeId": alerta.viaje_id,
        "zonaId": alerta.zona_id,
        "tipo": alerta.tipo,
        "detalle": alerta.detalle,
        "estado": alerta.estado,
        "detectadaEn": fecha_iso(alerta.detectada_en),
        "revisadaEn": fecha_iso(alerta.revisada_en) if alerta.revisada_en else None,
        "nota": alerta.nota,
    }


@api_view(["POST"])
def escanear(request):
    """POST /alertas/escanear

    Cuerpo: {"zonaId", "desde", "hasta"}. Pide a Node los viajes finalizados de
    la zona, los audita y guarda una alerta ABIERTA por cada anomalía nueva.
    Escanear dos veces el mismo período no duplica alertas.
    """
    cuerpo = request.data if isinstance(request.data, dict) else {}
    zona_id, desde, hasta = leer_zona_y_rango(cuerpo)

    minimo = Decimal(settings.REPORTES_MULTIPLICADOR_MIN)
    maximo = Decimal(settings.REPORTES_MULTIPLICADOR_MAX)

    resultado = escanear_zona(
        zona_id, desde, hasta, crear_cliente_node(), minimo, maximo
    )

    return Response(
        {
            "zonaId": zona_id,
            "desde": fecha_iso(desde),
            "hasta": fecha_iso(hasta),
            **resultado,
        }
    )


@api_view(["GET"])
def listar(request):
    """GET /alertas?estado=ABIERTA|REVISADA&zonaId=...

    Lista las alertas, las más nuevas primero, con filtros opcionales.
    """
    alertas = Alerta.objects.all()

    estado = request.query_params.get("estado")
    if estado is not None:
        if estado not in (Alerta.ABIERTA, Alerta.REVISADA):
            raise DatosInvalidos("estado tiene que ser ABIERTA o REVISADA.")
        alertas = alertas.filter(estado=estado)

    zona_id = request.query_params.get("zonaId")
    if zona_id:
        alertas = alertas.filter(zona_id=zona_id)

    alertas = alertas.order_by("-detectada_en", "-id")[:MAXIMO_DE_ALERTAS]
    datos = [alerta_a_json(a) for a in alertas]
    return Response({"cantidad": len(datos), "alertas": datos})


@api_view(["POST"])
def revisar(request, alerta_id):
    """POST /alertas/{id}/revisar

    Cuerpo: {"nota"}. Pasa la alerta de ABIERTA a REVISADA, una sola vez.
    """
    cuerpo = request.data if isinstance(request.data, dict) else {}
    nota = cuerpo.get("nota")
    if not isinstance(nota, str) or not nota.strip():
        raise DatosInvalidos("Falta la nota de revisión.")
    nota = nota.strip()
    if len(nota) > LARGO_MAXIMO_DE_NOTA:
        raise DatosInvalidos(f"La nota puede tener como máximo {LARGO_MAXIMO_DE_NOTA} caracteres.")

    return Response(alerta_a_json(revisar_alerta(alerta_id, nota)))
