"""Tests de la función pura del simulador de reglas del multiplicador."""

from decimal import Decimal

from app.simulador import simular_regla


def viaje(tarifa, multiplicador):
    return {"tarifaFinalCentavos": tarifa, "multiplicador": multiplicador}


def test_sin_viajes_devuelve_todo_en_cero():
    resultado = simular_regla([], piso=Decimal("1.00"), tope=Decimal("2.00"))

    assert resultado["viajes"] == 0
    assert resultado["viajesAfectados"] == 0
    assert resultado["diferenciaCentavos"] == 0
    assert resultado["real"] == {"recaudacionCentavos": 0, "multiplicadorPromedio": None}
    assert resultado["simulado"] == {"recaudacionCentavos": 0, "multiplicadorPromedio": None}


def test_un_tope_baja_la_tarifa_de_los_viajes_que_lo_superan():
    # Base 1000 centavos; con multiplicador 2.50 cobró 2500. Con tope 2.00 habría cobrado 2000.
    resultado = simular_regla([viaje(2500, "2.5000")], tope=Decimal("2.00"))

    assert resultado["viajesAfectados"] == 1
    assert resultado["real"]["recaudacionCentavos"] == 2500
    assert resultado["simulado"]["recaudacionCentavos"] == 2000
    assert resultado["diferenciaCentavos"] == -500
    assert resultado["real"]["multiplicadorPromedio"] == "2.50"
    assert resultado["simulado"]["multiplicadorPromedio"] == "2.00"


def test_un_piso_sube_la_tarifa_de_los_viajes_por_debajo():
    resultado = simular_regla([viaje(1000, "1.0000")], piso=Decimal("1.50"))

    assert resultado["simulado"]["recaudacionCentavos"] == 1500
    assert resultado["diferenciaCentavos"] == 500


def test_los_viajes_dentro_del_rango_no_cambian():
    resultado = simular_regla(
        [viaje(1500, "1.5000")], piso=Decimal("1.00"), tope=Decimal("2.00")
    )

    assert resultado["viajesAfectados"] == 0
    assert resultado["diferenciaCentavos"] == 0


def test_combina_varios_viajes_y_redondea_al_centavo():
    viajes = [viaje(2500, "2.5000"), viaje(1000, "1.0000"), viaje(333, "1.3300")]
    resultado = simular_regla(viajes, piso=Decimal("1.20"), tope=Decimal("2.00"))

    # 2500 -> 2000 ; 1000 -> 1200 ; 333 (base 250.37) con 1.33 queda igual (dentro del rango).
    assert resultado["viajes"] == 3
    assert resultado["viajesAfectados"] == 2
    assert resultado["real"]["recaudacionCentavos"] == 3833
    assert resultado["simulado"]["recaudacionCentavos"] == 3533
    assert resultado["diferenciaCentavos"] == -300


def test_redondea_hacia_arriba_en_la_mitad():
    # 5 * 1.5 / 1.0 = 7.5 -> 8 centavos.
    resultado = simular_regla([viaje(5, "1.0000")], piso=Decimal("1.50"))

    assert resultado["simulado"]["recaudacionCentavos"] == 8
