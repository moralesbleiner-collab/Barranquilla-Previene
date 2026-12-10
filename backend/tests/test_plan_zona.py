"""Pantalla «Plan por zona»: lo que el servidor le da a la alcaldía para decidir, sin abrirlo al público.

- `campo.al_dia` dice si campo tiene lo que se enviaría hoy (si no, hay una propuesta nueva sin enviar).
- `comunicacion` cuenta los hogares que autorizaron mensajes directos; coincide con la simulación, que filtra en el
  servidor por acepta_notificaciones.
- El orden se explica con «condiciones de vulnerabilidad» (el conteo suma condiciones: una persona puede contar dos veces).
"""
from __future__ import annotations

import copy
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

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
    tc = c.post("/api/sesion", json={"clave": "campo-demo-2026", "nombre": "Prueba"}).json()["token"]
    yield c, M, {"Authorization": f"Bearer {tf}"}, {"Authorization": f"Bearer {tc}"}
    M.operacion.cache_clear()
    M.recalcular()
    mp.undo()


def _zona(c, HF, zona=ZONA) -> dict:
    return next(z for z in c.get("/api/funcionario/plan", headers=HF).json()["zonas"] if z["id"] == zona)


def test_comunicacion_cuenta_solo_hogares_que_autorizaron_y_coincide_con_la_simulacion(cliente):
    c, M, HF, _ = cliente
    for z in c.get("/api/funcionario/plan", headers=HF).json()["zonas"]:
        com = z["comunicacion"]
        assert com["hogares"] == z["hogares"]
        assert 0 <= com["autorizan"] <= com["hogares"]
        assert sum(com["por_canal"].values()) == com["autorizan"]
        s = M.estado()
        sim = M.simular_notificaciones(s.datos, s.antes, z["id"], None)  # simulación directa: no deja registro
        assert len(sim["directos"]) == com["autorizan"]
        assert sim["hogares_sin_consentimiento"] == com["hogares"] - com["autorizan"]


def test_al_dia_compara_lo_enviado_con_la_propuesta_actual(cliente):
    c, M, HF, HC = cliente
    assert _zona(c, HF)["campo"] is None  # sin enviar: no hay «al día»
    c.post(f"/api/funcionario/plan/zonas/{ZONA}/enviar-campo", headers=HF).raise_for_status()
    z = _zona(c, HF)
    assert z["campo"]["al_dia"] is True and z["campo"]["version"] == 1
    assert z["campo"]["nombre_opcion"]

    # Cambia la propuesta (como si QVAC redactara otra): campo sigue con la versión 1 y deja de estar al día.
    pz = next(x for x in M.estado().plan.zonas if x.zona.id == ZONA)
    previo = pz.plan_detallado
    nuevo = copy.deepcopy(previo or M.PL.plan_plantilla(pz))
    seccion = next(s for s in nuevo["secciones"] if s["titulo"] in M.SG.SECCIONES_CAMPO)
    seccion["puntos"] = [*seccion["puntos"], {"texto": "Tarea nueva de prueba", "de": "plantilla"}]
    pz.plan_detallado = nuevo
    try:
        tarea = c.get(f"/api/campo/planes/{ZONA}", headers=HC).json()["tareas"][0]
        c.patch(f"/api/campo/tareas/{tarea['id']}", headers=HC, json={"estado": "en_curso"}).raise_for_status()
        z = _zona(c, HF)
        assert z["campo"]["al_dia"] is False and z["campo"]["version"] == 1
        assert z["campo"]["conteo"]["en_curso"] == 1  # el avance registrado se ve sin tocar la versión
        # Al actualizar explícitamente vuelve a estar al día y la tarea con el mismo texto conserva su estado.
        c.post(f"/api/funcionario/plan/zonas/{ZONA}/enviar-campo", headers=HF).raise_for_status()
        z = _zona(c, HF)
        assert z["campo"]["al_dia"] is True and z["campo"]["version"] == 2
        assert z["campo"]["conteo"]["en_curso"] == 1
    finally:
        pz.plan_detallado = previo


def test_el_publico_no_recibe_campo_ni_hogares(cliente):
    c, _, HF, HC = cliente
    pub = c.get("/api/publico/plan").json()
    texto = json.dumps(pub, ensure_ascii=False)
    for clave in ('"campo"', '"comunicacion"', '"plan_detallado"', '"opciones"', '"ids"', "telefono", "acepta_notificaciones"):
        assert clave not in texto, clave
    assert c.get("/api/funcionario/plan").status_code == 401
    assert c.get("/api/funcionario/plan", headers=HC).status_code == 401
    assert c.get("/api/funcionario/plan.csv").status_code == 401
    assert c.post("/api/funcionario/notificaciones", json={"zona": ZONA}).status_code == 401


def test_el_orden_habla_de_condiciones_no_de_personas_vulnerables(cliente):
    c, M, HF, _ = cliente
    zonas = c.get("/api/funcionario/plan", headers=HF).json()["zonas"]
    con_criticos = [z for z in zonas if (z["conteo_antes"]["critico"] or 0) > 0]
    assert con_criticos
    for z in con_criticos:
        assert "condicion" in z["por_que_orden"] and "personas vulnerables" not in z["por_que_orden"]
    # El conteo suma condiciones: puede superar a las personas en críticos (una persona con dos condiciones cuenta dos).
    s = M.estado()
    for pz in s.plan.zonas:
        crit = [k for k, e in pz.antes.items() if e.nivel == "critico"]
        assert pz.llave_orden[0] == sum(s.por_id[k].menores_5 + s.por_id[k].adultos_mayores
                                        + s.por_id[k].personas_discapacidad for k in crit)


def test_la_alerta_simulada_de_incendio_no_habla_de_lluvia(cliente):
    _, M, _, _ = cliente
    s = M.estado()
    fuego = next(z for z in s.datos.zonas.values() if z.tipo == "incendio_forestal")
    sim = M.simular_notificaciones(s.datos, s.antes, fuego.id, None)
    assert "incendio" in sim["alerta_general"]["texto"] and "lluvia" not in sim["alerta_general"]["texto"].lower()
    assert all("Lluvia" not in d["mensaje"] for d in sim["directos"])
    agua = next(z for z in s.datos.zonas.values() if z.tipo == "inundacion")
    assert "lluvia" in M.simular_notificaciones(s.datos, s.antes, agua.id, 40)["alerta_general"]["texto"]


def test_revisar_senala_unidades_cruzadas_sin_tocar_el_texto():
    from app import integridad as IG

    z = {"inmuebles": 95, "hogares": 131, "personas": 497, "vulnerables_en_criticos": 43,
         "componentes": [{"accion": "Plan familiar de emergencia", "inmuebles": 92, "hogares": 131, "personas": 497},
                         {"accion": "Visita técnica y control urbano", "inmuebles": 26, "hogares": 32, "personas": 128}],
         "meta": {"criticos_antes": 12, "personas_en_criticos_antes": 114}, "comunicacion": {"hogares": 131, "autorizan": 106}}
    h = IG.hechos_zona(z)
    texto = "Visitar los 26 inmuebles y activar el plan familiar para los 92 hogares; avisar a los 106 hogares."
    r = IG.revisar(texto, h)
    assert [x["cita"] for x in r] == ["92 hogares"]
    assert "92 son inmuebles" in r[0]["nota"] and "131 hogares" in r[0]["nota"] and "Plan familiar" in r[0]["nota"]
    r = IG.revisar("Sacar de riesgo crítico a 114 personas (43 vulnerables).", h)
    assert [x["cita"] for x in r] == ["43 vulnerables"] and "condiciones de vulnerabilidad" in r[0]["nota"]
    assert IG.revisar("Llegar a 131 hogares en 95 inmuebles con 497 personas.", h) == []
    assert IG.revisar("Revisar 7 viviendas nuevas.", h) == []  # cifra sin dato: no se puede verificar, no se marca
    plan = {"secciones": [{"titulo": "X", "puntos": [{"texto": texto}]}]}
    IG.anotar_plan(plan, h)
    assert plan["secciones"][0]["puntos"][0]["texto"] == texto and plan["secciones"][0]["puntos"][0]["revisar"]


def test_plan_y_campo_marcan_cifras_sin_cambiar_lo_enviado(cliente):
    c, M, HF, HC = cliente
    zonas = c.get("/api/funcionario/plan", headers=HF).json()["zonas"]
    marcados = [(z["id"], x) for z in zonas for s in z["plan_detallado"]["secciones"] for x in s["puntos"] if x.get("revisar")]
    for _, x in marcados:
        assert all(r["cita"] in x["texto"] for r in x["revisar"])
    # El plan en memoria (lo que se envía a campo) no lleva las marcas.
    assert not any(x.get("revisar") for z in M.estado().plan.zonas
                   for s in (M._plan_para_campo(z)["secciones"]) for x in s["puntos"])
    z = next(z for z in zonas if z["campo"] is None)
    assert c.post(f"/api/funcionario/plan/zonas/{z['id']}/enviar-campo", headers=HF).status_code == 200
    p = c.get(f"/api/funcionario/campo/{z['id']}", headers=HF).json()
    propuestas = {x["texto"]: x.get("revisar") for s in z["plan_detallado"]["secciones"] for x in s["puntos"]}
    for t in p["tareas"]:
        assert t.get("revisar") == propuestas.get(t["texto"])
    # Público: sin plan detallado ni marcas.
    pub = c.get("/api/publico/plan")
    assert pub.status_code == 200 and '"revisar"' not in pub.text
    assert marcados, "con las decisiones de QVAC del equipo, ZI-01 tiene cifras por revisar"


def test_la_alcaldia_elige_una_opcion_admisible_y_puede_volver_a_la_recomendada(cliente):
    """Solo se elige lo que cumple las reglas; la elección sobrevive a recargar el plan y volver la deshace.
    No escribe en la caché real: el guardado se anula y la caché se restaura al final."""
    c, M, HF, _ = cliente
    mp = pytest.MonkeyPatch()
    mp.setattr(M.CREADOR, "_guardar", lambda: None)
    cache = copy.deepcopy(M.CREADOR._cache)
    try:
        zonas = c.get("/api/funcionario/plan", headers=HF).json()["zonas"]
        z = next((z for z in zonas if sum(not o["descartada_por"] for o in z["opciones"]) >= 2), None)
        if z is None:
            pytest.skip("ninguna zona tiene dos opciones admisibles con estos datos")
        ruta = f"/api/funcionario/plan/zonas/{z['id']}/elegir"
        rec = next(o for o in z["opciones"] if o["elegida"])
        otra = next(o for o in z["opciones"] if not o["descartada_por"] and not o["elegida"])
        desc = next((o for o in z["opciones"] if o["descartada_por"]), None)

        assert c.post(ruta, json={"codigo": otra["codigo"]}).status_code in (401, 403)
        assert c.post(ruta, json={"codigo": "no_existe"}, headers=HF).status_code == 404
        if desc:
            r = c.post(ruta, json={"codigo": desc["codigo"]}, headers=HF)
            assert r.status_code == 409 and "reglas de seguridad" in r.json()["detail"]

        r = c.post(ruta, json={"codigo": otra["codigo"]}, headers=HF)
        assert r.status_code == 200
        z2 = next(x for x in r.json()["zonas"] if x["id"] == z["id"])
        assert z2["decision"]["por"] == "alcaldia"
        assert next(o for o in z2["opciones"] if o["elegida"])["codigo"] == otra["codigo"]
        assert z2["decision"]["recomendada"]["codigo"] == rec["codigo"]
        assert z2["decision"]["recomendada"]["por"] == z["decision"]["por"]
        assert z2["costo_cop"] == otra["costo_cop"]

        M.recalcular()  # misma caché, mismos datos: la elección sigue
        assert _zona(c, HF, z["id"])["decision"]["por"] == "alcaldia"

        z4 = next(x for x in c.post(ruta, json={"codigo": rec["codigo"]}, headers=HF).json()["zonas"] if x["id"] == z["id"])
        assert z4["decision"]["por"] == z["decision"]["por"] and z4["decision"]["recomendada"] is None
        assert next(o for o in z4["opciones"] if o["elegida"])["codigo"] == rec["codigo"]
    finally:
        M.CREADOR._cache.clear()
        M.CREADOR._cache.update(cache)
        mp.undo()
        M.recalcular()
