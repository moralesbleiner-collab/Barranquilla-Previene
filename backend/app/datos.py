"""Carga y normaliza los datos de amenaza, inmuebles y hogares.

Formato esperado: docs/formato_datos.md. Los nombres de columna se reconocen con alias
(«latitud», «barrio», «material_paredes»…) porque el formato oficial de los organizadores aún no se conoce.
Nunca se rellena un dato que falta: se deja en None y el cálculo de riesgo lo marca como faltante.
"""
from __future__ import annotations

import csv
import json
import os
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from .geo import Caja, caja, contiene, en_caja

TIPOS = ("inundacion", "deslizamiento", "incendio")
NOMBRE_TIPO = {
    "inundacion": "Inundación por desbordamiento",
    "deslizamiento": "Deslizamiento",
    "incendio": "Incendio de cobertura vegetal",
}
NIVELES_AMENAZA = ("baja", "media", "alta")
MATERIALES = ("precario", "bahareque", "mamposteria_simple", "mamposteria_confinada")
ESTADOS = ("malo", "regular", "bueno")

DIR_DATOS_DEFECTO = Path(__file__).resolve().parent.parent / "data" / "demo"

ALIAS_INMUEBLE = {
    "id": ["id", "id_inmueble", "inmueble_id", "codigo", "cod_predio", "predio", "referencia_catastral", "chip"],
    "lat": ["lat", "latitud", "y", "coord_y"],
    "lon": ["lon", "lng", "long", "longitud", "x", "coord_x"],
    "zona": ["zona", "sector", "barrio", "zona_intervencion", "comuna", "localidad"],
    "material": ["material", "material_muros", "material_paredes", "material_predominante", "tipo_construccion",
                 "sistema_constructivo"],
    "estado": ["estado", "estado_conservacion", "estado_estructura", "condicion", "estado_vivienda"],
    "pisos": ["pisos", "num_pisos", "n_pisos", "numero_pisos", "niveles", "plantas"],
    "ocupacion_informal": ["ocupacion_informal", "informal", "asentamiento_informal", "ilegal", "sin_licencia"],
    "uso": ["uso", "uso_predio", "destino", "destino_economico", "tipo_uso"],
}
ALIAS_HOGAR = {
    "id": ["id", "id_hogar", "hogar", "hogar_id"],
    "inmueble_id": ["inmueble_id", "id_inmueble", "predio", "cod_predio", "id_vivienda", "vivienda"],
    "personas": ["personas", "num_personas", "n_personas", "integrantes", "total_personas", "miembros"],
    "menores_5": ["menores_5", "menores_de_5", "ninos_menores_5", "menores"],
    "mayores_65": ["mayores_65", "mayores_de_65", "adultos_mayores", "mayores"],
    "personas_discapacidad": ["personas_discapacidad", "discapacidad", "con_discapacidad", "n_discapacidad"],
    "pobreza": ["pobreza", "pobre", "sisben", "grupo_sisben", "sisben_grupo", "pobreza_multidimensional",
                "ingreso_bajo"],
}
ALIAS_AMENAZA = {
    "id": ["id", "codigo", "id_zona", "objectid", "fid"],
    "nombre": ["nombre", "zona", "sector", "descripcion"],
    "tipo": ["tipo", "amenaza", "tipo_amenaza", "fenomeno", "evento"],
    "nivel": ["nivel", "nivel_amenaza", "categoria", "grado", "calificacion", "amenaza_nivel"],
}


def normalizar(texto: object) -> str:
    """Minúsculas, sin tildes y sin espacios sobrantes."""
    s = unicodedata.normalize("NFKD", str(texto)).encode("ascii", "ignore").decode()
    return " ".join(s.lower().strip().split())


def _clave(texto: str) -> str:
    return normalizar(texto).replace(" ", "_").replace("-", "_")


def mapear_columnas(columnas: list[str], alias: dict[str, list[str]],
                    manual: dict[str, str] | None = None) -> dict[str, str]:
    """Devuelve {campo interno: columna del archivo}.

    Primero manda columnas.json (asociaciones revisadas por una persona: {columna: campo}); luego el primer
    alias que exista.
    """
    por_clave = {_clave(c): c for c in columnas}
    mapa = {campo: col for col, campo in (manual or {}).items() if col in columnas and campo in alias}
    for campo, opciones in alias.items():
        if campo in mapa:
            continue
        for op in opciones:
            if op in por_clave and por_clave[op] not in mapa.values():
                mapa[campo] = por_clave[op]
                break
    return mapa


# --- Normalización de valores -------------------------------------------------------------------------------

def tipo_amenaza(valor: object) -> str | None:
    v = normalizar(valor)
    if any(k in v for k in ("inund", "desbord", "anega")):
        return "inundacion"
    if any(k in v for k in ("desliz", "remocion", "movimiento en masa", "ladera")):
        return "deslizamiento"
    if any(k in v for k in ("incend", "forestal", "vegetal", "fuego")):
        return "incendio"
    return None


def nivel_amenaza(valor: object) -> str | None:
    v = normalizar(valor)
    if v in ("alta", "alto", "3", "high", "a") or v.startswith("alt"):
        return "alta"
    if v in ("media", "medio", "2", "moderada", "moderado", "m") or v.startswith("med"):
        return "media"
    if v in ("baja", "bajo", "1", "low", "b") or v.startswith("baj"):
        return "baja"
    return None


def material(valor: object) -> str | None:
    v = normalizar(valor)
    if not v:
        return None
    if any(k in v for k in ("madera", "tabla", "zinc", "lata", "carton", "plastic", "desecho", "guadua", "tela",
                            "precari")):
        return "precario"
    if any(k in v for k in ("bahareque", "tapia", "adobe")):
        return "bahareque"
    if any(k in v for k in ("confinad", "concreto", "estructural", "portico", "reforzad")):
        return "mamposteria_confinada"
    if any(k in v for k in ("bloque", "ladrillo", "mamposteria")):
        return "mamposteria_simple"
    return None


def estado(valor: object) -> str | None:
    v = normalizar(valor)
    if v in ("malo", "mala", "deficiente", "ruinoso", "critico"):
        return "malo"
    if v in ("regular", "aceptable", "medio", "intermedio"):
        return "regular"
    if v in ("bueno", "buena", "excelente", "optimo"):
        return "bueno"
    return None


def booleano(valor: object) -> bool | None:
    v = normalizar(valor)
    if v in ("si", "s", "true", "verdadero", "1", "x", "yes"):
        return True
    if v in ("no", "n", "false", "falso", "0"):
        return False
    return None


def pobreza(valor: object) -> bool | None:
    """Acepta sí/no o el grupo del Sisbén IV: A (pobreza extrema) y B (moderada) cuentan como pobreza."""
    v = normalizar(valor)
    if v[:1] in ("a", "b") and (len(v) == 1 or v[1:].isdigit()):
        return True
    if v[:1] in ("c", "d") and (len(v) == 1 or v[1:].isdigit()):
        return False
    return booleano(valor)


def entero(valor: object) -> int | None:
    v = str(valor).strip().replace(",", ".")
    if not v:
        return None
    try:
        n = int(float(v))
    except ValueError:
        return None
    return n if n >= 0 else None


def decimal(valor: object) -> float | None:
    try:
        return float(str(valor).strip().replace(",", "."))
    except ValueError:
        return None


# --- Modelos ------------------------------------------------------------------------------------------------

@dataclass
class ZonaAmenaza:
    id: str
    nombre: str
    tipo: str
    nivel: str
    geometria: dict
    caja: Caja


@dataclass
class Hogar:
    id: str
    inmueble_id: str
    personas: int | None
    menores_5: int | None
    mayores_65: int | None
    personas_discapacidad: int | None
    pobreza: bool | None


@dataclass
class Inmueble:
    id: str
    lat: float
    lon: float
    zona: str
    material: str | None
    material_original: str
    estado: str | None
    pisos: int | None
    ocupacion_informal: bool | None
    uso: str
    # tipo de amenaza -> (nivel más alto, id de la zona de amenaza)
    amenazas: dict[str, tuple[str, str]] = field(default_factory=dict)
    hogares: list[Hogar] = field(default_factory=list)


@dataclass
class Datos:
    origen: str
    es_demo: bool
    metadatos: dict
    amenazas: list[ZonaAmenaza]
    inmuebles: list[Inmueble]
    fuera_de_amenaza: int
    avisos: list[str]


# --- Carga --------------------------------------------------------------------------------------------------

def _leer_csv(ruta: Path) -> tuple[list[str], list[dict]]:
    texto = ruta.read_text(encoding="utf-8-sig")
    muestra = texto[:4096]
    delimitador = ";" if muestra.count(";") > muestra.count(",") else ","
    lector = csv.DictReader(texto.splitlines(), delimiter=delimitador)
    return list(lector.fieldnames or []), list(lector)


def cargar_amenazas(ruta: Path, avisos: list[str]) -> list[ZonaAmenaza]:
    fc = json.loads(ruta.read_text(encoding="utf-8"))
    zonas = []
    descartadas = Counter()
    for i, ft in enumerate(fc.get("features", [])):
        props = ft.get("properties") or {}
        mapa = mapear_columnas(list(props), ALIAS_AMENAZA)
        geom = ft.get("geometry") or {}
        tipo = tipo_amenaza(props.get(mapa.get("tipo", ""), ""))
        nivel = nivel_amenaza(props.get(mapa.get("nivel", ""), ""))
        if geom.get("type") not in ("Polygon", "MultiPolygon"):
            descartadas["geometría que no es polígono"] += 1
            continue
        if tipo is None:
            descartadas["tipo de amenaza no reconocido"] += 1
            continue
        if nivel is None:
            descartadas["nivel de amenaza no reconocido"] += 1
            continue
        zid = str(props.get(mapa.get("id", ""), "") or f"A{i + 1:03d}")
        nombre = str(props.get(mapa.get("nombre", ""), "") or zid)
        zonas.append(ZonaAmenaza(zid, nombre, tipo, nivel, geom, caja(geom)))
    for motivo, n in descartadas.items():
        avisos.append(f"{n} zonas de amenaza descartadas: {motivo}.")
    return zonas


def cargar_columnas_manuales(directorio: Path) -> dict[str, dict[str, str]]:
    """columnas.json: {"inmuebles": {"MAT_PARED": "material"}, "hogares": {...}}. Opcional."""
    ruta = directorio / "columnas.json"
    return json.loads(ruta.read_text(encoding="utf-8")) if ruta.exists() else {}


def cargar_hogares(ruta: Path, avisos: list[str], manual: dict[str, str] | None = None) -> dict[str, list[Hogar]]:
    if not ruta.exists():
        avisos.append("No hay archivo de hogares: la vulnerabilidad social de todos los inmuebles queda como dato "
                      "faltante (valor medio 0,5).")
        return {}
    columnas, filas = _leer_csv(ruta)
    mapa = mapear_columnas(columnas, ALIAS_HOGAR, manual)
    if "inmueble_id" not in mapa:
        avisos.append("El archivo de hogares no tiene columna de inmueble: no se puede unir con los inmuebles.")
        return {}
    por_inmueble: dict[str, list[Hogar]] = {}
    for i, f in enumerate(filas):
        g = lambda campo: f.get(mapa[campo], "") if campo in mapa else ""  # noqa: E731
        h = Hogar(
            id=str(g("id") or f"H{i + 1}"),
            inmueble_id=str(g("inmueble_id")).strip(),
            personas=entero(g("personas")),
            menores_5=entero(g("menores_5")),
            mayores_65=entero(g("mayores_65")),
            personas_discapacidad=entero(g("personas_discapacidad")),
            pobreza=pobreza(g("pobreza")),
        )
        por_inmueble.setdefault(h.inmueble_id, []).append(h)
    return por_inmueble


def cargar_inmuebles(ruta: Path, amenazas: list[ZonaAmenaza], hogares: dict[str, list[Hogar]],
                     avisos: list[str], manual: dict[str, str] | None = None) -> tuple[list[Inmueble], int]:
    columnas, filas = _leer_csv(ruta)
    mapa = mapear_columnas(columnas, ALIAS_INMUEBLE, manual)
    faltan = [c for c in ("lat", "lon") if c not in mapa]
    if faltan:
        raise ValueError(f"inmuebles: no se encontraron las columnas de coordenadas {faltan}. "
                         f"Columnas del archivo: {columnas}")
    inmuebles: list[Inmueble] = []
    fuera = 0
    problemas = Counter()
    for i, f in enumerate(filas):
        g = lambda campo: f.get(mapa[campo], "") if campo in mapa else ""  # noqa: E731
        lat, lon = decimal(g("lat")), decimal(g("lon"))
        if lat is None or lon is None:
            problemas["sin coordenadas válidas (descartados)"] += 1
            continue
        if abs(lat) > 60 and abs(lon) < 60:  # columnas invertidas: en Colombia la longitud ronda -74
            lat, lon = lon, lat
            problemas["con latitud y longitud invertidas (corregidas)"] += 1
        en = {}
        for z in amenazas:
            if en_caja(z.caja, lon, lat) and contiene(z.geometria, lon, lat):
                previo = en.get(z.tipo)
                if previo is None or NIVELES_AMENAZA.index(z.nivel) > NIVELES_AMENAZA.index(previo[0]):
                    en[z.tipo] = (z.nivel, z.id)
        if not en:
            fuera += 1
            continue
        iid = str(g("id") or f"I{i + 1}").strip()
        zona = str(g("zona")).strip()
        if not zona:
            # Sin columna de zona: se planifica por la zona de amenaza que contiene el inmueble.
            primera = next(z for z in amenazas if z.id == next(iter(en.values()))[1])
            zona = primera.nombre
            problemas["sin zona (se usa el nombre de la zona de amenaza)"] += 1
        mat = material(g("material"))
        if g("material") and mat is None:
            problemas["con material no reconocido (queda como faltante)"] += 1
        inmuebles.append(Inmueble(
            id=iid, lat=lat, lon=lon, zona=zona,
            material=mat, material_original=str(g("material")).strip(),
            estado=estado(g("estado")), pisos=entero(g("pisos")),
            ocupacion_informal=booleano(g("ocupacion_informal")),
            uso=str(g("uso")).strip() or "sin dato",
            amenazas=en, hogares=hogares.get(iid, []),
        ))
    for motivo, n in problemas.items():
        avisos.append(f"{n} inmuebles {motivo}.")
    if fuera:
        avisos.append(f"{fuera} inmuebles están fuera de toda zona de amenaza y no entran en el plan.")
    sin_hogar = sum(1 for x in inmuebles if not x.hogares)
    if hogares and sin_hogar:
        avisos.append(f"{sin_hogar} inmuebles sin hogares asociados: su vulnerabilidad social queda como faltante.")
    return inmuebles, fuera


def cargar(directorio: Path | str | None = None) -> Datos:
    directorio = Path(directorio or os.environ.get("PREVIENE_DATOS") or DIR_DATOS_DEFECTO)
    avisos: list[str] = []
    meta_ruta = directorio / "metadatos.json"
    metadatos = json.loads(meta_ruta.read_text(encoding="utf-8")) if meta_ruta.exists() else {}
    amenazas = cargar_amenazas(directorio / "amenazas.geojson", avisos)
    manual = cargar_columnas_manuales(directorio)
    hogares = cargar_hogares(directorio / "hogares.csv", avisos, manual.get("hogares"))
    inmuebles, fuera = cargar_inmuebles(directorio / "inmuebles.csv", amenazas, hogares, avisos,
                                        manual.get("inmuebles"))
    return Datos(
        origen=directorio.name,
        es_demo=bool(metadatos.get("demo", False)),
        metadatos=metadatos,
        amenazas=amenazas,
        inmuebles=inmuebles,
        fuera_de_amenaza=fuera,
        avisos=avisos,
    )
