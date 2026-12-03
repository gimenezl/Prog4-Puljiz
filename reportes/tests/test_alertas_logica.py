"""Tests del servicio de alertas (con Node simulado)."""

from datetime import datetime, timezone
from decimal import Decimal

import pytest

from reportes_api.cliente_node import NodeNoDisponible
from alertas.models import Alerta
from alertas.logica import (
    AlertaNoEncontrada,
    AlertaYaRevisada,
    escanear_zona,
    revisar_alerta,
)

pytestmark = pytest.mark.django_db

DESDE = datetime(2026, 12, 1, tzinfo=timezone.utc)
HASTA = datetime(2026, 12, 8, tzinfo=timezone.utc)
MINIMO = Decimal("1.00")
MAXIMO = Decimal("2.00")


def viaje(id, multiplicador="1.2500", tarifa=1500, duracion=600):
    return {"id": id, "multiplicador": multiplicador, "tarifaFinalCentavos": tarifa, "duracionS": duracion}


class NodeSimulado:
    def __init__(self, viajes=None, error=None):
        self.viajes = viajes or []
        self.error = error

    def viajes_finalizados(self, zona_id, desde, hasta):
        if self.error:
            raise self.error
        return self.viajes


def escanear(node):
    return escanear_zona("zona-centro", DESDE, HASTA, node, MINIMO, MAXIMO)


def test_sin_anomalias_no_guarda_alertas():
    resultado = escanear(NodeSimulado([viaje("v1"), viaje("v2")]))

    assert resultado["viajesRevisados"] == 2
    assert resultado["alertasNuevas"] == 0
    assert Alerta.objects.count() == 0


def test_guarda_una_alerta_abierta_por_cada_anomalia():
    node = NodeSimulado([viaje("v1"), viaje("v2", multiplicador="3.0000"), viaje("v3", tarifa=0)])

    resultado = escanear(node)

    assert resultado["anomaliasEncontradas"] == 2
    assert resultado["alertasNuevas"] == 2
    alertas = {a.viaje_id: a for a in Alerta.objects.all()}
    assert alertas["v2"].tipo == "MULTIPLICADOR_FUERA_DE_RANGO"
    assert alertas["v3"].tipo == "TARIFA_NO_POSITIVA"
    assert alertas["v2"].estado == Alerta.ABIERTA
    assert alertas["v2"].zona_id == "zona-centro"


def test_escanear_dos_veces_no_duplica_las_alertas():
    node = NodeSimulado([viaje("v2", multiplicador="3.0000")])

    escanear(node)
    segundo = escanear(node)

    assert segundo["alertasNuevas"] == 0
    assert segundo["alertasYaExistentes"] == 1
    assert Alerta.objects.count() == 1


def test_un_viaje_con_dos_problemas_genera_dos_alertas():
    escanear(NodeSimulado([viaje("v1", multiplicador="3.0000", tarifa=0)]))

    assert Alerta.objects.filter(viaje_id="v1").count() == 2


def test_las_anomalias_sin_id_de_viaje_se_cuentan_pero_no_se_guardan():
    resultado = escanear(NodeSimulado([{"tarifaFinalCentavos": 10, "duracionS": 5}]))

    assert resultado["anomaliasSinIdDeViaje"] == 1
    assert Alerta.objects.count() == 0


def test_si_node_falla_no_se_guarda_ninguna_alerta():
    with pytest.raises(NodeNoDisponible):
        escanear(NodeSimulado(error=NodeNoDisponible("sin respuesta")))

    assert Alerta.objects.count() == 0


def alerta_abierta():
    escanear(NodeSimulado([viaje("v2", multiplicador="3.0000")]))
    return Alerta.objects.get(viaje_id="v2")


def test_revisar_pasa_la_alerta_a_revisada_con_su_nota():
    alerta = alerta_abierta()

    revisada = revisar_alerta(alerta.id, "Era una promoción puntual.")

    assert revisada.estado == Alerta.REVISADA
    assert revisada.nota == "Era una promoción puntual."
    assert revisada.revisada_en is not None


def test_revisar_dos_veces_la_misma_alerta_se_rechaza_y_conserva_la_primera_nota():
    alerta = alerta_abierta()
    revisar_alerta(alerta.id, "Primera nota")

    with pytest.raises(AlertaYaRevisada):
        revisar_alerta(alerta.id, "Segunda nota")

    assert Alerta.objects.get(pk=alerta.id).nota == "Primera nota"


def test_revisar_una_alerta_que_no_existe_se_rechaza():
    with pytest.raises(AlertaNoEncontrada):
        revisar_alerta(9999, "nota")
