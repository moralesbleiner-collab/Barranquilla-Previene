"""Carga inicial y actualización de la base: `python -m app.db.seed` (desde backend/).

1. Crea tablas, índices, columnas PostGIS, la vista pública y el rol público si no existen.
2. Lee los datos del proyecto con la misma limpieza de la app (app.carga): entrega del equipo de datos o, con
   PREVIENE_DATOS apuntando al sample crudo, la limpieza propia: 5 duplicados, 3 coordenadas invertidas, 6 barrios
   en mayúsculas unificados, 37 vacíos marcados (sin inventar) y 41 construcciones de 2026 marcadas.
3. Inserta con UPSERT (INSERT … ON CONFLICT DO UPDATE): se puede correr de nuevo sin duplicar filas. Cada corrida
   deja su registro en log_limpieza_datos.
4. Importa también los arroyos y los puntos de ayuda de OpenStreetMap, la caché de QVAC y, la primera vez, lo que
   la app ya tenía guardado en SQLite (bitácora, visitas, reportes, campo, alertas, push). Una tabla operativa que
   ya tiene datos en PostgreSQL no se vuelve a importar.

Opciones: --sin-operacion (no importa los SQLite), --url (otra base; por defecto DATABASE_URL).
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from sqlalchemy import text

from .. import avisos as AV
from .. import ayuda as A
from .. import carga as K
from . import describir, motor
from . import repositorio as R
from .esquema import crear_esquema

RAIZ = Path(__file__).resolve().parents[2]
REPORTES = RAIZ / "reportes"
# (archivo SQLite, tabla en SQLite, tabla en PostgreSQL)
OPERATIVAS = [
    ("operacion.sqlite", "bitacora", "bitacora"),
    ("operacion.sqlite", "visitas", "visitas"),
    ("operacion.sqlite", "notificaciones", "notificaciones"),
    ("operacion.sqlite", "planes_campo", "planes_campo"),
    ("operacion.sqlite", "tareas_campo", "tareas_campo"),
    ("operacion.sqlite", "historial_campo", "avance_campo"),
    ("operacion.sqlite", "fotos_tarea", "fotos_tarea"),
    ("operacion.sqlite", "alertas", "alertas"),
    ("operacion.sqlite", "despachos", "auditoria_alertas"),
    ("operacion.sqlite", "envios_sms", "envios_sms"),
    ("operacion.sqlite", "lecturas_alertas", "lecturas_alertas"),
    ("reportes.sqlite", "reportes", "reportes_ciudadanos"),
    ("reportes.sqlite", "fotos_reporte", "fotos_reporte"),
    ("push.sqlite", "suscripciones", "suscripciones_push"),
]


def _leer_json(ruta: Path):
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def importar_operacion(m, carpeta: Path) -> dict[str, str]:
    """Copia las tablas de los SQLite de la app a PostgreSQL, solo si la tabla destino está vacía."""
    out: dict[str, str] = {}
    for archivo, origen, destino in OPERATIVAS:
        ruta = carpeta / archivo
        if not ruta.exists():
            out[destino] = "sin archivo"
            continue
        src = sqlite3.connect(f"file:{ruta}?mode=ro", uri=True)
        src.row_factory = sqlite3.Row
        try:
            filas = [dict(r) for r in src.execute(f"SELECT * FROM {origen}")]  # nombre fijo de OPERATIVAS
        except sqlite3.OperationalError:
            filas = []
        finally:
            src.close()
        with m.begin() as c:
            if c.execute(text(f"SELECT EXISTS (SELECT 1 FROM {destino})")).scalar_one():
                out[destino] = "ya tenía datos"
                continue
            columnas = {r[0] for r in c.execute(text(
                "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' "
                "AND table_name = :t"), {"t": destino})}
            if destino == "envios_sms":
                columnas.discard("id")
            filas = [{k: v for k, v in f.items() if k in columnas} for f in filas]
            if filas:
                cols = list(filas[0])
                c.execute(text(f"INSERT INTO {destino} ({', '.join(cols)}) VALUES "
                               f"({', '.join(':' + k for k in cols)})"), filas)
                if "id" in cols:  # que los próximos ids sigan después de los importados
                    c.execute(text(f"SELECT setval(pg_get_serial_sequence('{destino}', 'id'), "
                                   f"(SELECT MAX(id) FROM {destino}))"))
            out[destino] = f"{len(filas)} filas"
    return out


def sembrar(m) -> K.Datos:
    """Esquema + datos de referencia + caché de QVAC. Idempotente."""
    crear_esquema(m)

    d = K.cargar(Path(os.environ.get("PREVIENE_DATOS") or K.DIR_DATOS_DEFECTO))
    ejecucion = datetime.now(ZoneInfo("America/Bogota")).isoformat(timespec="seconds")
    with m.begin() as c:
        conteos = R.guardar_datos(c, d, ejecucion)
        geo = _leer_json(AV.DIR_ARROYOS / "arroyos.geojson") or {"features": []}
        R.guardar_arroyos(c, geo, _leer_json(AV.DIR_ARROYOS / "metadatos.json") or {})
        puntos = _leer_json(A.DIR_DEFECTO / "puntos.geojson") or {"features": []}
        R.guardar_ayuda(c, puntos, _leer_json(A.DIR_DEFECTO / "calles.json"),
                        _leer_json(A.DIR_DEFECTO / "metadatos.json") or {})
    cache = _leer_json(Path(os.environ.get("PREVIENE_PLAN_QVAC") or REPORTES / "plan_qvac.json")) or {}
    if cache:
        with m.begin() as c:  # lo que ya está en la base es igual o más nuevo: no se pisa
            from sqlalchemy.dialects.postgresql import insert
            from .modelos import PlanQVACCache
            c.execute(insert(PlanQVACCache).values([{"llave": k, "valor": R._json(v)} for k, v in cache.items()])
                      .on_conflict_do_nothing())
    return d


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--url", help="URL de la base (por defecto DATABASE_URL)")
    ap.add_argument("--sin-operacion", action="store_true", help="no importa los SQLite de backend/reportes")
    args = ap.parse_args(argv)
    m = motor(args.url)
    print(f"Base: {describir(args.url)}")
    d = sembrar(m)
    with m.connect() as c:
        conteos = R.conteos(c)
    r = d.resumen_limpieza
    print(f"Limpieza ({d.origen}): {json.dumps(r, ensure_ascii=False, default=str)[:400]}")
    print("Filas en la base:")
    for t, n in conteos.items():
        print(f"  {t:22} {n:>6}")
    if not args.sin_operacion:
        print("Datos operativos (SQLite → PostgreSQL):")
        for t, estado in importar_operacion(m, Path(os.environ.get("PREVIENE_SQLITE_ORIGEN") or REPORTES)).items():
            print(f"  {t:22} {estado}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
