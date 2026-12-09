"""Carga y limpieza de los datos del reto (formato oficial de los organizadores).

Archivos: inmuebles.csv, hogares.csv, zonas_amenaza.geojson, eventos_historicos.csv, estaciones_lluvia.csv,
lluvia_horaria_sep2026.csv y costos_referencia.csv. Los datos de muestra son 100 % sintéticos.

La limpieza no inventa datos. Cada corrección queda en el reporte de limpieza con los ids afectados:
- filas duplicadas exactas: se conserva una;
- mismo id con contenido distinto: se conserva la fila con la visita más reciente;
- latitud y longitud invertidas: se intercambian si así el punto cae en el área de estudio;
- coordenadas fuera del área: el inmueble se excluye del análisis;
- categorías escritas distinto («LA ESPERANZA», « La esperanza »): se unifican con la forma más frecuente;
- vacíos: quedan vacíos y se marcan. El modelo usa un valor intermedio declarado y el inmueble entra a la lista
  de visitas técnicas para completar el dato;
- construcciones del año de corte: se marcan como nuevas para el control de la ocupación;
- teléfonos: se verifica que vengan enmascarados; si alguno no lo está, se enmascara al cargar.
"""
from __future__ import annotations

import csv
import json
import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path

from .geo import Caja, caja, contiene, en_caja

DIR_DATOS_DEFECTO = Path(__file__).resolve().parent.parent / "data" / "reto"

TIPOS = ("inundacion", "deslizamiento", "incendio_forestal")
NOMBRE_TIPO = {
    "inundacion": "Inundación",
    "deslizamiento": "Deslizamiento",
    "incendio_forestal": "Incendio forestal",
}
NIVELES_AMENAZA = ("baja", "media", "alta")
AREA_ESTUDIO: Caja = (-74.95, 10.85, -74.70, 11.12)  # lon_min, lat_min, lon_max, lat_max (Barranquilla)
ANIO_CONSTRUCCION_NUEVA = 2026          # construido en el año de corte: posible ocupación nueva
FECHA_CORTE = date(2026, 12, 9)          # fecha de referencia del análisis (día 1 del hackatón)
ANIOS_VISITA_VIGENTE = 3                 # una visita técnica de hace más de 3 años se considera vencida
_RE_TEL_ENMASCARADO = re.compile(r"^\d{3}\*{3}\d{4}$")


# --- Estructuras ------------------------------------------------------------------------------------------

@dataclass
class Hogar:
    id: str
    id_inmueble: str
    num_personas: int
    menores_5: int
    adultos_mayores: int
    personas_discapacidad: int
    grupo_sisben: str | None
    tenencia: str | None
    canal_contacto: str | None
    telefono_enmascarado: str | None
    acepta_notificaciones: bool
    # jefe_hogar_sexo y jefe_hogar_rango_edad se leen pero no se guardan: el modelo no los usa (minimización).


@dataclass
class Inmueble:
    id: str
    codigo_predial: str
    direccion_aprox: str
    barrio: str
    localidad: str
    lat: float
    lon: float
    id_zona: str
    tipo_amenaza: str
    fuente_amenaza: str
    nivel_amenaza: str
    distancia_cauce_m: float | None
    distancia_vegetacion_m: float | None
    pendiente_pct: float | None
    uso: str
    estrato: int | None
    tipo_ocupacion: str | None
    material: str | None
    num_pisos: int | None
    anio_construccion: int | None
    estado_estructural: str | None
    area_m2: float | None
    alcantarillado: bool | None
    muro_contencion: bool | None
    eventos_previos: int
    fecha_ultimo_evento: date | None
    num_hogares: int
    num_personas: int
    menores_5: int
    adultos_mayores: int
    personas_discapacidad: int
    avaluo_cop: float | None
    fecha_ultima_visita: date | None
    hogares: list[Hogar] = field(default_factory=list)
    marcas: list[str] = field(default_factory=list)  # correcciones y alertas de calidad de este inmueble

    @property
    def vulnerables(self) -> int:
        """Menores de 5, adultos mayores y personas con discapacidad (pueden solaparse: es un conteo de condiciones)."""
        return self.menores_5 + self.adultos_mayores + self.personas_discapacidad

    @property
    def construccion_nueva(self) -> bool:
        return (self.anio_construccion or 0) >= ANIO_CONSTRUCCION_NUEVA

    @property
    def visita_vigente(self) -> bool:
        v = self.fecha_ultima_visita
        return v is not None and (FECHA_CORTE - v).days <= 365 * ANIOS_VISITA_VIGENTE


@dataclass
class Poligono:
    """Un polígono de amenaza (cada zona tiene un núcleo de amenaza alta y un anillo de amenaza media)."""
    id: str
    nombre: str
    tipo: str
    nivel: str
    geometria: dict
    caja: Caja


@dataclass
class Zona:
    id: str
    nombre: str
    tipo: str
    fuente: str
    localidad: str
    barrios: list[str]
    umbral_lluvia_mm_h: float | None
    poligonos: list[Poligono]
    cauce: list[list[float]] | None  # LineString [lon, lat]


@dataclass
class Evento:
    id: str
    fecha: date
    tipo_evento: str
    id_zona: str
    barrio: str
    lat: float
    lon: float
    lluvia_mm_24h: float | None
    viviendas_afectadas: int
    viviendas_destruidas: int
    personas_afectadas: int
    personas_heridas: int
    atendido_por: str


@dataclass
class Estacion:
    id: str
    nombre: str
    lat: float
    lon: float
    zonas: list[str]


@dataclass
class Costo:
    clave: str
    nombre: str
    unidad: str
    valor_cop: float


@dataclass
class Correccion:
    clave: str
    titulo: str
    accion: str
    cantidad: int
    ids: list[str]
    detalle: list[str] = field(default_factory=list)


@dataclass
class Datos:
    origen: str
    inmuebles: list[Inmueble]
    zonas: dict[str, Zona]
    eventos: list[Evento]
    estaciones: list[Estacion]
    lluvia: dict[str, list[tuple[datetime, float]]]
    costos: dict[str, Costo]
    limpieza: list[Correccion]
    resumen_limpieza: dict
    metadatos: dict

    @property
    def poligonos(self) -> list[Poligono]:
        return [p for z in self.zonas.values() for p in z.poligonos]

    @property
    def por_id(self) -> dict[str, Inmueble]:
        return {i.id: i for i in self.inmuebles}


# --- Utilidades de lectura ----------------------------------------------------------------------------------

def normalizar(texto: str) -> str:
    """Minúsculas, sin tildes y con espacios simples: la llave para comparar categorías."""
    sin_tildes = unicodedata.normalize("NFD", " ".join(texto.split()).lower())
    return "".join(c for c in sin_tildes if unicodedata.category(c) != "Mn")


def _leer_csv(ruta: Path) -> list[dict[str, str]]:
    with ruta.open(encoding="utf-8-sig", newline="") as f:
        return [{k.strip(): (v or "").strip() for k, v in fila.items() if k} for fila in csv.DictReader(f)]


def _entero(v: str) -> int | None:
    try:
        return int(float(v)) if v != "" else None
    except ValueError:
        return None


def _decimal(v: str) -> float | None:
    try:
        return float(v.replace(",", ".")) if v != "" else None
    except ValueError:
        return None


def _booleano(v: str) -> bool | None:
    n = normalizar(v)
    if n in ("true", "verdadero", "si", "1"):
        return True
    if n in ("false", "falso", "no", "0"):
        return False
    return None


def _fecha(v: str) -> date | None:
    try:
        return date.fromisoformat(v[:10]) if v else None
    except ValueError:
        return None


def _canonicas(valores: list[str]) -> dict[str, str]:
    """Para cada llave normalizada, la escritura más frecuente (a igualdad, la que no está toda en mayúsculas)."""
    por_llave: dict[str, Counter] = defaultdict(Counter)
    for v in valores:
        if v:
            por_llave[normalizar(v)][" ".join(v.split())] += 1
    return {k: max(c.items(), key=lambda kv: (kv[1], not kv[0].isupper(), kv[0]))[0] for k, c in por_llave.items()}


def enmascarar(telefono: str) -> str:
    digitos = re.sub(r"\D", "", telefono)
    return f"{digitos[:3]}***{digitos[-4:]}" if len(digitos) >= 7 else "***"


# --- Carga --------------------------------------------------------------------------------------------------

COLUMNAS_INMUEBLES = (
    "id_inmueble", "codigo_predial", "direccion_aprox", "barrio", "localidad", "latitud", "longitud", "id_zona",
    "tipo_amenaza", "fuente_amenaza", "nivel_amenaza", "distancia_cauce_m", "distancia_vegetacion_m",
    "pendiente_terreno_pct", "uso", "estrato", "tipo_ocupacion", "material_predominante", "num_pisos",
    "anio_construccion_aprox", "estado_estructural", "area_construida_m2", "tiene_alcantarillado",
    "tiene_muro_contencion", "eventos_previos", "fecha_ultimo_evento", "num_hogares", "num_personas", "menores_5",
    "adultos_mayores", "personas_discapacidad", "avaluo_catastral_cop", "fecha_ultima_visita",
)
CATEGORICAS = ("barrio", "localidad", "uso", "tipo_ocupacion", "material_predominante", "estado_estructural",
               "fuente_amenaza")


def _cargar_zonas(ruta: Path) -> dict[str, Zona]:
    gj = json.loads(ruta.read_text(encoding="utf-8"))
    zonas: dict[str, Zona] = {}
    for f in gj["features"]:
        p, g = f["properties"], f["geometry"]
        z = zonas.get(p["id_zona"])
        if z is None:
            umbral = p.get("umbral_lluvia_mm_h")
            z = zonas[p["id_zona"]] = Zona(
                id=p["id_zona"], nombre=p["nombre_zona"], tipo=p["tipo_amenaza"], fuente=p.get("fuente") or "",
                localidad=p.get("localidad") or "", barrios=[b.strip() for b in (p.get("barrios") or "").split(",")
                                                            if b.strip()],
                umbral_lluvia_mm_h=float(umbral) if umbral not in (None, "") else None, poligonos=[], cauce=None)
        if p.get("elemento") == "cauce" or g["type"] == "LineString":
            z.cauce = g["coordinates"]
        elif g["type"] in ("Polygon", "MultiPolygon"):
            z.poligonos.append(Poligono(z.id, z.nombre, z.tipo, p.get("nivel_amenaza") or "media", g, caja(g)))
    for z in zonas.values():  # el núcleo de amenaza alta primero: al buscar un punto gana el nivel más alto
        z.poligonos.sort(key=lambda q: -NIVELES_AMENAZA.index(q.nivel))
    return zonas


def _clave_costo(nombre: str) -> str:
    n = normalizar(nombre)
    for palabra, clave in (("reubicacion", "reubicacion"), ("mejoramiento", "mejoramiento"), ("muro", "muro"),
                           ("drenaje", "drenaje"), ("canalizacion", "canalizacion"), ("limpieza y mant", "limpieza_cauce"),
                           ("cortafuego", "cortafuego"), ("visita", "visita")):
        if palabra in n:
            return clave
    return re.sub(r"[^a-z0-9]+", "_", n).strip("_")


def cargar(directorio: Path | None = None) -> Datos:
    d = Path(directorio or DIR_DATOS_DEFECTO)
    correcciones: list[Correccion] = []
    filas = _leer_csv(d / "inmuebles.csv")
    faltan = [c for c in COLUMNAS_INMUEBLES if filas and c not in filas[0]]
    if faltan:
        raise ValueError(f"A inmuebles.csv le faltan columnas: {', '.join(faltan)}")
    leidas = len(filas)

    # 1. Duplicados exactos y por id.
    vistos: dict[tuple, str] = {}
    unicas, dup_exactos = [], []
    for f in filas:
        llave = tuple(f[c] for c in COLUMNAS_INMUEBLES)
        if llave in vistos:
            dup_exactos.append(f["id_inmueble"])
            continue
        vistos[llave] = f["id_inmueble"]
        unicas.append(f)
    correcciones.append(Correccion("duplicados", "Filas duplicadas", "Se eliminó la copia y se conservó una fila.",
                                   len(dup_exactos), dup_exactos))
    por_id: dict[str, dict] = {}
    conflicto: list[str] = []
    for f in unicas:
        previo = por_id.get(f["id_inmueble"])
        if previo is None:
            por_id[f["id_inmueble"]] = f
            continue
        conflicto.append(f["id_inmueble"])
        if (f["fecha_ultima_visita"] or "") > (previo["fecha_ultima_visita"] or ""):
            por_id[f["id_inmueble"]] = f
    correcciones.append(Correccion("id_repetido", "Mismo id con datos distintos",
                                   "Se conservó la fila con la visita técnica más reciente.", len(conflicto), conflicto))

    # 2. Categorías: misma palabra escrita distinto.
    canon = {c: _canonicas([f[c] for f in por_id.values()]) for c in CATEGORICAS}
    cambios_texto: list[str] = []
    detalle_texto: Counter = Counter()
    for f in por_id.values():
        for c in CATEGORICAS:
            if f[c]:
                nuevo = canon[c][normalizar(f[c])]
                if nuevo != f[c]:
                    detalle_texto[f"{c}: «{f[c]}» → «{nuevo}»"] += 1
                    cambios_texto.append(f["id_inmueble"])
                    f[c] = nuevo
    correcciones.append(Correccion(
        "texto", "Nombres escritos distinto (mayúsculas, espacios)",
        "Se unificó con la escritura más frecuente del mismo nombre.", len(set(cambios_texto)),
        sorted(set(cambios_texto)), [f"{k} ({v})" for k, v in sorted(detalle_texto.items())]))

    # 3. Coordenadas.
    invertidas, fuera = [], []
    inmuebles: list[Inmueble] = []
    for f in por_id.values():
        lat, lon = _decimal(f["latitud"]), _decimal(f["longitud"])
        marcas: list[str] = []
        if lat is None or lon is None:
            fuera.append(f["id_inmueble"])
            continue
        if not en_caja(AREA_ESTUDIO, lon, lat) and en_caja(AREA_ESTUDIO, lat, lon):
            lat, lon = lon, lat
            invertidas.append(f["id_inmueble"])
            marcas.append("coordenadas_invertidas")
        if not en_caja(AREA_ESTUDIO, lon, lat):
            fuera.append(f["id_inmueble"])
            continue
        if f["id_inmueble"] in cambios_texto:
            marcas.append("texto_normalizado")
        material = f["material_predominante"] or None
        estado = f["estado_estructural"] or None
        if material is None:
            marcas.append("material_faltante")
        if estado is None:
            marcas.append("estado_faltante")
        i = Inmueble(
            id=f["id_inmueble"], codigo_predial=f["codigo_predial"], direccion_aprox=f["direccion_aprox"],
            barrio=f["barrio"], localidad=f["localidad"], lat=lat, lon=lon, id_zona=f["id_zona"],
            tipo_amenaza=f["tipo_amenaza"], fuente_amenaza=f["fuente_amenaza"], nivel_amenaza=f["nivel_amenaza"],
            distancia_cauce_m=_decimal(f["distancia_cauce_m"]),
            distancia_vegetacion_m=_decimal(f["distancia_vegetacion_m"]),
            pendiente_pct=_decimal(f["pendiente_terreno_pct"]), uso=f["uso"], estrato=_entero(f["estrato"]),
            tipo_ocupacion=f["tipo_ocupacion"] or None, material=material, num_pisos=_entero(f["num_pisos"]),
            anio_construccion=_entero(f["anio_construccion_aprox"]), estado_estructural=estado,
            area_m2=_decimal(f["area_construida_m2"]), alcantarillado=_booleano(f["tiene_alcantarillado"]),
            muro_contencion=_booleano(f["tiene_muro_contencion"]), eventos_previos=_entero(f["eventos_previos"]) or 0,
            fecha_ultimo_evento=_fecha(f["fecha_ultimo_evento"]), num_hogares=_entero(f["num_hogares"]) or 0,
            num_personas=_entero(f["num_personas"]) or 0, menores_5=_entero(f["menores_5"]) or 0,
            adultos_mayores=_entero(f["adultos_mayores"]) or 0,
            personas_discapacidad=_entero(f["personas_discapacidad"]) or 0,
            avaluo_cop=_decimal(f["avaluo_catastral_cop"]), fecha_ultima_visita=_fecha(f["fecha_ultima_visita"]),
            marcas=marcas)
        if i.construccion_nueva:
            i.marcas.append("construccion_nueva")
        if i.fecha_ultima_visita is None:
            i.marcas.append("sin_visita")
        inmuebles.append(i)
    correcciones.append(Correccion("coordenadas_invertidas", "Latitud y longitud invertidas",
                                   "Se intercambiaron: así el punto cae en Barranquilla.", len(invertidas), invertidas))
    correcciones.append(Correccion("fuera_de_area", "Coordenadas vacías o fuera del área",
                                   "Se excluyeron del análisis.", len(fuera), fuera))
    for clave, titulo in (("material_faltante", "Material predominante vacío"),
                          ("estado_faltante", "Estado estructural vacío")):
        ids = [i.id for i in inmuebles if clave in i.marcas]
        correcciones.append(Correccion(
            clave, titulo, "No se rellena: el modelo usa un valor intermedio (0,5) y el inmueble entra a la lista de "
                           "visitas técnicas para tomar el dato.", len(ids), ids))
    nuevas = [i for i in inmuebles if i.construccion_nueva]
    correcciones.append(Correccion(
        "construccion_nueva", f"Construcciones de {ANIO_CONSTRUCCION_NUEVA} (ocupación nueva)",
        "Se marcan para vigilancia y control de la ocupación.", len(nuevas), [i.id for i in nuevas],
        [f"{sum(1 for i in nuevas if i.fecha_ultima_visita is None)} sin ninguna visita técnica",
         f"{sum(1 for i in nuevas if i.nivel_amenaza == 'alta')} en amenaza alta"]))

    # 4. Hogares.
    hogares = _leer_csv(d / "hogares.csv")
    canon_h = {c: _canonicas([h[c] for h in hogares]) for c in ("grupo_sisben", "tenencia", "canal_contacto_preferido")}
    idx = {i.id: i for i in inmuebles}
    huerfanos, enmascarados = [], []
    for h in hogares:
        i = idx.get(h["id_inmueble"])
        if i is None:
            huerfanos.append(h["id_hogar"])
            continue
        tel = h["telefono_enmascarado"]
        if tel and not _RE_TEL_ENMASCARADO.match(tel):
            tel = enmascarar(tel)
            enmascarados.append(h["id_hogar"])

        def cat(c: str) -> str | None:
            return canon_h[c][normalizar(h[c])] if h[c] else None

        i.hogares.append(Hogar(
            id=h["id_hogar"], id_inmueble=i.id, num_personas=_entero(h["num_personas"]) or 0,
            menores_5=_entero(h["menores_5"]) or 0, adultos_mayores=_entero(h["adultos_mayores"]) or 0,
            personas_discapacidad=_entero(h["personas_discapacidad"]) or 0, grupo_sisben=cat("grupo_sisben"),
            tenencia=cat("tenencia"), canal_contacto=cat("canal_contacto_preferido"), telefono_enmascarado=tel or None,
            acepta_notificaciones=bool(_booleano(h["acepta_notificaciones"]))))
    correcciones.append(Correccion("hogares_sin_inmueble", "Hogares cuyo inmueble no existe o se excluyó",
                                   "No entran al análisis.", len(huerfanos), huerfanos))
    correcciones.append(Correccion("telefono_sin_enmascarar", "Teléfonos sin enmascarar",
                                   "Se enmascararon al cargar (solo quedan 3 primeros y 4 últimos dígitos).",
                                   len(enmascarados), enmascarados))
    descuadre = [i.id for i in inmuebles if i.hogares and (
        sum(h.num_personas for h in i.hogares) != i.num_personas or len(i.hogares) != i.num_hogares)]
    correcciones.append(Correccion(
        "personas_descuadre", "Personas u hogares que no cuadran entre inmuebles y hogares",
        "Se reporta; el modelo usa los conteos del inmueble.", len(descuadre), descuadre))

    # 5. Coherencia con el mapa de amenaza (solo se informa: el dato oficial es la columna nivel_amenaza).
    zonas = _cargar_zonas(d / "zonas_amenaza.geojson")
    sin_zona = [i.id for i in inmuebles if i.id_zona not in zonas]
    correcciones.append(Correccion("zona_desconocida", "Inmuebles con una zona que no está en el mapa",
                                   "Se reporta; el inmueble se evalúa con su nivel de amenaza declarado.",
                                   len(sin_zona), sin_zona))
    distinto: list[str] = []
    for i in inmuebles:
        z = zonas.get(i.id_zona)
        if z is None:
            continue
        en_mapa = next((p.nivel for p in z.poligonos if en_caja(p.caja, i.lon, i.lat)
                        and contiene(p.geometria, i.lon, i.lat)), "baja")  # fuera de los polígonos = amenaza baja
        if en_mapa != i.nivel_amenaza:
            distinto.append(i.id)
            i.marcas.append("nivel_distinto_al_mapa")
    correcciones.append(Correccion(
        "nivel_vs_mapa", "Nivel de amenaza distinto al del polígono donde cae el punto",
        "Se conserva el nivel declarado y se marca para verificar en campo (puede ser un punto en el borde).",
        len(distinto), distinto))

    # Otros archivos.
    eventos = []
    for e in _leer_csv(d / "eventos_historicos.csv"):
        fecha = _fecha(e["fecha"])
        if fecha is None:
            continue
        eventos.append(Evento(
            id=e["id_evento"], fecha=fecha, tipo_evento=e["tipo_evento"], id_zona=e["id_zona"],
            barrio=canon["barrio"].get(normalizar(e["barrio"]), e["barrio"]), lat=_decimal(e["latitud"]) or 0.0,
            lon=_decimal(e["longitud"]) or 0.0, lluvia_mm_24h=_decimal(e["lluvia_mm_24h"]),
            viviendas_afectadas=_entero(e["viviendas_afectadas"]) or 0,
            viviendas_destruidas=_entero(e["viviendas_destruidas"]) or 0,
            personas_afectadas=_entero(e["personas_afectadas"]) or 0,
            personas_heridas=_entero(e["personas_heridas"]) or 0, atendido_por=e["atendido_por"]))
    futuros = [e.id for e in eventos if e.fecha > FECHA_CORTE]
    correcciones.append(Correccion(
        "evento_fecha_futura", "Eventos históricos con fecha posterior a la fecha de corte",
        f"Se conservan pero no cuentan en el historial de la zona (fecha de corte {FECHA_CORTE.isoformat()}).",
        len(futuros), futuros))
    eventos = [e for e in eventos if e.fecha <= FECHA_CORTE]
    estaciones = [Estacion(e["id_estacion"], e["nombre"], _decimal(e["latitud"]) or 0.0,
                           _decimal(e["longitud"]) or 0.0, [z.strip() for z in e["zonas_cubiertas"].split(",") if z.strip()])
                  for e in _leer_csv(d / "estaciones_lluvia.csv")]
    lluvia: dict[str, list[tuple[datetime, float]]] = defaultdict(list)
    for r in _leer_csv(d / "lluvia_horaria_sep2026.csv"):
        mm = _decimal(r["lluvia_mm"])
        try:
            t = datetime.fromisoformat(r["fecha_hora"])
        except ValueError:
            continue
        if mm is not None:
            lluvia[r["id_estacion"]].append((t, mm))
    for serie in lluvia.values():
        serie.sort()
    costos = {}
    for c in _leer_csv(d / "costos_referencia.csv"):
        clave = _clave_costo(c["intervencion"])
        costos[clave] = Costo(clave, c["intervencion"], c["unidad"], _decimal(c["costo_referencia_cop"]) or 0.0)

    resumen = {
        "filas_leidas": leidas,
        "inmuebles_validos": len(inmuebles),
        "hogares": sum(len(i.hogares) for i in inmuebles),
        "personas": sum(i.num_personas for i in inmuebles),
        "correcciones": sum(c.cantidad for c in correcciones if c.clave in (
            "duplicados", "id_repetido", "texto", "coordenadas_invertidas", "telefono_sin_enmascarar")),
        "excluidos": len(fuera),
        "vacios_marcados": sum(c.cantidad for c in correcciones if c.clave.endswith("_faltante")),
    }
    metadatos = {
        "titulo": "Datos de muestra del reto de prevención del riesgo",
        "nota": "Datos 100 % sintéticos entregados por los organizadores: no corresponden a personas ni predios reales.",
        "sintetico": True,
        "fecha_corte": FECHA_CORTE.isoformat(),
    }
    return Datos(str(d), inmuebles, zonas, eventos, estaciones, dict(lluvia), costos, correcciones, resumen, metadatos)
