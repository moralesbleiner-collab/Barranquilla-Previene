"""Arma un conjunto de datos REAL (parcial) con capas públicas de la Alcaldía de Barranquilla (ArcGIS Online).

Qué trae (verificado el 07/12/2026 leyendo los metadatos de cada capa):
- Amenaza por inundación, estudio 2024: campo NIVEL (Alta/Media/Baja); campo «zona» = Decreto 212 de 2014
  o Decreto 0893 de 2024.
- Amenaza por remoción en masa, estudio 2024: campo Amenaza (Baja/Media/Alta/Muy Alta/Licuefaccion).
  «Muy Alta» se toma como alta (la herramienta usa 3 niveles); «Licuefaccion» se descarta porque es un
  fenómeno sísmico, no un deslizamiento.
- Barrios del Distrito (189): NOMBRE y LOCALIDAD. Son las zonas del plan.
- Construcciones del catastro 2025 (Construcciones_0125): numero_pis y tipo_const. Solo se toman las
  construcciones «Convencional» cuyo centroide cae en una zona de amenaza; las «No_Convencional» (tanques,
  cubiertas, galpones…) no se tratan como vivienda.

Qué NO trae y queda como dato faltante (la herramienta usa 0,5 y lo marca): material de muros, estado,
ocupación informal, uso y todos los datos de hogares. No hay capa oficial de amenaza por incendio de
cobertura vegetal. Por eso el resultado se marca como «parcial» en metadatos.json.

Licencia: las capas no declaran licencia (copyrightText vacío). Citar «Alcaldía Distrital de Barranquilla».
Antes de usarlo en público, confirmar con los organizadores o con la Alcaldía.

Descarga estimada (07/12/2026): ~37 MB en ~300 consultas (amenazas simplificadas ~19 MB y centroides de
226.516 construcciones convencionales ~18 MB). El cruce espacial se hace en el equipo.

Uso:
    python scripts/importar_alcaldia.py --contar            solo cuenta registros (no descarga datos)
    python scripts/importar_alcaldia.py --salida data/alcaldia [--niveles alta,media]
Luego: PREVIENE_DATOS=data/alcaldia uvicorn app.main:app --port 8010
"""
from __future__ import annotations

import csv
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.geo import caja, contiene, en_caja  # noqa: E402

BASE = "https://services3.arcgis.com/oGYAc07w6wsvgUYr/ArcGIS/rest/services"
CAPAS = {
    "inundacion": "completa_AMENAZA_INUNDACIÓN_ESTUDIO_2024/FeatureServer/0",
    "remocion": "completa_AMENAZA_POR_REMOCION_ESTUDIO_2024/FeatureServer/0",
    "barrios": "Barrios_Distrito_BAQ/FeatureServer/0",
    "construcciones": "Catastro25/FeatureServer/1",
}
# Capas que este script NUNCA consulta. «Viviendas_Sisben» expone datos personales por vivienda
# (dirección, coordenadas, personas, discapacidad, grupo Sisbén). No debe usarse aunque sea accesible.
BLOQUEADAS = ("viviendas_sisben", "sisben")
AGENTE = "BarranquillaPreviene/0.1 (herramienta de prevencion; consulta de capas publicas)"
PAUSA_S = 0.3
NIVEL_INUNDACION = {"alta": "alta", "media": "media", "baja": "baja"}
NIVEL_REMOCION = {"muy alta": "alta", "alta": "alta", "media": "media", "baja": "baja"}


def _url(capa: str) -> str:
    if any(b in capa.lower() for b in BLOQUEADAS):
        raise PermissionError(f"capa bloqueada por contener datos personales: {capa}")
    return f"{BASE}/{urllib.parse.quote(capa, safe='/')}"


def _pedir(capa: str, params: dict, metodo: str = "GET") -> dict:
    url = _url(capa) + "/query"
    datos = urllib.parse.urlencode({**params, "f": params.get("f", "json")}).encode()
    if metodo == "GET":
        req = urllib.request.Request(f"{url}?{datos.decode()}", headers={"User-Agent": AGENTE})
    else:
        req = urllib.request.Request(url, data=datos, headers={"User-Agent": AGENTE,
                                                              "Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=90) as r:
        d = json.loads(r.read().decode("utf-8"))
    if "error" in d:
        raise RuntimeError(f"{capa}: {d['error']}")
    time.sleep(PAUSA_S)
    return d


def contar(capa: str, **extra) -> int:
    return _pedir(capa, {"where": "1=1", "returnCountOnly": "true", **extra}).get("count", 0)


def geojson_completo(capa: str, campos: str, por_pagina: int = 2000, generalizar: float | None = None) -> list[dict]:
    """Todas las entidades de una capa en GeoJSON WGS84, paginando. `generalizar` simplifica en el servidor
    (en grados; 0,00003 ≈ 3 m), lo que reduce mucho el tamaño sin cambiar a qué zona cae una vivienda."""
    out, offset = [], 0
    while True:
        params = {"where": "1=1", "outFields": campos, "outSR": 4326, "f": "geojson", "resultOffset": offset,
                  "resultRecordCount": por_pagina, "orderByFields": "FID"}
        if generalizar:
            params["maxAllowableOffset"] = generalizar
        feats = _pedir(capa, params).get("features", [])
        out.extend(feats)
        print(f"    {capa.split('/')[0][:40]}: {len(out)}", end="\r")
        if len(feats) < por_pagina:
            print()
            return out
        offset += len(feats)


def centroides_construcciones() -> list[dict]:
    """Centroides de todas las construcciones convencionales (sin polígonos: mucho más liviano)."""
    out, offset = [], 0
    while True:
        feats = _pedir(CAPAS["construcciones"], {
            "where": "tipo_const='Convencional'", "outFields": "OBJECTID,numero_pis", "returnGeometry": "false",
            "returnCentroid": "true", "outSR": 4326, "resultOffset": offset, "resultRecordCount": 1000,
            "orderByFields": "OBJECTID"}).get("features", [])
        for f in feats:
            c = f.get("centroid") or {}
            if "x" in c:
                out.append({"oid": f["attributes"]["OBJECTID"], "lon": round(c["x"], 6), "lat": round(c["y"], 6),
                            "pisos": f["attributes"].get("numero_pis")})
        print(f"    construcciones: {len(out)}", end="\r")
        if len(feats) < 1000:
            print()
            return out
        offset += len(feats)


class Rejilla:
    """Índice espacial simple: cada celda guarda los polígonos cuya caja la toca."""

    def __init__(self, items: list[tuple[dict, object]], celda: float = 0.004) -> None:
        self.celda, self.celdas = celda, {}
        for geom, dato in items:
            c = caja(geom)
            for i in range(int(c[0] // celda), int(c[2] // celda) + 1):
                for j in range(int(c[1] // celda), int(c[3] // celda) + 1):
                    self.celdas.setdefault((i, j), []).append((geom, c, dato))

    def que_contienen(self, lon: float, lat: float) -> list:
        cand = self.celdas.get((int(lon // self.celda), int(lat // self.celda)), [])
        return [d for g, c, d in cand if en_caja(c, lon, lat) and contiene(g, lon, lat)]


def modo_contar() -> None:
    print("Conteo de registros (no se descargan datos):")
    for clave in ("inundacion", "remocion", "barrios", "construcciones"):
        print(f"  {clave:15} {contar(CAPAS[clave]):>8}")
    convencionales = contar(CAPAS["construcciones"], where="tipo_const='Convencional'")
    print(f"  {'convencionales':15} {convencionales:>8}")


def main() -> None:
    if "--contar" in sys.argv:
        modo_contar()
        return
    if "--salida" not in sys.argv:
        sys.exit(__doc__)
    salida = Path(sys.argv[sys.argv.index("--salida") + 1])
    niveles = {"alta", "media", "baja"}
    if "--niveles" in sys.argv:
        niveles = set(sys.argv[sys.argv.index("--niveles") + 1].split(","))
    salida.mkdir(parents=True, exist_ok=True)

    print("Descargando zonas de amenaza (simplificadas a ~3 m)…")
    amenazas = []
    descartadas = 0
    for f in geojson_completo(CAPAS["inundacion"], "FID,NIVEL,zona", generalizar=0.00003):
        p = f["properties"]
        nivel = NIVEL_INUNDACION.get(str(p.get("NIVEL", "")).strip().lower())
        if nivel in niveles and f.get("geometry"):
            amenazas.append({"type": "Feature", "geometry": f["geometry"], "properties": {
                "id": f"INU-{p['FID']}", "nombre": f"Inundación {nivel} ({p.get('zona') or 'sin norma'})",
                "tipo": "inundacion", "nivel": nivel}})
    for f in geojson_completo(CAPAS["remocion"], "FID,Amenaza,zona", generalizar=0.00003):
        p = f["properties"]
        nivel = NIVEL_REMOCION.get(str(p.get("Amenaza", "")).strip().lower())
        if nivel is None:
            descartadas += 1  # licuefacción u otro valor
            continue
        if nivel in niveles and f.get("geometry"):
            amenazas.append({"type": "Feature", "geometry": f["geometry"], "properties": {
                "id": f"REM-{p['FID']}", "nombre": f"Remoción {str(p.get('Amenaza')).lower()} ({p.get('zona') or ''})",
                "tipo": "deslizamiento", "nivel": nivel}})
    print(f"  {len(amenazas)} zonas ({descartadas} de licuefacción descartadas)")

    print("Descargando barrios…")
    barrios = Rejilla([(f["geometry"], f"{f['properties'].get('NOMBRE') or 'Sin nombre'}"
                        + (f" ({f['properties']['LOCALIDAD']})" if f["properties"].get("LOCALIDAD") else ""))
                       for f in geojson_completo(CAPAS["barrios"], "FID,NOMBRE,LOCALIDAD") if f.get("geometry")])

    print("Descargando centroides de construcciones convencionales…")
    construcciones = centroides_construcciones()
    zonas_amenaza = Rejilla([(z["geometry"], True) for z in amenazas])
    filas, sin_barrio = [], 0
    for v in construcciones:
        if not zonas_amenaza.que_contienen(v["lon"], v["lat"]):
            continue
        b = barrios.que_contienen(v["lon"], v["lat"])
        if not b:
            sin_barrio += 1
        filas.append({"id": f"C{v['oid']}", "lat": v["lat"], "lon": v["lon"],
                      "zona": b[0] if b else "Fuera de barrios urbanos", "material": "", "estado": "",
                      "pisos": "" if v["pisos"] in (None, 0) else v["pisos"], "ocupacion_informal": "", "uso": ""})
    print(f"  {len(filas)} de {len(construcciones)} construcciones caen en zonas de amenaza")

    # Solo se guardan las zonas de amenaza que tocan alguna construcción del conjunto (archivo más liviano).
    usadas = Rejilla([(z["geometry"], i) for i, z in enumerate(amenazas)])
    indices = set()
    for f in filas:
        indices.update(usadas.que_contienen(f["lon"], f["lat"]))
    amenazas = [z for i, z in enumerate(amenazas) if i in indices]

    (salida / "amenazas.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": amenazas},
                                                        ensure_ascii=False), encoding="utf-8")
    with open(salida / "inmuebles.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["id", "lat", "lon", "zona", "material", "estado", "pisos",
                                           "ocupacion_informal", "uso"])
        w.writeheader()
        w.writerows(filas)
    ahora = datetime.now(ZoneInfo("America/Bogota")).isoformat(timespec="seconds")
    meta = {
        "demo": False,
        "parcial": True,
        "titulo": "Datos oficiales parciales (Alcaldía de Barranquilla)",
        "nota": ("Amenazas, barrios y construcciones son capas oficiales de la Alcaldía de Barranquilla. "
                 "Material, estado, ocupación informal y hogares NO vienen en ellas: quedan como dato faltante "
                 "y el puntaje depende sobre todo de la amenaza y del número de pisos. No hay capa oficial de "
                 "incendio de cobertura vegetal."),
        "generado_en": ahora,
        "fuentes": [{"nombre": k, "url": f"{BASE}/{v}", "entidad": "Alcaldía Distrital de Barranquilla",
                     "licencia": "no declarada en la capa; citar a la Alcaldía", "consultado": ahora}
                    for k, v in CAPAS.items()],
    }
    (salida / "metadatos.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Listo: {len(amenazas)} zonas de amenaza, {len(filas)} construcciones ({sin_barrio} fuera de barrios) "
          f"→ {salida}")


if __name__ == "__main__":
    main()
