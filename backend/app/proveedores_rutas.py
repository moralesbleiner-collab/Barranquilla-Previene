"""Proveedores de rutas (patrón Adapter): entregan rutas crudas; el motor de seguridad (ruta_segura) las evalúa.

`MAP_PROVIDER` elige el proveedor: «google» (Routes API) o «mapbox» (Directions API). Con «google» se encadena Mapbox
como respaldo: si la clave falta, si Google responde sin cuota (OVER_QUERY_LIMIT / RESOURCE_EXHAUSTED) o con acceso
denegado (REQUEST_DENIED / PERMISSION_DENIED), las rutas salen de Mapbox sin que la persona lo note, y Google queda en
pausa unos minutos para no gastar peticiones que van a fallar.

El motor no sabe de qué proveedor vienen las rutas: recibe `RutaCruda` (coordenadas [lon, lat], metros y segundos), y
cada una dice qué proveedor la dio.
"""
from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from typing import Callable, Protocol

import httpx

from . import rutas_mapbox as R

_log = logging.getLogger(__name__)
PROVEEDORES = ("mapbox", "google")
URL_ROUTES = "https://routes.googleapis.com/directions/v2:computeRoutes"
PAUSA_GOOGLE_S = 600.0   # tras un error de cuota o de acceso, Google descansa 10 minutos
TIEMPO_ESPERA_S = 6.0


@dataclass
class RutaCruda:
    coords: list[list[float]]   # [lon, lat], del origen al destino
    distancia_m: float
    duracion_s: float           # tiempo real del proveedor (en carro: con el tráfico de este momento)
    fuente: str = ""            # «google», «mapbox» o «local»
    duracion_sin_trafico_s: float | None = None  # en carro: el mismo trayecto sin tráfico (para mostrar la demora)


class ProveedorRutas(Protocol):
    nombre: str

    def disponible(self) -> bool: ...

    def rutas(self, origen: list[float], destino: list[float], modo: str) -> list[RutaCruda] | None:
        """Rutas reales entre dos puntos [lon, lat] (solo origen y destino: sin puntos intermedios), con
        alternativas si el proveedor las tiene. modo: «walking» o «driving». None si no responde."""
        ...


class MapboxRutas:
    """Mapbox Directions API: perfil mapbox/walking o mapbox/driving, alternatives=true, geometrías GeoJSON."""
    nombre = "mapbox"

    def __init__(self, token: Callable[[], str] = R._token, transporte: httpx.BaseTransport | None = None):
        self._token = token
        self._transporte = transporte
        self.peticiones = 0

    def disponible(self) -> bool:
        return bool(self._token())

    def rutas(self, origen: list[float], destino: list[float], modo: str) -> list[RutaCruda] | None:
        if not self.disponible():
            return None
        self.peticiones += 1
        crudas = R.directions(self._token(), [origen, destino], modo, True, self._transporte)
        if not crudas:
            return None
        # En carro el perfil driving-traffic ya da la duración con el tráfico actual; duration_typical, sin él.
        return [RutaCruda(r["geometry"]["coordinates"], float(r["distance"]), float(r["duration"]), "mapbox",
                          float(r["duration_typical"]) if modo == "driving" and r.get("duration_typical") else None)
                for r in crudas]


def decodificar_polilinea(texto: str, precision: int = 5) -> list[list[float]]:
    """Polilínea codificada de Google → [[lon, lat], …]."""
    coords: list[list[float]] = []
    i = lat = lon = 0
    factor = 10 ** precision
    while i < len(texto):
        valores = []
        for _ in range(2):
            resultado = desplazamiento = 0
            while True:
                b = ord(texto[i]) - 63
                i += 1
                resultado |= (b & 0x1F) << desplazamiento
                desplazamiento += 5
                if b < 0x20:
                    break
            valores.append(~(resultado >> 1) if resultado & 1 else resultado >> 1)
        lat += valores[0]
        lon += valores[1]
        coords.append([round(lon / factor, 6), round(lat / factor, 6)])
    return coords


class PausaGoogle:
    """Recuerda que Google falló por cuota o acceso para no insistir durante PAUSA_GOOGLE_S. La comparten las rutas y
    el buscador, pero cada servicio con su propia pausa (una API puede estar habilitada y otra no)."""

    def __init__(self, reloj: Callable[[], float] = time.monotonic):
        self._hasta = 0.0
        self._reloj = reloj
        self._lock = threading.Lock()
        self.motivo: str | None = None

    def activa(self) -> bool:
        return self._reloj() < self._hasta

    def pausar(self, motivo: str, servicio: str = "Google Maps") -> None:
        with self._lock:
            if not self.activa():
                _log.warning("%s no disponible (%s): se usa Mapbox durante %d min.", servicio, motivo, PAUSA_GOOGLE_S // 60)
            self._hasta = self._reloj() + PAUSA_GOOGLE_S
            self.motivo = motivo


# Códigos de error de Google que significan «no insistas»: sin cuota o sin permiso (clave, API o facturación).
ERRORES_CUOTA = {"OVER_QUERY_LIMIT", "REQUEST_DENIED", "RESOURCE_EXHAUSTED", "PERMISSION_DENIED", "OVER_DAILY_LIMIT"}


def estado_error(r: httpx.Response) -> str:
    """Estado de error de una respuesta de Google (APIs nuevas: error.status; heredadas: status)."""
    try:
        j = r.json()
    except ValueError:
        return f"HTTP {r.status_code}"
    if isinstance(j, dict):
        if isinstance(j.get("error"), dict):
            return str(j["error"].get("status") or f"HTTP {r.status_code}")
        if j.get("status") and j["status"] != "OK":
            return str(j["status"])
    return f"HTTP {r.status_code}" if r.status_code >= 400 else "OK"


def es_error_de_cuota(r: httpx.Response) -> str | None:
    """El estado si es de cuota o de acceso (hay que pasar a Mapbox y pausar Google); None si no."""
    estado = estado_error(r)
    return estado if estado in ERRORES_CUOTA or r.status_code in (401, 403, 429) else None


class GoogleRutas:
    """Google Routes API (computeRoutes): travelMode WALK o DRIVE, computeAlternativeRoutes=true, polilínea de alta
    calidad. Solo origen y destino: sin puntos intermedios.

    En carro pide routingPreference=TRAFFIC_AWARE sin departureTime: Google toma la hora de la petición («ahora»; un
    departureTime explícito que llegue unos milisegundos tarde se rechaza por estar en el pasado). Así `duration` es
    el tiempo con el tráfico actual (el equivalente de duration_in_traffic de la Directions API heredada) y
    `staticDuration` el mismo trayecto sin tráfico. A pie, `duration` es el tiempo caminando."""
    nombre = "google"

    def __init__(self, clave: Callable[[], str | None] | None = None, transporte: httpx.BaseTransport | None = None,
                 pausa: PausaGoogle | None = None):
        if clave is None:
            from .config_mapa import clave_google
            clave = clave_google
        self._clave = clave
        self._transporte = transporte
        self.pausa = pausa or PausaGoogle()
        self.peticiones = 0

    def disponible(self) -> bool:
        return bool(self._clave()) and not self.pausa.activa()

    def rutas(self, origen: list[float], destino: list[float], modo: str) -> list[RutaCruda] | None:
        if not self.disponible():
            return None
        punto = lambda p: {"location": {"latLng": {"latitude": p[1], "longitude": p[0]}}}  # noqa: E731
        cuerpo: dict = {"origin": punto(origen), "destination": punto(destino),
                        "travelMode": "DRIVE" if modo == "driving" else "WALK", "computeAlternativeRoutes": True,
                        "polylineQuality": "HIGH_QUALITY", "languageCode": "es", "regionCode": "co", "units": "METRIC"}
        if modo == "driving":
            cuerpo["routingPreference"] = "TRAFFIC_AWARE"
        cabeceras = {"X-Goog-Api-Key": self._clave() or "",
                     "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.staticDuration,"
                                         "routes.polyline.encodedPolyline"}
        self.peticiones += 1
        try:
            with httpx.Client(timeout=TIEMPO_ESPERA_S, transport=self._transporte) as c:
                r = c.post(URL_ROUTES, json=cuerpo, headers=cabeceras)
        except httpx.HTTPError as e:
            _log.warning("Google Routes no respondió (%s); se usa Mapbox.", type(e).__name__)
            return None
        if r.status_code != 200:
            cuota = es_error_de_cuota(r)
            if cuota:
                self.pausa.pausar(cuota, "Google Routes")
            else:
                _log.warning("Google Routes respondió %s; se usa Mapbox.", estado_error(r))
            return None
        out = []
        for x in r.json().get("routes", []):
            texto = (x.get("polyline") or {}).get("encodedPolyline")
            coords = decodificar_polilinea(texto) if texto else []
            if len(coords) < 2:
                continue
            segundos = _segundos(x.get("duration"))
            sin_trafico = _segundos(x.get("staticDuration")) if modo == "driving" and x.get("staticDuration") else None
            out.append(RutaCruda(coords, float(x.get("distanceMeters", 0)), segundos, "google", sin_trafico))
        return out or None


def _segundos(texto) -> float:
    """«803s» o «803.5s» (Duration de protobuf) → 803.0."""
    try:
        return float(str(texto or "0s").rstrip("s") or 0)
    except ValueError:
        return 0.0


class ConRespaldo:
    """Pide al primero que esté disponible y, si no responde, al siguiente (Google → Mapbox)."""

    def __init__(self, *proveedores: ProveedorRutas):
        self.proveedores = proveedores
        self.nombre = "+".join(p.nombre for p in proveedores)

    def disponible(self) -> bool:
        return any(p.disponible() for p in self.proveedores)

    def rutas(self, origen: list[float], destino: list[float], modo: str) -> list[RutaCruda] | None:
        for p in self.proveedores:
            if p.disponible():
                r = p.rutas(origen, destino, modo)
                if r:
                    return r
        return None


def nombre_activo() -> str:
    from .config_mapa import proveedor
    return proveedor()


_MAPBOX = MapboxRutas()
_GOOGLE = GoogleRutas()
_CADENA = ConRespaldo(_GOOGLE, _MAPBOX)


def proveedor_activo() -> ProveedorRutas:
    """Google con respaldo de Mapbox (MAP_PROVIDER=google y clave), o solo Mapbox."""
    return _CADENA if nombre_activo() == "google" else _MAPBOX
