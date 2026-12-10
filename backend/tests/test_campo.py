"""Vista de campo: la alcaldía envía el plan de una zona, campo marca el estado de cada acción y la alcaldía lo sigue."""
from __future__ import annotations

import base64
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import operacion as O  # noqa: E402
from app import seguimiento as SG  # noqa: E402
from tests.test_fotos import jpeg_de_prueba  # noqa: E402

ZONA = "ZI-01"


@pytest.fixture(scope="module")
def cliente():
    from fastapi.testclient import TestClient

    import app.main as M

    mp = pytest.MonkeyPatch()
    mp.setenv("PREVIENE_OPERACION", ":memory:")
    mp.delenv("PREVIENE_CLAVE_FUNCIONARIO", raising=False)
    mp.delenv("PREVIENE_CLAVE_CAMPO", raising=False)
    M.operacion.cache_clear()
    M.recalcular()
    c = TestClient(M.app)
    tf = c.post("/api/sesion", json={"clave": "previene-demo-2026"}).json()["token"]
    tc = c.post("/api/sesion", json={"clave": "campo-demo-2026", "nombre": "  Ana   Campo "}).json()["token"]
    yield c, M, {"Authorization": f"Bearer {tf}"}, {"Authorization": f"Bearer {tc}"}
    M.operacion.cache_clear()
    M.recalcular()
    mp.undo()


def test_cada_vista_con_su_clave(cliente):
    c, _, HF, HC = cliente
    assert c.get("/api/sesion", headers=HC).json()["rol"] == "campo"
    assert c.get("/api/sesion", headers=HC).json()["nombre"] == "Ana Campo"
    # Campo necesita su nombre para firmar los cambios.
    assert c.post("/api/sesion", json={"clave": "campo-demo-2026"}).status_code == 422
    # Campo no entra a la alcaldía, ni la alcaldía marca avances de campo.
    assert c.get("/api/funcionario/plan", headers=HC).status_code == 401
    assert c.get("/api/funcionario/inmuebles/INM-00001", headers=HC).status_code == 401
    assert c.get("/api/campo/planes", headers=HF).status_code == 401
    assert c.patch("/api/campo/tareas/1", headers=HF, json={"estado": "hecha"}).status_code == 401
    assert c.get("/api/campo/planes").status_code == 401


def test_la_clave_de_campo_de_demo_no_vale_con_clave_propia(monkeypatch):
    monkeypatch.setenv("PREVIENE_CLAVE_FUNCIONARIO", "clave-real")
    monkeypatch.delenv("PREVIENE_CLAVE_CAMPO", raising=False)
    assert O.Sesiones().crear("campo-demo-2026", "Ana") is None
    monkeypatch.setenv("PREVIENE_CLAVE_CAMPO", "campo-real")
    assert O.Sesiones().crear("campo-real", "Ana")["rol"] == "campo"


def test_enviar_ejecutar_y_seguir(cliente):
    c, M, HF, HC = cliente
    assert c.get(f"/api/campo/planes/{ZONA}", headers=HC).status_code == 404  # aún no enviado
    p = c.post(f"/api/funcionario/plan/zonas/{ZONA}/enviar-campo", headers=HF).json()
    assert p["version"] == 1 and p["estado"] == "por_iniciar" and p["total"] == len(p["tareas"]) > 0
    assert {t["seccion"] for t in p["tareas"]} <= set(SG.SECCIONES_CAMPO)
    assert all(t["estado"] == "pendiente" for t in p["tareas"])

    vista = c.get(f"/api/campo/planes/{ZONA}", headers=HC).json()
    assert vista["plan"]["nombre_zona"] and vista["inmuebles"]
    assert all(i["id"].startswith("INM-") for i in vista["inmuebles"])
    # Campo no recibe datos de hogares.
    texto = str(vista)
    assert "HOG-" not in texto and "sisben" not in texto.lower() and "telefono" not in texto

    t1, t2 = vista["tareas"][0]["id"], vista["tareas"][1]["id"]
    r = c.patch(f"/api/campo/tareas/{t1}", headers=HC, json={"estado": "en_curso", "nota": "Empezamos hoy"})
    assert r.status_code == 200 and r.json()["tarea"]["actualizado_por"] == "Ana Campo"
    # Hecha exige evidencia; bloqueada exige motivo.
    assert c.patch(f"/api/campo/tareas/{t1}", headers=HC, json={"estado": "hecha"}).status_code == 422
    assert c.patch(f"/api/campo/tareas/{t2}", headers=HC, json={"estado": "bloqueada"}).status_code == 422
    foto = base64.b64encode(jpeg_de_prueba()).decode()
    r = c.patch(f"/api/campo/tareas/{t1}", headers=HC, json={"estado": "hecha", "fotos": [foto]})
    assert r.status_code == 200 and r.json()["tarea"]["fotos"] == 1
    jpeg = c.get(f"/api/campo/tareas/{t1}/fotos/1", headers=HF)
    assert jpeg.status_code == 200 and b"GPS" not in jpeg.content  # la alcaldía la ve, sin metadatos
    r = c.patch(f"/api/campo/tareas/{t2}", headers=HC,
                json={"estado": "bloqueada", "nota": "El dueño, tel 3001234567, no deja entrar"})
    assert r.json()["datos_retirados"] == 1 and "3001234567" not in r.json()["tarea"]["nota"]

    # La alcaldía ve el avance en el plan y el historial.
    plan = c.get("/api/funcionario/plan", headers=HF).json()
    z = next(z for z in plan["zonas"] if z["id"] == ZONA)
    assert z["campo"]["estado"] == "con_bloqueos" and z["campo"]["conteo"]["hecha"] == 1
    assert next(z for z in plan["zonas"] if z["id"] != ZONA)["campo"] is None
    h = c.get(f"/api/funcionario/campo/{ZONA}", headers=HF).json()["historial"]
    assert [x["estado"] for x in h[:4]] == ["bloqueada", "hecha", "en_curso", "enviado"]
    assert any(b["accion"] == "avance_plan_campo" for b in c.get("/api/funcionario/bitacora", headers=HF).json())

    # Al reenviar, las acciones con el mismo texto conservan su estado.
    p2 = c.post(f"/api/funcionario/plan/zonas/{ZONA}/enviar-campo", headers=HF).json()
    assert p2["version"] == 2
    assert next(t for t in p2["tareas"] if t["id"] == t1)["estado"] == "hecha"


def test_estado_del_plan():
    assert SG.estado_plan(["pendiente", "pendiente"]) == "por_iniciar"
    assert SG.estado_plan(["hecha", "pendiente"]) == "en_ejecucion"
    assert SG.estado_plan(["hecha", "bloqueada"]) == "con_bloqueos"
    assert SG.estado_plan(["hecha", "hecha"]) == "terminado"


def test_campo_registra_la_visita_y_la_alcaldia_la_ve(cliente):
    c, M, HF, HC = cliente
    i = c.get(f"/api/campo/planes/{ZONA}", headers=HC).json()["inmuebles"][0]["id"]
    d = c.get(f"/api/campo/inmuebles/{i}", headers=HC).json()
    assert "hogares" not in d and d["id"] == i
    r = c.post("/api/campo/visitas", headers=HC, json={"id_inmueble": i, "senales": ["humedad"]})
    assert r.status_code == 201 and r.json()["visita"]["por"] == "Ana Campo"
    assert any(v["id_inmueble"] == i and v["por"] == "Ana Campo"
               for v in c.get("/api/funcionario/visitas", headers=HF).json())


def test_la_bitacora_dice_quien_de_campo(cliente):
    c, _, HF, HC = cliente
    c.get(f"/api/campo/planes/{ZONA}", headers=HC)
    b = c.get("/api/funcionario/bitacora", headers=HF).json()
    assert any(x["accion"] == "ver_plan_campo" and x["persona"] == "Ana Campo" for x in b)
    assert any(x["accion"] == "ingreso" and x["rol"] == "funcionario" and x["persona"] == "Alcaldía" for x in b)
