"""Pruebas de carga, riesgo explicable, plan por zona y API."""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import datos as D  # noqa: E402
from app.datos import Hogar, Inmueble  # noqa: E402
from app.geo import contiene  # noqa: E402
from app.plan import MEDIDAS, evaluaciones_con_plan, planificar  # noqa: E402
from app.riesgo import Ajuste, evaluar, explicar, nivel  # noqa: E402


def inmueble(iid="I1", zona="Z", amenazas=None, material="precario", estado="malo", pisos=1, informal=True,
             hogares=None) -> Inmueble:
    return Inmueble(
        id=iid, lat=10.95, lon=-74.80, zona=zona, material=material, material_original=material or "",
        estado=estado, pisos=pisos, ocupacion_informal=informal, uso="residencial",
        amenazas=amenazas or {"deslizamiento": ("alta", "A1")},
        hogares=hogares if hogares is not None else [Hogar("H1", iid, 5, 2, 1, 1, True)],
    )


# --- geometría y normalización -------------------------------------------------------------------------------

def test_punto_en_poligono_con_hueco():
    cuadro = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
    hueco = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]
    g = {"type": "Polygon", "coordinates": [cuadro, hueco]}
    assert contiene(g, 2, 2)
    assert not contiene(g, 5, 5)
    assert not contiene(g, 11, 5)
    assert contiene({"type": "MultiPolygon", "coordinates": [[hueco]]}, 5, 5)


@pytest.mark.parametrize("texto,esperado", [
    ("Inundación por desbordamiento", "inundacion"), ("Remoción en masa", "deslizamiento"),
    ("Incendio forestal", "incendio"), ("sismo", None),
])
def test_tipo_amenaza(texto, esperado):
    assert D.tipo_amenaza(texto) == esperado


@pytest.mark.parametrize("texto,esperado", [("Alta", "alta"), ("MEDIO", "media"), ("1", "baja"), ("x", None)])
def test_nivel_amenaza(texto, esperado):
    assert D.nivel_amenaza(texto) == esperado


@pytest.mark.parametrize("texto,esperado", [
    ("Madera", "precario"), ("zinc y madera", "precario"), ("Bahareque", "bahareque"),
    ("Bloque", "mamposteria_simple"), ("Mampostería confinada", "mamposteria_confinada"), ("", None), ("?", None),
])
def test_material(texto, esperado):
    assert D.material(texto) == esperado


@pytest.mark.parametrize("texto,esperado", [("A3", True), ("B", True), ("C12", False), ("sí", True), ("no", False),
                                            ("", None)])
def test_pobreza_y_sisben(texto, esperado):
    assert D.pobreza(texto) == esperado


def test_alias_de_columnas():
    m = D.mapear_columnas(["Latitud", "Longitud", "Barrio", "Material Paredes", "Num_Pisos"], D.ALIAS_INMUEBLE)
    assert m == {"lat": "Latitud", "lon": "Longitud", "zona": "Barrio", "material": "Material Paredes",
                 "pisos": "Num_Pisos"}


def test_carga_con_alias_coordenadas_invertidas_y_sin_hogares(tmp_path: Path):
    zona = {"type": "Polygon", "coordinates": [[[-74.81, 10.94], [-74.79, 10.94], [-74.79, 10.96],
                                                [-74.81, 10.96], [-74.81, 10.94]]]}
    (tmp_path / "amenazas.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": zona, "properties": {"codigo": "X1", "fenomeno": "Inundación", "categoria": "Alta"}},
        {"type": "Feature", "geometry": zona, "properties": {"codigo": "X2", "fenomeno": "Sismo", "categoria": "Alta"}},
    ]}), encoding="utf-8")
    (tmp_path / "inmuebles.csv").write_text(
        "predio;latitud;longitud;material_paredes;pisos\n"
        "P1;10,95;-74,80;Madera;1\n"
        "P2;-74.80;10.95;Ladrillo;2\n"      # columnas invertidas
        "P3;11.50;-74.80;Ladrillo;2\n",      # fuera de la zona
        encoding="utf-8")
    d = D.cargar(tmp_path)
    assert [z.id for z in d.amenazas] == ["X1"]
    assert [i.id for i in d.inmuebles] == ["P1", "P2"]
    assert d.inmuebles[0].amenazas == {"inundacion": ("alta", "X1")}
    assert d.inmuebles[0].zona == "X1"  # sin columna de zona: se usa la zona de amenaza
    assert d.fuera_de_amenaza == 1 and not d.es_demo
    avisos = " ".join(d.avisos)
    assert "tipo de amenaza no reconocido" in avisos and "invertidas" in avisos and "hogares" in avisos


# --- riesgo explicable ---------------------------------------------------------------------------------------

def test_aportes_suman_el_puntaje():
    for inm in (inmueble(), inmueble(material=None, estado=None, hogares=[]),
                inmueble(amenazas={"inundacion": ("media", "A"), "incendio": ("alta", "B")})):
        ev = evaluar(inm)
        for r in ev.por_tipo:
            assert math.isclose(sum(f.aporte for f in r.factores), r.puntaje, abs_tol=1e-9)
        assert 0 <= ev.puntaje <= 100


def test_maximo_y_niveles():
    peor = inmueble(hogares=[Hogar("H", "I1", 8, 4, 4, 2, True)])
    assert evaluar(peor).puntaje == 100 and evaluar(peor).nivel == "critico"
    assert [nivel(x) for x in (0, 24.9, 25, 49.9, 50, 74.9, 75)] == \
        ["bajo", "bajo", "medio", "medio", "alto", "alto", "critico"]


def test_amenaza_baja_da_riesgo_menor():
    alta = evaluar(inmueble(amenazas={"deslizamiento": ("alta", "A")})).puntaje
    baja = evaluar(inmueble(amenazas={"deslizamiento": ("baja", "A")})).puntaje
    assert math.isclose(baja, round(alta * 0.3, 1), abs_tol=0.11)


def test_datos_faltantes_se_marcan_y_valen_medio():
    ev = evaluar(inmueble(material=None, estado=None, hogares=[]))
    faltantes = {f.clave for f in ev.por_tipo[0].factores if f.faltante}
    assert faltantes == {"material", "estado", "dependientes", "discapacidad", "pobreza", "personas"}
    assert all(f.puntaje == 0.5 for f in ev.por_tipo[0].factores if f.faltante)
    assert "Sin dato" in explicar(ev)


def test_varias_amenazas_manda_la_mayor():
    ev = evaluar(inmueble(amenazas={"inundacion": ("baja", "A"), "deslizamiento": ("alta", "B")}))
    assert ev.tipo_dominante == "deslizamiento" and len(ev.por_tipo) == 2
    assert ev.puntaje == round(ev.por_tipo[0].puntaje, 1) >= ev.por_tipo[1].puntaje


def test_ajustes_de_medidas():
    inm = inmueble()
    base = evaluar(inm).puntaje
    assert evaluar(inm, Ajuste(reubicado=True)).puntaje == 0
    assert evaluar(inm, Ajuste(factor_amenaza={"deslizamiento": 0.5})).puntaje == pytest.approx(base / 2, abs=0.1)
    assert evaluar(inm, Ajuste(factor_social=0.7)).puntaje < base
    assert evaluar(inm, Ajuste(factor_amenaza={"inundacion": 0.1})).puntaje == base  # otra amenaza: sin efecto


# --- plan por zona -------------------------------------------------------------------------------------------

def _plan(inms):
    antes = {i.id: evaluar(i) for i in inms}
    zonas = planificar(inms, antes)
    return antes, zonas


def test_ladera_critica_no_mitigable_se_reubica():
    inms = [inmueble(f"I{k}", "Ladera", hogares=[Hogar("H", f"I{k}", 8, 4, 4, 2, True)]) for k in range(3)]
    _, zonas = _plan(inms)
    assert zonas[0].medida == "reubicar" and zonas[0].elegida.reubicados == 3
    assert "no es mitigable" in zonas[0].por_que


def test_critico_mitigable_se_mitiga():
    # Inundación alta, crítico justo por encima de 75: con la obra (×0,6) baja a medio.
    inm = inmueble(amenazas={"inundacion": ("alta", "A")}, hogares=[Hogar("H", "I1", 5, 1, 0, 0, True)])
    antes, zonas = _plan([inm])
    assert antes["I1"].nivel == "critico"
    assert zonas[0].medida == "mitigar" and zonas[0].elegida.criticos_que_bajan == 1


def test_incendio_nunca_reubica():
    inm = inmueble(amenazas={"incendio": ("alta", "A")}, hogares=[Hogar("H", "I1", 8, 4, 4, 2, True)])
    _, zonas = _plan([inm])
    assert zonas[0].medida == "mitigar"
    assert not zonas[0].simulaciones["reubicar"].aplicable


def test_vigilar_y_comunicar():
    alto = inmueble("A1", "Media", amenazas={"inundacion": ("media", "A")})
    medio = inmueble("B1", "Baja", amenazas={"inundacion": ("baja", "A")}, material="mamposteria_confinada",
                     estado="bueno", pisos=3, informal=False)
    antes, zonas = _plan([alto, medio])
    assert antes["A1"].nivel == "alto"
    medidas = {z.zona: z.medida for z in zonas}
    assert medidas == {"Media": "vigilar", "Baja": "comunicar"}


def test_orden_por_criticos_y_el_plan_nunca_sube_el_riesgo():
    criticos = [inmueble(f"C{k}", "Primero") for k in range(3)]
    uno = [inmueble("U1", "Segundo")]
    antes, zonas = _plan(criticos + uno)
    assert [z.zona for z in zonas] == ["Primero", "Segundo"]
    despues = evaluaciones_con_plan(zonas)
    assert all(despues[i].puntaje <= antes[i].puntaje for i in antes)


def test_medidas_tienen_accion_para_cada_amenaza_aplicable():
    for clave, m in MEDIDAS.items():
        tipos = m.get("solo_tipos", D.TIPOS)
        assert all(t in m["acciones"] for t in tipos), clave


# --- API con los datos de demostración ----------------------------------------------------------------------

@pytest.fixture(scope="module")
def cliente():
    from fastapi.testclient import TestClient

    from app.main import app, estado
    estado.cache_clear()
    return TestClient(app)


def test_api_estado_marca_demo(cliente):
    e = cliente.get("/api/estado").json()
    assert e["es_demo"] is True and "SINTÉTICOS" in e["nota"]
    assert e["inmuebles"] > 0 and e["zonas_amenaza"] > 0


def test_api_plan_responde_las_dos_preguntas(cliente):
    p = cliente.get("/api/plan").json()
    r, zonas = p["resumen"], p["zonas"]
    # 1) qué zonas primero, con qué medida y por qué
    assert [z["orden"] for z in zonas] == list(range(1, len(zonas) + 1))
    assert all(z["medida"] in MEDIDAS and z["por_que"] and z["por_que_orden"] for z in zonas)
    # 2) cuántos críticos bajarían de nivel
    assert r["criticos_que_bajan"] == sum(z["criticos_que_bajan"] for z in zonas) == zonas[-1]["criticos_que_bajan_acumulado"]
    assert r["conteo_despues"]["critico"] == r["criticos_antes"] - r["criticos_que_bajan"]
    assert sum(r["conteo_antes"].values()) == sum(r["conteo_despues"].values()) == r["inmuebles"]


def test_api_inmueble_explica_antes_y_despues(cliente):
    lista = cliente.get("/api/inmuebles").json()
    critico = next(x for x in lista if x["n"] == "critico")
    d = cliente.get(f"/api/inmuebles/{critico['id']}").json()
    assert d["antes"]["nivel"] == "critico" and d["antes"]["explicacion"]
    assert d["despues"]["puntaje"] <= d["antes"]["puntaje"]
    factores = d["antes"]["por_tipo"][0]["factores"]
    assert sum(f["aporte"] for f in factores) == pytest.approx(d["antes"]["puntaje"], abs=0.1)
    assert cliente.get("/api/inmuebles/no-existe").status_code == 404


def test_api_amenazas_y_supuestos(cliente):
    g = cliente.get("/api/amenazas").json()
    assert g["type"] == "FeatureCollection" and all(f["properties"]["tipo"] in D.TIPOS for f in g["features"])
    s = cliente.get("/api/supuestos").json()
    assert s["umbrales"] == {"medio": 25, "alto": 50, "critico": 75} and set(s["medidas"]) == set(MEDIDAS)
