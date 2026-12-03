from django.db import models


class Alerta(models.Model):
    """Una anomalía de precio detectada en un viaje, con su estado de revisión.

    La detecta la auditoría (app/auditoria.py). Nace ABIERTA y una persona la
    pasa a REVISADA una sola vez. Es única por viaje y tipo: escanear de nuevo
    la misma zona no duplica alertas.
    """

    ABIERTA = "ABIERTA"
    REVISADA = "REVISADA"
    ESTADOS = [(ABIERTA, "Abierta"), (REVISADA, "Revisada")]

    # Identificadores tal como los da Node. No asumimos que sean UUID.
    viaje_id = models.CharField(max_length=64)
    zona_id = models.CharField(max_length=64)

    # Uno de los tipos de app/auditoria.py (por ejemplo MULTIPLICADOR_FUERA_DE_RANGO).
    tipo = models.CharField(max_length=40)
    detalle = models.CharField(max_length=255)

    estado = models.CharField(max_length=10, choices=ESTADOS, default=ABIERTA)
    detectada_en = models.DateTimeField()
    revisada_en = models.DateTimeField(null=True)
    nota = models.CharField(max_length=500, blank=True, default="")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["viaje_id", "tipo"], name="alerta_unica_por_viaje_y_tipo"),
        ]
