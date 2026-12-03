"""Tests de los endpoints de alertas (con Node simulado)."""

from datetime import datetime, timezone

import pytest
from rest_framework.test import APIClient

from alertas import views
from alertas.models import Alerta
from reportes_api.cliente_node import NodeNoDisponible

pytestmark = pytest.mark.django_db

TOKEN = "token-de-prueba"
CABECERA = {"HTTP_AUTHORIZATION": f"Bearer {TOKEN}"}
CUERPO = {
    "zonaId": "zona-centro",
    "desde": "2026-11-01T00:00:00Z",
    "hasta": "2026-11-08T00:00:00Z",
}

VIAJES = [
    {"id": "v1", "duracionS": 840, "tarifaFinalCentavos": 2500, "multiplicador": "1.2500"},
    {"id": "v2", "duracionS": 900, "tarifaFinalCentavos": 9000, "multiplicador": "3.0000"},
]


class NodeSimulado:
    def __init__(self, viajes=None, error=None):
        self.viajes = viajes or []
        self.error = error
        self.pedidos = []

    def viajes_finalizados(self, zona_id, desde, hasta):
        self.pedidos.append((zona_id, desde, hasta))
        if self.error:
            raise self.error
        return self.viajes


@pytest.fixture
def cliente(settings):
    settings.REPORTES_SERVICE_TOKEN = TOKEN
    settings.REPORTES_MULTIPLICADOR_MIN = "1.00"
    settings.REPORTES_MULTIPLICADOR_MAX = "2.00"
    return APIClient()


@pytest.fixture
def con_node(monkeypatch):
    def _usar(node):
        monkeypatch.setattr(views, "crear_cliente_node", lambda: node)
        return node

    return _usar


def crear_alerta(viaje_id="v2", zona_id="zona-centro", estado=Alerta.ABIERTA, hora=10):
    return Alerta.objects.create(
        viaje_id=viaje_id,
        zona_id=zona_id,
        tipo="MULTIPLICADOR_FUERA_DE_RANGO",
        detalle="Multiplicador 3.00 fuera del rango 1.00 a 2.00.",
        estado=estado,
        detectada_en=datetime(2026, 11, 3, hora, 0, tzinfo=timezone.utc),
    )


# --- sin credencial ---------------------------------------------------------


def test_los_tres_endpoints_exigen_credencial(cliente):
    assert cliente.post("/alertas/escanear", CUERPO, format="json").status_code == 401
    assert cliente.get("/alertas").status_code == 401
    assert cliente.post("/alertas/1/revisar", {"nota": "x"}, format="json").status_code == 401


# --- POST /alertas/escanear -------------------------------------------------


def test_escanear_guarda_las_alertas_y_responde_el_resumen(cliente, con_node):
    node = con_node(NodeSimulado(VIAJES))

    respuesta = cliente.post("/alertas/escanear", CUERPO, format="json", **CABECERA)

    assert respuesta.status_code == 200
    datos = respuesta.json()
    assert datos["zonaId"] == "zona-centro"
    assert datos["viajesRevisados"] == 2
    assert datos["alertasNuevas"] == 1
    assert Alerta.objects.get().viaje_id == "v2"
    # Node recibe las fechas en ISO-8601, no objetos datetime.
    assert node.pedidos == [("zona-centro", "2026-11-01T00:00:00+00:00", "2026-11-08T00:00:00+00:00")]


def test_escanear_dos_veces_no_duplica(cliente, con_node):
    con_node(NodeSimulado(VIAJES))

    cliente.post("/alertas/escanear", CUERPO, format="json", **CABECERA)
    segunda = cliente.post("/alertas/escanear", CUERPO, format="json", **CABECERA)

    assert segunda.json()["alertasNuevas"] == 0
    assert segunda.json()["alertasYaExistentes"] == 1
    assert Alerta.objects.count() == 1


@pytest.mark.parametrize(
    "cambios",
    [
        {"zonaId": None},
        {"desde": None},
        {"hasta": "no-es-una-fecha"},
        {"desde": "2026-11-09T00:00:00Z"},
    ],
)
def test_escanear_con_datos_invalidos_responde_400(cliente, con_node, cambios):
    con_node(NodeSimulado(VIAJES))
    cuerpo = {**CUERPO, **cambios}
    cuerpo = {k: v for k, v in cuerpo.items() if v is not None}

    respuesta = cliente.post("/alertas/escanear", cuerpo, format="json", **CABECERA)

    assert respuesta.status_code == 400
    assert respuesta.json()["error"]["codigo"] == "DATOS_INVALIDOS"
    assert Alerta.objects.count() == 0


def test_escanear_con_node_caido_responde_503_y_no_guarda(cliente, con_node):
    con_node(NodeSimulado(error=NodeNoDisponible("sin respuesta")))

    respuesta = cliente.post("/alertas/escanear", CUERPO, format="json", **CABECERA)

    assert respuesta.status_code == 503
    assert respuesta.json()["error"]["codigo"] == "SERVICIO_NO_DISPONIBLE"
    assert Alerta.objects.count() == 0


# --- GET /alertas -----------------------------------------------------------


def test_listar_devuelve_las_mas_nuevas_primero(cliente):
    crear_alerta("v1", hora=9)
    crear_alerta("v2", hora=11)

    respuesta = cliente.get("/alertas", **CABECERA)

    assert respuesta.status_code == 200
    datos = respuesta.json()
    assert datos["cantidad"] == 2
    assert [a["viajeId"] for a in datos["alertas"]] == ["v2", "v1"]
    primera = datos["alertas"][0]
    assert primera["estado"] == "ABIERTA"
    assert primera["revisadaEn"] is None
    assert primera["detectadaEn"].endswith("Z")


def test_listar_filtra_por_estado_y_por_zona(cliente):
    crear_alerta("v1", zona_id="zona-centro", estado=Alerta.ABIERTA)
    crear_alerta("v2", zona_id="zona-centro", estado=Alerta.REVISADA)
    crear_alerta("v3", zona_id="zona-norte", estado=Alerta.ABIERTA)

    abiertas = cliente.get("/alertas?estado=ABIERTA", **CABECERA).json()
    del_centro = cliente.get("/alertas?zonaId=zona-centro", **CABECERA).json()
    ambas = cliente.get("/alertas?estado=ABIERTA&zonaId=zona-centro", **CABECERA).json()

    assert {a["viajeId"] for a in abiertas["alertas"]} == {"v1", "v3"}
    assert {a["viajeId"] for a in del_centro["alertas"]} == {"v1", "v2"}
    assert [a["viajeId"] for a in ambas["alertas"]] == ["v1"]


def test_listar_con_estado_invalido_responde_400(cliente):
    respuesta = cliente.get("/alertas?estado=CERRADA", **CABECERA)

    assert respuesta.status_code == 400
    assert respuesta.json()["error"]["codigo"] == "DATOS_INVALIDOS"


def test_listar_sin_alertas_devuelve_lista_vacia(cliente):
    respuesta = cliente.get("/alertas", **CABECERA)

    assert respuesta.json() == {"cantidad": 0, "alertas": []}


# --- POST /alertas/{id}/revisar --------------------------------------------


def test_revisar_pasa_la_alerta_a_revisada(cliente):
    alerta = crear_alerta()

    respuesta = cliente.post(
        f"/alertas/{alerta.id}/revisar", {"nota": "  Era una promoción.  "}, format="json", **CABECERA
    )

    assert respuesta.status_code == 200
    datos = respuesta.json()
    assert datos["estado"] == "REVISADA"
    assert datos["nota"] == "Era una promoción."
    assert datos["revisadaEn"].endswith("Z")


def test_revisar_dos_veces_responde_409(cliente):
    alerta = crear_alerta()
    cliente.post(f"/alertas/{alerta.id}/revisar", {"nota": "Primera"}, format="json", **CABECERA)

    respuesta = cliente.post(f"/alertas/{alerta.id}/revisar", {"nota": "Segunda"}, format="json", **CABECERA)

    assert respuesta.status_code == 409
    assert respuesta.json()["error"]["codigo"] == "ALERTA_YA_REVISADA"
    assert Alerta.objects.get(pk=alerta.id).nota == "Primera"


def test_revisar_una_alerta_inexistente_responde_404(cliente):
    respuesta = cliente.post("/alertas/9999/revisar", {"nota": "x"}, format="json", **CABECERA)

    assert respuesta.status_code == 404
    assert respuesta.json()["error"]["codigo"] == "NO_ENCONTRADO"


@pytest.mark.parametrize("cuerpo", [{}, {"nota": ""}, {"nota": "   "}, {"nota": 5}, {"nota": "x" * 501}])
def test_revisar_con_nota_invalida_responde_400_y_no_cambia_nada(cliente, cuerpo):
    alerta = crear_alerta()

    respuesta = cliente.post(f"/alertas/{alerta.id}/revisar", cuerpo, format="json", **CABECERA)

    assert respuesta.status_code == 400
    assert Alerta.objects.get(pk=alerta.id).estado == Alerta.ABIERTA
