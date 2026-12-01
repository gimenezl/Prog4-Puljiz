"""Simulador de reglas del multiplicador sobre viajes reales.

Función pura, como app/indicadores.py y app/analisis.py: no usa la API, la
base ni Node. Responde "¿qué habría pasado si el multiplicador hubiera tenido
este piso y este tope?" sobre los viajes que ya terminaron.

No repite el simulador de Node (que reproduce la demanda para recalcular el
multiplicador): acá el multiplicador de cada viaje ya está fijado y solo se
limita al rango [piso, tope].
"""

from decimal import ROUND_HALF_UP, Decimal

DOS_DECIMALES = Decimal("0.01")


def _texto(valor):
    return None if valor is None else str(valor.quantize(DOS_DECIMALES, ROUND_HALF_UP))


def _promedio(multiplicadores):
    if not multiplicadores:
        return None
    return _texto(sum(multiplicadores) / len(multiplicadores))


def simular_regla(viajes, piso=None, tope=None):
    """Recalcula la tarifa de cada viaje con el multiplicador limitado a [piso, tope].

    Cada viaje trae `tarifaFinalCentavos` y `multiplicador` (texto). La tarifa
    base se deduce como tarifa / multiplicador, así que la tarifa simulada es
    tarifa * nuevo_multiplicador / multiplicador, redondeada al centavo.
    `piso` y `tope` son Decimal o None (sin límite de ese lado).
    """
    recaudacion_real = 0
    recaudacion_simulada = 0
    reales = []
    simulados = []
    afectados = 0

    for viaje in viajes:
        tarifa = viaje["tarifaFinalCentavos"]
        real = Decimal(viaje["multiplicador"])

        nuevo = real
        if piso is not None and nuevo < piso:
            nuevo = piso
        if tope is not None and nuevo > tope:
            nuevo = tope

        if nuevo != real and real > 0:
            tarifa_nueva = int((Decimal(tarifa) * nuevo / real).quantize(Decimal("1"), ROUND_HALF_UP))
            afectados += 1
        else:
            nuevo = real
            tarifa_nueva = tarifa

        recaudacion_real += tarifa
        recaudacion_simulada += tarifa_nueva
        reales.append(real)
        simulados.append(nuevo)

    return {
        "viajes": len(reales),
        "viajesAfectados": afectados,
        "real": {
            "recaudacionCentavos": recaudacion_real,
            "multiplicadorPromedio": _promedio(reales),
        },
        "simulado": {
            "recaudacionCentavos": recaudacion_simulada,
            "multiplicadorPromedio": _promedio(simulados),
        },
        "diferenciaCentavos": recaudacion_simulada - recaudacion_real,
    }
