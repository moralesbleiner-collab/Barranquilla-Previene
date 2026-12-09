"""Arma el inventario de arroyos de Barranquilla desde OpenStreetMap.

Uso:
    python scripts/importar_arroyos_osm.py                      # consulta Overpass (con reintentos)
    python scripts/importar_arroyos_osm.py --desde respuesta.json  # usa una respuesta ya descargada

Salida: data/arroyos/arroyos.geojson (un tramo por elemento) y data/arroyos/metadatos.json.

Reglas (ver docs/avisos.md):
- La canalización que trae OpenStreetMap se guarda como «según OSM», nunca como verificada: el campo
  `canalizacion_verificada` queda «desconocido» hasta que una fuente oficial lo confirme.
- En OSM los cauces se dibujan en el sentido del flujo; con eso se marca qué extremo es «aguas arriba».
  No se infiere conectividad entre arroyos distintos por cercanía.
Datos © colaboradores de OpenStreetMap, licencia ODbL.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
SALIDA = RAIZ / "data" / "arroyos"
CAJA = (10.88, -74.92, 11.07, -74.74)  # sur, oeste, norte, este
CONSULTA = ('[out:json][timeout:60];way["waterway"]["name"~"[Aa]rroyo"]'
            f"({CAJA[0]},{CAJA[1]},{CAJA[2]},{CAJA[3]});out tags geom;")
SERVIDOR = "https://overpass-api.de/api/interpreter"


def descargar(reintentos: int = 6) -> dict:
    espera = 15
    datos = urllib.parse.urlencode({"data": CONSULTA}).encode()
    for intento in range(1, reintentos + 1):
        try:
            req = urllib.request.Request(SERVIDOR, data=datos,
                                         headers={"User-Agent": "barranquilla-previene/0.3"})
            with urllib.request.urlopen(req, timeout=90) as r:
                cuerpo = r.read()
            if cuerpo[:1] == b"{":
                return json.loads(cuerpo)
        except Exception as exc:  # noqa: BLE001
            print(f"intento {intento}: {type(exc).__name__}", file=sys.stderr)
        print(f"Overpass ocupado; reintento en {espera} s", file=sys.stderr)
        time.sleep(espera)
        espera *= 2
    raise SystemExit("Overpass no respondió; usa --desde con una respuesta guardada")


def canalizacion_osm(tags: dict) -> str:
    if tags.get("tunnel") in ("culvert", "yes", "covered") or tags.get("covered") == "yes":
        return "subterraneo"
    if tags.get("waterway") in ("canal", "ditch", "drain"):
        return "canal_abierto"
    return "sin_dato_de_canal"


def construir(osm: dict) -> tuple[dict, dict]:
    tramos = []
    for el in osm.get("elements", []):
        if el.get("type") != "way" or len(el.get("geometry") or []) < 2:
            continue
        t = el.get("tags", {})
        coords = [[round(p["lon"], 6), round(p["lat"], 6)] for p in el["geometry"]]
        tramos.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": coords},
            "properties": {
                "id": f"osm-way-{el['id']}",
                "nombre": t["name"].strip(),
                "tipo_osm": t.get("waterway"),
                "canalizacion_osm": canalizacion_osm(t),
                "canalizacion_verificada": "desconocido",
            },
        })
    # Aguas arriba: inicio de un tramo que no es el final de otro tramo del mismo arroyo.
    por_nombre: dict[str, list[dict]] = {}
    for f in tramos:
        por_nombre.setdefault(f["properties"]["nombre"], []).append(f)
    for fs in por_nombre.values():
        finales = {tuple(f["geometry"]["coordinates"][-1]) for f in fs}
        for f in fs:
            f["properties"]["es_cabecera"] = tuple(f["geometry"]["coordinates"][0]) not in finales
    meta = {
        "fuente": "OpenStreetMap (Overpass API)",
        "atribucion": "© colaboradores de OpenStreetMap",
        "licencia": "ODbL 1.0",
        "fecha_datos_osm": osm.get("osm3s", {}).get("timestamp_osm_base"),
        "generado_en": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "caja": CAJA,
        "tramos": len(tramos),
        "arroyos": len(por_nombre),
        "nota": ("Cartografía complementaria, no certificación de infraestructura. La canalización según OSM "
                 "no está verificada; la verificada queda «desconocido»."),
    }
    return {"type": "FeatureCollection", "features": tramos}, meta


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--desde", type=Path, help="respuesta JSON de Overpass ya descargada")
    ap.add_argument("--salida", type=Path, default=SALIDA)
    a = ap.parse_args()
    osm = json.loads(a.desde.read_text(encoding="utf-8")) if a.desde else descargar()
    geo, meta = construir(osm)
    a.salida.mkdir(parents=True, exist_ok=True)
    (a.salida / "arroyos.geojson").write_text(json.dumps(geo, ensure_ascii=False, separators=(",", ":")),
                                              encoding="utf-8")
    (a.salida / "metadatos.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{meta['tramos']} tramos de {meta['arroyos']} arroyos → {a.salida}")


if __name__ == "__main__":
    main()
