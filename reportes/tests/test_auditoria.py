"""Tests de la función pura de auditoría de precios."""

from decimal import Decimal

from app.auditoria import (
    DATO_INVALIDO,
    DURACION_NO_POSITIVA,
    MULTIPLICADOR_FUERA_DE_RANGO,
    TARIFA_NO_POSITIVA,
    auditar_viajes,
)

MINIMO = Decimal("1.00")
MAXIMO = Decimal("2.00")


def viaje(id="v1", multiplicador="1.2500", tarifa=1500, duracion=600):
    return {
        "id": id,
        "multiplicador": multiplicador,
        "tarifaFinalCentavos": tarifa,
        "duracionS": duracion,
    }


def tipos(resultado):
    return [a["tipo"] for a in resultado["anomalias"]]


def test_sin_viajes_no_hay_anomalias():
    resultado = auditar_viajes([], MINIMO, MAXIMO)

    assert resultado == {"viajesRevisados": 0, "viajesConAnomalias": 0, "resumen": {}, "anomalias": []}


def test_un_viaje_normal_no_tiene_anomalias():
    resultado = auditar_viajes([viaje()], MINIMO, MAXIMO)

    assert resultado["viajesRevisados"] == 1
    assert resultado["anomalias"] == []


def test_los_limites_del_multiplicador_son_validos():
    viajes = [viaje("a", "1.0000"), viaje("b", "2.0000")]

    assert auditar_viajes(viajes, MINIMO, MAXIMO)["anomalias"] == []


def test_detecta_un_multiplicador_por_encima_del_maximo():
    resultado = auditar_viajes([viaje("a", "2.5000")], MINIMO, MAXIMO)

    assert tipos(resultado) == [MULTIPLICADOR_FUERA_DE_RANGO]
    assert resultado["anomalias"][0]["viajeId"] == "a"
    assert "2.50" in resultado["anomalias"][0]["detalle"]


def test_detecta_un_multiplicador_por_debajo_del_minimo():
    resultado = auditar_viajes([viaje("a", "0.8000")], MINIMO, MAXIMO)

    assert tipos(resultado) == [MULTIPLICADOR_FUERA_DE_RANGO]


def test_detecta_tarifa_y_duracion_no_positivas():
    resultado = auditar_viajes([viaje("a", tarifa=0, duracion=-5)], MINIMO, MAXIMO)

    assert tipos(resultado) == [TARIFA_NO_POSITIVA, DURACION_NO_POSITIVA]


def test_un_viaje_con_varios_problemas_aparece_varias_veces_pero_se_cuenta_una_vez():
    resultado = auditar_viajes([viaje("a", "3.0000", tarifa=0)], MINIMO, MAXIMO)

    assert len(resultado["anomalias"]) == 2
    assert resultado["viajesConAnomalias"] == 1
    assert resultado["resumen"] == {MULTIPLICADOR_FUERA_DE_RANGO: 1, TARIFA_NO_POSITIVA: 1}


def test_datos_faltantes_o_con_formato_invalido_se_marcan_sin_romper():
    viajes = [
        {"id": "a", "tarifaFinalCentavos": 1000, "duracionS": 60},  # falta multiplicador
        viaje("b", multiplicador="mucho"),
        viaje("c"),
    ]

    resultado = auditar_viajes(viajes, MINIMO, MAXIMO)

    assert tipos(resultado) == [DATO_INVALIDO, DATO_INVALIDO]
    assert resultado["viajesRevisados"] == 3
    assert resultado["viajesConAnomalias"] == 2
