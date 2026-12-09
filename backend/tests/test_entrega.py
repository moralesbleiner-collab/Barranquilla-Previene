"""La entrega del equipo de datos (data/entrega): carga de las entradas limpias y reproducción exacta del motor.

El modelo del backend (app/modelo.py) debe dar el mismo puntaje, nivel, posición y puntaje sin tope que
02_resultados_internos/resultados_riesgo.csv para los 910 inmuebles. Si el equipo de datos publica una entrega
nueva con otros parámetros, esta prueba avisa.
"""
from __future__ import annotations

import csv
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import carga as K  # noqa: E402
from app import modelo as MO  # noqa: E402

RESULTADOS = K.DIR_ENTREGA / "02_resultados_internos" / "resultados_riesgo.csv"


@pytest.fixture(scope="module")
def evaluado():
    d = K.cargar()
    m = MO.Modelo(d)
    ev = {i.id: m.evaluar(i) for i in d.inmuebles}
    MO.priorizar(ev)
    return d, m, ev


def _referencia() -> dict[str, dict[str, str]]:
    with RESULTADOS.open(encoding="utf-8-sig", newline="") as f:
        return {r["id_inmueble"]: r for r in csv.DictReader(f)}


def test_carga_las_entradas_limpias(evaluado):
    d, _, _ = evaluado
    assert Path(d.origen) == K.DIR_ENTREGA
    assert len(d.inmuebles) == 910 and sum(len(i.hogares) for i in d.inmuebles) == 1220
    assert len(d.eventos) == 139                      # EVT-0133 tiene fecha futura (D8)
    por_id = d.por_id
    assert por_id["INM-00844"].nivel_amenaza == "alta" and por_id["INM-00860"].nivel_amenaza == "baja"  # D10
    assert sum(i.adultos_mayores for i in d.inmuebles) == sum(h.adultos_mayores for i in d.inmuebles
                                                              for h in i.hogares)  # D11 aplicado en ambos
    assert all(i.capas and i.dist_salud_m is not None and i.dist_via_salida_m is not None for i in d.inmuebles)
    assert {i.confianza_nivel for i in d.inmuebles} <= {"alta", "media", "baja"}


def test_reproduce_resultados_riesgo_de_la_entrega(evaluado):
    _, _, ev = evaluado
    ref = _referencia()
    assert set(ref) == set(ev)
    for k, e in ev.items():
        r = ref[k]
        assert e.puntaje == pytest.approx(float(r["puntaje"]), abs=1e-6), k
        assert e.nivel == r["nivel"].replace("í", "i"), k
        assert e.posicion == int(r["posicion"]), k
        assert e.sin_tope == pytest.approx(float(r["puntaje_sin_tope"]), abs=0.051), k
        assert e.e == pytest.approx(float(r["exposicion"]), abs=5.01e-4), k
        assert e.vs == pytest.approx(float(r["vuln_social"]), abs=5.01e-4), k
        if not e.secundaria_dominante:  # la entrega guarda la A de la amenaza propia
            assert e.a == pytest.approx(float(r["amenaza"]), abs=5.01e-4), k


def test_niveles_de_la_entrega(evaluado):
    _, _, ev = evaluado
    conteo = {n: sum(1 for e in ev.values() if e.nivel == n) for n in MO.NIVELES}
    assert conteo == {"critico": 72, "alto": 181, "medio": 388, "bajo": 269}
    assert sum(e.secundaria_dominante for e in ev.values()) == 8


def test_inmuebles_se_dibujan_en_su_direccion(evaluado):
    d, _, _ = evaluado
    assert all(i.lat_direccion is not None and i.ubicacion_direccion for i in d.inmuebles)
    assert all(K.en_caja(K.AREA_ESTUDIO, i.lon_mapa, i.lat_mapa) for i in d.inmuebles)
    # La dirección es direccion_aprox de inmuebles_limpio.csv; direccion_original queda de referencia.
    con_cruce = [i for i in d.inmuebles if i.ubicacion_direccion == "cruce"]
    assert len(con_cruce) > 500 and all(i.direccion_aprox.startswith("Calle ") for i in con_cruce)
    i = d.por_id["INM-00786"]
    assert i.direccion_aprox == "Calle 102 # 7" and i.direccion_original == "Calle 84 # 55-61"
    sin = d.por_id["INM-00473"]        # «Sin nomenclatura cercana (lat, lon)»: el punto es esa coordenada
    assert sin.direccion_aprox.startswith("Sin nomenclatura") and sin.ubicacion_direccion == "coordenada_del_texto"
    assert (sin.lat_mapa, sin.lon_mapa) == pytest.approx((sin.lat, sin.lon), abs=1e-5)


def test_datos_crudos_siguen_cargando_con_la_limpieza_propia():
    d = K.cargar(K.DIR_CRUDOS)
    assert len(d.inmuebles) == 910
    m = MO.Modelo(d)
    ev = {i.id: m.evaluar(i) for i in d.inmuebles}
    assert all(0 <= e.puntaje <= 100 for e in ev.values())
