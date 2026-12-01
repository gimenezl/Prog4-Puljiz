from django.utils.dateparse import parse_datetime

from .errores import DatosInvalidos


def leer_fecha(texto):
    """Convierte un texto ISO-8601 con zona horaria en fecha, o devuelve None."""
    if not texto:
        return None
    # En una URL, un "+" sin codificar llega como espacio; en una fecha válida
    # nunca hay espacios, así que lo restituimos.
    texto = texto.replace(" ", "+")
    try:
        fecha = parse_datetime(texto)
    except ValueError:
        return None
    # Sin zona horaria la misma fecha significaría otra hora: se rechaza.
    if fecha is None or fecha.tzinfo is None:
        return None
    return fecha


def leer_rango(request):
    """Lee `desde` y `hasta` de la consulta o levanta DatosInvalidos (400)."""
    desde = leer_fecha(request.query_params.get("desde"))
    hasta = leer_fecha(request.query_params.get("hasta"))

    if desde is None or hasta is None:
        raise DatosInvalidos(
            "Hay que indicar desde y hasta en ISO-8601 con zona horaria (por ejemplo 2026-11-01T00:00:00Z)."
        )
    if desde >= hasta:
        raise DatosInvalidos("desde tiene que ser anterior a hasta.")

    return desde, hasta
