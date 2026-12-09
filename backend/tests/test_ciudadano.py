"""Pruebas de la vista ciudadana: privacidad, preguntas, reportes y respaldo sin QVAC."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import ciudadano as C  # noqa: E402
from app import narrador as N  # noqa: E402

CLAVES_HOGAR = {"hogares", "personas", "menores_5", "mayores_65", "personas_discapacidad", "pobreza"}


def _claves(obj) -> set[str]:
    if isinstance(obj, dict):
        return set(obj) | set().union(*(_claves(v) for v in obj.values()))
    if isinstance(obj, list):
        return set().union(*(_claves(v) for v in obj)) if obj else set()
    return set()


# --- Funciones puras -----------------------------------------------------------------------------------------

def test_retira_datos_personales():
    texto = "Llamar a doña Ana al 300 123 4567 o al 6053456789, correo ana.p@correo.co, CC 1.234.567.890."
    limpio, n = C.retirar_datos_personales(texto)
    assert n == 4
    for dato in ("300 123 4567", "6053456789", "ana.p@correo.co", "1.234.567.890"):
        assert dato not in limpio
    assert "[dato personal retirado]" in limpio


def test_no_borra_direcciones_ni_cifras_cortas():
    texto = "En la Calle 45 # 23-10 hay una grieta de 2 metros desde 2024."
    assert C.retirar_datos_personales(texto) == (texto, 0)


@pytest.mark.parametrize("texto,urgente", [
    ("Hay una persona atrapada por el derrumbe", True),
    ("Se está inundando la casa AHORA MISMO", True),
    ("El caño lleva meses con basura", False),
])
def test_urgencia_determinista(texto, urgente):
    assert C.es_urgente(texto) is urgente


@pytest.mark.parametrize("texto,clave", [
    ("se me agrietó la pared del cuarto", "grietas"),
    ("¿me van a desalojar?", "sacar"),
    ("qué echo en la maleta de emergencia", "kit"),
    ("hola", None),
])
def test_pregunta_por_palabras(texto, clave):
    p = C.pregunta_por_palabras(texto)
    assert (p.clave if p else None) == clave


@pytest.mark.parametrize("texto,n,esperado", [("3", 5, 3), ("La opción 2.", 5, 2), ("0", 5, 0), ("9", 5, None),
                                              ("ninguna", 5, None), ("", 5, None)])
def test_interpretar_opcion(texto, n, esperado):
    assert C.interpretar_opcion(texto, n) == esperado


@pytest.mark.parametrize("texto,tipo", [
    ("el caño está tapado de basura", "canal"),
    ("cuando llueve el arroyo se mete a las casas", "encharcamiento"),
    ("están quemando maleza en el lote", "humo"),
    ("el vecino pone música alta", "otro"),
])
def test_tipo_por_palabras(texto, tipo):
    assert C.tipo_por_palabras(texto) == tipo


def test_ejemplo_ciudadano_pasa_el_validador():
    t = N.TAREAS["ciudadano"]
    assert N.validar(t.ejemplo_salida, t.ejemplo_entrada, t, ["alta", "62", "alto", "mitig", "propuesta"]) is None


def test_reportes_en_memoria():
    r = C.Reportes(":memory:")
    a = r.crear(lat=10.95, lon=-74.8, tipo="canal", tipo_elegido_por="persona", urgente=False,
                descripcion="caño tapado", datos_retirados=0, sector=None, amenazas=["inundacion:alta"])
    assert a["codigo"].startswith("R-") and len(a["codigo"]) == 8
    assert a["estado"] == "recibido" and a["amenazas"] == ["inundacion:alta"]
    assert r.obtener(a["codigo"].lower())["codigo"] == a["codigo"]
    assert r.cambiar_estado(a["codigo"], "atendido")["estado"] == "atendido"
    with pytest.raises(ValueError):
        r.cambiar_estado(a["codigo"], "borrado")
    assert r.cambiar_estado("R-NOEXIS", "atendido") is None


# --- API (sin cargar QVAC) -----------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def cliente():
    from fastapi.testclient import TestClient

    import app.main as M

    mp = pytest.MonkeyPatch()
    mp.setenv("PREVIENE_REPORTES", ":memory:")
    mp.delenv("PREVIENE_CLAVE_ALCALDIA", raising=False)
    M.estado.cache_clear()
    M.reportes.cache_clear()
    M._consulta.cache_clear()
    yield TestClient(M.app), M
    M.reportes.cache_clear()
    mp.undo()


def _inmueble_critico(M):
    s = M.estado()
    return next(i for i in s.datos.inmuebles if s.antes[i.id].nivel == "critico")


def test_consulta_en_inmueble_sin_datos_de_hogar(cliente):
    c, M = cliente
    i = _inmueble_critico(M)
    r = c.get("/api/ciudadano/consulta", params={"lat": i.lat, "lon": i.lon})
    assert r.status_code == 200
    d = r.json()
    assert d["inmueble"]["nivel"] == "critico" and d["inmueble"]["distancia_m"] == 0
    assert d["amenazas"] and d["sector"]["nombre"] == i.zona
    assert "no una decisión" in d["sector"]["aviso"]
    assert not (_claves(d) & CLAVES_HOGAR)
    assert all(f["nombre"] for f in d["inmueble"]["factores_construccion"])
    assert d["consejos"] and d["consejos_generales"]


def test_consulta_fuera_de_barranquilla(cliente):
    c, _ = cliente
    assert c.get("/api/ciudadano/consulta", params={"lat": 4.6, "lon": -74.08}).status_code == 422


def test_consulta_lejos_de_amenazas(cliente):
    c, _ = cliente
    d = c.get("/api/ciudadano/consulta", params={"lat": 11.10, "lon": -74.72}).json()
    assert d["amenazas"] == [] and d["inmueble"] is None and d["sector"] is None
    assert d["consejos"] == [] and d["consejos_generales"]


def test_explicar_sin_qvac_usa_base_sin_hogares(cliente):
    c, M = cliente
    i = _inmueble_critico(M)
    d = c.get("/api/ciudadano/explicar", params={"lat": i.lat, "lon": i.lon}).json()
    assert d["generado_por"] == "determinista" and d["texto"] == d["base"]
    texto = d["texto"].lower()
    assert not any(p in texto for p in ("pobreza", "discapacidad", "personas", "menores", "mayores de"))
    assert "propuesta" in d["texto"]


def test_sectores(cliente):
    c, M = cliente
    sectores = c.get("/api/ciudadano/sectores").json()
    assert {s["nombre"] for s in sectores} == {z.zona for z in M.estado().zonas}


def test_preguntar_sin_qvac(cliente):
    c, _ = cliente
    d = c.post("/api/ciudadano/preguntar", json={"texto": "¿Qué hago si hay un arroyo y estoy atrapado?"}).json()
    assert d["elegida_por"] == "palabras_clave" and d["clave"] == "arroyo"
    assert d["urgente"] and "123" in d["aviso_urgente"]
    assert len(c.get("/api/ciudadano/preguntas").json()) == len(C.PREGUNTAS)


def test_flujo_de_reporte(cliente):
    c, M = cliente
    i = _inmueble_critico(M)
    r = c.post("/api/reportes", json={"lat": i.lat, "lon": i.lon,
                                      "descripcion": "El caño está tapado de basura, llamen al 3001234567"})
    assert r.status_code == 201
    nuevo = r.json()
    assert nuevo["tipo"] == "canal" and nuevo["tipo_elegido_por"] == "palabras_clave"
    assert nuevo["datos_retirados"] == 1 and nuevo["aviso_urgente"] is None
    assert nuevo["sector"] == i.zona

    publico = c.get(f"/api/reportes/{nuevo['codigo']}").json()
    assert "lat" not in publico and "descripcion" not in publico and publico["estado"] == "recibido"

    bandeja = c.get("/api/alcaldia/reportes").json()
    guardado = next(x for x in bandeja["reportes"] if x["codigo"] == nuevo["codigo"])
    assert "3001234567" not in guardado["descripcion"]
    assert bandeja["por_sector"][i.zona] >= 1

    assert c.patch(f"/api/alcaldia/reportes/{nuevo['codigo']}", json={"estado": "en_revision"}).json()[
        "estado"] == "en_revision"
    assert c.patch(f"/api/alcaldia/reportes/{nuevo['codigo']}", json={"estado": "x"}).status_code == 422
    assert c.get("/api/reportes/R-NOEXIS").status_code == 404


def test_reporte_urgente_y_validaciones(cliente):
    c, _ = cliente
    d = c.post("/api/reportes", json={"lat": 10.95, "lon": -74.8, "tipo": "tierra",
                                      "descripcion": "Se derrumbó el muro y hay alguien atrapado"}).json()
    assert d["tipo_elegido_por"] == "persona" and "123" in d["aviso_urgente"]
    assert c.post("/api/reportes", json={"lat": 10.95, "lon": -74.8, "tipo": "ovni",
                                         "descripcion": "algo raro"}).status_code == 422
    assert c.post("/api/reportes", json={"lat": 4.6, "lon": -74.08,
                                         "descripcion": "caño tapado"}).status_code == 422


def test_bandeja_con_clave(cliente, monkeypatch):
    c, _ = cliente
    monkeypatch.setenv("PREVIENE_CLAVE_ALCALDIA", "secreta-de-prueba")
    assert c.get("/api/alcaldia/reportes").status_code == 401
    assert c.get("/api/alcaldia/reportes", headers={"X-Clave": "secreta-de-prueba"}).status_code == 200
