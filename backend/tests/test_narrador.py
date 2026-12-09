"""Pruebas del narrador QVAC sin cargar el modelo: validación, asistente de columnas y respaldo determinista."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import narrador as N  # noqa: E402

BASE = "[Entidad]: Sector Norte tiene amenaza alta de inundación. Si llueve fuerte ve a [punto de encuentro]. 32 de 40."
ZONA = N.alternativas_nombre("Sector Norte")


@pytest.mark.parametrize("texto,motivo", [
    ("[Entidad]: en Sector Norte hay amenaza alta de inundación; ve a [punto de encuentro]. 32 de 40.", None),
    ("[Entidad]: en Sector Norte hay amenaza alta; ve a [punto de encuentro]. 33 de 40.", "número"),
    ("[Entidad]: en Sector Norte hay amenaza alta de inundación. 32 de 40.", "se perdió el marcador"),
    ("[Entidad]: Sector Norte, ve a [punto de encuentro] o llama a [policía]. 32 de 40.", "marcador inventado"),
    ("[Entidad]: Sector Norte queda sin riesgo; ve a [punto de encuentro]. 32 de 40.", "no permitido"),
    ("[Entidad]: Sector Norte estará seguro; ve a [punto de encuentro]. 32 de 40.", "exageración"),
    ("[Entidad]: hay amenaza alta; ve a [punto de encuentro]. 32 de 40.", "falta"),
    ("", "vacío"),
])
def test_validar(texto, motivo):
    r = N.validar(texto, BASE, N.TAREAS["voz"], [ZONA])
    assert (r is None) if motivo is None else (motivo in r)


def test_sms_no_pasa_de_160():
    largo = "[Entidad]: Sector Norte " + "x" * 150 + " [punto de encuentro]"
    assert "largo" in N.validar(largo, BASE, N.TAREAS["sms"], [ZONA])


def test_numeros_con_coma_o_punto_son_el_mismo():
    assert N.validar("Sector Norte baja de 61,2 a 35.4.", "Sector Norte: de 61.2 a 35,4.", N.TAREAS["zona"], [ZONA]) is None


def test_alternativas_de_nombre():
    alt = N.alternativas_nombre("Zona demo 01 · Ladera suroccidente A")
    assert alt == ("Zona demo 01 · Ladera suroccidente A", "Zona demo 01", "Ladera suroccidente A")
    assert N.validar("En Ladera suroccidente A hay 3.", "Zona demo 01 · Ladera suroccidente A: 3.",
                     N.TAREAS["zona"], [alt]) is None


def test_palabra_vigilada_permitida_si_viene_en_la_base():
    base = "Se recomienda reasentar en vivienda segura a 3 hogares."
    assert N.validar("Se propone reasentar a 3 hogares en vivienda segura.", base, N.TAREAS["zona"], []) is None


def test_lineas_plan_y_mensajes_usan_solo_datos():
    crit = {"menores_5": 4, "adultos_mayores": 2, "personas_discapacidad": 1}
    plan = {"resumen": {"inmuebles": 10, "zonas": 2, "costo_cop": 1_500_000_000, "costo_anual_cop": 250_000_000,
                        "meta": {"criticos_antes": 3, "personas_en_criticos_antes": 9, "criticos_que_bajan": 3},
                        "indicadores": {"antes": {"critico": crit}}},
            "zonas": [{"id": "ZI-01", "medida": "mitigar", "medida_nombre": "Mitigar",
                       "por_que_orden": "7 personas vulnerables en 3 inmuebles críticos."},
                      {"id": "ZD-02", "medida": "comunicar", "medida_nombre": "Comunicar a las familias",
                       "por_que_orden": "No tiene inmuebles críticos."}]}
    texto = " ".join(N.lineas_plan(plan))
    assert N.numeros(texto) <= {"10", "2", "3", "9", "4", "1", "7", "5", "1.5", "250", "01", "02"}
    assert "ZI-01" in texto and "mitigar" in texto
    z = {"id": "ZD-01", "tipo": "deslizamiento", "medida": "vigilar"}
    assert "[Entidad]" in N.texto_sms(z, "alta") and "[punto de encuentro]" in N.texto_voz(z, "alta")


# --- API sin QVAC: siempre responde con el texto determinista ------------------------------------------------

@pytest.fixture(scope="module")
def cliente():
    from fastapi.testclient import TestClient

    import app.main as M
    M.recalcular()
    c = TestClient(M.app)  # sin «with»: no se carga el modelo
    token = c.post("/api/sesion", json={"clave": "previene-demo-2026"}).json()["token"]
    c.headers["Authorization"] = f"Bearer {token}"
    return c


def test_narrar_sin_qvac_devuelve_base(cliente):
    p = cliente.get("/api/narrar/plan").json()
    assert p["generado_por"] == "determinista" and p["texto"] == p["base"] and "QVAC" in p["motivo"]
    zona = cliente.get("/api/funcionario/plan").json()["zonas"][0]["id"]
    z = cliente.get("/api/narrar/zona", params={"nombre": zona}).json()
    assert z["texto"].startswith(zona)
    m = cliente.get("/api/narrar/mensajes", params={"zona": zona}).json()
    assert "[Entidad]" in m["sms"]["texto"] and m["sms"]["caracteres"] == len(m["sms"]["texto"])
    assert cliente.get("/api/narrar/zona", params={"nombre": "no existe"}).status_code == 404
    i = cliente.get("/api/funcionario/inmuebles").json()[0]["id"]
    t = cliente.get(f"/api/narrar/inmueble/{i}").json()["texto"]
    assert t.startswith("Tu vivienda") and "sisb" not in t.lower()
    assert cliente.get("/api/qvac").json()["estado"] in ("sin_iniciar", "deshabilitado")
