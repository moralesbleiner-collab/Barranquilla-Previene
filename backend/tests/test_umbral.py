"""Umbral de lluvia propio de cada inmueble y riesgo en vivo."""
from __future__ import annotations

from datetime import datetime

import pytest

import app.modelo as M

from app import carga as K
from app import umbral as U
from app.modelo import Modelo


@pytest.fixture(scope="module")
def base():
    d = K.cargar(K.DIR_DATOS_DEFECTO)
    m = Modelo(d)
    evs = {i.id: m.evaluar(i) for i in d.inmuebles}
    return d, evs, U.umbrales(d, evs)


def test_el_umbral_de_zona_es_el_del_inmueble_tipico(base):
    d, evs, us = base
    for z in d.zonas.values():
        if z.umbral_lluvia_mm_h is None:
            continue
        xs = [us[i.id].umbral_mm_h for i in d.inmuebles if i.id_zona == z.id]
        promedio = sum(xs) / len(xs)
        assert abs(promedio - z.umbral_lluvia_mm_h) <= 0.02 * z.umbral_lluvia_mm_h  # se reparte, no se infla
        assert all(0.5 * z.umbral_lluvia_mm_h <= x <= 1.5 * z.umbral_lluvia_mm_h for x in xs)


def test_mas_susceptible_alerta_con_menos_lluvia(base):
    d, evs, us = base
    zona = [i for i in d.inmuebles if i.id_zona == "ZI-01"]
    fragil = max(zona, key=lambda i: us[i.id].susceptibilidad)
    firme = min(zona, key=lambda i: us[i.id].susceptibilidad)
    assert us[fragil.id].umbral_mm_h < us[firme.id].umbral_mm_h
    s = U.Senales(mm_h=us[fragil.id].umbral_mm_h)  # llueve justo el umbral de la casa frágil
    assert U.en_vivo(evs[fragil.id], us[fragil.id], s).estado == "alerta"
    assert U.en_vivo(evs[firme.id], us[firme.id], s).estado != "alerta"


def test_los_componentes_explican_el_umbral(base):
    d, evs, us = base
    u = us["INM-00291"]
    suma = sum(c["reduccion"] for c in u.componentes)
    assert u.umbral_mm_h == pytest.approx(u.umbral_zona_mm_h * (1 - suma), abs=0.06)
    assert {c["clave"] for c in u.componentes} == {"cercania", "vivienda", "eventos"}


def test_sin_lluvia_el_riesgo_en_vivo_es_el_de_siempre(base):
    d, evs, us = base
    for i in d.inmuebles[:50]:
        v = U.en_vivo(evs[i.id], us[i.id], U.Senales())
        assert v.puntaje_en_vivo == evs[i.id].puntaje and v.estado == "normal"


def test_la_lluvia_sube_el_riesgo_y_la_vivienda_pesa(base):
    d, evs, us = base
    # Un inmueble de la propia amenaza que hoy no está en el tope de 100.
    i = next(x for x in d.inmuebles if x.id in evs and not evs[x.id].secundaria_dominante
             and 20 < evs[x.id].puntaje < 60 and evs[x.id].e > 0)
    v = U.en_vivo(evs[i.id], us[i.id], U.Senales(mm_h=2 * us[i.id].umbral_mm_h))
    assert v.puntaje_en_vivo > v.puntaje and v.estado == "alerta"
    # Con la lluvia sobre el umbral, A llega a 1: mismo motor (escala de la entrega, tope 100).
    esperado = min(100.0, M.ESCALA * evs[i.id].e * (M.PESO_VF * evs[i.id].vf + M.PESO_VS * evs[i.id].vs))
    assert v.puntaje_en_vivo == pytest.approx(esperado, abs=0.1)


def test_ladera_usa_lluvia_acumulada_y_alerta_oficial(base):
    d, evs, us = base
    i = next(x for x in d.inmuebles if x.tipo_amenaza == "deslizamiento")
    u = us[i.id]
    assert u.umbral_acumulado_mm == pytest.approx(U.FACTOR_ACUMULADO * u.umbral_mm_h, abs=0.1)
    assert U.en_vivo(evs[i.id], u, U.Senales(mm_h=0, acumulado_72h=u.umbral_acumulado_mm)).estado == "alerta"
    assert U.en_vivo(evs[i.id], u, U.Senales(alerta_deslizamiento="alta")).estado == "alerta"
    assert U.en_vivo(evs[i.id], u, U.Senales(alerta_deslizamiento="moderada")).estado == "preaviso"


def test_fuego_cercano_en_zona_de_incendio(base):
    d, evs, us = base
    i = next(x for x in d.inmuebles if x.tipo_amenaza == "incendio_forestal")
    u = us[i.id]
    assert u.umbral_mm_h is None
    assert U.en_vivo(evs[i.id], u, U.Senales(fuego_m=800)).estado == "alerta"
    assert U.en_vivo(evs[i.id], u, U.Senales(fuego_m=9000)).estado == "normal"


def test_api_en_vivo_reproduce_el_16_de_septiembre():
    from fastapi.testclient import TestClient

    from app import main as M

    c = TestClient(M.app)
    tok = c.post("/api/sesion", json={"clave": "previene-demo-2026"}).json()["token"]
    h = {"Authorization": f"Bearer {tok}"}
    r = c.get("/api/funcionario/en-vivo", params={"hora": datetime(2026, 9, 16, 13).isoformat()}, headers=h).json()
    z = next(x for x in r["zonas"] if x["zona"] == "ZI-01")
    assert z["mm_h"] == 32.5 and z["en_alerta"] > 0
    assert r["modo"] == "repeticion" and r["inmuebles"]
    assert c.get("/api/funcionario/en-vivo").status_code in (401, 403)
    ficha = c.get("/api/funcionario/inmuebles/INM-00291", headers=h).json()
    assert ficha["umbral"]["umbral_mm_h"] < ficha["umbral"]["umbral_zona_mm_h"]
