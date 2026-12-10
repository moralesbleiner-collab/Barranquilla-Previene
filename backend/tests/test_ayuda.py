"""Pruebas de puntos de ayuda y ruta de evacuación a pie con datos sintéticos (no usan la descarga de OSM)."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import ayuda as A  # noqa: E402
from app import carga as K  # noqa: E402
from app.geo import caja  # noqa: E402
from app.rutas_ayuda import crear_router  # noqa: E402
from app.ruta_segura import MotorRutaSegura  # noqa: E402

# Calle 1 (lat 10.950) de -74.800 a -74.790, un nodo cada 0.001°; calle 2 (lat 10.952) igual. Se unen en los extremos.
# Un arroyo vertical en lon -74.7945 corta las dos calles; en la calle 2 ese tramo es un puente.
LONS = [round(-74.800 + 0.001 * k, 3) for k in range(11)]
ARROYO = [[-74.7945, 10.945], [-74.7945, 10.955]]
# Zona de inundación que cubre el oeste de la calle 1.
ZONA_INUNDACION = {"type": "Polygon", "coordinates": [[[-74.801, 10.949], [-74.796, 10.949], [-74.796, 10.951],
                                                        [-74.801, 10.951], [-74.801, 10.949]]]}


def _poligono(id_zona: str, tipo: str, geometria: dict, nivel: str = "alta") -> K.Poligono:
    return K.Poligono(id_zona, f"Zona {id_zona}", tipo, nivel, geometria, caja(geometria))


def _punto(ident: str, categoria: str, lon: float, lat: float, posible: bool = False) -> dict:
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {"id": ident, "categoria": categoria, "rotulo": categoria, "nombre": f"Sitio {ident}",
                           "posible_albergue": posible}}


def _escribir(tmp_path: Path, monkeypatch, nodos: list, vias: list, puntos: list, arroyos: list) -> None:
    d = tmp_path / "ayuda"
    d.mkdir()
    (d / "puntos.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": puntos}), encoding="utf-8")
    (d / "calles.json").write_text(json.dumps({"clases": ["residential"], "nodos": nodos, "vias": vias}),
                                   encoding="utf-8")
    (d / "metadatos.json").write_text(json.dumps({"fecha_datos_osm": "2026-12-09T00:00:00Z"}), encoding="utf-8")
    ar = tmp_path / "arroyos"
    ar.mkdir()
    (ar / "arroyos.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": {"type": "LineString", "coordinates": c}, "properties": {}} for c in arroyos]}),
        encoding="utf-8")
    monkeypatch.setenv("PREVIENE_AYUDA", str(d))
    monkeypatch.setenv("PREVIENE_ARROYOS", str(ar))
    A.reiniciar()


@pytest.fixture(autouse=True)
def _limpiar():
    yield
    A.reiniciar()


@pytest.fixture
def barrio(tmp_path, monkeypatch):
    """Dos calles paralelas, un arroyo que las corta y un puente en la calle 2."""
    def armar(con_puente: bool = True):
        nodos = [[lo, 10.950] for lo in LONS] + [[lo, 10.952] for lo in LONS]
        calle1 = list(range(11))
        calle2_oeste, calle2_puente, calle2_este = list(range(11, 17)), [16, 17], list(range(17, 22))
        vias = [[0, 0, calle1], [0, 0, calle2_oeste], [0, 1 if con_puente else 0, calle2_puente], [0, 0, calle2_este],
                [0, 0, [0, 11]], [0, 0, [10, 21]]]
        puntos = [_punto("refugio-este", "refugio", -74.790, 10.9501),
                  _punto("colegio-en-zona", "colegio", -74.7990, 10.9502, posible=True)]
        _escribir(tmp_path, monkeypatch, nodos, vias, puntos, [ARROYO])
        return [_poligono("ZI-T", "inundacion", ZONA_INUNDACION)]
    return armar


# --- Puntos seguros ------------------------------------------------------------------------------------------

def test_punto_dentro_de_la_zona_no_es_seguro_para_ese_tipo(barrio):
    pols = barrio()
    r = A.puntos_seguros_cerca(10.950, -74.799, "inundacion", n=3, poligonos=pols)
    assert r["disponible"] is True
    assert [p["id"] for p in r["puntos"]] == ["refugio-este"]
    assert r["puntos"][0]["distancia_m"] > 900
    assert "ODbL" in r["atribucion"] and "no un registro oficial" in r["aviso"]
    # Frente a otra amenaza, el colegio sí sirve (y se marca como posible albergue que confirma la alcaldía).
    r2 = A.puntos_seguros_cerca(10.950, -74.799, "deslizamiento", n=3, poligonos=pols)
    assert r2["puntos"][0]["id"] == "colegio-en-zona"
    assert r2["puntos"][0]["posible_albergue"] is True and "confirmar con la alcaldía" in r2["puntos"][0]["nota"]


def test_sin_archivos_responde_no_disponible(tmp_path, monkeypatch):
    monkeypatch.setenv("PREVIENE_AYUDA", str(tmp_path / "no-existe"))
    monkeypatch.setenv("PREVIENE_ARROYOS", str(tmp_path / "no-existe"))
    A.reiniciar()
    assert A.puntos_seguros_cerca(10.95, -74.80, "inundacion", poligonos=[])["disponible"] is False
    r = A.ruta(10.95, -74.80, "inundacion", None, poligonos=[])
    assert r["disponible"] is False and r["motivo"]
    datos = SimpleNamespace(poligonos=[], inmuebles=[], zonas={})
    assert A.resumen_por_zona(datos)["disponible"] is False


# --- Ruta ----------------------------------------------------------------------------------------------------

def test_ruta_no_cruza_el_arroyo_salvo_por_el_puente(barrio):
    pols = barrio(con_puente=True)
    assert A.ayuda().grafo.tramos_bloqueados == 1  # solo el cruce de la calle 1
    r = A.ruta(10.950, -74.799, "inundacion", "ZI-T", poligonos=pols)
    assert r["disponible"] is True
    assert r["destino"]["id"] == "refugio-este"
    coords = r["geometria"]["coordinates"]
    assert r["geometria"]["type"] == "LineString"
    # Cruza el arroyo por la calle 2 (la del puente).
    cruce = [(a, b) for a, b in zip(coords, coords[1:]) if min(a[0], b[0]) < -74.7945 < max(a[0], b[0])]
    assert cruce and all(a[1] == 10.952 and b[1] == 10.952 for a, b in cruce)
    assert r["longitud_m"] > 1300  # más largo que la línea recta (unos 1.000 m)
    assert r["minutos_a_pie"] == A.minutos(r["longitud_m"])
    assert "aproximación" in r["aviso"]


def test_ruta_al_destino_elegido_solo_entre_los_seguros(barrio):
    pols = barrio(con_puente=True)
    r = A.ruta(10.950, -74.799, "inundacion", "ZI-T", poligonos=pols, destino="refugio-este")
    assert r["disponible"] is True and r["destino"]["id"] == "refugio-este"
    # Un punto dentro de la zona de amenaza (o que no existe) no se acepta como destino.
    for otro in ("colegio-en-zona", "no-existe"):
        r = A.ruta(10.950, -74.799, "inundacion", "ZI-T", poligonos=pols, destino=otro)
        assert r["disponible"] is False and "geometria" not in r


def test_sin_puente_no_hay_ruta(barrio):
    pols = barrio(con_puente=False)
    r = A.ruta(10.950, -74.799, "inundacion", "ZI-T", poligonos=pols)
    assert r["disponible"] is False
    assert "arroyo" in r["motivo"]


def test_la_ruta_sale_pronto_de_la_zona(tmp_path, monkeypatch):
    # Calle recta de O a T que atraviesa la zona, y un desvío por fuera unos 440 m más largo.
    nodos = [[-74.800, 10.960], [-74.796, 10.960], [-74.792, 10.960], [-74.800, 10.962], [-74.792, 10.962]]
    vias = [[0, 0, [0, 1, 2]], [0, 0, [0, 3, 4, 2]]]
    _escribir(tmp_path, monkeypatch, nodos, vias, [_punto("t", "punto_encuentro", -74.792, 10.960)], [])
    zona = {"type": "Polygon", "coordinates": [[[-74.799, 10.9595], [-74.793, 10.9595], [-74.793, 10.9605],
                                                 [-74.799, 10.9605], [-74.799, 10.9595]]]}
    pols = [_poligono("ZI-R", "inundacion", zona)]
    directa = A.ruta(10.960, -74.800, "deslizamiento", None, poligonos=pols)  # sin zona de ese tipo: va recto
    assert directa["disponible"] and directa["metros_dentro_zona"] == 0
    assert all(c[1] == 10.960 for c in directa["geometria"]["coordinates"])
    rodeo = A.ruta(10.960, -74.800, "inundacion", "ZI-R", poligonos=pols)
    assert rodeo["disponible"] and rodeo["metros_dentro_zona"] == 0
    assert any(c[1] == 10.962 for c in rodeo["geometria"]["coordinates"])
    assert rodeo["longitud_m"] > directa["longitud_m"]


def test_punto_lejos_de_las_calles(barrio):
    pols = barrio()
    r = A.ruta(10.990, -74.700, "inundacion", None, poligonos=pols)
    assert r["disponible"] is False and "lejos" in r["motivo"]


# --- Resumen por zona y API ----------------------------------------------------------------------------------

def _datos(pols: list[K.Poligono]) -> SimpleNamespace:
    zona = K.Zona("ZI-T", "Zona de prueba", "inundacion", "", "", [], None, pols, None)
    lejos = {"type": "Polygon", "coordinates": [[[-74.700, 11.000], [-74.699, 11.000], [-74.699, 11.001],
                                                  [-74.700, 11.001], [-74.700, 11.000]]]}
    zona_lejana = K.Zona("ZD-L", "Ladera lejana", "deslizamiento", "", "", [], None,
                         [_poligono("ZD-L", "deslizamiento", lejos)], None)
    inm = [SimpleNamespace(id=f"INM-{k}", id_zona="ZI-T", lat=10.950, lon=-74.7995, num_personas=3,
                           tipo_amenaza="inundacion") for k in range(2)]
    inm += [SimpleNamespace(id=f"INM-L{k}", id_zona="ZD-L", lat=11.0005, lon=-74.6995, num_personas=4,
                            tipo_amenaza="deslizamiento") for k in range(6)]
    return SimpleNamespace(poligonos=pols + zona_lejana.poligonos, inmuebles=inm,
                           zonas={"ZI-T": zona, "ZD-L": zona_lejana})


def test_resumen_marca_zonas_sin_punto_cercano(barrio):
    datos = _datos(barrio())
    r = A.resumen_por_zona(datos)
    z = {x["id"]: x for x in r["zonas"]}
    assert z["ZI-T"]["sin_punto_cercano"] is False and z["ZI-T"]["puntos_a_1500m"] == 1
    assert z["ZI-T"]["puntos_cercanos"][0]["id"] == "refugio-este"
    assert z["ZD-L"]["sin_punto_cercano"] is True and z["ZD-L"]["hallazgo"]
    assert z["ZD-L"]["inmuebles_sin_punto_1500m"] == 6 and z["ZD-L"]["personas_sin_punto_1500m"] == 24


def _cliente(datos) -> TestClient:
    def solo_funcionario(authorization: str | None = Header(default=None)) -> str:
        if authorization != "Bearer clave":
            raise HTTPException(401, "Esta información requiere una sesión de funcionario.")
        return "funcionario"

    bitacora: list[tuple] = []
    app = FastAPI()
    sin_proveedor = SimpleNamespace(nombre="mapbox", disponible=lambda: False, rutas=lambda o, d, m: None)
    local = MotorRutaSegura(proveedor=sin_proveedor, arroyos_dados=([], []))  # las pruebas no llaman a Mapbox
    app.include_router(crear_router(solo_funcionario, lambda: datos, lambda *a: bitacora.append(a), motor=local))
    c = TestClient(app)
    c.bitacora = bitacora  # type: ignore[attr-defined]
    return c


def test_api_publica_sin_ids_y_con_supresion(barrio):
    c = _cliente(_datos(barrio()))
    r = c.get("/api/publico/ayuda/zonas").json()
    assert "INM-" not in json.dumps(r)
    z = {x["id"]: x for x in r["zonas"]}
    assert z["ZI-T"]["inmuebles_sin_punto_1500m"] in (0, None)  # 1 a 4 se suprimen
    assert z["ZD-L"]["inmuebles_sin_punto_1500m"] == 6
    cerca = c.get("/api/publico/ayuda/cerca", params={"lat": 10.950, "lon": -74.799, "tipo": "inundacion"}).json()
    assert cerca["puntos"][0]["id"] == "refugio-este"
    assert cerca["ruta"]["disponible"] is True and cerca["en_zona"]["id"] == "ZI-T"
    assert "INM-" not in json.dumps(cerca)
    # «¿A dónde ir?» usa la misma regla y las mismas distancias que la Ruta segura del mapa: los mismos puntos,
    # con la distancia caminada del motor y ordenados por ella.
    mapa = c.post("/api/publico/ruta-segura/lugares", json={"lat": 10.950, "lon": -74.799}).json()
    assert {p["id"] for p in cerca["puntos"]} == {p["id"] for p in mapa["puntos"]}
    assert all(p["fuera_de_zona"] and "ruta_m" in p and "ruta_min" in p for p in cerca["puntos"])
    assert [p["ruta_m"] for p in cerca["puntos"]] == sorted(p["ruta_m"] for p in cerca["puntos"])
    assert cerca["ruta"]["destino"]["id"] == cerca["puntos"][0]["id"]
    assert cerca["ruta"]["longitud_m"] == cerca["puntos"][0]["ruta_m"]
    assert c.get("/api/publico/ayuda/cerca", params={"lat": 4.6, "lon": -74.08, "tipo": "inundacion"}).status_code == 422
    assert c.get("/api/publico/ayuda/cerca", params={"lat": 10.95, "lon": -74.8, "tipo": "otro"}).status_code == 422


def test_api_funcionario_protegida_y_registrada(barrio):
    c = _cliente(_datos(barrio()))
    assert c.get("/api/funcionario/ayuda/inmuebles/INM-0").status_code == 401
    r = c.get("/api/funcionario/ayuda/inmuebles/INM-0", headers={"Authorization": "Bearer clave"})
    assert r.status_code == 200 and r.json()["ruta"]["disponible"] is True
    assert c.bitacora == [("funcionario", "ver_ruta_ayuda", "INM-0")]  # type: ignore[attr-defined]
    assert c.get("/api/funcionario/ayuda/inmuebles/NO", headers={"Authorization": "Bearer clave"}).status_code == 404
