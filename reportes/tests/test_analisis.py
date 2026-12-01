"""Tests del análisis de demanda por hora (función pura, sin Node ni Django)."""

from zoneinfo import ZoneInfo

from app.analisis import calcular_demanda_por_hora

BUENOS_AIRES = ZoneInfo("America/Argentina/Buenos_Aires")


def viaje(finalizado_en, tarifa=100000, multiplicador="1.0000"):
    return {
        "finalizadoEn": finalizado_en,
        "tarifaFinalCentavos": tarifa,
        "multiplicador": multiplicador,
    }


def test_devuelve_siempre_las_24_franjas_aunque_no_haya_viajes():
    franjas = calcular_demanda_por_hora([], BUENOS_AIRES)

    assert [f["hora"] for f in franjas] == list(range(24))
    assert all(f["viajesFinalizados"] == 0 for f in franjas)
    assert all(f["multiplicadorPromedio"] is None for f in franjas)


def test_la_hora_se_mide_en_la_zona_horaria_pedida():
    # 14:10 UTC son las 11:10 en Buenos Aires (UTC-3).
    franjas = calcular_demanda_por_hora([viaje("2026-11-02T14:10:00.000Z")], BUENOS_AIRES)

    assert franjas[11]["viajesFinalizados"] == 1
    assert franjas[14]["viajesFinalizados"] == 0


def test_un_viaje_cerca_de_la_medianoche_cae_en_la_hora_local_correcta():
    # 02:30 UTC son las 23:30 del día anterior en Buenos Aires.
    franjas = calcular_demanda_por_hora([viaje("2026-11-03T02:30:00.000Z")], BUENOS_AIRES)

    assert franjas[23]["viajesFinalizados"] == 1


def test_agrupa_cantidad_tarifas_y_multiplicador_promedio_por_hora():
    viajes = [
        viaje("2026-11-02T14:10:00.000Z", tarifa=297500, multiplicador="1.2500"),
        viaje("2026-11-03T14:50:00.000Z", tarifa=200000, multiplicador="1.0000"),
        viaje("2026-11-03T20:00:00.000Z", tarifa=150000, multiplicador="2.0000"),
    ]

    franjas = calcular_demanda_por_hora(viajes, BUENOS_AIRES)

    assert franjas[11] == {
        "hora": 11,
        "viajesFinalizados": 2,
        "sumaTarifasCentavos": 497500,
        "multiplicadorPromedio": "1.13",
    }
    assert franjas[17]["viajesFinalizados"] == 1
    assert franjas[17]["multiplicadorPromedio"] == "2.00"
