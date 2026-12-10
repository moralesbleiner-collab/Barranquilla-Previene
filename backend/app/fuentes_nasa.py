"""Fuentes de la NASA para el tablero de señales (ver senales.py).

- **NASA FIRMS:** focos de fuego activos vistos por satélite (VIIRS NOAA-20 y NOAA-21, MODIS) en las últimas 24 h,
  sin clave (archivos públicos de Suramérica) o, si hay `PREVIENE_FIRMS_KEY`, con la API por área. Se guardan los
  focos dentro de la caja de la ciudad ampliada ~10 km; la distancia a cada inmueble la calcula el tablero.
- **NASA GPM IMERG (corrida temprana):** lluvia por satélite cada media hora, ~5 h de retraso. Pide una cuenta gratis
  de NASA Earthdata (`PREVIENE_EARTHDATA_TOKEN`). Se lee un recorte de la ciudad en una sola consulta OPeNDAP.
- **NASA POWER:** lluvia horaria de reanálisis en el centro de la ciudad, ~2 días de retraso. Solo da contexto: no
  alimenta avisos.

Privacidad: a estos servicios solo se les envía la caja de la ciudad (o de las zonas de amenaza) o su centro, nunca
la ubicación de una persona ni de un inmueble.
"""
from __future__ import annotations

import csv
import io
import logging
import math
import os
import re
from datetime import date, datetime, timedelta, timezone
from typing import Iterable

import httpx

from .senales import ZONA_HORARIA, InfoZona, Lectura

log = logging.getLogger(__name__)

AGENTE = "barranquilla-previene/0.3"
CAJA_CIUDAD = (-74.90, 10.88, -74.70, 11.08)   # oeste, sur, este, norte (Barranquilla y alrededores)
MARGEN_FOCOS_GRADOS = 0.09                      # ~10 km alrededor de la ciudad
MESES = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")


def _cliente(transporte: httpx.AsyncBaseTransport | None = None, **kw) -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=httpx.Timeout(30, connect=10), headers={"User-Agent": AGENTE},
                             transport=transporte, **kw)


def caja_ciudad(zonas: Iterable[InfoZona]) -> tuple[float, float, float, float]:
    """Caja que cubre la ciudad y todas las zonas de amenaza."""
    o, s, e, n = CAJA_CIUDAD
    for z in zonas:
        o, s, e, n = min(o, z.caja[0]), min(s, z.caja[1]), max(e, z.caja[2]), max(n, z.caja[3])
    return o, s, e, n


def ampliar(caja: tuple[float, float, float, float], grados: float) -> tuple[float, float, float, float]:
    o, s, e, n = caja
    return (round(o - grados, 2), round(s - grados, 2), round(e + grados, 2), round(n + grados, 2))


def centro(caja: tuple[float, float, float, float]) -> tuple[float, float]:
    """(lat, lon) del centro de la caja."""
    return round((caja[1] + caja[3]) / 2, 2), round((caja[0] + caja[2]) / 2, 2)


def fecha_corta(d: date) -> str:
    return f"{d.day} {MESES[d.month - 1]}"


def numero(x: float, decimales: int = 1) -> str:
    """Número con coma decimal, como se escribe en Colombia."""
    return f"{round(x, decimales):g}".replace(".", ",")


def _num(x: str | None) -> float | None:
    try:
        v = float(str(x).strip())
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


# --- NASA FIRMS: focos de fuego activos ---------------------------------------------------------------------------

URLS_FIRMS_SIN_CLAVE = (
    "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_South_America_24h.csv",
    "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_South_America_24h.csv",
    "https://firms.modaps.eosdis.nasa.gov/data/active_fire/modis-c6.1/csv/MODIS_C6_1_South_America_24h.csv",
)
PRODUCTOS_FIRMS_API = ("VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT", "MODIS_NRT")
URL_FIRMS_API = "https://firms.modaps.eosdis.nasa.gov/api/area/csv/{clave}/{producto}/{caja}/1"
SATELITES = {"N20": "NOAA-20 (VIIRS)", "N21": "NOAA-21 (VIIRS)", "N": "Suomi NPP (VIIRS)",
             "A": "Aqua (MODIS)", "T": "Terra (MODIS)"}
# Confianza: VIIRS trae l/n/h (low/nominal/high); MODIS trae 0–100 (FIRMS: <30 baja, 30–79 nominal, ≥80 alta).
INCLUIR_CONFIANZA_BAJA = False  # los focos de baja confianza suelen ser ruido (reflejos, fuentes industriales)


def confianza_firms(valor: str | None) -> str | None:
    v = (valor or "").strip().lower()
    if v in ("l", "low"):
        return "baja"
    if v in ("n", "nominal"):
        return "nominal"
    if v in ("h", "high"):
        return "alta"
    n = _num(v)
    if n is None:
        return None
    return "baja" if n < 30 else "nominal" if n < 80 else "alta"


def hora_firms(fecha: str, hora: str) -> str | None:
    """acq_date (AAAA-MM-DD) y acq_time (HHMM, UTC) → ISO en hora de Colombia."""
    try:
        hhmm = hora.strip().zfill(4)
        t = datetime.strptime(f"{fecha.strip()} {hhmm}", "%Y-%m-%d %H%M").replace(tzinfo=timezone.utc)
    except (AttributeError, ValueError):
        return None
    return t.astimezone(ZONA_HORARIA).isoformat(timespec="minutes")


def parsear_firms(texto: str, caja: tuple[float, float, float, float],
                  incluir_baja: bool = INCLUIR_CONFIANZA_BAJA) -> list[dict]:
    """Focos del CSV de FIRMS que caen dentro de la caja (oeste, sur, este, norte)."""
    o, s, e, n = caja
    out = []
    for fila in csv.DictReader(io.StringIO(texto.lstrip("﻿"))):
        lat, lon = _num(fila.get("latitude")), _num(fila.get("longitude"))
        if lat is None or lon is None or not (s <= lat <= n and o <= lon <= e):
            continue
        conf = confianza_firms(fila.get("confidence"))
        if conf == "baja" and not incluir_baja:
            continue
        sat = (fila.get("satellite") or "").strip()
        out.append({"lat": round(lat, 5), "lon": round(lon, 5),
                    "fecha": hora_firms(fila.get("acq_date") or "", fila.get("acq_time") or ""),
                    "confianza": conf, "satelite": SATELITES.get(sat, sat or None),
                    "frp_mw": _num(fila.get("frp"))})
    return out


def unir_focos(listas: Iterable[list[dict]]) -> list[dict]:
    vistos, out = set(), []
    for focos in listas:
        for f in focos:
            k = (round(f["lat"], 4), round(f["lon"], 4), f.get("fecha"))
            if k not in vistos:
                vistos.add(k)
                out.append(f)
    return sorted(out, key=lambda f: f.get("fecha") or "", reverse=True)


class _OcultarClave(logging.Filter):
    """Quita una clave de los mensajes de registro (httpx registra la URL completa de cada consulta)."""

    def __init__(self, clave: str):
        super().__init__()
        self._clave = clave

    def filter(self, record: logging.LogRecord) -> bool:
        msg = record.getMessage()
        if self._clave and self._clave in msg:
            record.msg, record.args = msg.replace(self._clave, "***"), ()
        return True


class FirmsNasa:
    clave = "nasa_firms"
    nombre = "NASA FIRMS (focos de fuego por satélite)"
    tipo = "fuego"
    intervalo_s = 1800
    vigencia_s = 6 * 3600

    def __init__(self, clave_api: str | None = None, transporte: httpx.AsyncBaseTransport | None = None):
        self._clave_api = clave_api if clave_api is not None else os.environ.get("PREVIENE_FIRMS_KEY", "").strip()
        self._transporte = transporte
        if self._clave_api:
            for nombre in ("httpx", "httpcore"):
                logging.getLogger(nombre).addFilter(_OcultarClave(self._clave_api))

    def disponible(self) -> tuple[bool, str | None]:
        return True, None

    def urls(self, zonas: list[InfoZona]) -> list[str]:
        if not self._clave_api:
            return list(URLS_FIRMS_SIN_CLAVE)
        o, s, e, n = ampliar(caja_ciudad(zonas), MARGEN_FOCOS_GRADOS)
        return [URL_FIRMS_API.format(clave=self._clave_api, producto=p, caja=f"{o},{s},{e},{n}")
                for p in PRODUCTOS_FIRMS_API]

    async def leer(self, zonas: list[InfoZona]) -> dict[str, Lectura]:
        caja = ampliar(caja_ciudad(zonas), MARGEN_FOCOS_GRADOS)
        listas, fallas = [], []
        async with _cliente(self._transporte, follow_redirects=True) as c:
            for i, url in enumerate(self.urls(zonas)):
                try:
                    r = await c.get(url)
                    r.raise_for_status()
                    if "latitude" not in r.text[:200]:
                        raise ValueError("la respuesta no es un CSV de FIRMS")
                    listas.append(parsear_firms(r.text, caja))
                except (httpx.HTTPError, ValueError) as exc:
                    # Sin la URL en el mensaje: con clave, la URL la lleva.
                    codigo = getattr(getattr(exc, "response", None), "status_code", None)
                    fallas.append(f"archivo {i + 1}: {type(exc).__name__}{f' {codigo}' if codigo else ''}")
        if not listas:
            raise RuntimeError("FIRMS no respondió: " + "; ".join(fallas))
        focos = unir_focos(listas)
        detalle = (f"{len(focos)} foco(s) de fuego en las últimas 24 h a menos de ~10 km de la ciudad "
                   "(VIIRS NOAA-20/21 y MODIS; llegan con unas 3 a 6 h de retraso)."
                   + (f" Sin datos de: {'; '.join(fallas)}." if fallas else ""))
        hora = focos[0]["fecha"] if focos else None
        return {z.id: Lectura(focos=[dict(f) for f in focos], hora=hora, detalle=detalle) for z in zonas}


# --- NASA GPM IMERG (corrida temprana): lluvia por satélite cada media hora ---------------------------------------

URL_BASE_IMERG = "https://gpm1.gesdisc.eosdis.nasa.gov/opendap/GPM_L3/GPM_3IMERGHHE.07"
VERSIONES_IMERG = ("V07C", "V07B")
VARIABLE_IMERG = "precipitation"
RESOLUCION_IMERG = 0.1
RETRASO_MIN_H, RETRASO_MAX_H = 4, 10
HOSTS_EARTHDATA = (".earthdata.nasa.gov", ".eosdis.nasa.gov")


def archivo_imerg(inicio: datetime, version: str) -> str:
    """Nombre del archivo de media hora que empieza en `inicio` (UTC)."""
    fin = inicio + timedelta(minutes=29, seconds=59)
    minutos = inicio.hour * 60 + inicio.minute
    return (f"3B-HHR-E.MS.MRG.3IMERG.{inicio:%Y%m%d}-S{inicio:%H%M%S}-E{fin:%H%M%S}."
            f"{minutos:04d}.{version}.HDF5")


def candidatos_imerg(ahora_utc: datetime) -> list[datetime]:
    """Medias horas por probar, de la más nueva a la más vieja (de ahora−4 h a ahora−10 h)."""
    t = ahora_utc.astimezone(timezone.utc) - timedelta(hours=RETRASO_MIN_H)
    t = t.replace(minute=0 if t.minute < 30 else 30, second=0, microsecond=0)
    limite = ahora_utc.astimezone(timezone.utc) - timedelta(hours=RETRASO_MAX_H)
    out = []
    while t >= limite:
        out.append(t)
        t -= timedelta(minutes=30)
    return out


def indice_lon(lon: float) -> int:
    return max(0, min(3599, int(math.floor((lon + 180) / RESOLUCION_IMERG + 1e-9))))


def indice_lat(lat: float) -> int:
    return max(0, min(1799, int(math.floor((lat + 90) / RESOLUCION_IMERG + 1e-9))))


def indices_imerg(caja: tuple[float, float, float, float]) -> tuple[int, int, int, int]:
    """(lon0, lon1, lat0, lat1) de la malla de 0,1° que cubre la caja."""
    o, s, e, n = caja
    return indice_lon(o), indice_lon(e), indice_lat(s), indice_lat(n)


def url_imerg(inicio: datetime, caja: tuple[float, float, float, float], version: str) -> str:
    i0, i1, j0, j1 = indices_imerg(caja)
    doy = inicio.timetuple().tm_yday
    return (f"{URL_BASE_IMERG}/{inicio:%Y}/{doy:03d}/{archivo_imerg(inicio, version)}.ascii"
            f"?{VARIABLE_IMERG}[0][{i0}:{i1}][{j0}:{j1}]")


_FILA_ASCII = re.compile(r"^\s*([\w./-]*?)((?:\[\d+\])+)\s*,\s*(.+?)\s*$")


def parsear_ascii_imerg(texto: str) -> dict[tuple[int, int], float | None]:
    """Valores del recorte OPeNDAP en ASCII, por (índice de lon, índice de lat) relativos al recorte.

    El arreglo viene como [tiempo][lon][lat]: cada fila trae los índices de las primeras dimensiones y, separados
    por comas, los valores a lo largo de la latitud, p. ej. «precipitation[0][2], 0, 0.5, 1.2». Algunos servidores
    anteponen el nombre de la malla («precipitation.precipitation[0][2], ...»). Las filas de coordenadas (time, lon,
    lat) y el encabezado («Dataset: ...») se ignoran. Valores negativos (relleno −9999,9) quedan en None.
    """
    out: dict[tuple[int, int], float | None] = {}
    for linea in texto.splitlines():
        m = _FILA_ASCII.match(linea)
        if not m:
            continue
        nombre, indices, valores = m.groups()
        if nombre and not nombre.rstrip(".").endswith(VARIABLE_IMERG):
            continue
        i = int(re.findall(r"\d+", indices)[-1])
        for j, v in enumerate(valores.split(",")):
            x = _num(v)
            out[(i, j)] = round(x, 2) if x is not None and x >= 0 else None
    if not out:
        raise ValueError("la respuesta OPeNDAP no trae valores de precipitación")
    return out


def lecturas_imerg(valores: dict[tuple[int, int], float | None], caja: tuple[float, float, float, float],
                   zonas: list[InfoZona], inicio: datetime) -> dict[str, Lectura]:
    i0, _, j0, _ = indices_imerg(caja)
    hora = inicio.astimezone(ZONA_HORARIA).isoformat(timespec="minutes")
    out = {}
    for z in zonas:
        v = valores.get((indice_lon(z.lon) - i0, indice_lat(z.lat) - j0))
        if v is None:
            continue
        out[z.id] = Lectura(mm_h=v, hora=hora,
                            detalle="Satélite NASA GPM IMERG (corrida temprana, ~5 h de retraso); celda de 0,1° "
                                    "(~11 km) que cubre el centro de la zona.")
    return out


def _host_earthdata(url: httpx.URL) -> bool:
    return url.scheme == "https" and any(url.host.endswith(h) for h in HOSTS_EARTHDATA)


class ImergNasa:
    clave = "nasa_imerg"
    nombre = "NASA GPM IMERG (lluvia por satélite)"
    tipo = "lluvia"
    intervalo_s = 1800
    vigencia_s = 3 * 3600

    def __init__(self, token: str | None = None, transporte: httpx.AsyncBaseTransport | None = None):
        self._token = token if token is not None else os.environ.get("PREVIENE_EARTHDATA_TOKEN", "").strip()
        self._transporte = transporte

    def disponible(self) -> tuple[bool, str | None]:
        if not self._token:
            return False, "Falta la clave PREVIENE_EARTHDATA_TOKEN (cuenta gratis de NASA Earthdata)"
        return True, None

    async def _get(self, c: httpx.AsyncClient, url: str) -> httpx.Response:
        """GET con el token de Earthdata. Las redirecciones se siguen a mano para conservar el encabezado
        Authorization solo dentro de los servidores de la NASA (httpx lo quita al cambiar de servidor)."""
        destino = httpx.URL(url)
        for _ in range(6):
            enc = {"Authorization": f"Bearer {self._token}"} if _host_earthdata(destino) else {}
            r = await c.get(destino, headers=enc)
            if not r.is_redirect:
                return r
            destino = destino.join(r.headers["location"])
        raise RuntimeError("demasiadas redirecciones de Earthdata")

    async def leer(self, zonas: list[InfoZona], ahora: datetime | None = None) -> dict[str, Lectura]:
        caja = caja_ciudad(zonas)
        ahora = ahora or datetime.now(timezone.utc)
        async with _cliente(self._transporte, follow_redirects=False) as c:
            for inicio in candidatos_imerg(ahora):
                for version in VERSIONES_IMERG:
                    try:
                        r = await self._get(c, url_imerg(inicio, caja, version))
                    except httpx.TransportError as exc:   # el mensaje nunca lleva el token
                        raise RuntimeError(f"no se pudo conectar con GES DISC ({type(exc).__name__})") from None
                    if r.status_code == 404:
                        continue
                    if r.status_code in (401, 403) or "urs.earthdata.nasa.gov" in str(r.url) \
                            or r.text.lstrip()[:15].lower().startswith(("<!doctype", "<html")):
                        raise RuntimeError("Earthdata rechazó la clave (token vencido o sin autorizar la "
                                           "aplicación «NASA GESDISC DATA ARCHIVE» en la cuenta)")
                    r.raise_for_status()
                    return lecturas_imerg(parsear_ascii_imerg(r.text), caja, zonas, inicio)
        raise RuntimeError(f"no hay archivos IMERG de las últimas {RETRASO_MAX_H} h")


# --- NASA POWER: contexto de lluvia (reanálisis, ~2 días de retraso) -----------------------------------------------

URL_POWER = "https://power.larc.nasa.gov/api/temporal/hourly/point"
RELLENO_POWER = -999.0


def parsear_power(datos: dict, horas: int = 72) -> tuple[float, datetime] | None:
    """(lluvia total de las últimas `horas` con dato, hora UTC del último dato) o None si no hay datos."""
    serie = ((datos.get("properties") or {}).get("parameter") or {}).get("PRECTOTCORR") or {}
    relleno = (datos.get("header") or {}).get("fill_value", RELLENO_POWER)
    validos = []
    for k, v in serie.items():
        x = _num(v)
        if x is None or x == relleno or x < 0:
            continue
        try:
            validos.append((datetime.strptime(k, "%Y%m%d%H").replace(tzinfo=timezone.utc), x))
        except ValueError:
            continue
    if not validos:
        return None
    validos.sort()
    ultima = validos[-1][0]
    total = sum(x for t, x in validos if t > ultima - timedelta(hours=horas))
    return round(total, 1), ultima


class PowerNasa:
    clave = "nasa_power"
    nombre = "NASA POWER (contexto, ~2 días de retraso)"
    tipo = "contexto"
    intervalo_s = 6 * 3600
    vigencia_s = 24 * 3600

    def __init__(self, transporte: httpx.AsyncBaseTransport | None = None):
        self._transporte = transporte

    def disponible(self) -> tuple[bool, str | None]:
        return True, None

    def parametros(self, zonas: list[InfoZona], hoy: date) -> dict:
        lat, lon = centro(caja_ciudad(zonas))
        return {"parameters": "PRECTOTCORR", "community": "AG", "longitude": lon, "latitude": lat,
                "start": f"{hoy - timedelta(days=6):%Y%m%d}", "end": f"{hoy:%Y%m%d}", "format": "JSON",
                "time-standard": "UTC"}

    async def leer(self, zonas: list[InfoZona]) -> dict[str, Lectura]:
        hoy = datetime.now(timezone.utc).date()
        async with _cliente(self._transporte) as c:
            r = await c.get(URL_POWER, params=self.parametros(zonas, hoy))
            r.raise_for_status()
            res = parsear_power(r.json())
        if res is None:
            raise RuntimeError("NASA POWER no trae datos de lluvia para estos días")
        total, ultima = res
        local = ultima.astimezone(ZONA_HORARIA)
        detalle = (f"NASA POWER: {numero(total)} mm en las 72 h hasta el {fecha_corta(local.date())} a las "
                   f"{local:%H:%M} (reanálisis en el centro de la ciudad, ~2 días de retraso; solo contexto, "
                   "no cuenta para los avisos).")
        hora = local.isoformat(timespec="minutes")
        return {z.id: Lectura(mm_h=None, acumulado_72h=None, hora=hora, detalle=detalle) for z in zonas}
