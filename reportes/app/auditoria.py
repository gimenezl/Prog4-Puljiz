"""Auditoría de precios sobre viajes finalizados.

Función pura, como el resto de app/: no usa la API, la base ni Node. Busca
viajes con datos que no deberían existir (un multiplicador fuera de los
límites configurados, una tarifa o una duración que no son positivas) para
que alguien los revise. No corrige nada.
"""

from decimal import Decimal, InvalidOperation

MULTIPLICADOR_FUERA_DE_RANGO = "MULTIPLICADOR_FUERA_DE_RANGO"
TARIFA_NO_POSITIVA = "TARIFA_NO_POSITIVA"
DURACION_NO_POSITIVA = "DURACION_NO_POSITIVA"
DATO_INVALIDO = "DATO_INVALIDO"


def auditar_viajes(viajes, minimo, maximo):
    """Revisa cada viaje y devuelve las anomalías encontradas.

    `minimo` y `maximo` son Decimal: los límites del multiplicador. Un mismo
    viaje puede aparecer más de una vez si tiene más de un problema.
    """
    anomalias = []

    for viaje in viajes:
        viaje_id = viaje.get("id")

        def anotar(tipo, detalle):
            anomalias.append({"viajeId": viaje_id, "tipo": tipo, "detalle": detalle})

        try:
            multiplicador = Decimal(viaje["multiplicador"])
            tarifa = viaje["tarifaFinalCentavos"]
            duracion = viaje["duracionS"]
        except (KeyError, TypeError, InvalidOperation):
            anotar(DATO_INVALIDO, "Faltan datos del viaje o no tienen el formato esperado.")
            continue

        if multiplicador < minimo or multiplicador > maximo:
            anotar(
                MULTIPLICADOR_FUERA_DE_RANGO,
                f"Multiplicador {multiplicador:.2f} fuera del rango {minimo:.2f} a {maximo:.2f}.",
            )
        if tarifa <= 0:
            anotar(TARIFA_NO_POSITIVA, f"Tarifa final de {tarifa} centavos.")
        if duracion <= 0:
            anotar(DURACION_NO_POSITIVA, f"Duración de {duracion} segundos.")

    resumen = {}
    for anomalia in anomalias:
        resumen[anomalia["tipo"]] = resumen.get(anomalia["tipo"], 0) + 1

    return {
        "viajesRevisados": len(viajes),
        "viajesConAnomalias": len({a["viajeId"] for a in anomalias}),
        "resumen": resumen,
        "anomalias": anomalias,
    }
