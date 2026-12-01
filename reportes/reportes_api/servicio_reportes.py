from decimal import Decimal

from django.utils import timezone

from app.indicadores import calcular_indicadores

from .models import Reporte


def actualizar_reporte(zona_id, desde, hasta, cliente):
    """Calcula el reporte de una zona y lo guarda, reemplazando el anterior.

    1. Le pide los viajes a Node (`cliente`).
    2. Calcula los indicadores con la función pura de app/indicadores.py.
    3. Guarda el resultado: una sola fila por zona.

    Si Node falla, el cliente levanta un error ANTES de tocar la base, así el
    reporte anterior queda intacto.
    """
    viajes = cliente.viajes_finalizados(zona_id, desde.isoformat(), hasta.isoformat())
    indicadores = calcular_indicadores(viajes)

    multiplicador = indicadores["multiplicadorPromedio"]

    reporte, _ = Reporte.objects.update_or_create(
        zona_id=zona_id,
        defaults={
            "desde": desde,
            "hasta": hasta,
            "viajes_finalizados": indicadores["viajesFinalizados"],
            "suma_tarifas_centavos": indicadores["sumaTarifasCentavos"],
            "duracion_promedio_s": indicadores["duracionPromedioS"],
            # El multiplicador sale como texto ("1.17"); la base lo guarda exacto.
            "multiplicador_promedio": None if multiplicador is None else Decimal(multiplicador),
            "porcentaje_con_multiplicador": indicadores["porcentajeConMultiplicador"],
            "calculado_en": timezone.now(),
        },
    )
    return reporte
