"""Ubica cada inmueble en su dirección (columna direccion_aprox de inmuebles_limpio.csv) con la red de calles de
OpenStreetMap, sin servicios externos.

Formatos de direccion_aprox en la entrega (el equipo de datos la derivó de la coordenada):
- «Calle C # K» (o «Calle C # K-M»): el cruce de la Calle C con la Carrera K; si trae placa (-M), avanza M metros sobre
  la Calle C hacia la Carrera K+1. Si las dos vías no se cruzan en el mapa (la cuadrícula de Barranquilla no es
  continua), el punto va sobre la Calle C, donde pasa más cerca de la Carrera K («calles_sin_cruce»; separacion_m dice
  a cuántos metros quedan las dos vías).
- «Sin nomenclatura cercana (lat, lon)»: no hay calle y carrera numeradas cerca; el punto es esa coordenada
  («coordenada_del_texto»).

Barranquilla y Soledad repiten la numeración (la Calle 10 con la Carrera 20 existe en las dos), así que se toma el
cruce más cercano a la ubicación registrada del inmueble.

Entradas:
- backend/data/entrega/01_entradas_limpias/inmuebles_limpio.csv (columna direccion_aprox);
- backend/data/osm/calles_carreras.json: calles y carreras con nombre numerado (se crea con --desde a partir de la
  capa osm_vias.json de la entrega del equipo de datos, consulta Overpass de OpenStreetMap; © colaboradores de
  OpenStreetMap, ODbL 1.0).

Salida: backend/data/entrega/direcciones_geocodificadas.csv con id_inmueble, latitud y longitud de la dirección,
método (cruce, cruce_aproximado, calles_sin_cruce, coordenada_del_texto o sin_ubicar), separación entre la calle y la carrera y distancia
en metros a la coordenada original del dato.

Uso (desde backend/):  python -m scripts.geocodificar_direcciones [--desde ruta/osm_vias.json]
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
VIAS = RAIZ / "data" / "osm" / "calles_carreras.json"
INMUEBLES = RAIZ / "data" / "entrega" / "01_entradas_limpias" / "inmuebles_limpio.csv"
SALIDA = RAIZ / "data" / "entrega" / "direcciones_geocodificadas.csv"

LAT0 = 10.98
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574   # metros por grado (proyección local)
TOL_CRUCE_M = 60          # vías que no se tocan en OSM pero quedan a esta distancia o menos: es un cruce (aproximado)
RADIO_REF_M = 1500        # tramos de calle y carrera considerados alrededor de la ubicación registrada
MAX_PLACA_M = 150         # la placa (metros desde el cruce) no puede llevar el punto más allá de esto
RE_VIA = re.compile(r"^(?:Avenida )?(Calle|Carrera) (\d+[A-Z]?)$")
RE_DIR = re.compile(r"^Calle\s+(\d+[A-Z]?)\s*#\s*(\d+[A-Z]?)(?:\s*-\s*(\d+))?\s*$")
RE_COORD = re.compile(r"\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)")

Punto = tuple[float, float]
Segmento = tuple[Punto, Punto]


def extraer_vias(desde: Path) -> dict:
    """De la consulta Overpass completa, solo las calles y carreras numeradas (nombre y geometría)."""
    d = json.loads(desde.read_text(encoding="utf-8"))
    vias: dict[str, list[list[list[float]]]] = {}
    for w in d.get("elements", []):
        m = RE_VIA.match((w.get("tags") or {}).get("name", ""))
        g = w.get("geometry") or []
        if m and len(g) >= 2:
            vias.setdefault(f"{m.group(1)} {m.group(2)}", []).append(
                [[round(p["lon"], 6), round(p["lat"], 6)] for p in g])
    return {"fuente": "OpenStreetMap (API Overpass), © colaboradores de OpenStreetMap, licencia ODbL 1.0",
            "nota": "Solo vías con nombre «Calle N» o «Carrera N»; geometría [lon, lat].", "vias": vias}


def _xy(lon: float, lat: float) -> Punto:
    return (lon * KX, lat * KY)


def _lonlat(p: Punto) -> tuple[float, float]:
    return (p[0] / KX, p[1] / KY)


def _segmentos(lineas: list[list[list[float]]]) -> list[Segmento]:
    out = []
    for ln in lineas:
        pts = [_xy(lon, lat) for lon, lat in ln]
        out.extend(zip(pts, pts[1:]))
    return out


def _cruce(s: Segmento, t: Segmento) -> Punto | None:
    (x1, y1), (x2, y2) = s
    (x3, y3), (x4, y4) = t
    den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(den) < 1e-9:
        return None
    a = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den
    b = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den
    if 0 <= a <= 1 and 0 <= b <= 1:
        return (x1 + a * (x2 - x1), y1 + a * (y2 - y1))
    return None


def _cercano(p: Punto, s: Segmento) -> Punto:
    (x1, y1), (x2, y2) = s
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    a = 0.0 if l2 == 0 else max(0.0, min(1.0, ((p[0] - x1) * dx + (p[1] - y1) * dy) / l2))
    return (x1 + a * dx, y1 + a * dy)


def _dist(p: Punto, q: Punto) -> float:
    return math.hypot(p[0] - q[0], p[1] - q[1])


def cruce(calle: list[Segmento], carrera: list[Segmento], ref: Punto | None = None
          ) -> tuple[Punto, Segmento, str, float]:
    """Punto de la calle donde se cruza con la carrera o, si no se cruzan, donde pasa más cerca de ella; el segmento
    de la calle que pasa por ese punto, el método y la separación entre las dos vías (0 si se cruzan).

    Con ref (la ubicación registrada del inmueble) solo se miran los tramos de las dos vías a RADIO_REF_M o menos de
    ella y se toma el cruce más cercano, para no saltar a la misma numeración en el otro municipio."""
    if ref is not None:
        cerca_c = [s for s in calle if _dist(_cercano(ref, s), ref) <= RADIO_REF_M]
        cerca_k = [t for t in carrera if _dist(_cercano(ref, t), ref) <= RADIO_REF_M]
        if cerca_c and cerca_k:
            calle, carrera = cerca_c, cerca_k
    cruces = [(p, s) for s in calle for t in carrera if (p := _cruce(s, t)) is not None]
    if cruces:
        p, s = min(cruces, key=lambda c: _dist(c[0], ref)) if ref else cruces[0]
        return p, s, "cruce", 0.0
    mejor: tuple[float, Punto, Segmento] | None = None
    for s in calle:
        for t in carrera:
            for a in (_cercano(t[0], s), _cercano(t[1], s)):
                d = _dist(a, _cercano(a, t))
                if mejor is None or d < mejor[0]:
                    mejor = (d, a, s)
            for b in (_cercano(s[0], t), _cercano(s[1], t)):
                a = _cercano(b, s)
                d = _dist(a, b)
                if mejor is None or d < mejor[0]:
                    mejor = (d, a, s)
    assert mejor is not None
    return mejor[1], mejor[2], ("cruce_aproximado" if mejor[0] <= TOL_CRUCE_M else "calles_sin_cruce"), mejor[0]


def ubicar(direccion: str, vias: dict[str, list[Segmento]], ref: Punto | None = None
           ) -> tuple[Punto, str, float] | None:
    m = RE_DIR.match(direccion)
    if not m:
        return None
    c, k, placa = m.group(1), m.group(2), int(m.group(3) or 0)
    calle, carrera = vias.get(f"Calle {c}"), vias.get(f"Carrera {k}")
    if not calle or not carrera:
        return None
    p, seg, metodo, separacion = cruce(calle, carrera, ref)
    siguiente = vias.get(f"Carrera {int(re.match(r'\d+', k).group()) + 1}")
    if siguiente and placa > 0:
        objetivo = cruce(calle, siguiente, p)[0]
        (x1, y1), (x2, y2) = seg
        largo = math.hypot(x2 - x1, y2 - y1) or 1.0
        ux, uy = (x2 - x1) / largo, (y2 - y1) / largo
        if (objetivo[0] - p[0]) * ux + (objetivo[1] - p[1]) * uy < 0:
            ux, uy = -ux, -uy
        paso = min(placa, MAX_PLACA_M, _dist(p, objetivo))
        p = (p[0] + ux * paso, p[1] + uy * paso)
    return p, metodo, separacion


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--desde", type=Path, help="osm_vias.json (Overpass) para crear data/osm/calles_carreras.json")
    args = ap.parse_args()
    if args.desde:
        VIAS.parent.mkdir(parents=True, exist_ok=True)
        VIAS.write_text(json.dumps(extraer_vias(args.desde), ensure_ascii=False, separators=(",", ":")),
                        encoding="utf-8")
    vias = {n: _segmentos(ls) for n, ls in json.loads(VIAS.read_text(encoding="utf-8"))["vias"].items()}
    with INMUEBLES.open(encoding="utf-8-sig", newline="") as f:
        filas = list(csv.DictReader(f))
    conteo: dict[str, int] = {}
    with SALIDA.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["id_inmueble", "direccion", "latitud_direccion", "longitud_direccion", "metodo", "separacion_m",
                    "distancia_a_coordenada_m"])
        for r in filas:
            direccion = r["direccion_aprox"]
            u = ubicar(direccion, vias, _xy(float(r["longitud"]), float(r["latitud"])))
            mc = RE_COORD.search(direccion)
            if u is None and mc:
                u = (_xy(float(mc.group(2)), float(mc.group(1))), "coordenada_del_texto", 0.0)
            if u is None:
                w.writerow([r["id_inmueble"], direccion, "", "", "sin_ubicar", "", ""])
                conteo["sin_ubicar"] = conteo.get("sin_ubicar", 0) + 1
                continue
            p, metodo, separacion = u
            lon, lat = _lonlat(p)
            d = _dist(p, _xy(float(r["longitud"]), float(r["latitud"])))
            w.writerow([r["id_inmueble"], direccion, f"{lat:.6f}", f"{lon:.6f}", metodo, round(separacion), round(d)])
            conteo[metodo] = conteo.get(metodo, 0) + 1
    print(f"{SALIDA.name}: {len(filas)} inmuebles · {conteo}")


if __name__ == "__main__":
    main()
