"""Pruebas del flujo del reto con los datos de muestra oficiales (sintéticos): limpieza, modelo, plan, lluvia,
roles y visitas de campo."""
from __future__ import annotations

import csv
import io
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import carga as K  # noqa: E402
from app import lluvia as L  # noqa: E402
from app import modelo as MO  # noqa: E402
from app import plan as P  # noqa: E402


@pytest.fixture(scope="module")
def datos():
    return K.cargar()


@pytest.fixture(scope="module")
def evaluado(datos):
    m = MO.Modelo(datos)
    antes = {i.id: m.evaluar(i) for i in datos.inmuebles}
    orden = MO.priorizar(antes)
    return m, antes, orden, P.planificar(datos, m, antes)


# --- Limpieza -----------------------------------------------------------------------------------------------

def test_limpieza_encuentra_los_errores_conocidos_del_sample(datos):
    c = {x.clave: x for x in datos.limpieza}
    assert datos.resumen_limpieza["filas_leidas"] == 915 and len(datos.inmuebles) == 910
    assert c["duplicados"].cantidad == 5
    assert c["coordenadas_invertidas"].cantidad == 3
    assert c["texto"].cantidad == 6 and any("LA ESPERANZA" in d for d in c["texto"].detalle)
    assert c["material_faltante"].cantidad == 15 and c["estado_faltante"].cantidad == 22
    assert c["construccion_nueva"].cantidad == 41
    assert c["evento_fecha_futura"].cantidad == 1
    assert c["telefono_sin_enmascarar"].cantidad == 0


def test_datos_limpios_quedan_consistentes(datos):
    assert len({i.id for i in datos.inmuebles}) == len(datos.inmuebles)
    assert all(K.en_caja(K.AREA_ESTUDIO, i.lon, i.lat) for i in datos.inmuebles)
    assert not any(i.barrio.isupper() for i in datos.inmuebles)
    # Los vacíos no se rellenan: quedan vacíos y marcados.
    vacios = [i for i in datos.inmuebles if i.material is None]
    assert len(vacios) == 15 and all("material_faltante" in i.marcas for i in vacios)
    assert all(h.telefono_enmascarado is None or "***" in h.telefono_enmascarado
               for i in datos.inmuebles for h in i.hogares)


def test_minimizacion_no_guarda_datos_del_jefe_de_hogar(datos):
    h = datos.inmuebles[0].hogares[0]
    assert not hasattr(h, "jefe_hogar_sexo") and not hasattr(h, "jefe_hogar_rango_edad")


# --- Modelo -------------------------------------------------------------------------------------------------

def test_aportes_suman_el_puntaje(evaluado):
    _, antes, _, _ = evaluado
    for e in antes.values():
        assert 0 <= e.puntaje <= 100
        assert abs(sum(f.aporte for f in e.factores) - e.puntaje) < 0.06
        assert e.nivel == MO.nivel(e.puntaje)


def test_faltante_usa_el_valor_declarado_y_se_marca(datos, evaluado):
    _, antes, _, _ = evaluado
    i = next(i for i in datos.inmuebles if i.estado_estructural is None)
    f = next(f for f in antes[i.id].factores if f.clave == "estado")
    assert f.faltante and f.puntaje == MO.SIN_DATO["estado"] and "Estado estructural" in antes[i.id].faltantes


def test_medidas_simuladas_bajan_lo_que_deben(datos, evaluado):
    m, antes, _, _ = evaluado
    i = next(i for i in datos.inmuebles if i.estado_estructural == "Malo" and i.num_personas)
    base = antes[i.id]
    obra = m.evaluar(i, MO.Ajuste(factor_amenaza=0.6))
    mejora = m.evaluar(i, MO.Ajuste(mejoramiento=True))
    reub = m.evaluar(i, MO.Ajuste(reubicado=True))
    assert obra.a < base.a and obra.vf == base.vf            # muro u obra: baja la amenaza
    assert mejora.vf < base.vf and mejora.a == base.a        # mejoramiento: baja la vulnerabilidad física
    assert reub.e == 0 and reub.puntaje == 0                 # reubicación: exposición 0


def test_priorizacion_ordenada_y_sin_huecos(evaluado):
    _, _, orden, _ = evaluado
    assert [e.posicion for e in orden] == list(range(1, len(orden) + 1))
    assert all(a.puntaje >= b.puntaje for a, b in zip(orden, orden[1:]))


def test_explicacion_cita_amenaza_exposicion_y_factores(datos, evaluado):
    _, _, orden, _ = evaluado
    e = orden[0]
    texto = MO.explicar(e, datos.por_id[e.id])
    assert "posición 1" in texto and "A = " in texto and "E = " in texto and "Lo que más suma" in texto


# --- Plan ---------------------------------------------------------------------------------------------------

def test_plan_por_zona(datos, evaluado):
    _, antes, _, plan = evaluado
    assert len(plan.zonas) == len(datos.zonas)
    assert sorted(z.orden for z in plan.zonas) == list(range(1, len(plan.zonas) + 1))
    for z in plan.zonas:
        assert z.medida in P.MEDIDAS and z.por_que and z.por_que_orden
        assert z.costo_cop >= 0
        hogares = sum(len(datos.por_id[k].hogares) for k in z.inmuebles)
        comunicar = next(c for c in z.componentes if c.medida == "comunicar")
        assert sum(len(datos.por_id[k].hogares) for k in comunicar.inmuebles) == hogares
    # El orden prioriza a la población vulnerable en riesgo crítico.
    llaves = [z.llave_orden for z in plan.zonas]
    assert llaves == sorted(llaves, reverse=True)


def test_meta_de_reduccion(datos, evaluado):
    _, antes, _, plan = evaluado
    m = P.meta(plan.antes, plan.despues, datos.por_id)
    assert 0 < m["criticos_que_bajan"] <= m["criticos_antes"]
    assert m["personas_que_salen_de_critico"] <= m["personas_en_criticos_antes"]
    assert m["riesgo_medio_despues"] < m["riesgo_medio_antes"]


def test_reubicar_solo_lo_no_mitigable(datos, evaluado):
    _, antes, _, plan = evaluado
    for z in plan.zonas:
        for k, e in z.despues.items():
            if e.reubicado:
                assert antes[k].nivel == "critico" and datos.por_id[k].nivel_amenaza == "alta"
                assert datos.por_id[k].tipo_amenaza in P.TIPOS_REUBICABLES


def test_comparacion_mitigar_vs_reubicar(evaluado):
    _, _, _, plan = evaluado
    z = next(z for z in plan.zonas if z.alternativas)
    claves = [a.clave for a in z.alternativas]
    assert claves == ["solo_mitigar", "reubicar_criticos", "propuesta"]
    assert all(a.costo_cop > 0 for a in z.alternativas)


# --- Lluvia -------------------------------------------------------------------------------------------------

def test_alerta_por_umbral_de_zona(datos):
    from datetime import datetime
    l = L.Lluvia(datos)
    zonas = {z["zona"]: z for z in l.estado_zonas(datetime(2026, 9, 16, 14))}
    assert zonas["ZI-01"]["estado"] == "alerta" and zonas["ZI-01"]["mm"] >= zonas["ZI-01"]["umbral_mm_h"]
    assert zonas["ZF-01"]["estado"] == "sin_umbral"
    v = l.validar()
    assert any(x["id_evento"] == "EVT-0052" and x["alerta_a_tiempo"] for x in v["detalle"])
    assert v["eventos_estacion_no_representa"] >= 1


def test_notificaciones_respetan_el_consentimiento(datos, evaluado):
    _, antes, _, _ = evaluado
    r = L.simular_notificaciones(datos, antes, "ZI-01", 38)
    aceptan = {h.id for i in datos.inmuebles if i.id_zona == "ZI-01" for h in i.hogares if h.acepta_notificaciones}
    no = {h.id for i in datos.inmuebles if i.id_zona == "ZI-01" for h in i.hogares if not h.acepta_notificaciones}
    enviados = {d["id_hogar"] for d in r["directos"]}
    assert enviados == aceptan and not (enviados & no)
    assert r["hogares_sin_consentimiento"] == len(no) and "SIMULACIÓN" in r["alerta_general"]["texto"]
    assert all(d["telefono"] is None or "***" in d["telefono"] for d in r["directos"])


# --- API: roles, privacidad y visitas -----------------------------------------------------------------------

@pytest.fixture(scope="module")
def cliente():
    from fastapi.testclient import TestClient

    import app.main as M
    mp = pytest.MonkeyPatch()
    mp.setenv("PREVIENE_OPERACION", ":memory:")
    mp.delenv("PREVIENE_CLAVE_FUNCIONARIO", raising=False)
    M.operacion.cache_clear()
    M.recalcular()
    c = TestClient(M.app)
    token = c.post("/api/sesion", json={"clave": "previene-demo-2026"}).json()["token"]
    yield c, M, {"Authorization": f"Bearer {token}"}
    M.operacion.cache_clear()
    M.recalcular()
    mp.undo()


@pytest.mark.parametrize("ruta", ["/api/funcionario/inmuebles", "/api/funcionario/inmuebles/INM-00001",
                                  "/api/funcionario/plan", "/api/funcionario/priorizacion.csv",
                                  "/api/funcionario/limpieza", "/api/funcionario/bitacora",
                                  "/api/funcionario/construcciones-nuevas", "/api/narrar/inmueble/INM-00001"])
def test_rutas_de_funcionario_exigen_sesion(cliente, ruta):
    c, _, _ = cliente
    assert c.get(ruta).status_code == 401
    assert c.get(ruta, headers={"Authorization": "Bearer inventado"}).status_code == 401


def test_clave_incorrecta(cliente):
    c, _, _ = cliente
    assert c.post("/api/sesion", json={"clave": "otra"}).status_code == 401


def test_vista_publica_sin_hogares_ni_inmuebles(cliente):
    c, _, _ = cliente
    texto = str(c.get("/api/publico/plan").json()) + str(c.get("/api/publico/barrios").json()) + \
        str(c.get("/api/publico/zonas").json()) + str(c.get("/api/publico/limpieza").json())
    assert "INM-" not in texto and "HOG-" not in texto and "***" not in texto
    for b in c.get("/api/publico/barrios").json():
        assert all(v is None or v == 0 or v >= 5 for v in b["conteo"].values())


def test_csv_de_resultados(cliente):
    c, _, H = cliente
    r = c.get("/api/funcionario/priorizacion.csv", headers=H)
    filas = list(csv.DictReader(io.StringIO(r.text)))
    assert list(filas[0])[:4] == ["id_inmueble", "puntaje", "nivel", "posicion"]
    assert len(filas) == 910 and filas[0]["posicion"] == "1"
    filtrado = list(csv.DictReader(io.StringIO(
        c.get("/api/funcionario/priorizacion.csv", params={"zona": "ZI-04", "tipo": "inundacion"}, headers=H).text)))
    assert filtrado and all(f["id_zona"] == "ZI-04" for f in filtrado)


def test_detalle_de_inmueble_minimizado_y_en_bitacora(cliente):
    c, _, H = cliente
    i = c.get("/api/funcionario/inmuebles", headers=H).json()[0]["id"]
    d = c.get(f"/api/funcionario/inmuebles/{i}", headers=H).json()
    for h in d["hogares"]:
        assert set(h) == {"id", "num_personas", "menores_5", "adultos_mayores", "personas_discapacidad",
                          "grupo_sisben", "tenencia", "canal", "telefono", "acepta_notificaciones"}
    assert any(b["accion"] == "ver_inmueble" and b["recurso"] == i
               for b in c.get("/api/funcionario/bitacora", headers=H).json())


def test_visita_de_campo_actualiza_el_riesgo(cliente):
    c, M, HF = cliente
    # La visita la registra el equipo de campo, no la alcaldía.
    assert c.post("/api/campo/visitas", headers=HF, json={"id_inmueble": "INM-00001"}).status_code == 401
    tc = c.post("/api/sesion", json={"clave": "campo-demo-2026", "nombre": "Equipo 1"}).json()["token"]
    H = {"Authorization": f"Bearer {tc}"}
    i = next(x for x in M.estado().datos.inmuebles if x.estado_estructural is None and x.num_personas)
    r = c.post("/api/campo/visitas", headers=H, json={
        "id_inmueble": i.id, "estado_estructural": "Malo", "senales": ["grietas"],
        "notas": "La señora pidió que la llamen al 3001234567"})
    assert r.status_code == 201
    v = r.json()
    assert v["datos_retirados"] == 1 and "3001234567" not in v["visita"]["notas"]
    assert v["despues"]["puntaje"] > v["antes"]["puntaje"]  # de 0,5 (sin dato) a 1 (malo)
    assert v["visita"]["por"] == "Equipo 1"
    nuevo = M.estado().por_id[i.id]
    assert nuevo.estado_estructural == "Malo" and "estado_faltante" not in nuevo.marcas
    assert c.post("/api/campo/visitas", headers=H, json={"id_inmueble": "NO-EXISTE"}).status_code == 404
    assert c.post("/api/campo/visitas", headers=H,
                  json={"id_inmueble": i.id, "estado_estructural": "Pésimo"}).status_code == 422


def test_decidir_zona_con_qvac_exige_sesion(cliente):
    c, _, _ = cliente
    assert c.post("/api/funcionario/plan/zonas/ZI-01/decidir").status_code == 401
