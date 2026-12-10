"""Cliente de Mapbox Directions y geometría de cruces con arroyos.

Lo usa el proveedor `MapboxRutas` (proveedores_rutas). La evaluación de seguridad está en ruta_segura, que no depende
del proveedor: la misma lógica sirve si mañana las rutas llegan de Google.
"""
from __future__ import annotations

import logging

import httpx

_log = logging.getLogger(__name__)

URL_DIRECTIONS = "https://api.mapbox.com/directions/v5/mapbox/{perfil}/{coordenadas}"
PERFILES = ("walking", "driving")
# En carro, driving-traffic: tiempos con el tráfico de este momento.
PERFIL_MAPBOX = {"walking": "walking", "driving": "driving-traffic"}
TIEMPO_ESPERA_S = 6.0


def _token() -> str:
    from .config_mapa import token_publico  # el mismo token público (pk.) que usa el mapa
    return token_publico() or ""


def directions(token: str, puntos: list[list[float]], perfil: str = "walking", alternativas: bool = True,
               transporte: httpx.BaseTransport | None = None) -> list[dict] | None:
    """Rutas de Mapbox Directions entre `puntos` ([lon, lat], del origen al destino, con puntos intermedios si los
    hay). None si no hay token, si Mapbox no responde o si no encuentra rutas."""
    if not token or perfil not in PERFILES:
        return None
    coordenadas = ";".join(f"{lon:.6f},{lat:.6f}" for lon, lat in puntos)
    params = {"geometries": "geojson", "overview": "full", "alternatives": "true" if alternativas else "false",
              "steps": "true", "access_token": token}
    try:
        with httpx.Client(timeout=TIEMPO_ESPERA_S, transport=transporte) as c:
            r = c.get(URL_DIRECTIONS.format(perfil=PERFIL_MAPBOX[perfil], coordenadas=coordenadas), params=params)
        r.raise_for_status()
        j = r.json()
    except (httpx.HTTPError, ValueError) as e:
        _log.warning("Mapbox Directions no respondió (%s); se usa la ruta local.", type(e).__name__)
        return None
    if j.get("code") != "Ok" or not j.get("routes"):
        return None
    return j["routes"]


def _cruces(linea: list, cauces: list[list[list[float]]]) -> int:
    """Veces que la línea corta un arroyo o cauce (intersección de segmentos, en grados: el área es pequeña)."""
    def corta(p1, p2, q1, q2) -> bool:
        def lado(a, b, c):
            return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        d1, d2, d3, d4 = lado(q1, q2, p1), lado(q1, q2, p2), lado(p1, p2, q1), lado(p1, p2, q2)
        return (d1 > 0) != (d2 > 0) and (d3 > 0) != (d4 > 0)

    lo = [min(p[0] for p in linea), max(p[0] for p in linea)]
    la = [min(p[1] for p in linea), max(p[1] for p in linea)]
    n = 0
    for c in cauces:
        for q1, q2 in zip(c, c[1:]):
            if max(q1[0], q2[0]) < lo[0] or min(q1[0], q2[0]) > lo[1] or max(q1[1], q2[1]) < la[0] or min(q1[1], q2[1]) > la[1]:
                continue
            n += sum(corta(p1, p2, q1, q2) for p1, p2 in zip(linea, linea[1:]))
    return n
