"""Red peatonal de OpenStreetMap para anclar pines a la calle y detectar vías arteriales.

Problema que resuelve: si se le da a Mapbox la coordenada de un pin que cae dentro de una manzana, Mapbox la ajusta a la
vía «caminable» más cercana, que a veces es un sendero interno de un predio cerrado (una base, una bodega) al otro
lado de una avenida. La ruta empezaba ahí y luego pasaba por encima del pin.

Aquí el pin se proyecta en perpendicular sobre la calle de barrio más cercana (residencial, terciaria, secundaria,
primaria, peatonal…), sin vías rápidas (trunk: Vía 40, Circunvalar), sin vías de servicio internas y sin senderos. Ese
punto es el que se envía al proveedor de rutas; la línea dibujada une el pin con él en ángulo recto.
"""
from __future__ import annotations

import json
import math
import os
import threading
from pathlib import Path

from . import ayuda as A
from .geo import distancia_m

CLASES_CALLE = {"residential", "secondary", "tertiary", "unclassified", "primary", "pedestrian", "living_street",
                "road", "tertiary_link", "secondary_link", "primary_link"}
CLASES_ARTERIAL = {"trunk", "trunk_link", "motorway", "motorway_link"}
MAX_ANCLA_M = 150.0  # un pin a más de 150 m de toda calle no está en tierra firme urbana (río, puerto, lote cerrado)


class RedPeatonal:
    def __init__(self, calles: dict | None):
        self.segs: list[tuple[tuple[float, float], tuple[float, float]]] = []
        self.arteriales: list[tuple[tuple[float, float], tuple[float, float]]] = []
        self.rej = A._Rejilla()
        self.rej_art = A._Rejilla()
        if not calles:
            return
        clases, nodos = calles.get("clases", []), calles.get("nodos", [])
        for clase, _puente, idx in calles.get("vias", []):
            nombre = clases[clase] if clase < len(clases) else ""
            destino, rej = ((self.segs, self.rej) if nombre in CLASES_CALLE else
                            (self.arteriales, self.rej_art) if nombre in CLASES_ARTERIAL else (None, None))
            if destino is None:
                continue
            for u, v in zip(idx, idx[1:]):
                a, b = tuple(nodos[u]), tuple(nodos[v])
                rej.agregar_caja(len(destino), min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]))
                destino.append((a, b))

    @property
    def vacia(self) -> bool:
        return not self.segs

    def anclar(self, lat: float, lon: float, max_m: float = MAX_ANCLA_M) -> tuple[float, float, float] | None:
        """Punto más cercano sobre una calle de barrio: (lat, lon, metros desde el pin), o None si no hay ninguna."""
        if self.vacia:
            return None
        k = math.cos(math.radians(lat))
        mejor: tuple[float, float, float] | None = None
        for s in self.rej.cerca(lon, lat, max_m):
            (x0, y0), (x1, y1) = self.segs[s]
            # Proyección en un plano local (lon escalada por cos(lat)).
            ax, ay, bx, by = (x0 - lon) * k, y0 - lat, (x1 - lon) * k, y1 - lat
            dx, dy = bx - ax, by - ay
            largo2 = dx * dx + dy * dy
            t = 0.0 if largo2 == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / largo2))
            px, py = lon + (ax + t * dx) / k, lat + ay + t * dy
            d = distancia_m(lat, lon, py, px)
            if d <= max_m and (mejor is None or d < mejor[2]):
                mejor = (py, px, d)
        return mejor

    def cruza_arterial(self, a: tuple[float, float], b: tuple[float, float]) -> bool:
        """¿El tramo recto entre a y b (lat, lon) corta una vía rápida? Indica que quedan a lados opuestos."""
        p, q = (a[1], a[0]), (b[1], b[0])
        cand = self.rej_art.en_caja(min(p[0], q[0]), min(p[1], q[1]), max(p[0], q[0]), max(p[1], q[1]))
        return any(A._cruzan(p, q, *self.arteriales[s]) for s in cand)


_RED: dict[str, RedPeatonal] = {}
_LOCK = threading.Lock()


def red() -> RedPeatonal:
    """Red de la carpeta de ayuda vigente (PREVIENE_AYUDA), cargada una vez por carpeta."""
    from . import db
    en_base = not os.environ.get("PREVIENE_AYUDA") and db.activo()
    ruta = Path(os.environ.get("PREVIENE_AYUDA") or A.DIR_DEFECTO) / "calles.json"
    clave = "postgresql" if en_base else str(ruta)
    r = _RED.get(clave)
    if r is None:
        with _LOCK:
            r = _RED.get(clave)
            if r is None:
                if en_base:  # red de calles desde capas_referencia
                    from .db.repositorio import capa
                    calles = capa(db.motor(), "calles_ayuda")
                else:
                    calles = json.loads(ruta.read_text(encoding="utf-8")) if ruta.exists() else None
                r = _RED[clave] = RedPeatonal(calles)
    return r
