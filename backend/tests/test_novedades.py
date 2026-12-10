"""Preguntas al plan, voz y notificaciones push."""
from __future__ import annotations

import asyncio
import json
import sys
from datetime import datetime
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import avisos as AV  # noqa: E402
from app import consultas as Q  # noqa: E402
from app import push as PU  # noqa: E402

FUNC = "previene-demo-2026"


@pytest.fixture(scope="module")
def cliente(tmp_path_factory):
    from fastapi.testclient import TestClient

    import app.main as M

    mp = pytest.MonkeyPatch()
    mp.setenv("PREVIENE_REPORTES", ":memory:")
    mp.setenv("PREVIENE_OPERACION", ":memory:")
    mp.setenv("PREVIENE_PUSH", str(tmp_path_factory.mktemp("push")))
    mp.delenv("PREVIENE_CLAVE_FUNCIONARIO", raising=False)
    for f in (M.reportes, M.operacion, M.servicio_push):
        f.cache_clear()
    M.recalcular()
    c = TestClient(M.app)
    tf = c.post("/api/sesion", json={"clave": FUNC}).json()["token"]
    yield c, M, {"Authorization": f"Bearer {tf}"}
    for f in (M.reportes, M.operacion, M.servicio_push):
        f.cache_clear()
    M.ESCENARIO["clave"] = None
    M.recalcular()
    mp.undo()


def _punto(c) -> dict:
    s = c.get("/api/ciudadano/sectores").json()[0]
    return {"lat": s["lat"], "lon": s["lon"], "origen_usuario_lat": s["lat"], "origen_usuario_lng": s["lon"]}


# --- Preguntar al plan ----------------------------------------------------------------------------------------

class MotorFalso:
    def __init__(self, respuesta):
        self.respuesta = respuesta

    async def completar(self, mensajes, predict, timeout_s=None):
        return self.respuesta, None if self.respuesta else "QVAC no está listo", 0.3


def _plan_y_datos(M):
    s = M.estado()
    return s.plan, s.datos


def test_qvac_traduce_y_los_datos_responden(cliente):
    _, M, _ = cliente
    plan, d = _plan_y_datos(M)
    consulta = ('{"filtros": [{"campo": "tipo", "op": "=", "valor": "deslizamiento"}], '
                '"orden": {"campo": "costo_millones", "desc": false}, "limite": 2}')
    r = asyncio.run(Q.preguntar(MotorFalso(consulta), "Las 2 de ladera más baratas", plan, d))
    assert r["interpretada_por"] == "qvac" and len(r["filas"]) == 2
    tabla = [f for f in Q.tabla(plan, d) if f["tipo"] == "deslizamiento"]
    assert [f["zona"] for f in r["filas"]] == [f["zona"] for f in sorted(tabla, key=lambda f: f["costo_millones"])[:2]]
    assert "deslizamiento" in r["entendido"]


def test_consulta_invalida_usa_palabras_clave(cliente):
    _, M, _ = cliente
    plan, d = _plan_y_datos(M)
    malo = '{"filtros": [{"campo": "telefono", "op": "=", "valor": "x"}], "orden": null, "limite": null}'
    r = asyncio.run(Q.preguntar(MotorFalso(malo), "zonas de inundación con más niños en riesgo crítico", plan, d))
    assert r["interpretada_por"] == "palabras_clave" and "no válida" in r["motivo"]
    assert all(f["menores_5_criticos"] > 0 for f in r["filas"])
    assert r["consulta"]["orden"]["campo"] == "menores_5_criticos"
    assert Q.validar({"filtros": [{"campo": "costo_millones", "op": "<", "valor": "abc"}]}) is None
    assert Q.validar({"filtros": [{"campo": "tipo", "op": ">", "valor": "inundacion"}]}) is None


def test_endpoint_preguntar_plan(cliente):
    c, _, hf = cliente
    assert c.post("/api/funcionario/plan/preguntar", json={"texto": "zonas baratas"}).status_code == 401
    r = c.post("/api/funcionario/plan/preguntar", headers=hf, json={"texto": "Las 3 zonas más caras"}).json()
    assert len(r["filas"]) == 3 and r["respuesta"].startswith("3 zonas")


# --- Voz ----------------------------------------------------------------------------------------------------

def test_transcribir_sin_modelo_pide_escribir(cliente):
    c, _, _ = cliente
    r = c.post("/api/reportes/transcribir", json={"audio_b64": "A" * 200})
    assert r.status_code == 503 and "a mano" in r.json()["detail"]


# --- Push ---------------------------------------------------------------------------------------------------

def _sub(n: int = 1) -> dict:
    return {"endpoint": f"https://push.ejemplo.invalid/s/{n:04d}-abcdefghijkl",
            "keys": {"p256dh": "B" * 87, "auth": "a" * 22}}


def test_suscripcion_guarda_solo_celdas(cliente):
    c, M, _ = cliente
    p = _punto(c)
    r = c.post("/api/push/suscripcion", json={"suscripcion": _sub(1), "lugares": [{"nombre": "Casa de mi mamá", **p}]})
    assert r.status_code == 201 and r.json()["celdas"] >= 1
    sus = M.servicio_push().suscripciones
    if sus.conexion is not None:  # PostgreSQL: todo lo guardado en la tabla, como texto
        crudo = repr([tuple(f) for f in sus.conexion.execute("SELECT * FROM suscripciones").fetchall()]).encode()
    else:
        crudo = Path(sus.ruta).read_bytes()
    assert b"Casa" not in crudo and str(p["lat"]).encode() not in crudo
    guardada = M.servicio_push().suscripciones.obtener(_sub(1)["endpoint"])
    assert AV.celda(p["lat"], p["lon"]) in guardada["celdas"]
    assert c.post("/api/push/suscripcion", json={"suscripcion": {**_sub(2), "endpoint": "http://x.invalid/abcdefghijklmnop"},
                                                 "lugares": [{"nombre": "x", **p}]}).status_code == 422


def test_push_avisa_con_lluvia_fuerte_una_vez_y_borra_vencidas(cliente):
    c, M, _ = cliente
    sp = M.servicio_push()
    enviados: list[tuple[str, dict]] = []

    def enviar(sub, datos, clave, contacto):
        if sub["endpoint"].endswith("vencida"):
            class R:
                status_code = 410
            e = Exception("Gone")
            e.response = R()
            raise e
        enviados.append((sub["endpoint"], json.loads(datos)))

    sp.enviar = enviar
    p = _punto(c)
    c.post("/api/push/suscripcion", json={"suscripcion": _sub(3), "lugares": [{"nombre": "a", **p}]})
    c.post("/api/push/suscripcion", json={"suscripcion": {**_sub(4), "endpoint": _sub(4)["endpoint"] + "vencida"},
                                          "lugares": [{"nombre": "b", **p}]})
    ahora = datetime.now(AV.ZONA)

    async def series(esc):
        async def f(celdas):
            return AV.series_de_escenario(esc, celdas, [], ahora) if esc else {x: None for x in celdas}
        return f

    seco = asyncio.run(sp.revisar(asyncio.run(series(None)), None, ahora))
    assert seco["enviadas"] == 0 and not enviados

    esc = AV.ESCENARIOS["lluvia_sobre_umbral"]
    r = asyncio.run(sp.revisar(asyncio.run(series(esc)), esc, ahora))
    assert r["enviadas"] >= 1 and r["vencidas"] == 1
    assert all(d == {"tipo": "revisar_lugares", "motivo": "lluvia_fuerte", "simulacion": True} for _, d in enviados)
    assert sp.suscripciones.obtener(_sub(4)["endpoint"] + "vencida") is None
    n = len(enviados)
    asyncio.run(sp.revisar(asyncio.run(series(esc)), esc, ahora))
    assert len(enviados) == n  # mismo episodio: no se repite

    moderada = AV.ESCENARIOS["lluvia_moderada"]
    assert PU.lluvia_que_puede_dar_naranja(AV.series_de_escenario(moderada, [(1.0, 1.0)], [], ahora), [(1.0, 1.0)],
                                           ahora) is None

    assert c.request("DELETE", "/api/push/suscripcion", json={"endpoint": _sub(3)["endpoint"]}).json()["borrada"]


# --- Voz: texto coherente sin inventar y categoría solo de la lista -------------------------------------------

from app import ciudadano as C  # noqa: E402
from app import voz as VZ  # noqa: E402


class MotorRespuestas:
    """Responde en orden: primero la mejora del texto, después la elección de categoría."""

    def __init__(self, *respuestas):
        self.respuestas = list(respuestas)

    async def completar(self, mensajes, predict, timeout_s=None):
        r = self.respuestas.pop(0) if self.respuestas else None
        return r, None if r else "QVAC no está listo", 0.2


DICTADO = "eh pues el caño de la diecisiete este está lleno de bacera lleno de bacera y cuando llueve se rebosa"


def test_limpieza_por_reglas():
    t = VZ.limpiar_basico(DICTADO)
    assert t.startswith("El caño") and t.endswith(".") and "pues" not in t and t.count("lleno de bacera") == 1


def test_mejora_de_qvac_fiel_se_acepta():
    bueno = "El caño de la diecisiete está lleno de basura y, cuando llueve, se rebosa."
    r = asyncio.run(VZ.procesar(MotorRespuestas(bueno), DICTADO))
    assert r["mejorado_por"] == "qvac" and r["texto"] == bueno and r["texto_dictado"]
    assert r["tipo"] == "canal" and r["nombre_tipo"] == C.TIPOS_REPORTE["canal"]


@pytest.mark.parametrize("inventado", [
    "El caño de la diecisiete está lleno de basura, se rebosa y hay un niño atrapado.",   # hecho nuevo
    "El caño de la calle 17 está lleno de basura y se rebosa desde hace 3 días.",          # cifras nuevas
    "El caño está lleno de basura; la alcaldía lo arreglará de inmediato.",                # promesa
])
def test_mejora_que_inventa_se_rechaza(inventado):
    r = asyncio.run(VZ.procesar(MotorRespuestas(inventado), DICTADO))
    assert r["mejorado_por"] == "reglas" and "rechazado" in r["motivo_mejora"]
    assert r["texto"] == VZ.limpiar_basico(C.retirar_datos_personales(DICTADO)[0])


def test_categoria_solo_de_la_lista_o_otro():
    # Sin palabras clave y QVAC responde un número fuera de la lista: queda «otro», nunca una categoría nueva.
    r = asyncio.run(VZ.procesar(MotorRespuestas(None, "9"), "el vecino pone la música muy duro toda la noche"))
    assert r["tipo"] == "otro" and r["nombre_tipo"] == C.TIPOS_REPORTE["otro"]
    r = asyncio.run(VZ.procesar(MotorRespuestas(None, "Categoría nueva: ruido"), "hay mucho ruido en la cuadra"))
    assert r["tipo"] == "otro"
    for texto in ("se cayó un árbol sobre el cable", "hay humo en el lote", "la loma se está derrumbando"):
        assert asyncio.run(VZ.procesar(MotorRespuestas(), texto))["tipo"] in C.TIPOS_REPORTE


def test_endpoint_transcribir_devuelve_categoria_valida(cliente, monkeypatch):
    c, M, _ = cliente

    async def transcribir(audio_b64, prompt=None, timeout_s=90):
        assert prompt == VZ.PROMPT_WHISPER  # Whisper recibe el vocabulario de reportes como contexto
        return "eh mi número es 3001234567 y en la esquina hay algo raro", None, 0.3

    monkeypatch.setattr(M.MOTOR, "transcribir", transcribir)
    r = c.post("/api/reportes/transcribir", json={"audio_b64": "A" * 200}).json()
    assert r["tipo"] == "otro" and r["nombre_tipo"] == C.TIPOS_REPORTE["otro"]
    assert "3001234567" not in r["texto"] + r["texto_dictado"] and r["datos_retirados"] == 1
    # Al enviar sin tipo (categoría puesta por la voz), el servidor vuelve a clasificar con la misma lista.
    rep = c.post("/api/reportes", json={**_punto(c), "tipo": None, "descripcion": r["texto"]}).json()
    assert rep["tipo"] == "otro"
    assert c.post("/api/reportes", json={**_punto(c), "tipo": "ruido", "descripcion": r["texto"]}).status_code == 422


def test_la_lluvia_sola_no_decide_la_categoria():
    r = asyncio.run(VZ.procesar(MotorRespuestas(), "la pared de mi casa se está rajando desde la lluvia del lunes"))
    assert r["tipo"] == "grieta"


def test_categoria_de_qvac_sin_respaldo_en_el_texto_queda_otro():
    # Dictado que salió mal: QVAC elige «quema» al azar, pero nada en el texto lo respalda.
    sin_sentido = "Opera con la cabrera setentidora trabena se está llena en la agonía."
    r = asyncio.run(VZ.procesar(MotorRespuestas(None, "6"), sin_sentido))
    assert r["tipo"] == "otro" and r["entendido"]
    # Con respaldo («pared», «partió») la elección de QVAC se acepta.
    r = asyncio.run(VZ.procesar(MotorRespuestas(None, "1"), "la pared de la cocina se partió"))
    assert r["tipo"] == "grieta" and r["tipo_elegido_por"] == "qvac"


@pytest.mark.parametrize("inventado", ["Subtítulos realizados por la comunidad de Amara.org", VZ.PROMPT_WHISPER])
def test_frases_que_whisper_inventa_no_se_reportan(inventado):
    r = asyncio.run(VZ.procesar(MotorRespuestas("Texto que no debe usarse."), inventado))
    assert r["texto"] == "" and r["entendido"] is False and r["tipo"] == "otro"


def test_quema_conjugada_es_humo_aunque_mencione_basura():
    assert C.tipo_por_palabras("el vecino quemó basura y todo se llenó de humo") == "humo"


@pytest.mark.parametrize("dictado,esperado", [
    ("el arroyo de la caye 72 se desbordó", "el arroyo de la calle 72 se desbordó"),
    ("en la cabrera 38 hay un caño tapado", "en la carrera 38 hay un caño tapado"),
    ("hay una grieta en una casa de via paraiso", "hay una grieta en una casa de Villa Paraíso"),
])
def test_lugares_mal_transcritos_se_corrigen_con_los_datos(dictado, esperado):
    texto, cambios = VZ.corregir_lugares(dictado)
    assert texto == esperado and cambios


@pytest.mark.parametrize("frase", ["mi hermana vive en la cabrera de arriba", "en centro hay un caño tapado",
                                   "el hospitales cerca de la carrera 38"])
def test_frases_comunes_no_se_tocan(frase):
    assert VZ.corregir_lugares(frase) == (frase, [])
