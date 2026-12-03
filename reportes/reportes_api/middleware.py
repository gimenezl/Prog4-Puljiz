import json
import logging
import time

from .contexto import (
    fijar_id_de_pedido,
    normalizar_id_de_pedido,
    olvidar_id_de_pedido,
)

registro = logging.getLogger("reportes.pedidos")

# Igual que en Node: los chequeos de salud no se registran, para no llenar el log.
RUTAS_SIN_LOG = {"/health"}


class IdDePedidoMiddleware:
    """Le da un id a cada pedido y escribe una línea de log por pedido.

    1. Si el cliente manda un X-Request-Id con formato seguro, lo respeta.
       Si no, genera uno nuevo.
    2. Deja el id disponible durante todo el pedido (contexto.py).
    3. Lo devuelve en el header X-Request-Id de la respuesta.
    4. Al terminar, escribe un log JSON con método, ruta, estado, duración e id.
       No se registra la query ni la credencial.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        id_de_pedido = normalizar_id_de_pedido(request.headers.get("X-Request-Id"))
        token = fijar_id_de_pedido(id_de_pedido)
        inicio = time.perf_counter()

        try:
            respuesta = self.get_response(request)
        finally:
            olvidar_id_de_pedido(token)

        respuesta["X-Request-Id"] = id_de_pedido

        if request.path not in RUTAS_SIN_LOG:
            duracion_ms = round((time.perf_counter() - inicio) * 1000, 1)
            registro.info(
                json.dumps(
                    {
                        "msg": "pedido",
                        "idPedido": id_de_pedido,
                        "metodo": request.method,
                        "ruta": request.path,
                        "estado": respuesta.status_code,
                        "duracionMs": duracion_ms,
                    }
                )
            )

        return respuesta
