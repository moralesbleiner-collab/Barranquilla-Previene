"""Fuentes del IDEAM para el tablero de señales (ver senales.py).

- **Lluvia de estaciones (datos.gov.co, conjunto 57sv-p2fu):** lluvia cada 10 minutos de las estaciones automáticas
  de Barranquilla (UNIAUTONOMA, UNIREFORMADA, ESCUELA NAVAL), con ~30 min de retraso. Cada zona toma la estación
  más cercana que esté reportando. Las horas vienen en hora de Colombia. El conjunto solo guarda las lecturas desde
  la mañana del día (en la prueba del 9 dic, desde las 07:00): si no alcanza a cubrir 72 h, el acumulado de 72 h
  queda en None y en el detalle se dice cuánto ha llovido desde la primera lectura guardada.
- **Alertas oficiales (bart.ideam.gov.co, CSV abiertos):** deslizamientos e incendios por municipio (COD_DANE 08001),
  alertas hidrológicas por subzona (2904, Bajo Magdalena entre Calamar y la desembocadura) y alertas meteomarinas por
  sector del litoral. Una alerta de más de `VIGENCIA_DIAS` días no cuenta para el riesgo: solo se lista como «vencida».

Niveles (se pasan a baja / moderada / alta, como los usa umbral.py):
- texto del IDEAM: BAJA → baja, MODERADA → moderada, ALTA → alta;
- colores: amarilla → baja, naranja → moderada, roja → alta;
- códigos de los CSV anchos (hidrológicas y meteomarinas): 0 o vacío → sin alerta, 1 (amarilla) → baja,
  2 (naranja) → moderada, 3 (roja) → alta.

Privacidad: al IDEAM no se le envía ninguna ubicación; se filtra por municipio y se descargan archivos completos.
"""
from __future__ import annotations

import csv
import logging
import math
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from functools import lru_cache
from typing import AsyncIterator, Iterable

import httpx

from .geo import distancia_m
from .senales import ZONA_HORARIA, InfoZona, Lectura

log = logging.getLogger(__name__)

AGENTE = "barranquilla-previene/0.3"
MESES = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")


def _cliente(transporte: httpx.AsyncBaseTransport | None = None) -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=httpx.Timeout(60, connect=15), headers={"User-Agent": AGENTE},
                             transport=transporte, follow_redirects=True)


def numero(x: float, decimales: int = 1) -> str:
    """Número con coma decimal, como se escribe en Colombia."""
    return f"{round(x, decimales):g}".replace(".", ",")


def fecha_corta(d: date) -> str:
    return f"{d.day} {MESES[d.month - 1]}"


def _num(x) -> float | None:
    try:
        v = float(str(x).strip())
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


# --- Lluvia de las estaciones automáticas de Barranquilla ----------------------------------------------------------

URL_ESTACIONES = "https://www.datos.gov.co/resource/57sv-p2fu.json"
MUNICIPIO = "Barranquilla"
SENSOR_LLUVIA = "0240"           # «Precipitación acumulada 10 minutos», en mm
POR_PAGINA = 5000
FRESCURA_MAX = timedelta(minutes=90)   # una estación sin lecturas en 90 min no está reportando
HORAS_ACUMULADO = 72


@dataclass
class Estacion:
    codigo: str
    nombre: str
    lat: float
    lon: float
    lecturas: dict[datetime, float] = field(default_factory=dict)  # hora local (sin zona) → mm en 10 min

    @property
    def ultima(self) -> datetime | None:
        return max(self.lecturas) if self.lecturas else None

    @property
    def primera(self) -> datetime | None:
        return min(self.lecturas) if self.lecturas else None


def nombre_estacion(texto: str) -> str:
    """«UNIAUTONOMA - AUT [2904000177]» → «UNIAUTONOMA»."""
    return re.split(r"\s+-\s+AUT\b|\s*\[", texto or "")[0].strip() or texto


def parametros_estaciones(desde_local: datetime, pagina: int = 0) -> dict:
    return {"municipio": MUNICIPIO, "codigosensor": SENSOR_LLUVIA,
            "$where": f"fechaobservacion > '{desde_local:%Y-%m-%dT%H:%M:%S}'",
            "$order": "fechaobservacion DESC, codigoestacion", "$limit": POR_PAGINA, "$offset": pagina * POR_PAGINA}


def parsear_estaciones(filas: Iterable[dict]) -> dict[str, Estacion]:
    """Filas de datos.gov.co → estaciones con sus lecturas de 10 min. Filas sin hora, valor o coordenadas se saltan."""
    out: dict[str, Estacion] = {}
    for f in filas:
        if str(f.get("codigosensor", SENSOR_LLUVIA)) != SENSOR_LLUVIA:
            continue
        cod = str(f.get("codigoestacion") or "").strip()
        lat, lon, mm = _num(f.get("latitud")), _num(f.get("longitud")), _num(f.get("valorobservado"))
        try:
            t = datetime.fromisoformat(str(f.get("fechaobservacion"))).replace(tzinfo=None)
        except ValueError:
            continue
        if not cod or lat is None or lon is None or mm is None or mm < 0:
            continue
        e = out.setdefault(cod, Estacion(cod, nombre_estacion(str(f.get("nombreestacion") or cod)), lat, lon))
        e.lecturas[t] = mm
    return out


@dataclass
class ResumenEstacion:
    estacion: Estacion
    reportando: bool
    mm_h: float | None            # lluvia de los 60 min que terminan en la última lectura
    lecturas_hora: int
    acumulado_72h: float | None   # None si la fuente no guarda 72 h
    desde_primera: float          # lluvia desde la primera lectura guardada


def resumir_estacion(e: Estacion, ahora_local: datetime) -> ResumenEstacion:
    ult, prim = e.ultima, e.primera
    if ult is None:
        return ResumenEstacion(e, False, None, 0, None, 0.0)
    hora = [mm for t, mm in e.lecturas.items() if t > ult - timedelta(minutes=60)]
    cubre_72h = prim is not None and prim <= ult - timedelta(hours=HORAS_ACUMULADO) + timedelta(minutes=10)
    acum = round(sum(mm for t, mm in e.lecturas.items() if t > ult - timedelta(hours=HORAS_ACUMULADO)), 1) \
        if cubre_72h else None
    return ResumenEstacion(e, ahora_local - ult <= FRESCURA_MAX, round(sum(hora), 1), len(hora), acum,
                           round(sum(e.lecturas.values()), 1))


def asignar_estaciones(zonas: list[InfoZona], resumenes: dict[str, ResumenEstacion]
                       ) -> dict[str, tuple[ResumenEstacion, float, ResumenEstacion | None]]:
    """Por zona: (estación más cercana que está reportando, distancia en m, estación más cercana si no reporta)."""
    out = {}
    for z in zonas:
        por_dist = sorted(((distancia_m(z.lat, z.lon, r.estacion.lat, r.estacion.lon), r) for r in resumenes.values()),
                          key=lambda x: x[0])
        if not por_dist:
            continue
        mas_cercana = por_dist[0][1]
        util = next(((d, r) for d, r in por_dist if r.reportando), None)
        if util is None:
            continue
        out[z.id] = (util[1], util[0], None if mas_cercana is util[1] else mas_cercana)
    return out


def lecturas_lluvia(zonas: list[InfoZona], estaciones: dict[str, Estacion], ahora_local: datetime) -> dict[str, Lectura]:
    resumenes = {c: resumir_estacion(e, ahora_local) for c, e in estaciones.items()}
    out = {}
    for zid, (r, dist, callada) in asignar_estaciones(zonas, resumenes).items():
        e = r.estacion
        n = r.lecturas_hora
        partes = [f"Estación IDEAM {e.nombre} a {numero(dist / 1000)} km; {n} lectura{'' if n == 1 else 's'} de 10 min "
                  f"hasta las {e.ultima:%H:%M}."]
        if callada is not None:
            u = callada.estacion.ultima
            partes.append(f"La más cercana ({callada.estacion.nombre}) no reporta"
                          + (f" desde las {u:%H:%M} del {fecha_corta(u.date())}." if u else "."))
        if r.acumulado_72h is None:
            partes.append(f"La fuente solo guarda desde las {e.primera:%H:%M} del {fecha_corta(e.primera.date())}: "
                          f"{numero(r.desde_primera)} mm desde entonces (sin acumulado de 72 h).")
        out[zid] = Lectura(mm_h=r.mm_h, acumulado_72h=r.acumulado_72h,
                           hora=e.ultima.replace(tzinfo=ZONA_HORARIA).isoformat(timespec="minutes"),
                           detalle=" ".join(partes))
    return out


class LluviaIdeam:
    clave = "ideam_estaciones"
    nombre = "IDEAM: lluvia de estaciones de Barranquilla"
    tipo = "lluvia"
    intervalo_s = 600
    vigencia_s = 5400

    def __init__(self, transporte: httpx.AsyncBaseTransport | None = None):
        self._transporte = transporte

    def disponible(self) -> tuple[bool, str | None]:
        return True, None

    async def leer(self, zonas: list[InfoZona], ahora: datetime | None = None) -> dict[str, Lectura]:
        ahora_local = (ahora or datetime.now(ZONA_HORARIA)).astimezone(ZONA_HORARIA).replace(tzinfo=None)
        desde = ahora_local - timedelta(hours=HORAS_ACUMULADO, minutes=10)
        filas: list[dict] = []
        async with _cliente(self._transporte) as c:
            for pagina in range(10):
                r = await c.get(URL_ESTACIONES, params=parametros_estaciones(desde, pagina))
                r.raise_for_status()
                lote = r.json()
                filas.extend(lote)
                if len(lote) < POR_PAGINA:
                    break
        estaciones = parsear_estaciones(filas)
        if not estaciones:
            raise RuntimeError("el IDEAM no trae lecturas de lluvia de Barranquilla")
        out = lecturas_lluvia(zonas, estaciones, ahora_local)
        if not out:
            raise RuntimeError("ninguna estación del IDEAM en Barranquilla reporta en los últimos 90 min")
        return out


# --- Alertas oficiales (CSV abiertos del IDEAM) ---------------------------------------------------------------------

URL_ALERTAS = "https://bart.ideam.gov.co/ospa/DatosAbiertos"
ARCHIVOS = {
    "deslizamiento": f"{URL_ALERTAS}/Alertas_Deslizamientos/alertas_deslizamientos.csv",
    "incendio": f"{URL_ALERTAS}/Alertas_Incendios/alertas_incendios.csv",
    "hidrologica": f"{URL_ALERTAS}/Alertas_Hidrologicas/alertas_hidrologicas.csv",
    "meteomarina": f"{URL_ALERTAS}/Alertas_Meteomarinas/alertas_meteomarinas.csv",
}
COD_DANE = "08001"                        # Barranquilla
SUBZONA = "2904"                          # Directos al Bajo Magdalena entre Calamar y la desembocadura
SECTORES_MARINOS = {"9": "Centro del litoral Caribe", "3": "Caribe central"}
VIGENCIA_DIAS = 3
FUENTE_ALERTAS = "IDEAM"
NIVEL_TEXTO = {"BAJA": "baja", "MODERADA": "moderada", "ALTA": "alta",
               "AMARILLA": "baja", "NARANJA": "moderada", "ROJA": "alta"}
NIVEL_CODIGO = {1: "baja", 2: "moderada", 3: "alta"}
COLOR_NIVEL = {"baja": "amarilla", "moderada": "naranja", "alta": "roja"}


def nivel_ideam(valor) -> str | None:
    """BAJA/MODERADA/ALTA, amarilla/naranja/roja o 0–3 → baja/moderada/alta (None: sin alerta o no se entiende)."""
    v = str(valor if valor is not None else "").strip().upper()
    v = v.removeprefix("ALERTA ").strip()
    if v in NIVEL_TEXTO:
        return NIVEL_TEXTO[v]
    n = _num(v)
    if n is None or n != int(n):
        return None
    return NIVEL_CODIGO.get(int(n))


_FORMATOS_FECHA = ("%d/%m/%Y %H:%M", "%d/%m/%Y", "%Y-%m-%d-%H:%M:%S", "%Y-%m-%d-%H:%M", "%Y-%m-%d %H:%M:%S",
                   "%Y-%m-%d")


@lru_cache(maxsize=8192)  # los archivos repiten pocas fechas en cien mil filas
def fecha_ideam(texto: str) -> datetime | None:
    """Fechas de los CSV del IDEAM: «2/12/2026», «1/01/2026 0:00», «2026-12-02-15:31:30», «2026-12-02-15:31».
    Las columnas repetidas traen un sufijo («2/12/2026.1») que se quita. Hora de Colombia, sin zona."""
    t = re.sub(r"\.\d+$", "", (texto or "").strip())
    for f in _FORMATOS_FECHA:
        try:
            return datetime.strptime(t, f)
        except ValueError:
            continue
    return None


def _celdas(linea: str) -> list[str]:
    return next(csv.reader([linea], delimiter=";"))


class LectorMunicipal:
    """Lee línea por línea un CSV municipal (deslizamientos o incendios): guarda la fecha del último boletín y las
    filas del municipio. Formato: OBJECTID;REGION;DEPARTAMENTO;MUNICIPIO;COD_DANE;TEXTO_AMENAZA;...;FECHA_EJECUCION"""

    def __init__(self, cod_dane: str = COD_DANE):
        self.cod_dane = cod_dane
        self._enc: list[str] | None = None
        self.ultimo_boletin: date | None = None
        self.filas: list[tuple[date, str | None, str]] = []   # (fecha, nivel, texto original)

    def linea(self, texto: str) -> None:
        texto = texto.lstrip("﻿").rstrip("\r\n")
        if not texto.strip():
            return
        if self._enc is None:
            self._enc = [c.strip().upper() for c in _celdas(texto)]
            return
        c = _celdas(texto)
        if len(c) < len(self._enc):
            return
        fila = dict(zip(self._enc, c))
        f = fecha_ideam(fila.get("FECHA_EJECUCION", ""))
        if f is None:
            return
        d = f.date()
        if self.ultimo_boletin is None or d > self.ultimo_boletin:
            self.ultimo_boletin = d
        if fila.get("COD_DANE", "").strip().zfill(5) == self.cod_dane:
            texto_nivel = fila.get("TEXTO_AMENAZA", "").strip()
            self.filas.append((d, nivel_ideam(texto_nivel), texto_nivel))

    def alerta(self) -> tuple[date, str] | None:
        """(fecha, nivel) del municipio en el último boletín; None si el municipio no sale (sin alerta)."""
        if self.ultimo_boletin is None:
            return None
        del_dia = [(d, n) for d, n, _ in self.filas if d == self.ultimo_boletin and n]
        if not del_dia:
            return None
        orden = {"baja": 1, "moderada": 2, "alta": 3}
        return max(del_dia, key=lambda x: orden[x[1]])


class LectorAncho:
    """Lee un CSV ancho (una fila por subzona o sector, una columna por fecha) y guarda solo las filas pedidas.
    `columna_clave`: nombre de la columna que identifica la fila (CODIGO o ID_SECTOR)."""

    def __init__(self, columna_clave: str, claves: Iterable[str]):
        self.columna_clave = columna_clave.upper()
        self.claves = {str(k) for k in claves}
        self._enc: list[str] | None = None
        self.fechas: list[tuple[int, datetime]] = []        # (índice de columna, fecha)
        self.filas: list[dict] = []                        # {meta: {...}, serie: [(fecha, nivel)]}

    def linea(self, texto: str) -> None:
        texto = texto.lstrip("﻿").rstrip("\r\n")
        if not texto.strip():
            return
        c = _celdas(texto)
        if self._enc is None:
            self._enc = [x.strip() for x in c]
            self.fechas = [(i, f) for i, x in enumerate(self._enc) if (f := fecha_ideam(x)) is not None]
            enc_mayus = [x.upper() for x in self._enc]
            self._i_clave = enc_mayus.index(self.columna_clave) if self.columna_clave in enc_mayus else None
            self._i_fechas = {i for i, _ in self.fechas}
            return
        i_clave = self._i_clave
        if i_clave is None or i_clave >= len(c) or c[i_clave].strip() not in self.claves:
            return
        meta = {self._enc[i]: c[i].strip() for i in range(min(len(c), len(self._enc))) if i not in self._i_fechas}
        serie: dict[datetime, str | None] = {}
        for i, f in self.fechas:
            v = nivel_ideam(c[i]) if i < len(c) else None
            # columnas repetidas de la misma fecha: cuenta la de mayor nivel
            if f not in serie or (v and (serie[f] is None or _orden(v) > _orden(serie[f]))):
                serie[f] = v
        self.filas.append({"meta": meta, "serie": sorted(serie.items())})

    @property
    def ultima_fecha(self) -> datetime | None:
        return max((f for _, f in self.fechas), default=None)


def _orden(nivel: str | None) -> int:
    return {"baja": 1, "moderada": 2, "alta": 3}.get(nivel or "", 0)


def estado_actual(serie: list[tuple[datetime, str | None]]) -> tuple[str | None, datetime | None, datetime | None]:
    """(nivel en la última fecha, desde cuándo sigue igual, última fecha) de una serie ordenada."""
    if not serie:
        return None, None, None
    ultima, nivel = serie[-1]
    desde = ultima
    for f, v in reversed(serie):
        if v != nivel:
            break
        desde = f
    return nivel, desde, ultima


def vencida(fecha: date | datetime | None, hoy: date) -> bool:
    if fecha is None:
        return True
    d = fecha.date() if isinstance(fecha, datetime) else fecha
    return (hoy - d).days > VIGENCIA_DIAS


def _iso(f: date | datetime | None) -> str | None:
    if f is None:
        return None
    if isinstance(f, datetime):
        return f.replace(tzinfo=ZONA_HORARIA).isoformat(timespec="minutes")
    return f.isoformat()


def armar_alertas(zonas: list[InfoZona], mun: dict[str, LectorMunicipal], hidro: LectorAncho | None,
                  marina: LectorAncho | None, hoy: date) -> dict[str, Lectura]:
    """Junta los cuatro archivos en una lectura por zona."""
    por_tipo: dict[str, list[dict]] = {"deslizamiento": [], "incendio_forestal": [], "inundacion": [], "todas": []}
    nivel_vigente: dict[str, str | None] = {"deslizamiento": None, "incendio_forestal": None}
    hora_tipo: dict[str, str | None] = {}
    resumen: list[str] = []

    titulos = {"deslizamiento": ("deslizamiento", "Alerta por deslizamientos para Barranquilla", "deslizamientos"),
               "incendio": ("incendio_forestal", "Alerta por incendios de la cobertura vegetal para Barranquilla",
                            "incendios")}
    for clave, lector in mun.items():
        tipo_zona, titulo, palabra = titulos[clave]
        b = lector.ultimo_boletin
        if b is None:
            resumen.append(f"{palabra}: sin datos")
            continue
        hora_tipo[tipo_zona] = _iso(b)
        viejo = vencida(b, hoy)
        a = lector.alerta()
        if a is None:
            resumen.append(f"{palabra}: sin alerta para Barranquilla en el boletín del {fecha_corta(b)}"
                           + (" (boletín desactualizado)" if viejo else ""))
            continue
        d, nivel = a
        estado = "vencida" if viejo else "vigente"
        if not viejo:
            nivel_vigente[tipo_zona] = nivel
        por_tipo[tipo_zona].append({"nivel": nivel, "titulo": f"{titulo} ({COLOR_NIVEL[nivel]})",
                                    "fuente": FUENTE_ALERTAS, "desde": _iso(d), "hasta": None,
                                    "url": ARCHIVOS[clave], "estado": estado})
        resumen.append(f"{palabra}: {nivel} el {fecha_corta(d)}" + (" (vencida)" if viejo else ""))

    if hidro is not None:
        for fila in hidro.filas:
            nivel, desde, ultima = estado_actual(fila["serie"])
            if ultima is not None:
                hora_tipo["inundacion"] = _iso(ultima)
            viejo = vencida(ultima, hoy)
            if nivel is None:
                resumen.append(f"río Magdalena (subzona {SUBZONA}): sin alerta"
                               + (f" al {fecha_corta(ultima.date())}" if ultima else "")
                               + (" (dato desactualizado)" if viejo else ""))
                continue
            por_tipo["inundacion"].append({
                "nivel": nivel, "titulo": f"Alerta hidrológica {COLOR_NIVEL[nivel]}: río Magdalena entre Calamar y "
                                          f"la desembocadura (subzona {SUBZONA})",
                "fuente": FUENTE_ALERTAS, "desde": _iso(desde), "hasta": None, "url": ARCHIVOS["hidrologica"],
                "estado": "vencida" if viejo else "vigente"})
            resumen.append(f"río Magdalena: {nivel}" + (" (vencida)" if viejo else ""))

    if marina is not None:
        activas = 0
        for fila in marina.filas:
            nivel, desde, ultima = estado_actual(fila["serie"])
            if nivel is None:
                continue
            activas += 1
            tipo_alerta = fila["meta"].get("TIPO_ALERTA", "Alerta meteomarina")
            sector = fila["meta"].get("SECTOR") or SECTORES_MARINOS.get(fila["meta"].get("ID_SECTOR", ""), "")
            # Tiempo lluvioso y ciclones tocan a toda la ciudad; viento, oleaje y pleamar, a las zonas de inundación.
            destino = "inundacion" if re.search(r"viento|oleaje|pleamar", tipo_alerta, re.I) else "todas"
            viejo = vencida(ultima, hoy)
            por_tipo[destino].append({
                "nivel": nivel, "titulo": f"Alerta meteomarina {COLOR_NIVEL[nivel]}: {tipo_alerta} ({sector})",
                "fuente": FUENTE_ALERTAS, "desde": _iso(desde), "hasta": None, "url": ARCHIVOS["meteomarina"],
                "estado": "vencida" if viejo else "vigente"})
        u = marina.ultima_fecha
        resumen.append(f"meteomarinas (litoral y mar Caribe central): {activas or 'ninguna'}"
                       + (f" al {fecha_corta(u.date())}" if u else "")
                       + (" (dato desactualizado)" if vencida(u, hoy) else ""))

    detalle = "Alertas oficiales del IDEAM — " + "; ".join(resumen) + "." if resumen else None
    out = {}
    for z in zonas:
        out[z.id] = Lectura(
            alerta_deslizamiento=nivel_vigente["deslizamiento"] if z.tipo == "deslizamiento" else None,
            alerta_incendio=nivel_vigente["incendio_forestal"] if z.tipo == "incendio_forestal" else None,
            alertas=[dict(a) for a in por_tipo.get(z.tipo, []) + por_tipo["todas"]],
            hora=hora_tipo.get(z.tipo) or next(iter(hora_tipo.values()), None), detalle=detalle)
    return out


async def lineas_de(c: httpx.AsyncClient, url: str) -> AsyncIterator[str]:
    """Descarga en flujo y entrega línea por línea (UTF-8; el servidor anuncia ISO-8859-1 pero manda UTF-8)."""
    async with c.stream("GET", url) as r:
        r.raise_for_status()
        resto = b""
        async for trozo in r.aiter_bytes():
            resto += trozo
            *lineas, resto = resto.split(b"\n")
            for b in lineas:
                yield _decodificar(b)
        if resto:
            yield _decodificar(resto)


def _decodificar(b: bytes) -> str:
    try:
        return b.decode("utf-8-sig")
    except UnicodeDecodeError:
        return b.decode("latin-1")


class AlertasIdeam:
    clave = "ideam_alertas"
    nombre = "IDEAM: alertas oficiales"
    tipo = "alerta_oficial"
    intervalo_s = 3 * 3600
    vigencia_s = 12 * 3600

    def __init__(self, transporte: httpx.AsyncBaseTransport | None = None):
        self._transporte = transporte

    def disponible(self) -> tuple[bool, str | None]:
        return True, None

    async def leer(self, zonas: list[InfoZona], hoy: date | None = None) -> dict[str, Lectura]:
        hoy = hoy or datetime.now(ZONA_HORARIA).date()
        mun = {"deslizamiento": LectorMunicipal(), "incendio": LectorMunicipal()}
        hidro = LectorAncho("CODIGO", [SUBZONA])
        marina = LectorAncho("ID_SECTOR", SECTORES_MARINOS)
        lectores = {**mun, "hidrologica": hidro, "meteomarina": marina}
        fallas = []
        async with _cliente(self._transporte) as c:
            for clave, lector in lectores.items():
                try:
                    async for linea in lineas_de(c, ARCHIVOS[clave]):
                        lector.linea(linea)
                except (httpx.HTTPError, csv.Error) as exc:
                    log.warning("Alertas IDEAM: no se pudo leer %s: %s", clave, exc)
                    fallas.append(clave)
        if len(fallas) == len(lectores):
            raise RuntimeError("no se pudo leer ningún archivo de alertas del IDEAM")
        return armar_alertas(zonas, {k: v for k, v in mun.items() if k not in fallas},
                             None if "hidrologica" in fallas else hidro,
                             None if "meteomarina" in fallas else marina, hoy)
