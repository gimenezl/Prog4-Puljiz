"""Tests del servicio que calcula y guarda el reporte (con un Node simulado)."""

from datetime import datetime, timezone
from decimal import Decimal

import pytest

from reportes_api.cliente_node import NodeNoDisponible
from reportes_api.models import Reporte
from reportes_api.servicio_reportes import actualizar_reporte

pytestmark = pytest.mark.django_db

DESDE = datetime(2026, 11, 1, tzinfo=timezone.utc)
HASTA = datetime(2026, 11, 8, tzinfo=timezone.utc)


class NodeSimulado:
    """Reemplaza al cliente real: devuelve viajes fijos o falla como Node caído."""

    def __init__(self, viajes=None, error=None):
        self.viajes = viajes or []
        self.error = error
        self.pedidos = []

    def viajes_finalizados(self, zona_id, desde, hasta):
        self.pedidos.append((zona_id, desde, hasta))
        if self.error:
            raise self.error
        return self.viajes


VIAJES_DEL_CONTRATO = [
    {"duracionS": 840, "tarifaFinalCentavos": 297500, "multiplicador": "1.2500"},
    {"duracionS": 900, "tarifaFinalCentavos": 214500, "multiplicador": "1.0000"},
    {"duracionS": 975, "tarifaFinalCentavos": 300000, "multiplicador": "1.2500"},
]


def test_calcula_y_guarda_el_reporte():
    node = NodeSimulado(VIAJES_DEL_CONTRATO)

    reporte = actualizar_reporte("zona-centro", DESDE, HASTA, node)

    assert reporte.viajes_finalizados == 3
    assert reporte.suma_tarifas_centavos == 812000
    assert reporte.duracion_promedio_s == 905
    assert reporte.multiplicador_promedio == Decimal("1.17")
    assert reporte.porcentaje_con_multiplicador == 66.7
    assert Reporte.objects.count() == 1


def test_le_pide_a_node_el_rango_en_iso_8601_con_zona_horaria():
    node = NodeSimulado(VIAJES_DEL_CONTRATO)

    actualizar_reporte("zona-centro", DESDE, HASTA, node)

    assert node.pedidos == [
        ("zona-centro", "2026-11-01T00:00:00+00:00", "2026-11-08T00:00:00+00:00")
    ]


def test_actualizar_de_nuevo_reemplaza_el_reporte_de_la_zona():
    actualizar_reporte("zona-centro", DESDE, HASTA, NodeSimulado(VIAJES_DEL_CONTRATO))

    actualizar_reporte("zona-centro", DESDE, HASTA, NodeSimulado(VIAJES_DEL_CONTRATO[:1]))

    assert Reporte.objects.count() == 1
    assert Reporte.objects.get(zona_id="zona-centro").viajes_finalizados == 1


def test_sin_viajes_guarda_un_reporte_con_promedios_vacios():
    reporte = actualizar_reporte("zona-centro", DESDE, HASTA, NodeSimulado([]))

    assert reporte.viajes_finalizados == 0
    assert reporte.multiplicador_promedio is None


def test_si_node_falla_se_conserva_el_reporte_anterior():
    actualizar_reporte("zona-centro", DESDE, HASTA, NodeSimulado(VIAJES_DEL_CONTRATO))
    node_caido = NodeSimulado(error=NodeNoDisponible("Node no respondió."))

    with pytest.raises(NodeNoDisponible):
        actualizar_reporte("zona-centro", DESDE, HASTA, node_caido)

    assert Reporte.objects.get(zona_id="zona-centro").viajes_finalizados == 3
