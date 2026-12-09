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


# --- Medidas aproximadas en metros (proyección equirectangular local: suficiente a escala de barrio) -------------

_R = 6_371_000.0


def _xy(lon: float, lat: float, lat0: float) -> tuple[float, float]:
    import math
    return (math.radians(lon) * _R * math.cos(math.radians(lat0)), math.radians(lat) * _R)


def longitud_m(linea: list) -> float:
    import math
    if len(linea) < 2:
        return 0.0
    lat0 = sum(p[1] for p in linea) / len(linea)
    pts = [_xy(p[0], p[1], lat0) for p in linea]
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))


def longitud_dentro_m(linea: list, geometria: dict, pasos: int = 50) -> float:
    """Longitud del tramo de la línea que cae dentro del polígono (muestreo de cada segmento)."""
    total = 0.0
    for a, b in zip(linea, linea[1:]):
        dentro = sum(contiene(geometria, a[0] + (b[0] - a[0]) * (k + 0.5) / pasos,
                              a[1] + (b[1] - a[1]) * (k + 0.5) / pasos) for k in range(pasos))
        total += longitud_m([a, b]) * dentro / pasos
    return total


def area_ha(geometria: dict) -> float:
    """Área del polígono (anillo exterior menos huecos) en hectáreas."""
    poligonos = [geometria["coordinates"]] if geometria.get("type") == "Polygon" else geometria.get("coordinates", [])
    total = 0.0
    for poligono in poligonos:
        for k, anillo in enumerate(poligono):
            lat0 = sum(p[1] for p in anillo) / max(1, len(anillo))
            pts = [_xy(p[0], p[1], lat0) for p in anillo]
            a = abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]))) / 2
            total += a if k == 0 else -a
    return total / 10_000


def distancia_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Aproximación equirectangular: suficiente para distancias de cientos de metros."""
    import math
    x = math.radians(lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2))
    y = math.radians(lat2 - lat1)
    return _R * math.hypot(x, y)
