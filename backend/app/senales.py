"""Señales en vivo por zona: lluvia observada, pronóstico de deslizamientos, focos de fuego y alertas oficiales.

Cada fuente es un «proveedor» con la misma interfaz y se consulta en segundo plano. El tablero junta lo que llega:
- **Lluvia:** se usa la mayor lluvia entre las fuentes vigentes (criterio de precaución), y se guarda el valor de
  cada fuente para mostrarlo. Una lectura más vieja que `vigencia_s` no cuenta.
- **Alertas oficiales (IDEAM: deslizamiento, incendio, ríos, costa) y focos de fuego (NASA FIRMS):** se guardan por
  zona con su fuente y su hora; para el riesgo en vivo cuenta la alerta de mayor nivel.
Una fuente sin clave o caída no rompe nada: queda en el estado de fuentes con su motivo.

Privacidad: a las fuentes externas solo se les envían centros y cajas de las zonas de amenaza, nunca la ubicación
de una persona ni de un inmueble.
"""
from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Protocol
from zoneinfo import ZoneInfo

from .carga import Datos
from .umbral import Senales

log = logging.getLogger(__name__)
ZONA_HORARIA = ZoneInfo("America/Bogota")
ORDEN_ALERTA = {"baja": 1, "moderada": 2, "alta": 3}


@dataclass
class InfoZona:
    """Lo que se le puede mandar a una fuente externa: el centro y la caja de la zona, nada más."""
    id: str
    tipo: str
    lat: float
    lon: float
    caja: tuple[float, float, float, float]  # oeste, sur, este, norte


@dataclass
class Lectura:
    """Lo que una fuente dice de una zona. Los campos que la fuente no maneja quedan en None."""
    mm_h: float | None = None
    acumulado_72h: float | None = None
    alerta_deslizamiento: str | None = None        # alta | moderada | baja (alerta oficial para la zona)
    alerta_incendio: str | None = None             # alta | moderada | baja
    focos: list[dict] = field(default_factory=list)  # [{lat, lon, fecha, confianza}] cerca de la zona
    alertas: list[dict] = field(default_factory=list)  # [{nivel, titulo, fuente, desde, hasta, url}]
    hora: str | None = None                        # hora del dato (no de la consulta), ISO con zona
    detalle: str | None = None


class Proveedor(Protocol):
    clave: str            # p. ej. "nasa_imerg"
    nombre: str           # p. ej. "NASA GPM IMERG (lluvia por satélite)"
    tipo: str             # lluvia | deslizamiento | fuego | alerta_oficial
    intervalo_s: float    # cada cuánto se consulta
    vigencia_s: float     # cuánto vale una lectura

    def disponible(self) -> tuple[bool, str | None]:
        """(True, None) si puede consultar; (False, motivo) si falta una clave o está apagado."""

    async def leer(self, zonas: list[InfoZona]) -> dict[str, Lectura]:
        """Lecturas por id de zona. Lanza una excepción si la fuente falla."""


def info_zonas(d: Datos) -> list[InfoZona]:
    out = []
    for z in d.zonas.values():
        if not z.poligonos:
            continue
        caja = (min(p.caja[0] for p in z.poligonos), min(p.caja[1] for p in z.poligonos),
                max(p.caja[2] for p in z.poligonos), max(p.caja[3] for p in z.poligonos))
        out.append(InfoZona(z.id, z.tipo, round((caja[1] + caja[3]) / 2, 4), round((caja[0] + caja[2]) / 2, 4),
                            tuple(round(v, 4) for v in caja)))
    return out


@dataclass
class EstadoFuente:
    clave: str
    nombre: str
    tipo: str
    estado: str = "pendiente"      # pendiente | ok | sin_clave | apagada | error
    motivo: str | None = None
    consultada: str | None = None
    zonas_con_dato: int = 0


class Tablero:
    def __init__(self, proveedores: list[Proveedor] | None = None):
        self.proveedores: list[Proveedor] = list(proveedores or [])
        self.lecturas: dict[str, dict[str, tuple[float, Lectura]]] = {}  # fuente -> zona -> (monotónico, lectura)
        self.estados: dict[str, EstadoFuente] = {p.clave: EstadoFuente(p.clave, p.nombre, p.tipo) for p in self.proveedores}
        self._ultima: dict[str, float] = {}
        self._tarea: asyncio.Task | None = None

    def registrar(self, p: Proveedor) -> None:
        self.proveedores.append(p)
        self.estados[p.clave] = EstadoFuente(p.clave, p.nombre, p.tipo)

    async def actualizar(self, zonas: list[InfoZona], forzar: bool = False) -> None:
        """Consulta las fuentes a la vez: una lenta o caída no retrasa a las demás."""
        await asyncio.gather(*(self._actualizar_una(p, zonas, forzar) for p in self.proveedores))

    async def _actualizar_una(self, p: Proveedor, zonas: list[InfoZona], forzar: bool) -> None:
        est = self.estados[p.clave]
        ok, motivo = p.disponible()
        if not ok:
            est.estado, est.motivo = ("sin_clave" if motivo and "clave" in motivo.lower() else "apagada"), motivo
            return
        if not forzar and time.monotonic() - self._ultima.get(p.clave, -1e9) < p.intervalo_s:
            return
        self._ultima[p.clave] = time.monotonic()
        try:
            lect = await p.leer(zonas)
            ahora = time.monotonic()
            self.lecturas[p.clave] = {z: (ahora, l) for z, l in lect.items()}
            est.estado, est.motivo = "ok", None
            est.zonas_con_dato = len(lect)
        except Exception as exc:  # noqa: BLE001 — una fuente caída no detiene a las demás
            log.warning("Fuente %s falló: %s", p.clave, type(exc).__name__)
            est.estado, est.motivo = "error", f"{type(exc).__name__}: {str(exc)[:160]}"
        est.consultada = datetime.now(ZONA_HORARIA).isoformat(timespec="seconds")

    async def bucle(self, zonas: list[InfoZona], cada_s: float = 60) -> None:
        while True:
            try:
                await self.actualizar(zonas)
            except Exception:  # noqa: BLE001
                log.exception("Error actualizando las señales en vivo")
            await asyncio.sleep(cada_s)

    def _vigentes(self) -> dict[str, dict[str, Lectura]]:
        ahora = time.monotonic()
        vig = {p.clave: p.vigencia_s for p in self.proveedores}
        return {f: {z: l for z, (t, l) in por_zona.items() if ahora - t <= vig.get(f, 3600)}
                for f, por_zona in self.lecturas.items()}

    def por_zona(self) -> dict[str, dict[str, Any]]:
        """Todo lo vigente por zona, con la fuente de cada dato (para mostrar)."""
        out: dict[str, dict[str, Any]] = {}
        nombres = {p.clave: p.nombre for p in self.proveedores}
        for fuente, por_zona in self._vigentes().items():
            for z, l in por_zona.items():
                d = out.setdefault(z, {"lluvia": [], "alerta_deslizamiento": None, "alerta_incendio": None, "focos": [], "alertas": [],
                                       "contexto": []})
                if l.mm_h is not None or l.acumulado_72h is not None:
                    d["lluvia"].append({"fuente": fuente, "nombre": nombres.get(fuente, fuente), "mm_h": l.mm_h,
                                        "acumulado_72h": l.acumulado_72h, "hora": l.hora, "detalle": l.detalle})
                elif l.detalle:
                    # Lecturas sin cifra de lluvia (reanálisis, boletines): se muestran como contexto.
                    d["contexto"].append({"fuente": fuente, "nombre": nombres.get(fuente, fuente), "detalle": l.detalle,
                                          "hora": l.hora})
                for campo in ("alerta_deslizamiento", "alerta_incendio"):
                    nivel = getattr(l, campo)
                    if nivel and (d[campo] is None or ORDEN_ALERTA.get(nivel, 0) > ORDEN_ALERTA.get(d[campo]["nivel"], 0)):
                        d[campo] = {"nivel": nivel, "fuente": nombres.get(fuente, fuente), "hora": l.hora}
                for f in l.focos:
                    d["focos"].append({**f, "fuente": fuente})
                for a in l.alertas:
                    d["alertas"].append({**a, "fuente_clave": fuente})
        return out

    def senales(self) -> dict[str, Senales]:
        """Señales para el riesgo en vivo: la mayor lluvia vigente (precaución) y la alerta oficial de mayor
        nivel; la distancia al fuego se calcula por inmueble aparte (ver `focos`)."""
        out = {}
        for z, d in self.por_zona().items():
            mm = [x for x in d["lluvia"] if x["mm_h"] is not None]
            ac = [x for x in d["lluvia"] if x["acumulado_72h"] is not None]
            mayor = max(mm, key=lambda x: x["mm_h"], default=None)
            mayor_ac = max(ac, key=lambda x: x["acumulado_72h"], default=None)
            out[z] = Senales(mayor["mm_h"] if mayor else None, mayor_ac["acumulado_72h"] if mayor_ac else None,
                             mayor["nombre"] if mayor else (mayor_ac["nombre"] if mayor_ac else None),
                             alerta_deslizamiento=d["alerta_deslizamiento"]["nivel"] if d["alerta_deslizamiento"] else None,
                             alerta_incendio=d["alerta_incendio"]["nivel"] if d["alerta_incendio"] else None,
                             fuente_alerta=next((d[c]["fuente"] for c in ("alerta_deslizamiento", "alerta_incendio") if d[c]), None))
        return out

    def focos(self) -> list[dict]:
        vistos, out = set(), []
        for d in self.por_zona().values():
            for f in d["focos"]:
                k = (round(f["lat"], 4), round(f["lon"], 4), f.get("fecha"))
                if k not in vistos:
                    vistos.add(k)
                    out.append(f)
        return out

    def estado_fuentes(self) -> list[dict]:
        return [vars(e) for e in self.estados.values()]


# --- Open-Meteo: lluvia de la última hora y de las últimas 72 h en el centro de cada zona ------------------------

class OpenMeteoZonas:
    clave = "open_meteo"
    nombre = "Open-Meteo (modelo meteorológico)"
    tipo = "lluvia"
    intervalo_s = 900
    vigencia_s = 3 * 3600

    def disponible(self) -> tuple[bool, str | None]:
        return True, None

    async def leer(self, zonas: list[InfoZona]) -> dict[str, Lectura]:
        import httpx

        params = {"latitude": ",".join(str(z.lat) for z in zonas), "longitude": ",".join(str(z.lon) for z in zonas),
                  "hourly": "precipitation", "past_days": 3, "forecast_days": 1, "timezone": "America/Bogota"}
        async with httpx.AsyncClient(timeout=20, headers={"User-Agent": "barranquilla-previene/0.3"}) as c:
            r = await c.get("https://api.open-meteo.com/v1/forecast", params=params)
            r.raise_for_status()
            datos = r.json()
        datos = datos if isinstance(datos, list) else [datos]
        ahora = datetime.now(ZONA_HORARIA).replace(minute=0, second=0, microsecond=0, tzinfo=None)
        out = {}
        for z, d in zip(zonas, datos):
            h = d.get("hourly") or {}
            pares = [(datetime.fromisoformat(t), float(m or 0.0)) for t, m in zip(h.get("time", []), h.get("precipitation", []))]
            pasadas = [(t, m) for t, m in pares if t <= ahora]
            if not pasadas:
                continue
            t_ult, mm = pasadas[-1]
            acum = round(sum(m for t, m in pasadas[-72:]), 1)
            out[z.id] = Lectura(mm_h=round(mm, 1), acumulado_72h=acum,
                                hora=t_ult.replace(tzinfo=ZONA_HORARIA).isoformat(timespec="minutes"),
                                detalle="Modelo meteorológico, no observación directa.")
        return out
