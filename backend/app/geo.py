"""Geometría mínima sin dependencias: punto en polígono (GeoJSON Polygon y MultiPolygon, con huecos)."""
from __future__ import annotations

Caja = tuple[float, float, float, float]  # lon_min, lat_min, lon_max, lat_max


def _en_anillo(lon: float, lat: float, anillo: list) -> bool:
    """Ray casting: cuenta cuántas aristas del anillo cruza un rayo horizontal hacia el este."""
    dentro = False
    n = len(anillo)
    j = n - 1
    for i in range(n):
        xi, yi = anillo[i][0], anillo[i][1]
        xj, yj = anillo[j][0], anillo[j][1]
        if (yi > lat) != (yj > lat):
            x_corte = xi + (lat - yi) * (xj - xi) / (yj - yi)
            if lon < x_corte:
                dentro = not dentro
        j = i
    return dentro


def _en_poligono(lon: float, lat: float, anillos: list) -> bool:
    if not anillos or not _en_anillo(lon, lat, anillos[0]):
        return False
    return not any(_en_anillo(lon, lat, hueco) for hueco in anillos[1:])


def contiene(geometria: dict, lon: float, lat: float) -> bool:
    tipo = geometria.get("type")
    if tipo == "Polygon":
        return _en_poligono(lon, lat, geometria["coordinates"])
    if tipo == "MultiPolygon":
        return any(_en_poligono(lon, lat, p) for p in geometria["coordinates"])
    return False


def caja(geometria: dict) -> Caja:
    puntos: list = []
    tipo = geometria.get("type")
    poligonos = [geometria["coordinates"]] if tipo == "Polygon" else geometria.get("coordinates", [])
    for poligono in poligonos:
        for anillo in poligono:
            puntos.extend(anillo)
    if not puntos:
        return (0.0, 0.0, 0.0, 0.0)
    lons = [p[0] for p in puntos]
    lats = [p[1] for p in puntos]
    return (min(lons), min(lats), max(lons), max(lats))


def en_caja(c: Caja, lon: float, lat: float) -> bool:
    return c[0] <= lon <= c[2] and c[1] <= lat <= c[3]
