"""Avisos preventivos por arroyos: inventario de cauces, pronóstico de lluvia y reglas por colores.

Principios (docs/Barranquilla_Previene_Proyecto_MVP.md, secciones 6 y 10):
- Se separa la exposición permanente (zona de amenaza, cercanía a un arroyo) de la amenaza dinámica (lluvia prevista).
- Las reglas son deterministas y versionadas. Sus umbrales NO están validados: todo el sistema funciona en
  MODO DEMOSTRACIÓN y así se indica en cada aviso.
- El rojo solo sale de una alerta oficial aplicable. En esta versión no hay integración con alertas oficiales
  reales; el rojo solo aparece en el escenario simulado, rotulado como simulación.
- Sin pronóstico vigente el estado es gris: nunca se reutiliza un verde viejo.
- Open-Meteo nunca recibe la ubicación exacta de una persona: solo celdas de unos 2 km y cabeceras de arroyos.
- QVAC no participa en la decisión; solo puede explicar el aviso ya calculado.
"""
from __future__ import annotations

import asyncio
import json
import math
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Awaitable, Callable
from zoneinfo import ZoneInfo

ZONA = ZoneInfo("America/Bogota")
DIR_ARROYOS = Path(__file__).resolve().parents[1] / "data" / "arroyos"

REGLAS = {
    "version": "demo-2026-12-09",
    "modo": "demostracion",
    "nota": "Umbrales de demostración, sin validar con IDEAM ni con la Oficina de Gestión del Riesgo.",
    "lluvia_moderada_mm_h": 2.5,   # amarillo: en las próximas 12 h
    "lluvia_fuerte_mm_h": 10.0,    # naranja: en las próximas 6 h, si el lugar está expuesto
    "horas_amarillo": 12,
    "horas_naranja": 6,
    "distancia_arroyo_m": 500,     # se asocia el arroyo más cercano hasta esta distancia
    "distancia_expuesto_m": 300,   # a menos de esto, el lugar cuenta como expuesto
    "vigencia_pronostico_h": 3,    # pronóstico más viejo: gris
    "celda_grados": 0.02,          # resolución con que se consulta el pronóstico (~2 km)
}

ORDEN = ["verde", "amarillo", "naranja", "rojo"]
# «Sin aviso activo» y no «sin amenaza»: la amenaza permanente de la zona (p. ej. «Amenaza media · inundación») sigue ahí.
TITULO = {"verde": "Sin aviso activo", "amarillo": "Infórmate", "naranja": "Prepárate", "rojo": "Actúa",
          "gris": "Información insuficiente"}
COLOR = {"verde": "Verde", "amarillo": "Amarillo", "naranja": "Naranja", "rojo": "Rojo", "gris": "Gris"}
ACCION = {
    "verde": "Mantente informado. Esto no significa que no haya ningún riesgo.",
    "amarillo": "Revisa tu plan familiar y consulta las actualizaciones.",
    "naranja": "Prepara lo esencial y evita pasar por calles y tramos de arroyo.",
    "rojo": "Sigue las instrucciones oficiales. No cruces corrientes de agua a pie ni en vehículo.",
    "gris": "Consulta los canales oficiales. No lo tomes como señal de que no hay peligro.",
}
# Catálogo validado de recomendaciones: QVAC no puede proponer acciones fuera de esta lista.
RECOMENDACIONES = {
    "verde": [
        "Ten listo tu plan familiar y tu kit de emergencia.",
        "No arrojes basura a calles ni canales: tapa los desagües.",
    ],
    "amarillo": [
        "Revisa tu plan familiar y dónde está el kit de emergencia.",
        "Consulta las actualizaciones de este aviso y de los canales oficiales.",
        "Si vas a salir, piensa en una ruta que no cruce arroyos.",
    ],
    "naranja": [
        "Ten a mano documentos, medicamentos y celular cargado.",
        "Evita desplazarte por calles donde se forman arroyos.",
        "No dejes que niños ni mascotas se acerquen a canales o corrientes.",
        "Consulta las instrucciones oficiales.",
    ],
    "rojo": [
        "Sigue las instrucciones de las autoridades.",
        "No cruces corrientes de agua a pie, en moto ni en carro, aunque parezcan poco profundas.",
        "Si el agua entra a tu casa, sube a un lugar alto.",
        "En una emergencia llama al 123.",
    ],
    "gris": [
        "Consulta los canales oficiales de la Alcaldía y del IDEAM.",
        "Si llueve fuerte, no cruces arroyos aunque la app no muestre un aviso.",
    ],
}
NOMBRE_CANALIZACION = {
    "subterraneo": "canal subterráneo",
    "canal_abierto": "canal abierto",
    "sin_dato_de_canal": "sin dato de canal",
    "desconocido": "desconocido",
}


# --- Geometría -----------------------------------------------------------------------------------------------

def _xy(lat: float, lon: float, lat0: float) -> tuple[float, float]:
    return (math.radians(lon) * math.cos(math.radians(lat0)) * 6_371_000, math.radians(lat) * 6_371_000)


def distancia_a_linea(lat: float, lon: float, coords: list[list[float]]) -> float:
    px, py = _xy(lat, lon, lat)
    mejor = math.inf
    for (lon1, lat1), (lon2, lat2) in zip(coords, coords[1:]):
        ax, ay = _xy(lat1, lon1, lat)
        bx, by = _xy(lat2, lon2, lat)
        dx, dy = bx - ax, by - ay
        largo2 = dx * dx + dy * dy
        t = 0.0 if largo2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / largo2))
        mejor = min(mejor, math.hypot(px - (ax + t * dx), py - (ay + t * dy)))
    return mejor


def celda(lat: float, lon: float) -> tuple[float, float]:
    """Redondea a la cuadrícula del pronóstico: así no sale la ubicación exacta de nadie."""
    g = REGLAS["celda_grados"]
    return (round(round(lat / g) * g, 4), round(round(lon / g) * g, 4))


# --- Inventario de arroyos -----------------------------------------------------------------------------------

@dataclass
class Tramo:
    id: str
    nombre: str
    coords: list[list[float]]
    canalizacion_osm: str
    canalizacion_verificada: str
    es_cabecera: bool
    caja: tuple[float, float, float, float] = (0, 0, 0, 0)

    def __post_init__(self) -> None:
        lons = [c[0] for c in self.coords]
        lats = [c[1] for c in self.coords]
        self.caja = (min(lons), min(lats), max(lons), max(lats))


@dataclass
class Arroyos:
    geojson: dict
    metadatos: dict
    tramos: list[Tramo]

    @classmethod
    def cargar(cls, directorio: Path | None = None) -> "Arroyos":
        """Sin carpeta y con PostgreSQL activo, de la tabla cauces; si no, de la carpeta (por defecto DIR_ARROYOS)."""
        from . import db
        if directorio is None and db.activo():
            from .db import repositorio as R
            geo, meta = R.geojson_arroyos(db.motor()), R.capa(db.motor(), "metadatos_arroyos") or {}
        else:
            ruta = Path(directorio or DIR_ARROYOS) / "arroyos.geojson"
            if not ruta.exists():
                return cls({"type": "FeatureCollection", "features": []}, {"tramos": 0}, [])
            geo = json.loads(ruta.read_text(encoding="utf-8"))
            meta_ruta = Path(directorio or DIR_ARROYOS) / "metadatos.json"
            meta = json.loads(meta_ruta.read_text(encoding="utf-8")) if meta_ruta.exists() else {}
        tramos = [Tramo(p["id"], p["nombre"], f["geometry"]["coordinates"], p["canalizacion_osm"],
                        p.get("canalizacion_verificada", "desconocido"), bool(p.get("es_cabecera")))
                  for f in geo["features"] for p in [f["properties"]]]
        return cls(geo, meta, tramos)

    def cercano(self, lat: float, lon: float, max_m: float) -> tuple[Tramo, float] | None:
        margen = max_m / 100_000
        mejor: tuple[Tramo, float] | None = None
        for t in self.tramos:
            c = t.caja
            if not (c[0] - margen <= lon <= c[2] + margen and c[1] - margen <= lat <= c[3] + margen):
                continue
            d = distancia_a_linea(lat, lon, t.coords)
            if d <= max_m and (mejor is None or d < mejor[1]):
                mejor = (t, d)
        return mejor

    def cabeceras(self, nombre: str, maximo: int = 3) -> list[tuple[float, float]]:
        """Puntos aguas arriba del arroyo (inicio de los tramos de cabecera), en celdas distintas."""
        vistas: list[tuple[float, float]] = []
        for t in self.tramos:
            if t.nombre == nombre and t.es_cabecera:
                c = celda(t.coords[0][1], t.coords[0][0])
                if c not in vistas:
                    vistas.append(c)
        return vistas[:maximo]


# --- Pronóstico ----------------------------------------------------------------------------------------------

@dataclass
class Serie:
    horas: list[datetime]          # en hora de Bogotá, desde la hora actual
    mm: list[float]
    prob: list[int | None]
    obtenido_en: datetime
    fuente: str = "Open-Meteo"
    nubes: list[int | None] = field(default_factory=list)   # nubosidad total en %, solo para el fondo del inicio
    dia: list[bool | None] = field(default_factory=list)    # si hay luz de día a esa hora (Open-Meteo is_day)

    def vigente(self, ahora: datetime) -> bool:
        return ahora - self.obtenido_en <= timedelta(hours=REGLAS["vigencia_pronostico_h"])

    def proximas(self, horas: int) -> list[tuple[datetime, float]]:
        return list(zip(self.horas[:horas], self.mm[:horas]))


Obtener = Callable[[list[tuple[float, float]]], Awaitable[list[dict]]]


async def obtener_open_meteo(celdas: list[tuple[float, float]]) -> list[dict]:
    import httpx

    params = {
        "latitude": ",".join(str(c[0]) for c in celdas),
        "longitude": ",".join(str(c[1]) for c in celdas),
        "hourly": "precipitation,precipitation_probability,cloud_cover,is_day",
        "timezone": "America/Bogota",
        "forecast_days": 2,
    }
    async with httpx.AsyncClient(timeout=20, headers={"User-Agent": "barranquilla-previene/0.3"}) as cliente:
        r = await cliente.get("https://api.open-meteo.com/v1/forecast", params=params)
        r.raise_for_status()
        datos = r.json()
    return datos if isinstance(datos, list) else [datos]


def _serie_desde_open_meteo(d: dict, ahora: datetime) -> Serie:
    h = d["hourly"]
    hora_actual = ahora.replace(minute=0, second=0, microsecond=0)
    horas, mm, prob, nubes, dia = [], [], [], [], []
    vacio = [None] * len(h["time"])
    probs = h.get("precipitation_probability") or vacio
    for t, m, p, n, d in zip(h["time"], h["precipitation"], probs, h.get("cloud_cover") or vacio, h.get("is_day") or vacio):
        dt = datetime.fromisoformat(t).replace(tzinfo=ZONA)
        if dt >= hora_actual:
            horas.append(dt)
            mm.append(float(m or 0.0))
            prob.append(p)
            nubes.append(None if n is None else int(round(n)))
            dia.append(None if d is None else bool(d))
    return Serie(horas, mm, prob, ahora, nubes=nubes, dia=dia)


@dataclass
class ServicioPronostico:
    obtener: Obtener = obtener_open_meteo
    ttl_s: float = 900                     # se vuelve a consultar cada 15 min como máximo
    _cache: dict[tuple[float, float], tuple[float, Serie]] = field(default_factory=dict)
    _candado: asyncio.Lock = field(default_factory=asyncio.Lock)
    ultimo_error: str | None = None

    async def series(self, celdas: list[tuple[float, float]], ahora: datetime) -> dict[tuple[float, float], Serie | None]:
        async with self._candado:
            faltan = [c for c in dict.fromkeys(celdas)
                      if c not in self._cache or time.monotonic() - self._cache[c][0] > self.ttl_s]
            if faltan:
                try:
                    for i in range(0, len(faltan), 50):
                        lote = faltan[i:i + 50]
                        for c, d in zip(lote, await self.obtener(lote)):
                            self._cache[c] = (time.monotonic(), _serie_desde_open_meteo(d, ahora))
                    self.ultimo_error = None
                except Exception as exc:  # noqa: BLE001 - sin pronóstico, el aviso queda gris
                    self.ultimo_error = f"{type(exc).__name__}"
            return {c: (self._cache[c][1] if c in self._cache else None) for c in celdas}


# --- Escenarios simulados ------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Escenario:
    clave: str
    nombre: str
    descripcion: str
    lugar: tuple[float, ...] | None = None         # lluvia horaria en el lugar, desde la hora actual
    aguas_arriba: tuple[float, ...] | None = None  # lluvia horaria aguas arriba
    vencido: bool = False
    alerta_roja: bool = False


_SECA = (0.0,) * 24
ESCENARIOS = {
    "lluvia_aguas_arriba": Escenario(
        "lluvia_aguas_arriba", "Lluvia fuerte aguas arriba, sin lluvia local",
        "Llueve fuerte en la cabecera de los arroyos dentro de 2 a 4 horas; donde está el ciudadano no llueve.",
        lugar=_SECA, aguas_arriba=(0, 0, 3, 14, 18, 9, 3, 1) + (0.0,) * 16),
    "lluvia_moderada": Escenario(
        "lluvia_moderada", "Lluvia moderada en toda la ciudad",
        "Lluvia de 3 a 5 mm por hora en toda la ciudad dentro de 4 a 8 horas.",
        lugar=(0, 0, 0, 0, 3, 5, 4, 3, 1) + (0.0,) * 15, aguas_arriba=(0, 0, 0, 0, 3, 5, 4, 3, 1) + (0.0,) * 15),
    "alerta_oficial": Escenario(
        "alerta_oficial", "Alerta oficial roja (simulada)",
        "Simula una alerta roja de la autoridad competente por arroyos en Barranquilla.",
        lugar=(6, 15, 22, 12, 4) + (0.0,) * 19, aguas_arriba=(10, 20, 25, 12, 4) + (0.0,) * 19, alerta_roja=True),
    "lluvia_sobre_umbral": Escenario(
        "lluvia_sobre_umbral", "Aguacero sobre el umbral de la zona",
        "Repite el aguacero del 16 de septiembre de 2026 en la estación EST-02 (32,5 y 38 mm por hora) sobre el "
        "lugar y aguas arriba: supera el umbral de lluvia de las zonas de amenaza del reto.",
        lugar=(0, 2, 6, 32.5, 38, 9, 2) + (0.0,) * 17, aguas_arriba=(0, 4, 12, 32.5, 38, 9, 2) + (0.0,) * 17),
    "datos_vencidos": Escenario(
        "datos_vencidos", "Pronóstico vencido",
        "Simula que el pronóstico no se ha podido actualizar en más de 3 horas.", vencido=True),
}


def _serie_simulada(valores: tuple[float, ...], ahora: datetime) -> Serie:
    base = ahora.replace(minute=0, second=0, microsecond=0)
    return Serie([base + timedelta(hours=i) for i in range(len(valores))], list(valores),
                 [min(100, int(v * 8)) if v else 0 for v in valores], ahora, "Escenario simulado")


ALERTA_SIMULADA = {
    "emisor": "SIMULACIÓN — no es una alerta real",
    "nivel": "rojo",
    "texto": "Alerta roja por crecientes súbitas de arroyos en Barranquilla.",
    "alcance": "Toda la ciudad",
    "simulada": True,
}


# --- Evaluación ----------------------------------------------------------------------------------------------

def hora_texto(dt: datetime) -> str:
    h = dt.hour % 12 or 12
    return f"{h} {'a. m.' if dt.hour < 12 else 'p. m.'}"


def ventana(serie: Serie, umbral: float, horas: int) -> dict | None:
    marcadas = [h for h, mm in serie.proximas(horas) if mm >= umbral]
    if not marcadas:
        return None
    desde, hasta = marcadas[0], marcadas[-1] + timedelta(hours=1)
    return {"desde": desde.isoformat(), "hasta": hasta.isoformat(),
            "texto": f"entre las {hora_texto(desde)} y las {hora_texto(hasta)}"}


def _max(serie: Serie | None, horas: int) -> float:
    return max((mm for _, mm in serie.proximas(horas)), default=0.0) if serie else 0.0


def _horario(serie: Serie | None, horas: int = 24) -> list[dict] | None:
    if serie is None:
        return None
    filas = []
    for i, (h, m, p) in enumerate(list(zip(serie.horas, serie.mm, serie.prob))[:horas]):
        fila = {"hora": h.isoformat(), "mm": round(m, 1), "prob": p}
        if i < len(serie.nubes):        # nubosidad y luz del día: solo con pronóstico real (no en simulaciones)
            fila["nubes"] = serie.nubes[i]
        if i < len(serie.dia):
            fila["dia"] = serie.dia[i]
        filas.append(fila)
    return filas


@dataclass
class Contexto:
    arroyos: Arroyos
    zona_en: Callable[[float, float], dict | None]   # zona de amenaza en el punto: id, nombre, tipo, nivel, umbral
    es_demo_exposicion: bool
    en_area: Callable[[float, float], bool]


def evaluar_lugar(lugar: dict, ctx: Contexto, series: dict, escenario: Escenario | None,
                  ahora: datetime) -> dict[str, Any]:
    lat, lon = lugar["lat"], lugar["lon"]
    base: dict[str, Any] = {"id": lugar.get("id"), "nombre": lugar["nombre"], "lat": lat, "lon": lon,
                            "arroyo": None, "exposicion": None, "lluvia": None, "ventana": None,
                            "alerta_oficial": None, "fuentes": [], "datos_insuficientes": False}
    if not ctx.en_area(lat, lon):
        return {**base, **_estado("gris", "El lugar está fuera del área que cubre la aplicación.")}

    cercano = ctx.arroyos.cercano(lat, lon, REGLAS["distancia_arroyo_m"])
    zona = ctx.zona_en(lat, lon)
    nivel = zona["nivel"] if zona and zona["tipo"] == "inundacion" else None
    cerca = bool(cercano and cercano[1] <= REGLAS["distancia_expuesto_m"])
    expuesto = bool(zona and zona["tipo"] in ("inundacion", "deslizamiento") and zona["nivel"] in ("media", "alta"))         or cerca
    if cercano:
        t, d = cercano
        base["arroyo"] = {"nombre": t.nombre, "distancia_m": round(d), "tramo": t.id,
                          "canalizacion_osm": t.canalizacion_osm,
                          "canalizacion_osm_nombre": NOMBRE_CANALIZACION[t.canalizacion_osm],
                          "canalizacion_verificada": t.canalizacion_verificada}
    base["exposicion"] = {
        "amenaza_inundacion": nivel, "cerca_de_arroyo": cerca, "expuesto": expuesto,
        "zona": zona["id"] if zona else None, "nombre_zona": zona["nombre"] if zona else None,
        "amenaza_tipo": zona["tipo"] if zona else None, "amenaza_nivel": zona["nivel"] if zona else None,
        "umbral_mm_h": zona["umbral"] if zona else None,
        "fuente_amenaza": "datos del reto" if ctx.es_demo_exposicion else "datos cargados",
    }

    s_lugar = series.get(celda(lat, lon))
    s_arriba = [series.get(c) for c in ctx.arroyos.cabeceras(cercano[0].nombre)] if cercano else []
    s_arriba = [s for s in s_arriba if s is not None]
    # Para el aviso cuenta la cabecera con más lluvia prevista.
    s_arr = max(s_arriba, key=lambda s: _max(s, REGLAS["horas_amarillo"]), default=None)
    base["lluvia"] = {"lugar": _horario(s_lugar), "aguas_arriba": _horario(s_arr)}
    for s, que in ((s_lugar, "tu sector"), (s_arr, "aguas arriba")):
        if s is not None:
            base["fuentes"].append({"nombre": f"{s.fuente} ({que})", "actualizado_en": s.obtenido_en.isoformat()})
    if base["arroyo"]:
        base["fuentes"].append({"nombre": "OpenStreetMap: cauce y canalización (sin verificar)",
                                "actualizado_en": ctx.arroyos.metadatos.get("fecha_datos_osm")})

    alerta = ALERTA_SIMULADA if escenario and escenario.alerta_roja else None
    vigentes = s_lugar is not None and s_lugar.vigente(ahora) and (not cercano or (s_arr is not None and s_arr.vigente(ahora)))
    base["datos_insuficientes"] = not vigentes
    if alerta:
        base["alerta_oficial"] = alerta
        motivo = f"{alerta['emisor']}: {alerta['texto']}"
        return {**base, **_estado("rojo", motivo)}
    if not vigentes:
        return {**base, **_estado("gris", "No hay un pronóstico de lluvia vigente: no se puede evaluar la situación.")}

    fuerte, moderada = REGLAS["lluvia_fuerte_mm_h"], REGLAS["lluvia_moderada_mm_h"]
    hn, ha = REGLAS["horas_naranja"], REGLAS["horas_amarillo"]
    arroyo = cercano[0].nombre if cercano else None
    local_f, arriba_f = _max(s_lugar, hn) >= fuerte, _max(s_arr, hn) >= fuerte
    local_m, arriba_m = _max(s_lugar, ha) >= moderada, _max(s_arr, ha) >= moderada

    umbral = zona["umbral"] if zona else None
    if umbral and max(_max(s_lugar, hn), _max(s_arr, hn)) >= umbral:
        pico = max(_max(s_lugar, hn), _max(s_arr, hn))
        donde = "aguas arriba" if _max(s_arr, hn) > _max(s_lugar, hn) else "en tu sector"
        efecto = "inundaciones" if zona["tipo"] == "inundacion" else "deslizamientos"
        motivo = (f"La lluvia prevista {donde} ({f'{pico:g}'.replace('.', ',')} mm por hora) supera el umbral de la "
                  f"zona {zona['id']} ({f'{umbral:g}'.replace('.', ',')} mm por hora), a partir del cual se esperan "
                  f"{efecto}.")
        base["ventana"] = ventana(s_arr if donde == "aguas arriba" else s_lugar, umbral, hn)
        return {**base, **_estado("naranja", motivo)}
    if expuesto and (local_f or arriba_f):
        if arriba_f and not local_m:
            motivo = (f"Se prevé lluvia fuerte aguas arriba del {arroyo}, aunque no esté lloviendo donde estás. "
                      "El agua puede bajar por el cauce y formar corrientes peligrosas.")
        elif arriba_f:
            motivo = f"Se prevé lluvia fuerte en tu sector y aguas arriba del {arroyo}."
        else:
            motivo = "Se prevé lluvia fuerte en tu sector, que está en una zona expuesta a inundaciones."
        base["ventana"] = ventana(s_arr if arriba_f else s_lugar, fuerte, hn)
        return {**base, **_estado("naranja", motivo)}
    if local_m or arriba_m or local_f or arriba_f:
        if (arriba_m or arriba_f) and not local_m:
            motivo = f"Se prevé lluvia aguas arriba del {arroyo}. Podrían formarse arroyos."
            base["ventana"] = ventana(s_arr, moderada, ha)
        else:
            motivo = "Se prevé lluvia en tu sector. Podrían formarse arroyos en las calles."
            base["ventana"] = ventana(s_lugar, moderada, ha)
        return {**base, **_estado("amarillo", motivo)}
    return {**base, **_estado("verde", "No se prevé lluvia relevante en las próximas 12 horas, según el pronóstico.")}


def _estado(estado: str, motivo: str) -> dict:
    return {"estado": estado, "color": COLOR[estado], "titulo": TITULO[estado], "motivo": motivo,
            "accion": ACCION[estado], "recomendaciones": RECOMENDACIONES[estado]}


def celdas_necesarias(lugares: list[dict], arroyos: Arroyos) -> list[tuple[float, float]]:
    celdas: list[tuple[float, float]] = []
    for l in lugares:
        celdas.append(celda(l["lat"], l["lon"]))
        c = arroyos.cercano(l["lat"], l["lon"], REGLAS["distancia_arroyo_m"])
        if c:
            celdas += arroyos.cabeceras(c[0].nombre)
    return list(dict.fromkeys(celdas))


def series_de_escenario(escenario: Escenario, celdas: list[tuple[float, float]], lugares: list[dict],
                        ahora: datetime) -> dict:
    """En un escenario, las celdas de los lugares reciben la lluvia «local» y las demás, la de «aguas arriba».
    Si una cabecera cae en la misma celda que un lugar, gana la lluvia local."""
    propias = {celda(l["lat"], l["lon"]) for l in lugares}
    if escenario.vencido:
        viejo = ahora - timedelta(hours=REGLAS["vigencia_pronostico_h"] + 2)
        return {c: Serie([], [], [], viejo, "Escenario simulado") for c in celdas}
    return {c: _serie_simulada(escenario.lugar if c in propias else escenario.aguas_arriba, ahora) for c in celdas}


def texto_aviso(a: dict) -> str:
    """Texto base de la notificación y de la explicación de QVAC: solo datos del aviso, sin coordenadas."""
    partes = [f"{a['color']}, {a['titulo'].lower()}, en {a['nombre']}.", a["motivo"]]
    if a.get("ventana"):
        partes.append(f"Según el pronóstico, {a['ventana']['texto']}.")
    partes.append(a["accion"])
    return " ".join(partes)


def rango(estado: str) -> int:
    return ORDEN.index(estado) if estado in ORDEN else -1
