"""Análisis de la demanda por hora del día.

Función pura, como app/indicadores.py: recibe los viajes y devuelve los números.
No usa la API, la base ni Node, así se puede testear sola.
"""

from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

DOS_DECIMALES = Decimal("0.01")


def calcular_demanda_por_hora(viajes, zona_horaria):
    """Agrupa los viajes finalizados por hora del día (0 a 23).

    Cada viaje viene de Node con este formato:
    {"finalizadoEn": "2026-11-02T14:10:00.000Z", "tarifaFinalCentavos": 297500,
     "multiplicador": "1.2500", ...}

    La hora se mide en `zona_horaria` (un ZoneInfo), porque "las 14 en UTC" y
    "las 11 de la mañana en Buenos Aires" son el mismo momento. Devuelve siempre
    las 24 franjas, aunque no tengan viajes.
    """
    cantidades = [0] * 24
    sumas_tarifas = [0] * 24
    multiplicadores = [[] for _ in range(24)]

    for viaje in viajes:
        instante = datetime.fromisoformat(viaje["finalizadoEn"].replace("Z", "+00:00"))
        hora = instante.astimezone(zona_horaria).hour

        cantidades[hora] += 1
        sumas_tarifas[hora] += viaje["tarifaFinalCentavos"]
        # El multiplicador llega como texto: Decimal para no perder precisión.
        multiplicadores[hora].append(Decimal(viaje["multiplicador"]))

    franjas = []
    for hora in range(24):
        promedio = None
        if multiplicadores[hora]:
            promedio = str(
                (sum(multiplicadores[hora]) / len(multiplicadores[hora])).quantize(
                    DOS_DECIMALES, ROUND_HALF_UP
                )
            )
        franjas.append(
            {
                "hora": hora,
                "viajesFinalizados": cantidades[hora],
                "sumaTarifasCentavos": sumas_tarifas[hora],
                "multiplicadorPromedio": promedio,
            }
        )
    return franjas
