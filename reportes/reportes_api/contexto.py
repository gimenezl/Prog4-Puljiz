import re
import uuid
from contextvars import ContextVar

# Mismo formato que acepta Node (src/infrastructure/context/request-id.js):
# letras, números y . _ : - , de 1 a 128 caracteres.
PATRON_ID_DE_PEDIDO = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")

# Guarda el id del pedido que se está atendiendo. Es el equivalente en Python
# del AsyncLocalStorage de Node: cualquier código llamado durante el pedido
# (por ejemplo, el cliente que le habla a Node) puede leerlo sin recibirlo por parámetro.
_id_del_pedido = ContextVar("id_del_pedido", default=None)


def normalizar_id_de_pedido(valor):
    """Usa el id recibido si tiene un formato seguro; si no, genera uno nuevo."""
    if isinstance(valor, str) and PATRON_ID_DE_PEDIDO.match(valor):
        return valor
    return str(uuid.uuid4())


def fijar_id_de_pedido(valor):
    """Guarda el id del pedido actual. Devuelve un token para volver a dejarlo como estaba."""
    return _id_del_pedido.set(valor)


def olvidar_id_de_pedido(token):
    _id_del_pedido.reset(token)


def id_de_pedido_actual():
    """Id del pedido que se está atendiendo, o None si no hay ninguno."""
    return _id_del_pedido.get()
