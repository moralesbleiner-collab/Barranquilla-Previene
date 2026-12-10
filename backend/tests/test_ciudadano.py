"""Pruebas de la vista ciudadana: privacidad, preguntas, reportes y respaldo sin QVAC."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import ciudadano as C  # noqa: E402
from app import narrador as N  # noqa: E402

CLAVES_HOGAR = {"hogares", "menores_5", "adultos_mayores", "personas_discapacidad", "grupo_sisben", "tenencia",
                "telefono", "canal", "acepta_notificaciones", "puntaje", "posicion"}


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
    assert a["zona_vinculada"] is None
    assert r.vincular_zona(a["codigo"], "ZI-01")["zona_vinculada"] == "ZI-01"
    assert r.vincular_zona(a["codigo"], None)["zona_vinculada"] is None
    assert r.vincular_zona("R-NOEXIS", "ZI-01") is None


def test_reportes_migra_archivo_antiguo(tmp_path):
    import sqlite3
    ruta = tmp_path / "viejo.sqlite"
    con = sqlite3.connect(ruta)
    con.execute("CREATE TABLE reportes (codigo TEXT PRIMARY KEY, creado_en TEXT NOT NULL, actualizado_en TEXT NOT NULL,"
                " lat REAL NOT NULL, lon REAL NOT NULL, tipo TEXT NOT NULL, tipo_elegido_por TEXT NOT NULL,"
                " urgente INTEGER NOT NULL, descripcion TEXT NOT NULL, datos_retirados INTEGER NOT NULL,"
                " sector TEXT, amenazas TEXT NOT NULL, estado TEXT NOT NULL)")
    con.execute("INSERT INTO reportes VALUES ('R-VIEJO1','t','t',10.95,-74.8,'canal','persona',0,'caño',0,NULL,'',"
                "'recibido')")
    con.commit()
    con.close()
    r = C.Reportes(ruta)
    assert r.obtener("R-VIEJO1")["zona_vinculada"] is None
    nuevo = r.crear(lat=10.95, lon=-74.8, tipo="humo", tipo_elegido_por="persona", urgente=False,
                    descripcion="quema en lote", datos_retirados=0, sector=None, amenazas=[])
    assert r.vincular_zona(nuevo["codigo"], "ZI-02")["zona_vinculada"] == "ZI-02"
    r.cerrar()


# --- API (sin cargar QVAC) -----------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def cliente():
    from fastapi.testclient import TestClient

    import app.main as M

    mp = pytest.MonkeyPatch()
    mp.setenv("PREVIENE_REPORTES", ":memory:")
    mp.setenv("PREVIENE_OPERACION", ":memory:")
    mp.delenv("PREVIENE_CLAVE_FUNCIONARIO", raising=False)
    M.reportes.cache_clear()
    M.operacion.cache_clear()
    M.recalcular()
    c = TestClient(M.app)
    token = c.post("/api/sesion", json={"clave": "previene-demo-2026"}).json()["token"]
    yield c, M, {"Authorization": f"Bearer {token}"}
    M.reportes.cache_clear()
    M.operacion.cache_clear()
    mp.undo()


def _inmueble_critico(M):
    s = M.estado()
    return next(i for i in s.datos.inmuebles if s.antes[i.id].nivel == "critico")


def test_consulta_publica_solo_agregados(cliente):
    c, M, _ = cliente
    i = _inmueble_critico(M)
    r = c.get("/api/ciudadano/consulta", params={"lat": i.lat, "lon": i.lon})
    assert r.status_code == 200
    d = r.json()
    assert "inmueble" not in d  # nunca el puntaje de una casa
    assert d["amenazas"] and d["sector"]["id"] == i.id_zona
    assert d["barrio"]["barrio"] and d["sector"]["inmuebles"] >= 5
    assert "no una decisión" in d["sector"]["aviso"]
    assert not (_claves(d) & CLAVES_HOGAR)
    # Conteos de 1 a 4 suprimidos.
    for conteo in (d["sector"]["conteo"], d["barrio"]["conteo"]):
        assert all(v is None or v == 0 or v >= 5 for v in conteo.values())
    assert d["consejos"] and d["consejos_generales"]


def test_consulta_fuera_de_barranquilla(cliente):
    c, _, _ = cliente
    assert c.get("/api/ciudadano/consulta", params={"lat": 4.6, "lon": -74.08}).status_code == 422


def test_consulta_lejos_de_amenazas(cliente):
    c, _, _ = cliente
    d = c.get("/api/ciudadano/consulta", params={"lat": 11.10, "lon": -74.72}).json()
    assert d["amenazas"] == [] and d["sector"] is None and d["barrio"] is None
    assert d["consejos"] == [] and d["consejos_generales"]


def test_explicar_sin_qvac_usa_base_sin_hogares(cliente):
    c, M, _ = cliente
    i = _inmueble_critico(M)
    d = c.get("/api/ciudadano/explicar", params={"lat": i.lat, "lon": i.lon}).json()
    assert d["generado_por"] == "determinista" and d["texto"] == d["base"]
    texto = d["texto"].lower()
    assert not any(p in texto for p in ("pobreza", "sisb", "discapacidad", "personas", "menores", "mayores de"))
    assert "propuesta" in d["texto"]


def test_sectores(cliente):
    c, M, _ = cliente
    sectores = c.get("/api/ciudadano/sectores").json()
    assert {s["id"] for s in sectores} == set(M.estado().datos.zonas)


def test_preguntar_sin_qvac(cliente):
    c, _, _ = cliente
    d = c.post("/api/ciudadano/preguntar", json={"texto": "¿Qué hago si hay un arroyo y estoy atrapado?"}).json()
    assert d["elegida_por"] == "palabras_clave" and d["clave"] == "arroyo"
    assert d["urgente"] and "123" in d["aviso_urgente"]
    assert len(c.get("/api/ciudadano/preguntas").json()) == len(C.PREGUNTAS)


def test_flujo_de_reporte(cliente):
    c, M, H = cliente
    i = _inmueble_critico(M)
    r = c.post("/api/reportes", json={"lat": i.lat, "lon": i.lon, "origen_usuario_lat": i.lat, "origen_usuario_lng": i.lon,
                                      "descripcion": "El caño está tapado de basura, llamen al 3001234567"})
    assert r.status_code == 201
    nuevo = r.json()
    assert nuevo["tipo"] == "canal" and nuevo["tipo_elegido_por"] == "palabras_clave"
    assert nuevo["datos_retirados"] == 1 and nuevo["aviso_urgente"] is None
    assert nuevo["sector"] == i.id_zona

    publico = c.get(f"/api/reportes/{nuevo['codigo']}").json()
    assert "lat" not in publico and "descripcion" not in publico and publico["estado"] == "recibido"

    assert c.get("/api/funcionario/reportes").status_code == 401  # la bandeja exige sesión
    bandeja = c.get("/api/funcionario/reportes", headers=H).json()
    guardado = next(x for x in bandeja["reportes"] if x["codigo"] == nuevo["codigo"])
    assert "3001234567" not in guardado["descripcion"]
    assert bandeja["por_sector"][i.id_zona] >= 1

    url = f"/api/funcionario/reportes/{nuevo['codigo']}"
    assert c.patch(url, json={"estado": "en_revision"}, headers=H).json()["estado"] == "en_revision"
    assert c.patch(url, json={"estado": "x"}, headers=H).status_code == 422
    assert "barrio" in guardado and {z["id"] for z in bandeja["zonas"]} == set(M.estado().datos.zonas)
    assert c.patch(f"{url}/zona", json={"zona": i.id_zona}).status_code == 401
    assert c.patch(f"{url}/zona", json={"zona": i.id_zona}, headers=H).json()["zona_vinculada"] == i.id_zona
    assert c.patch(f"{url}/zona", json={"zona": "ZZ-99"}, headers=H).status_code == 422
    assert c.patch("/api/funcionario/reportes/R-NOEXIS/zona", json={"zona": None}, headers=H).status_code == 404
    assert c.get("/api/reportes/R-NOEXIS").status_code == 404


def test_reporte_urgente_y_validaciones(cliente):
    c, _, _ = cliente
    d = c.post("/api/reportes", json={"lat": 10.95, "lon": -74.8, "origen_usuario_lat": 10.95, "origen_usuario_lng": -74.8, "tipo": "tierra",
                                      "descripcion": "Se derrumbó el muro y hay alguien atrapado"}).json()
    assert d["tipo_elegido_por"] == "persona" and "123" in d["aviso_urgente"]
    assert c.post("/api/reportes", json={"lat": 10.95, "lon": -74.8, "origen_usuario_lat": 10.95, "origen_usuario_lng": -74.8, "tipo": "ovni",
                                         "descripcion": "algo raro"}).status_code == 422
    assert c.post("/api/reportes", json={"lat": 4.6, "lon": -74.08, "origen_usuario_lat": 4.6, "origen_usuario_lng": -74.08,
                                         "descripcion": "caño tapado"}).status_code == 422


def test_reporte_solo_a_100_m_de_la_ubicacion_gps(cliente):
    c, M, H = cliente
    base = {"lat": 10.95, "lon": -74.8, "tipo": "arbol", "descripcion": "Árbol caído sobre la vía"}
    antes = len(c.get("/api/funcionario/reportes", headers=H).json()["reportes"])
    sin_gps = c.post("/api/reportes", json=base)
    assert sin_gps.status_code == 400 and "Activa tu ubicación GPS" in sin_gps.json()["detail"]
    # ~350 m al norte: un reporte remoto se rechaza y dice a qué distancia está.
    lejos = c.post("/api/reportes", json={**base, "origen_usuario_lat": 10.95315, "origen_usuario_lng": -74.8})
    assert lejos.status_code == 400 and "menos de 100 m" in lejos.json()["detail"] and "350 m" in lejos.json()["detail"]
    muy_lejos = c.post("/api/reportes", json={**base, "origen_usuario_lat": 10.99, "origen_usuario_lng": -74.8})
    assert muy_lejos.status_code == 400 and "4,4 km" in muy_lejos.json()["detail"]
    assert len(c.get("/api/funcionario/reportes", headers=H).json()["reportes"]) == antes  # nada se guardó
    # ~90 m: se acepta, y la ubicación del celular no queda en el reporte.
    cerca = c.post("/api/reportes", json={**base, "origen_usuario_lat": 10.95081, "origen_usuario_lng": -74.8})
    assert cerca.status_code == 201, cerca.text
    guardado = next(x for x in c.get("/api/funcionario/reportes", headers=H).json()["reportes"]
                    if x["codigo"] == cerca.json()["codigo"])
    assert "origen_usuario_lat" not in guardado and abs(guardado["lat"] - 10.95) < 1e-9
