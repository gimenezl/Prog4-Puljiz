from decimal import Decimal, InvalidOperation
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
from app.auditoria import auditar_viajes
from app.simulador import simular_regla

from .cliente_node import crear_cliente_node
from .errores import DatosInvalidos, error
from .models import Reporte
from .rangos import leer_fecha, leer_rango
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


MULTIPLICADOR_MAXIMO = Decimal("10")


def leer_multiplicador(cuerpo, nombre):
    """Lee piso o tope del cuerpo: un número entre 0 (sin incluir) y 10, o None si falta."""
    valor = cuerpo.get(nombre)
    if valor is None:
        return None
    if isinstance(valor, bool) or not isinstance(valor, (int, float, str)):
        raise DatosInvalidos(f"{nombre} tiene que ser un número.")
    try:
        numero = Decimal(str(valor))
    except InvalidOperation:
        raise DatosInvalidos(f"{nombre} tiene que ser un número.")
    if not numero.is_finite() or numero <= 0 or numero > MULTIPLICADOR_MAXIMO:
        raise DatosInvalidos(f"{nombre} tiene que ser mayor que 0 y como máximo {MULTIPLICADOR_MAXIMO}.")
    return numero


@api_view(["POST"])
def simular(request):
    """POST /simulaciones/regla-multiplicador

    Cuerpo: {"zonaId", "desde", "hasta", "piso"?, "tope"?}. Pide a Node los
    viajes finalizados de la zona y calcula cuánto se habría recaudado si el
    multiplicador hubiera estado limitado entre piso y tope. No guarda nada.
    """
    cuerpo = request.data if isinstance(request.data, dict) else {}

    zona_id = cuerpo.get("zonaId")
    if not isinstance(zona_id, str) or not zona_id:
        raise DatosInvalidos("Falta zonaId.")
    desde = leer_fecha(cuerpo.get("desde")) if isinstance(cuerpo.get("desde"), str) else None
    hasta = leer_fecha(cuerpo.get("hasta")) if isinstance(cuerpo.get("hasta"), str) else None
    if desde is None or hasta is None:
        raise DatosInvalidos(
            "Hay que indicar desde y hasta en ISO-8601 con zona horaria (por ejemplo 2026-11-01T00:00:00Z)."
        )
    if desde >= hasta:
        raise DatosInvalidos("desde tiene que ser anterior a hasta.")

    piso = leer_multiplicador(cuerpo, "piso")
    tope = leer_multiplicador(cuerpo, "tope")
    if piso is None and tope is None:
        raise DatosInvalidos("Hay que indicar al menos piso o tope.")
    if piso is not None and tope is not None and piso > tope:
        raise DatosInvalidos("piso no puede ser mayor que tope.")

    viajes = crear_cliente_node().viajes_finalizados(
        zona_id, desde.isoformat(), hasta.isoformat()
    )
    resultado = simular_regla(viajes, piso, tope)

    return Response(
        {
            "zonaId": zona_id,
            "desde": fecha_iso(desde),
            "hasta": fecha_iso(hasta),
            "regla": {
                "piso": None if piso is None else format(piso, ".2f"),
                "tope": None if tope is None else format(tope, ".2f"),
            },
            **resultado,
        }
    )


@api_view(["GET"])
def auditoria_precios(request):
    """GET /auditoria/precios?zonaId=...&desde=...&hasta=...

    Pide a Node los viajes finalizados de la zona y señala los que tienen datos
    de precio sospechosos: multiplicador fuera de los límites configurados,
    tarifa o duración no positivas. Solo informa: no corrige ni guarda nada.
    """
    zona_id = request.query_params.get("zonaId")
    if not zona_id:
        raise DatosInvalidos("Falta zonaId.")
    desde, hasta = leer_rango(request)

    minimo = Decimal(settings.REPORTES_MULTIPLICADOR_MIN)
    maximo = Decimal(settings.REPORTES_MULTIPLICADOR_MAX)

    viajes = crear_cliente_node().viajes_finalizados(
        zona_id, desde.isoformat(), hasta.isoformat()
    )

    return Response(
        {
            "zonaId": zona_id,
            "desde": fecha_iso(desde),
            "hasta": fecha_iso(hasta),
            "limitesMultiplicador": {"minimo": format(minimo, ".2f"), "maximo": format(maximo, ".2f")},
            **auditar_viajes(viajes, minimo, maximo),
        }
    )
