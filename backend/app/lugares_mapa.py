"""Buscador de lugares y dirección de un punto, acotados a Barranquilla (patrón Adapter, con respaldo).

· autocompletar(q): Google Places Autocomplete (New) con locationRestriction en la caja de la ciudad y token de sesión
  (las sugerencias de una misma búsqueda se cobran como una sesión al pedir el detalle). Respaldo: Mapbox Geocoding.
· detalle(place_id): Google Place Details (New), solo los campos id, nombre, dirección y ubicación.
· direccion(lat, lon): Google Geocoding inverso. Respaldo: Mapbox Geocoding inverso.

Con MAP_PROVIDER=mapbox, sin clave, o si Google responde sin cuota o con acceso denegado, se usa Mapbox (y ese
servicio de Google queda en pausa unos minutos). Todo queda en caché en memoria para cuidar el límite diario de la
clave. Privacidad: el texto buscado y los puntos se envían al proveedor para responder; aquí no se guardan en disco ni
se registran.
"""
from __future__ import annotations

import logging
import re
import threading
from collections import OrderedDict
from typing import Callable

import httpx

from . import config_mapa as CM
from .proveedores_rutas import PausaGoogle, es_error_de_cuota, estado_error

_log = logging.getLogger(__name__)
CAJA = (-74.88, 10.90, -74.75, 11.06)    # oeste, sur, este, norte
URL_AUTOCOMPLETAR = "https://places.googleapis.com/v1/places:autocomplete"
URL_DETALLE = "https://places.googleapis.com/v1/places/{id}"
URL_GEOCODING = "https://maps.googleapis.com/maps/api/geocode/json"
URL_MAPBOX = "https://api.mapbox.com/geocoding/v5/mapbox.places/{q}.json"
TIEMPO_ESPERA_S = 5.0
MAX_CACHE = 1000
_ABREVIATURAS = [(r"^Carrera\b", "Cra."), (r"^Calle\b", "Cl."), (r"^Avenida\b", "Av."), (r"^Diagonal\b", "Dg."),
                 (r"^Transversal\b", "Tv.")]


def direccion_corta(texto: str) -> str:
    """«Carrera 10 #35-14, Barranquilla, Atlántico, Colombia» → «Cra. 10 #35-14»."""
    primera = texto.split(",")[0].strip()
    for patron, abrev in _ABREVIATURAS:
        primera = re.sub(patron, abrev, primera, flags=re.IGNORECASE)
    return primera


class _Cache:
    def __init__(self, n: int = MAX_CACHE):
        self._d: OrderedDict = OrderedDict()
        self._n = n
        self._lock = threading.Lock()

    def get(self, k):
        with self._lock:
            if k in self._d:
                self._d.move_to_end(k)
                return self._d[k]
        return None

    def put(self, k, v) -> None:
        with self._lock:
            self._d[k] = v
            while len(self._d) > self._n:
                self._d.popitem(last=False)


class ServicioLugares:
    def __init__(self, clave: Callable[[], str | None] = CM.clave_google, token: Callable[[], str | None] = CM.token_publico,
                 proveedor: Callable[[], str] = CM.proveedor, transporte: httpx.BaseTransport | None = None):
        self._clave, self._token, self._proveedor, self._transporte = clave, token, proveedor, transporte
        self.pausa_places = PausaGoogle()
        self.pausa_geocoding = PausaGoogle()
        self._sugerencias, self._detalles, self._direcciones = _Cache(), _Cache(), _Cache()
        self.peticiones = {"google": 0, "mapbox": 0}

    def _google(self, pausa: PausaGoogle) -> str | None:
        return self._clave() if self._proveedor() == "google" and not pausa.activa() else None

    def _pedir(self, metodo: str, url: str, proveedor: str, **kw) -> httpx.Response | None:
        self.peticiones[proveedor] += 1
        try:
            with httpx.Client(timeout=TIEMPO_ESPERA_S, transport=self._transporte) as c:
                return c.request(metodo, url, **kw)
        except httpx.HTTPError as e:
            _log.warning("%s no respondió (%s).", proveedor, type(e).__name__)
            return None

    def _fallo_google(self, r: httpx.Response | None, pausa: PausaGoogle, servicio: str) -> None:
        if r is None:
            return
        cuota = es_error_de_cuota(r)
        if cuota:
            pausa.pausar(cuota, servicio)
        else:
            _log.warning("%s respondió %s; se usa Mapbox.", servicio, estado_error(r))

    # --- Autocompletar ---------------------------------------------------------------------------------------------
    def autocompletar(self, q: str, sesion: str | None = None, sesgo: tuple[float, float] | None = None) -> dict:
        q = " ".join(q.split())[:80]
        if len(q) < 3:
            return {"fuente": None, "resultados": []}
        clave_cache = q.lower()
        hit = self._sugerencias.get(clave_cache)
        if hit is not None:
            return hit
        out = self._autocompletar_google(q, sesion) or self._autocompletar_mapbox(q, sesgo)
        if out is not None:
            self._sugerencias.put(clave_cache, out)
            return out
        return {"fuente": None, "resultados": []}

    def _autocompletar_google(self, q: str, sesion: str | None) -> dict | None:
        clave = self._google(self.pausa_places)
        if not clave:
            return None
        cuerpo: dict = {"input": q, "languageCode": "es", "regionCode": "co", "includedRegionCodes": ["co"],
                        "locationRestriction": {"rectangle": {"low": {"latitude": CAJA[1], "longitude": CAJA[0]},
                                                              "high": {"latitude": CAJA[3], "longitude": CAJA[2]}}}}
        if sesion:
            cuerpo["sessionToken"] = sesion
        r = self._pedir("POST", URL_AUTOCOMPLETAR, "google", json=cuerpo, headers={"X-Goog-Api-Key": clave})
        if r is None or r.status_code != 200:
            self._fallo_google(r, self.pausa_places, "Google Places")
            return None
        res = []
        for s in r.json().get("suggestions", []):
            p = s.get("placePrediction")
            if not p or not p.get("placeId"):
                continue
            fmt = p.get("structuredFormat") or {}
            nombre = (fmt.get("mainText") or {}).get("text") or (p.get("text") or {}).get("text", "")
            detalle = (fmt.get("secondaryText") or {}).get("text", "")
            res.append({"id": p["placeId"], "nombre": nombre, "detalle": detalle, "fuente": "google"})
        return {"fuente": "google", "resultados": res[:6]}

    def _autocompletar_mapbox(self, q: str, sesgo: tuple[float, float] | None) -> dict | None:
        token = self._token()
        if not token:
            return None
        params = {"bbox": ",".join(map(str, CAJA)), "language": "es", "country": "co", "limit": 5, "access_token": token}
        if sesgo:
            params["proximity"] = f"{sesgo[1]:.4f},{sesgo[0]:.4f}"
        r = self._pedir("GET", URL_MAPBOX.format(q=_cod(q)), "mapbox", params=params)
        if r is None or r.status_code != 200:
            return None
        res = [{"id": f["id"], "nombre": f["text"], "detalle": f["place_name"].replace(f"{f['text']}, ", ""),
                "lat": f["center"][1], "lon": f["center"][0], "fuente": "mapbox"} for f in r.json().get("features", [])]
        return {"fuente": "mapbox", "resultados": res}

    # --- Detalle de un lugar de Google -----------------------------------------------------------------------------
    def detalle(self, place_id: str, sesion: str | None = None) -> dict | None:
        hit = self._detalles.get(place_id)
        if hit is not None:
            return hit
        clave = self._clave() if not self.pausa_places.activa() else None
        if not clave:
            return None
        params = {"languageCode": "es", "regionCode": "co"}
        if sesion:
            params["sessionToken"] = sesion
        r = self._pedir("GET", URL_DETALLE.format(id=place_id), "google", params=params,
                        headers={"X-Goog-Api-Key": clave, "X-Goog-FieldMask": "id,displayName,formattedAddress,location"})
        if r is None or r.status_code != 200:
            self._fallo_google(r, self.pausa_places, "Google Places")
            return None
        j = r.json()
        loc = j.get("location") or {}
        if "latitude" not in loc:
            return None
        out = {"id": place_id, "nombre": (j.get("displayName") or {}).get("text", ""),
               "detalle": j.get("formattedAddress", ""), "lat": loc["latitude"], "lon": loc["longitude"]}
        self._detalles.put(place_id, out)
        return out

    # --- Dirección de un punto -------------------------------------------------------------------------------------
    def direccion(self, lat: float, lon: float) -> dict:
        k = (round(lat, 4), round(lon, 4))  # ~11 m: el mismo frente de cuadra
        hit = self._direcciones.get(k)
        if hit is not None:
            return hit
        out = self._direccion_google(lat, lon) or self._direccion_mapbox(lat, lon)
        if out:
            self._direcciones.put(k, out)
            return out
        return {"direccion": None, "fuente": None}

    def _direccion_google(self, lat: float, lon: float) -> dict | None:
        clave = self._google(self.pausa_geocoding)
        if not clave:
            return None
        r = self._pedir("GET", URL_GEOCODING, "google",
                        params={"latlng": f"{lat:.6f},{lon:.6f}", "language": "es", "key": clave})
        estado = estado_error(r) if r is not None else None
        if r is None or r.status_code != 200 or estado not in ("OK", "ZERO_RESULTS"):
            self._fallo_google(r, self.pausa_geocoding, "Google Geocoding")
            return None
        res = r.json().get("results") or []
        if not res:
            return None
        return {"direccion": direccion_corta(res[0]["formatted_address"]), "fuente": "google"}

    def _direccion_mapbox(self, lat: float, lon: float) -> dict | None:
        token = self._token()
        if not token:
            return None
        r = self._pedir("GET", URL_MAPBOX.format(q=f"{lon:.5f},{lat:.5f}"), "mapbox",
                        params={"language": "es", "types": "address,poi,neighborhood", "access_token": token})
        if r is None or r.status_code != 200:
            return None
        f = (r.json().get("features") or [None])[0]
        if not f:
            return None
        texto = f"{f['text']} # {f['address']}" if "address" in f.get("place_type", []) and f.get("address") else f["place_name"]
        return {"direccion": direccion_corta(texto), "fuente": "mapbox"}


def _cod(q: str) -> str:
    from urllib.parse import quote
    return quote(q, safe="")


SERVICIO = ServicioLugares()
