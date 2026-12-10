"""Descarga de OpenStreetMap los puntos de ayuda y las calles caminables alrededor de las zonas de amenaza.

Uso:
    python scripts/importar_ayuda_osm.py                          # consulta Overpass (con reintentos)
    python scripts/importar_ayuda_osm.py --guardar CARPETA        # además guarda las respuestas crudas
    python scripts/importar_ayuda_osm.py --desde CARPETA          # usa respuestas ya descargadas

Salida (data/ayuda/):
- puntos.geojson: hospitales, clínicas, bomberos, policía, colegios y universidades (posibles albergues), centros
  comunitarios, puntos de encuentro (emergency=assembly_point), refugios (amenity=shelter que no son paraderos) y
  albergues sociales (social_facility=shelter). Templos solo si OSM los marca como refugio.
- calles.json: grafo compacto de las vías caminables (nodos [lon, lat] y vías como listas de índices de nodo).
- metadatos.json: fuente, atribución, licencia ODbL, fecha de los datos de OSM y conteos.

Caja: la unión de las cajas de las zonas de amenaza ampliada unos 2 km. Las calles se piden por cuadrantes de esa caja
(solo los que tocan una zona ampliada) para que ninguna respuesta pase de 30 MB.

Reglas: es cartografía complementaria, no un registro oficial de albergues. Los colegios son «posibles albergues,
confirmar con la alcaldía». Datos © colaboradores de OpenStreetMap, licencia ODbL.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ))

from app import carga as K  # noqa: E402

SALIDA = RAIZ / "data" / "ayuda"
SERVIDOR = "https://overpass-api.de/api/interpreter"
MARGEN_M = 2000            # la caja de cada zona se amplía 2 km
LADO_CUADRANTE = 0.045     # grados (unos 5 km): un cuadrante de calles de Barranquilla queda muy por debajo de 30 MB
MAX_BYTES = 30 * 1024 * 1024

# Vías que no se recorren a pie (o que aún no existen). Las troncales solo entran con acceso peatonal explícito.
_EXCLUIDAS = ("motorway|motorway_link|trunk|trunk_link|construction|proposed|abandoned|razed|bus_guideway|raceway|"
              "platform|rest_area|services|elevator|busway|escape|emergency_bay|via_ferrata|planned|disused")
# Vías que aún no existen o ya no existen (se filtran también al construir, por si vienen en una respuesta guardada).
_NO_CONSTRUIDAS = {"planned", "proposed", "construction", "abandoned", "razed", "disused"}

CATEGORIAS = {  # categoría → (rótulo, posible albergue)
    "hospital": ("Hospital", False),
    "clinica": ("Clínica o centro de salud", False),
    "bomberos": ("Estación de bomberos", False),
    "policia": ("Policía", False),
    "colegio": ("Colegio (posible albergue)", True),
    "universidad": ("Universidad (posible albergue)", True),
    "centro_comunitario": ("Centro comunitario (posible albergue)", True),
    "punto_encuentro": ("Punto de encuentro", False),
    "refugio": ("Refugio", False),
    "albergue": ("Albergue", False),
    "templo_refugio": ("Templo marcado como refugio", True),
}


def _caja_texto(c: tuple[float, float, float, float]) -> str:
    """(sur, oeste, norte, este) con 5 decimales, como la pide Overpass."""
    return ",".join(f"{v:.5f}" for v in c)


def cajas_zonas(margen_m: float = MARGEN_M) -> list[tuple[float, float, float, float]]:
    """Caja (sur, oeste, norte, este) de cada zona de amenaza, ampliada `margen_m` metros."""
    datos = K.cargar()
    out = []
    for z in datos.zonas.values():
        cs = [p.caja for p in z.poligonos]
        if not cs:
            continue
        lon0, lat0 = min(c[0] for c in cs), min(c[1] for c in cs)
        lon1, lat1 = max(c[2] for c in cs), max(c[3] for c in cs)
        dlat = margen_m / 111_320
        dlon = margen_m / (111_320 * math.cos(math.radians((lat0 + lat1) / 2)))
        out.append((lat0 - dlat, lon0 - dlon, lat1 + dlat, lon1 + dlon))
    return out


def union(cajas: list[tuple[float, float, float, float]]) -> tuple[float, float, float, float]:
    return (min(c[0] for c in cajas), min(c[1] for c in cajas), max(c[2] for c in cajas), max(c[3] for c in cajas))


def cuadrantes(cajas: list[tuple[float, float, float, float]]) -> list[tuple[float, float, float, float]]:
    """Cuadrantes de la caja unión que tocan al menos una zona ampliada (sin solaparse entre sí)."""
    s, o, n, e = union(cajas)
    filas = max(1, math.ceil((n - s) / LADO_CUADRANTE))
    cols = max(1, math.ceil((e - o) / LADO_CUADRANTE))
    alto, ancho = (n - s) / filas, (e - o) / cols
    out = []
    for i in range(filas):
        for j in range(cols):
            q = (s + i * alto, o + j * ancho, s + (i + 1) * alto, o + (j + 1) * ancho)
            if any(q[0] < c[2] and c[0] < q[2] and q[1] < c[3] and c[1] < q[3] for c in cajas):
                out.append(q)
    return out


def consulta_puntos(c: tuple[float, float, float, float]) -> str:
    return (f"[out:json][timeout:120][bbox:{_caja_texto(c)}];("
            'nwr["amenity"~"^(hospital|clinic|fire_station|police|school|university|college|community_centre)$"];'
            'nwr["emergency"="assembly_point"];'
            'nwr["amenity"="shelter"];'
            'nwr["social_facility"="shelter"];'
            'nwr["amenity"="place_of_worship"]["shelter"="yes"];'
            'nwr["amenity"="place_of_worship"]["emergency"="assembly_point"];'
            ");out center tags;")


def consulta_calles(c: tuple[float, float, float, float]) -> str:
    return (f"[out:json][timeout:180][bbox:{_caja_texto(c)}];("
            f'way["highway"]["highway"!~"^({_EXCLUIDAS})$"]["foot"!~"^(no|private)$"]["access"!~"^(no|private)$"]'
            '["area"!="yes"];'
            'way["highway"]["access"~"^(no|private)$"]["foot"~"^(yes|designated|permissive)$"];'
            'way["highway"~"^(motorway|motorway_link|trunk|trunk_link)$"]["foot"~"^(yes|designated|permissive)$"];'
            'way["highway"~"^(trunk|trunk_link)$"]["sidewalk"~"^(both|left|right|yes|separate)$"]["foot"!="no"];'
            ");out body qt;>;out skel qt;")


def descargar(consulta: str, reintentos: int = 6) -> bytes:
    espera = 15
    datos = urllib.parse.urlencode({"data": consulta}).encode()
    for intento in range(1, reintentos + 1):
        try:
            req = urllib.request.Request(SERVIDOR, data=datos,
                                         headers={"User-Agent": "barranquilla-previene/0.3"})
            with urllib.request.urlopen(req, timeout=240) as r:
                cuerpo = r.read()
            if cuerpo[:1] == b"{":
                if len(cuerpo) > MAX_BYTES:
                    raise SystemExit(f"Respuesta de {len(cuerpo) / 1e6:.1f} MB: reduce LADO_CUADRANTE")
                return cuerpo
        except SystemExit:
            raise
        except Exception as exc:  # noqa: BLE001
            print(f"intento {intento}: {type(exc).__name__}", file=sys.stderr)
        print(f"Overpass ocupado; reintento en {espera} s", file=sys.stderr)
        time.sleep(espera)
        espera *= 2
    raise SystemExit("Overpass no respondió; usa --desde con respuestas guardadas")


# --- Puntos de ayuda -----------------------------------------------------------------------------------------

def categoria(t: dict) -> str | None:
    """Categoría del punto según sus etiquetas de OSM (None si no sirve como punto de ayuda)."""
    a = t.get("amenity")
    if t.get("social_facility") == "shelter":
        return "albergue"
    if t.get("emergency") == "assembly_point" and a != "place_of_worship":
        return "punto_encuentro"
    if a == "place_of_worship":
        return "templo_refugio" if t.get("shelter") == "yes" or t.get("emergency") == "assembly_point" else None
    if a == "shelter":
        # Paraderos de bus y kioscos de pícnic no son refugios de emergencia.
        if t.get("shelter_type") in ("public_transport", "picnic_shelter") or t.get("bus") == "yes" \
                or "public_transport" in t or t.get("highway") == "bus_stop":
            return None
        return "refugio"
    return {"hospital": "hospital", "clinic": "clinica", "fire_station": "bomberos", "police": "policia",
            "school": "colegio", "university": "universidad", "college": "universidad",
            "community_centre": "centro_comunitario"}.get(a)


def construir_puntos(osm: dict) -> list[dict]:
    puntos, vistos = [], set()
    for el in osm.get("elements", []):
        t = el.get("tags") or {}
        cat = categoria(t)
        lat = el.get("lat", (el.get("center") or {}).get("lat"))
        lon = el.get("lon", (el.get("center") or {}).get("lon"))
        if cat is None or lat is None or lon is None:
            continue
        ident = f"osm-{el['type']}-{el['id']}"
        if ident in vistos:
            continue
        vistos.add(ident)
        rotulo, posible = CATEGORIAS[cat]
        props = {"id": ident, "categoria": cat, "rotulo": rotulo,
                 "nombre": (t.get("name") or "").strip() or None, "posible_albergue": posible}
        if t.get("capacity"):
            props["capacidad_osm"] = t["capacity"]
        puntos.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]},
                       "properties": props})
    puntos.sort(key=lambda f: f["properties"]["id"])
    return puntos


# --- Calles --------------------------------------------------------------------------------------------------

def construir_calles(respuestas: list[dict]) -> dict:
    """Grafo compacto: `nodos` [[lon, lat]], `vias` [[clase, puente, [índices de nodo]]], `clases` (highway)."""
    coords: dict[int, tuple[float, float]] = {}
    vias: dict[int, tuple[str, int, list[int]]] = {}
    for osm in respuestas:
        for el in osm.get("elements", []):
            if el["type"] == "node":
                coords[el["id"]] = (round(el["lon"], 6), round(el["lat"], 6))
            elif el["type"] == "way" and len(el.get("nodes") or []) >= 2:
                t = el.get("tags") or {}
                if t.get("highway") in _NO_CONSTRUIDAS:
                    continue
                puente = 1 if t.get("bridge") not in (None, "no") else 0
                vias[el["id"]] = (t.get("highway", ""), puente, el["nodes"])
    indice: dict[int, int] = {}
    nodos: list[list[float]] = []
    clases: list[str] = []
    por_clase: dict[str, int] = {}
    salida = []
    for _wid, (clase, puente, refs) in sorted(vias.items()):
        idx = []
        for ref in refs:
            if ref not in coords:
                continue  # nodo fuera de la respuesta (no debería pasar con «>»)
            if ref not in indice:
                indice[ref] = len(nodos)
                nodos.append(list(coords[ref]))
            idx.append(indice[ref])
        if len(idx) < 2:
            continue
        if clase not in por_clase:
            por_clase[clase] = len(clases)
            clases.append(clase)
        salida.append([por_clase[clase], puente, idx])
    return {"formato": "nodos [lon, lat]; vias [indice de clase, puente 0/1, [indices de nodo]]",
            "clases": clases, "nodos": nodos, "vias": salida}


# --- Programa ------------------------------------------------------------------------------------------------

def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--desde", type=Path, help="carpeta con respuestas de Overpass ya descargadas")
    ap.add_argument("--guardar", type=Path, help="carpeta donde guardar las respuestas crudas de Overpass")
    ap.add_argument("--salida", type=Path, default=SALIDA)
    a = ap.parse_args()

    zonas = cajas_zonas()
    caja = union(zonas)
    quads = cuadrantes(zonas)
    if a.desde:
        crudo_puntos = json.loads((a.desde / "puntos.json").read_text(encoding="utf-8"))
        crudo_calles = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(a.desde.glob("calles_*.json"))]
    else:
        if a.guardar:
            a.guardar.mkdir(parents=True, exist_ok=True)
        print(f"Puntos de ayuda en {_caja_texto(caja)}", file=sys.stderr)
        cuerpo = descargar(consulta_puntos(caja))
        if a.guardar:
            (a.guardar / "puntos.json").write_bytes(cuerpo)
        crudo_puntos = json.loads(cuerpo)
        crudo_calles = []
        for k, q in enumerate(quads, 1):
            time.sleep(5)  # cortesía con el servidor público
            print(f"Calles, cuadrante {k}/{len(quads)} ({_caja_texto(q)})", file=sys.stderr)
            cuerpo = descargar(consulta_calles(q))
            print(f"  {len(cuerpo) / 1e6:.1f} MB", file=sys.stderr)
            if a.guardar:
                (a.guardar / f"calles_{k:02d}.json").write_bytes(cuerpo)
            crudo_calles.append(json.loads(cuerpo))

    puntos = construir_puntos(crudo_puntos)
    calles = construir_calles(crudo_calles)
    marcas = [r.get("osm3s", {}).get("timestamp_osm_base") for r in [crudo_puntos, *crudo_calles]]
    marcas = sorted(m for m in marcas if m)
    por_categoria: dict[str, int] = {}
    for f in puntos:
        c = f["properties"]["categoria"]
        por_categoria[c] = por_categoria.get(c, 0) + 1
    meta = {
        "fuente": "OpenStreetMap (Overpass API)",
        "atribucion": "OpenStreetMap, © colaboradores, ODbL",
        "licencia": "ODbL 1.0",
        "fecha_datos_osm": marcas[0] if marcas else None,
        "fecha_datos_osm_ultima": marcas[-1] if marcas else None,
        "generado_en": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "caja": [round(v, 5) for v in caja],
        "margen_m": MARGEN_M,
        "cuadrantes_calles": [[round(v, 5) for v in q] for q in quads],
        "puntos": len(puntos),
        "puntos_por_categoria": dict(sorted(por_categoria.items())),
        "vias": len(calles["vias"]),
        "nodos": len(calles["nodos"]),
        "nota": ("Cartografía complementaria de OpenStreetMap, no un registro oficial de albergues. Colegios, "
                 "universidades y centros comunitarios son posibles albergues: confirmar con la alcaldía."),
    }
    a.salida.mkdir(parents=True, exist_ok=True)
    (a.salida / "puntos.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": puntos}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8")
    (a.salida / "calles.json").write_text(json.dumps(calles, ensure_ascii=False, separators=(",", ":")),
                                          encoding="utf-8")
    (a.salida / "metadatos.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{meta['puntos']} puntos, {meta['vias']} vías, {meta['nodos']} nodos → {a.salida}")


if __name__ == "__main__":
    main()
