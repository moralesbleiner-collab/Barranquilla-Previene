"""PostgreSQL: los datos de la base son los mismos de los archivos, el seed se puede repetir, la vista pública no
expone hogares y las consultas van parametrizadas. Corre contra la base de pruebas aislada (ver conftest.py)."""
import dataclasses
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app import carga as K
from app import db

pytestmark = pytest.mark.skipif(not db.activo() or not (db.url() or "").endswith("_test"),
                                reason="requiere la base de pruebas de PostgreSQL")


def _comparables(d: K.Datos) -> dict:
    return {"inmuebles": [dataclasses.asdict(i) for i in d.inmuebles],
            "zonas": {k: dataclasses.asdict(z) for k, z in d.zonas.items()},
            "eventos": [dataclasses.asdict(e) for e in d.eventos],
            "estaciones": [dataclasses.asdict(e) for e in d.estaciones], "lluvia": d.lluvia,
            "costos": {k: dataclasses.asdict(c) for k, c in d.costos.items()},
            "limpieza": [dataclasses.asdict(c) for c in d.limpieza], "resumen": d.resumen_limpieza}


def test_datos_de_la_base_iguales_a_los_archivos():
    from app.modelo import Modelo, priorizar
    base, archivos = K.cargar(), K.cargar(K.DIR_DATOS_DEFECTO)
    assert len(base.inmuebles) == 910 and sum(len(i.hogares) for i in base.inmuebles) == 1220
    assert _comparables(base) == _comparables(archivos)
    mb, ma = Modelo(base), Modelo(archivos)
    eb = {i.id: mb.evaluar(i) for i in base.inmuebles}
    ea = {i.id: ma.evaluar(i) for i in archivos.inmuebles}
    assert {k: (e.puntaje, e.nivel) for k, e in eb.items()} == {k: (e.puntaje, e.nivel) for k, e in ea.items()}
    assert [e.id for e in priorizar(eb)] == [e.id for e in priorizar(ea)]


def test_seed_idempotente():
    from app.db import repositorio as R
    from app.db.seed import sembrar
    with db.motor().connect() as c:
        antes = R.conteos(c)
    sembrar(db.motor())
    with db.motor().connect() as c:
        despues = R.conteos(c)
    antes.pop("log_limpieza_datos"), despues.pop("log_limpieza_datos")  # una entrada por corrida, a propósito
    assert antes == despues


def test_rol_publico_solo_ve_la_vista_agregada():
    from app.db.esquema import ROL_PUBLICO, VISTA_PUBLICA
    for tabla in ("hogares", "inmuebles", "reportes_ciudadanos", "auditoria_alertas"):
        with db.motor().connect() as c, c.begin():
            c.execute(text(f"SET LOCAL ROLE {ROL_PUBLICO}"))
            with pytest.raises(DBAPIError, match="permission denied"):
                c.execute(text(f"SELECT 1 FROM {tabla} LIMIT 1"))
    with db.motor().connect() as c:
        columnas = {r[0] for r in c.execute(text(
            "SELECT column_name FROM information_schema.columns WHERE table_name = :v"), {"v": VISTA_PUBLICA})}
        tablas = {r[0] for r in c.execute(text(
            "SELECT DISTINCT table_name FROM information_schema.view_table_usage WHERE view_name = :v"),
            {"v": VISTA_PUBLICA})}
    assert tablas == {"zonas_amenaza", "inmuebles"}
    assert not columnas & {"id_inmueble", "direccion", "lat", "lng", "telefono_enmascarado", "id_hogar", "barrio"}


def test_api_resumen_zonas_publico_agregado_y_con_supresion():
    from app import main as M
    filas = TestClient(M.app).get("/api/publico/resumen-zonas").json()
    assert filas and {f["id_zona"] for f in filas} <= set(M.estado().datos.zonas)
    assert all(f["inmuebles"] is None or f["inmuebles"] == 0 or f["inmuebles"] >= 5 for f in filas)
    total = sum(f["inmuebles"] or 0 for f in filas)
    assert total <= 910 and not any("hogar" in k or "telefono" in k for f in filas for k in f)
    niveles = {f["nivel_riesgo"] for f in filas}
    assert "sin_calcular" not in niveles  # el riesgo calculado quedó escrito en la base


def test_consultas_parametrizadas():
    from app.db.compat import traducir
    sql, p, devuelve_id = traducir("INSERT INTO reportes (codigo, descripcion) VALUES (?, ?)", ("X", "'; DROP TABLE hogares; --"))
    assert sql == "INSERT INTO reportes_ciudadanos (codigo, descripcion) VALUES (:p0, :p1)" and not devuelve_id
    assert p == {"p0": "X", "p1": "'; DROP TABLE hogares; --"}
    sql, _, _ = traducir("INSERT OR IGNORE INTO lecturas_alertas (dispositivo, alerta) VALUES (?, ?)", ("d", 1))
    assert sql.endswith("ON CONFLICT DO NOTHING")
    sql, _, devuelve_id = traducir("INSERT INTO bitacora (fecha) VALUES (?)", ("hoy",))
    assert devuelve_id and sql.endswith("RETURNING id")


def test_reporte_con_texto_malicioso_queda_como_texto():
    from app import ciudadano as C
    r = C.Reportes(db.conexion())
    malicioso = "Inundación'); DELETE FROM hogares; --"
    guardado = r.crear(lat=10.98, lon=-74.8, tipo="inundacion", tipo_elegido_por="ciudadano", urgente=False,
                       descripcion=malicioso, datos_retirados=0, sector=None, amenazas=[],
                       fotos=[(b"\xff\xd8jpeg", 4, 3)])
    with db.motor().connect() as c:
        assert c.execute(text("SELECT COUNT(*) FROM hogares")).scalar_one() == 1220
    leido = r.obtener(guardado["codigo"])
    assert leido["descripcion"] == malicioso and r.foto(guardado["codigo"], 1) == b"\xff\xd8jpeg"


def test_ruta_segura_lee_cauces_de_la_base_igual_que_del_archivo(monkeypatch):
    from app import avisos as AV
    from app import ruta_segura as RS
    base = RS.arroyos()
    monkeypatch.setenv("PREVIENE_ARROYOS", str(Path(AV.DIR_ARROYOS)))
    archivo = RS.arroyos()
    assert base == archivo and len(base[0]) + len(base[1]) == 133


def test_cache_qvac_en_la_base():
    from app import planificador as PL
    assert PL.ruta_defecto(Path(".")) == PL.EN_BASE or os.environ.get("PREVIENE_PLAN_QVAC")
    from app.db.repositorio import guardar_cache_qvac, leer_cache_qvac
    guardar_cache_qvac(db.motor(), {"prueba:llave": {"opcion": "A"}})
    assert leer_cache_qvac(db.motor())["prueba:llave"] == {"opcion": "A"}
    with db.motor().begin() as c:
        c.execute(text("DELETE FROM plan_qvac_cache WHERE llave = 'prueba:llave'"))


def test_almacenes_ven_las_mismas_columnas_que_en_sqlite():
    """geom (PostGIS) es interna: `SELECT *` de los almacenes no la devuelve."""
    from app import ciudadano as C
    r = C.Reportes(db.conexion())
    g = r.crear(lat=10.98, lon=-74.8, tipo="inundacion", tipo_elegido_por="ciudadano", urgente=False,
                descripcion="Calle inundada", datos_retirados=0, sector=None, amenazas=[])
    assert "geom" not in r.obtener(g["codigo"])
    fila = db.conexion().execute("SELECT * FROM reportes WHERE codigo = ?", (g["codigo"],)).fetchone()
    assert "geom" not in fila.keys()
    with db.motor().connect() as c:  # pero la base sí la tiene, para consultas espaciales
        assert c.execute(text("SELECT ST_X(geom) FROM reportes_ciudadanos WHERE codigo = :c"),
                         {"c": g["codigo"]}).scalar_one() == pytest.approx(-74.8)
