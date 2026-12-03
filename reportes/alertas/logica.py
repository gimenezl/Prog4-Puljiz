from django.db import transaction
from django.utils import timezone

from app.auditoria import auditar_viajes

from .models import Alerta


class AlertaNoEncontrada(Exception):
    """No existe una alerta con ese id."""


class AlertaYaRevisada(Exception):
    """La alerta ya estaba revisada: solo se puede revisar una vez."""


def escanear_zona(zona_id, desde, hasta, cliente, minimo, maximo):
    """Busca anomalías de precio en los viajes de una zona y las guarda como alertas.

    1. Le pide los viajes a Node (`cliente`).
    2. Aplica la auditoría de app/auditoria.py.
    3. Guarda cada anomalía como alerta ABIERTA, salvo que ya exista una igual
       (mismo viaje y mismo tipo): así escanear dos veces no duplica nada.

    Si Node falla, el cliente levanta un error ANTES de tocar la base y no se
    guarda ninguna alerta.
    """
    viajes = cliente.viajes_finalizados(zona_id, desde.isoformat(), hasta.isoformat())
    auditoria = auditar_viajes(viajes, minimo, maximo)

    nuevas = 0
    existentes = 0
    sin_id = 0

    # Todo o nada: si algo falla a mitad de camino, no queda un escaneo a medias.
    with transaction.atomic():
        for anomalia in auditoria["anomalias"]:
            # Una alerta es por viaje: sin id de viaje no hay a qué atarla.
            if not anomalia["viajeId"]:
                sin_id += 1
                continue

            _, creada = Alerta.objects.get_or_create(
                viaje_id=anomalia["viajeId"],
                tipo=anomalia["tipo"],
                defaults={
                    "zona_id": zona_id,
                    "detalle": anomalia["detalle"],
                    "detectada_en": timezone.now(),
                },
            )
            if creada:
                nuevas += 1
            else:
                existentes += 1

    return {
        "viajesRevisados": auditoria["viajesRevisados"],
        "anomaliasEncontradas": len(auditoria["anomalias"]),
        "alertasNuevas": nuevas,
        "alertasYaExistentes": existentes,
        "anomaliasSinIdDeViaje": sin_id,
    }


def revisar_alerta(alerta_id, nota):
    """Pasa una alerta de ABIERTA a REVISADA, una sola vez.

    Es un único UPDATE con condición ("solo si sigue ABIERTA"): si dos personas
    la revisan a la vez, una sola gana y la otra recibe AlertaYaRevisada.
    """
    actualizadas = Alerta.objects.filter(pk=alerta_id, estado=Alerta.ABIERTA).update(
        estado=Alerta.REVISADA, revisada_en=timezone.now(), nota=nota
    )

    if actualizadas == 0:
        # No se actualizó nada: o no existe, o ya estaba revisada.
        if not Alerta.objects.filter(pk=alerta_id).exists():
            raise AlertaNoEncontrada(alerta_id)
        raise AlertaYaRevisada(alerta_id)

    return Alerta.objects.get(pk=alerta_id)
