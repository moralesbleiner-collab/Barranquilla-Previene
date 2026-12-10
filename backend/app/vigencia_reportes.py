"""Una sola regla de vigencia para los reportes ciudadanos.

La usan el motor de rutas seguras (qué reportes penalizan una ruta) y los mapas (qué reportes se pintan como activos),
para que nunca se penalice una ruta con un reporte que el mapa no muestra.

Un reporte está vigente si:
· su estado es «recibido» o «en_revision» (atendido y descartado ya no cuentan), y
· no ha pasado su ventana de vigencia desde que se creó: el agua de un arroyo o una calle inundada y el humo bajan en
  horas; un árbol caído o tierra que se mueve siguen ahí hasta que alguien los atiende, pero no indefinidamente.
"""
from __future__ import annotations

import hashlib
from datetime import datetime, timezone

ESTADOS_ACTIVOS = ("recibido", "en_revision")
VIGENCIA_H = {"encharcamiento": 12, "humo": 12, "arbol": 48, "tierra": 72}
VIGENCIA_DEFECTO_H = 72


def _creado(r: dict) -> datetime | None:
    texto = r.get("creado_en")
    if not texto:
        return None
    try:
        t = datetime.fromisoformat(str(texto))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def horas_desde(r: dict, ahora: datetime | None = None) -> float | None:
    t = _creado(r)
    if t is None:
        return None
    return ((ahora or datetime.now(timezone.utc)) - t).total_seconds() / 3600


def vigente(r: dict, ahora: datetime | None = None) -> bool:
    """¿El reporte sigue activo? Sin fecha de creación (solo en pruebas o datos en memoria) se toma como reciente."""
    if r.get("estado", "recibido") not in ESTADOS_ACTIVOS:
        return False
    h = horas_desde(r, ahora)
    return h is None or h <= VIGENCIA_H.get(r.get("tipo", ""), VIGENCIA_DEFECTO_H)


def vigentes(reportes: list[dict], ahora: datetime | None = None) -> list[dict]:
    ahora = ahora or datetime.now(timezone.utc)
    return [r for r in reportes if vigente(r, ahora)]


def id_publico(r: dict) -> str:
    """Identificador opaco para la vista ciudadana: el código del reporte sirve para seguirlo y no se expone."""
    base = r.get("codigo") or f"{r.get('lat')},{r.get('lon')},{r.get('tipo')},{r.get('creado_en')}"
    return "RV-" + hashlib.sha256(str(base).encode()).hexdigest()[:8].upper()
