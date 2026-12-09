"""Genera el conjunto de DEMOSTRACIÓN en data/demo/ (amenazas.geojson, inmuebles.csv, hogares.csv, metadatos.json).

Son datos SINTÉTICOS: no describen inmuebles, hogares ni zonas de amenaza reales de Barranquilla.
Las zonas se ubican de forma aproximada en los sectores que menciona el reto (laderas del suroccidente,
cauces del suroccidente y suroriente, ribera del río) solo para que el mapa tenga sentido. Los nombres son
genéricos a propósito, para no atribuir un riesgo inventado a un barrio real.

Uso: python scripts/generar_datos_demo.py   (semilla fija: siempre produce los mismos archivos)
"""
from __future__ import annotations

import csv
import json
import math
import random
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.geo import caja, contiene, en_caja  # noqa: E402

SEMILLA = 2026
SALIDA = Path(__file__).resolve().parent.parent / "data" / "demo"

# Perfiles de construcción y de hogares por tipo de sector (probabilidades supuestas para la demo).
PERFILES = {
    "ladera_informal": dict(material=(.60, .15, .20, .05), estado=(.60, .30, .10), informal=.90,
                            pisos=(.80, .17, .03), pobreza=.85),
    "ladera": dict(material=(.25, .10, .40, .25), estado=(.25, .45, .30), informal=.40,
                   pisos=(.65, .30, .05), pobreza=.50),
    "arroyo": dict(material=(.35, .10, .40, .15), estado=(.35, .40, .25), informal=.35,
                   pisos=(.80, .17, .03), pobreza=.60),
    "arroyo_formal": dict(material=(.08, .05, .45, .42), estado=(.15, .45, .40), informal=.10,
                          pisos=(.55, .35, .10), pobreza=.35),
    "ribera": dict(material=(.50, .10, .30, .10), estado=(.40, .40, .20), informal=.50,
                   pisos=(.85, .13, .02), pobreza=.70),
    "incendio": dict(material=(.40, .10, .35, .15), estado=(.30, .45, .25), informal=.50,
                     pisos=(.80, .17, .03), pobreza=.60),
    "incendio_formal": dict(material=(.12, .05, .43, .40), estado=(.15, .45, .40), informal=.15,
                            pisos=(.60, .32, .08), pobreza=.35),
    "formal": dict(material=(.05, .05, .40, .50), estado=(.10, .40, .50), informal=.05,
                   pisos=(.40, .45, .15), pobreza=.25),
}
MATERIALES = (("madera", "zinc y madera", "desechos y lata"), ("bahareque",), ("bloque", "ladrillo"),
              ("mampostería confinada", "concreto"))
ESTADOS = ("malo", "regular", "bueno")

# id, nombre, tipo, nivel, centro (lat, lon), radio (grados), inmuebles, perfil
ZONAS = [
    ("Z01", "Zona demo 01 · Ladera suroccidente A", "deslizamiento", "alta", (10.9430, -74.8380), .0060, 180,
     "ladera_informal"),
    ("Z02", "Zona demo 02 · Ladera suroccidente B", "deslizamiento", "media", (10.9545, -74.8495), .0055, 150,
     "ladera"),
    ("Z03", "Zona demo 03 · Cauce suroccidente", "inundacion", "alta", (10.9335, -74.8215), .0050, 170, "arroyo"),
    ("Z04", "Zona demo 04 · Cauce suroriente A", "inundacion", "alta", (10.9380, -74.7920), .0060, 200, "arroyo"),
    ("Z05", "Zona demo 05 · Cauce suroriente B", "inundacion", "media", (10.9260, -74.8040), .0050, 140,
     "arroyo_formal"),
    ("Z06", "Zona demo 06 · Ribera del río norte", "inundacion", "media", (10.9850, -74.7690), .0050, 130, "ribera"),
    ("Z07", "Zona demo 07 · Ribera del río sur", "inundacion", "alta", (10.9570, -74.7745), .0045, 160, "ribera"),
    ("Z08", "Zona demo 08 · Lotes con vegetación suroccidente", "incendio", "alta", (10.9255, -74.8480), .0050, 120,
     "incendio"),
    ("Z09", "Zona demo 09 · Lotes con vegetación occidente", "incendio", "media", (10.9700, -74.8600), .0050, 100,
     "incendio_formal"),
    ("Z10", "Zona demo 10 · Ladera suroccidente C", "deslizamiento", "baja", (10.9620, -74.8360), .0045, 90,
     "formal"),
]
# Zona de amenaza sin inmuebles propios, superpuesta a la Z01: muestra inmuebles con dos amenazas.
EXTRA = [("A11", "Zona demo A11 · Vegetación en ladera", "incendio", "media", (10.9465, -74.8425), .0035)]


def poligono(rng: random.Random, lat: float, lon: float, radio: float, lados: int = 14) -> dict:
    anillo = []
    for k in range(lados):
        ang = 2 * math.pi * k / lados
        r = radio * rng.uniform(.75, 1.15)
        anillo.append([round(lon + r * math.cos(ang) / math.cos(math.radians(lat)), 6),
                       round(lat + r * math.sin(ang), 6)])
    anillo.append(anillo[0])
    return {"type": "Polygon", "coordinates": [anillo]}


def elegir(rng: random.Random, opciones, probs):
    return rng.choices(opciones, weights=probs, k=1)[0]


def main() -> None:
    rng = random.Random(SEMILLA)
    SALIDA.mkdir(parents=True, exist_ok=True)
    features, inmuebles, hogares = [], [], []
    n_inm = n_hog = 0
    for zid, nombre, tipo, nivel, (lat, lon), radio, cantidad, perfil in ZONAS:
        geom = poligono(rng, lat, lon, radio)
        features.append({"type": "Feature", "geometry": geom,
                         "properties": {"id": zid, "nombre": nombre, "tipo": tipo, "nivel": nivel}})
        p = PERFILES[perfil]
        c = caja(geom)
        hechos = 0
        while hechos < cantidad:
            plon, plat = rng.uniform(c[0], c[2]), rng.uniform(c[1], c[3])
            if not (en_caja(c, plon, plat) and contiene(geom, plon, plat)):
                continue
            hechos += 1
            n_inm += 1
            iid = f"I{n_inm:05d}"
            grupo = elegir(rng, range(4), p["material"])
            mat = "" if rng.random() < .03 else rng.choice(MATERIALES[grupo])
            est = "" if rng.random() < .02 else elegir(rng, ESTADOS, p["estado"])
            pisos = elegir(rng, (1, 2, 3), p["pisos"])
            informal = "si" if rng.random() < p["informal"] else "no"
            inmuebles.append({"id": iid, "lat": round(plat, 6), "lon": round(plon, 6), "zona": nombre,
                              "material": mat, "estado": est, "pisos": pisos, "ocupacion_informal": informal,
                              "uso": "residencial"})
            if rng.random() < .03:  # sin registro de hogares: se ve como dato faltante
                continue
            for _ in range(elegir(rng, (1, 2, 3), (.80, .17, .03))):
                n_hog += 1
                personas = elegir(rng, range(1, 9), (.08, .16, .22, .22, .14, .09, .05, .04))
                menores = min(personas, elegir(rng, (0, 1, 2), (.60, .30, .10)))
                mayores = min(personas - menores, elegir(rng, (0, 1, 2), (.70, .24, .06)))
                hogares.append({"id": f"H{n_hog:05d}", "inmueble_id": iid, "personas": personas,
                                "menores_5": menores, "mayores_65": mayores,
                                "personas_discapacidad": 1 if rng.random() < .07 else 0,
                                "pobreza": "si" if rng.random() < p["pobreza"] else "no"})
    for zid, nombre, tipo, nivel, (lat, lon), radio in EXTRA:
        features.append({"type": "Feature", "geometry": poligono(rng, lat, lon, radio),
                         "properties": {"id": zid, "nombre": nombre, "tipo": tipo, "nivel": nivel}})

    (SALIDA / "amenazas.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False), encoding="utf-8")
    for nombre_archivo, filas in (("inmuebles.csv", inmuebles), ("hogares.csv", hogares)):
        with open(SALIDA / nombre_archivo, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(filas[0]))
            w.writeheader()
            w.writerows(filas)
    meta = {
        "demo": True,
        "titulo": "Datos de demostración",
        "nota": ("DATOS SINTÉTICOS. No describen inmuebles, hogares ni zonas de amenaza reales de Barranquilla: "
                 "sirven para probar la herramienta hasta tener los datos del reto."),
        "generado_en": datetime.now(ZoneInfo("America/Bogota")).isoformat(timespec="seconds"),
        "semilla": SEMILLA,
        "fuentes": [{"nombre": "Generador de demostración", "detalle": "backend/scripts/generar_datos_demo.py",
                     "simulado": True}],
    }
    (SALIDA / "metadatos.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{len(features)} zonas de amenaza, {len(inmuebles)} inmuebles, {len(hogares)} hogares -> {SALIDA}")


if __name__ == "__main__":
    main()
