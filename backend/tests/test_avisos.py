"""Pruebas del motor de avisos: reglas por colores, estado gris, privacidad del pronóstico y API (sin internet)."""
from __future__ import annotations

import asyncio
import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import avisos as AV  # noqa: E402
from app import narrador as N  # noqa: E402

AHORA = datetime(2026, 12, 9, 13, 20, tzinfo=AV.ZONA)

# Un arroyo de prueba que corre de oeste a este (el primer punto es la cabecera).
TRAMO = AV.Tramo("t1", "Arroyo Prueba", [[-74.84, 10.95], [-74.82, 10.95], [-74.80, 10.95]],
                 "canal_abierto", "desconocido", True)
ARROYOS = AV.Arroyos({"type": "FeatureCollection", "features": []}, {"fecha_datos_osm": "2026-12-09"}, [TRAMO])
CERCA = {"id": "a", "nombre": "Mi casa", "lat": 10.9510, "lon": -74.8000}       # ~110 m del cauce
LEJOS = {"id": "b", "nombre": "Mi trabajo", "lat": 10.9900, "lon": -74.8000}    # ~4,4 km


def ctx(nivel=None, area=True, tipo="inundacion", umbral=None) -> AV.Contexto:
    zona = {"id": "ZT-01", "nombre": "Zona de prueba", "tipo": tipo, "nivel": nivel, "umbral": umbral} if nivel else None
    return AV.Contexto(ARROYOS, lambda lat, lon: zona, True, lambda lat, lon: area)


def serie(valores, obtenido=AHORA) -> AV.Serie:
    base = AHORA.replace(minute=0)
    return AV.Serie([base + timedelta(hours=i) for i in range(len(valores))], list(valores),
                    [None] * len(valores), obtenido)


SECA = serie([0.0] * 24)
FUERTE_PRONTO = serie([0, 0, 4, 14, 18, 6] + [0.0] * 18)
MODERADA = serie([0, 0, 0, 3, 4, 2] + [0.0] * 18)


def series_para(lugar, local, arriba):
    s = {AV.celda(lugar["lat"], lugar["lon"]): local}
    for c in ARROYOS.cabeceras("Arroyo Prueba"):
        s.setdefault(c, arriba)
    return s


def test_geometria_y_celda():
    assert 100 < AV.distancia_a_linea(CERCA["lat"], CERCA["lon"], TRAMO.coords) < 120
    assert AV.celda(10.9513, -74.8007) == (10.96, -74.8)
    assert ARROYOS.cercano(LEJOS["lat"], LEJOS["lon"], 500) is None
    assert ARROYOS.cabeceras("Arroyo Prueba") == [AV.celda(10.95, -74.84)]


def test_lluvia_aguas_arriba_sin_lluvia_local_da_naranja():
    a = AV.evaluar_lugar(CERCA, ctx(), series_para(CERCA, SECA, FUERTE_PRONTO), None, AHORA)
    assert a["estado"] == "naranja" and "aunque no esté lloviendo" in a["motivo"]
    assert a["arroyo"]["nombre"] == "Arroyo Prueba" and a["arroyo"]["canalizacion_verificada"] == "desconocido"
    # La serie empieza a la 1 p. m.; la lluvia fuerte (≥ 10 mm/h) cae a las 4 y a las 5 p. m.
    assert a["ventana"]["texto"] == "entre las 4 p. m. y las 6 p. m."
    assert a["exposicion"]["cerca_de_arroyo"] and a["recomendaciones"] == AV.RECOMENDACIONES["naranja"]


def test_lejos_de_arroyos_y_sin_lluvia_es_verde_con_matiz():
    a = AV.evaluar_lugar(LEJOS, ctx(), {AV.celda(LEJOS["lat"], LEJOS["lon"]): SECA}, None, AHORA)
    assert a["estado"] == "verde" and a["titulo"] == "Sin amenaza detectada"
    assert "no significa" in a["accion"]


def test_lluvia_fuerte_en_lugar_no_expuesto_es_amarillo():
    a = AV.evaluar_lugar(LEJOS, ctx(), {AV.celda(LEJOS["lat"], LEJOS["lon"]): FUERTE_PRONTO}, None, AHORA)
    assert a["estado"] == "amarillo"


def test_lluvia_fuerte_en_zona_de_amenaza_es_naranja():
    a = AV.evaluar_lugar(LEJOS, ctx(nivel="alta"), {AV.celda(LEJOS["lat"], LEJOS["lon"]): FUERTE_PRONTO}, None, AHORA)
    assert a["estado"] == "naranja" and "zona expuesta" in a["motivo"]


def test_lluvia_sobre_el_umbral_de_la_zona_es_naranja():
    # 18 mm/h no llega a 20 (umbral de la zona): naranja por la regla general; con umbral 15 lo nombra.
    a = AV.evaluar_lugar(LEJOS, ctx(nivel="media", umbral=15), {AV.celda(LEJOS["lat"], LEJOS["lon"]): FUERTE_PRONTO},
                         None, AHORA)
    assert a["estado"] == "naranja" and "umbral de la zona ZT-01" in a["motivo"] and "15 mm" in a["motivo"]
    assert a["exposicion"]["umbral_mm_h"] == 15
    # Ladera (deslizamiento) también cuenta como expuesta.
    b = AV.evaluar_lugar(LEJOS, ctx(nivel="alta", tipo="deslizamiento", umbral=30),
                         {AV.celda(LEJOS["lat"], LEJOS["lon"]): FUERTE_PRONTO}, None, AHORA)
    assert b["estado"] == "naranja" and b["exposicion"]["expuesto"]


def test_lluvia_moderada_es_amarillo():
    a = AV.evaluar_lugar(CERCA, ctx(), series_para(CERCA, MODERADA, MODERADA), None, AHORA)
    assert a["estado"] == "amarillo"


@pytest.mark.parametrize("local", [None, serie([0.0] * 24, obtenido=AHORA - timedelta(hours=4))])
def test_sin_pronostico_vigente_es_gris(local):
    a = AV.evaluar_lugar(LEJOS, ctx(), {AV.celda(LEJOS["lat"], LEJOS["lon"]): local}, None, AHORA)
    assert a["estado"] == "gris" and a["datos_insuficientes"]


def test_fuera_de_area_es_gris():
    assert AV.evaluar_lugar(LEJOS, ctx(area=False), {}, None, AHORA)["estado"] == "gris"


def test_rojo_solo_por_alerta_y_rotulada_como_simulacion():
    esc = AV.ESCENARIOS["alerta_oficial"]
    celdas = AV.celdas_necesarias([CERCA], ARROYOS)
    a = AV.evaluar_lugar(CERCA, ctx(), AV.series_de_escenario(esc, celdas, [CERCA], AHORA), esc, AHORA)
    assert a["estado"] == "rojo" and a["alerta_oficial"]["simulada"]
    assert "SIMULACIÓN" in a["motivo"]
    # Con lluvia extrema pero sin alerta, el máximo es naranja.
    a = AV.evaluar_lugar(CERCA, ctx(), series_para(CERCA, serie([80.0] * 24), serie([80.0] * 24)), None, AHORA)
    assert a["estado"] == "naranja"


def test_escenario_vencido_da_gris():
    esc = AV.ESCENARIOS["datos_vencidos"]
    celdas = AV.celdas_necesarias([CERCA], ARROYOS)
    a = AV.evaluar_lugar(CERCA, ctx(), AV.series_de_escenario(esc, celdas, [CERCA], AHORA), esc, AHORA)
    assert a["estado"] == "gris"


def test_pronostico_usa_solo_celdas_y_cachea():
    llamadas: list[list] = []

    async def falso(celdas):
        llamadas.append(celdas)
        return [{"hourly": {"time": [(AHORA.replace(minute=0) + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M")
                                     for i in range(5)], "precipitation": [0, 1, 2, 3, 4],
                            "precipitation_probability": [0, 10, 20, 30, 40]}} for _ in celdas]

    srv = AV.ServicioPronostico(obtener=falso)
    celdas = AV.celdas_necesarias([CERCA, LEJOS], ARROYOS)
    r = asyncio.run(srv.series(celdas, AHORA))
    assert all(r[c].mm == [0, 1, 2, 3, 4] for c in celdas)
    asyncio.run(srv.series(celdas, AHORA))
    assert len(llamadas) == 1
    # Ninguna coordenada exacta de un lugar sale hacia el proveedor.
    enviados = set(llamadas[0])
    assert (CERCA["lat"], CERCA["lon"]) not in enviados
    assert all(abs(lat / 0.02 - round(lat / 0.02)) < 1e-6 for lat, _ in enviados)


def test_pronostico_con_error_deja_none():
    async def falla(celdas):
        raise OSError("sin red")

    srv = AV.ServicioPronostico(obtener=falla)
    r = asyncio.run(srv.series([(10.96, -74.8)], AHORA))
    assert r == {(10.96, -74.8): None} and srv.ultimo_error == "OSError"


def test_ejemplo_de_aviso_pasa_el_validador():
    t = N.TAREAS["aviso"]
    assert N.validar(t.ejemplo_salida, t.ejemplo_entrada, t, ["naranja", "Mi casa", "Arroyo León"]) is None


def test_inventario_real_de_osm():
    a = AV.Arroyos.cargar()
    assert len(a.tramos) > 100 and a.metadatos["licencia"] == "ODbL 1.0"
    assert all(t.canalizacion_verificada == "desconocido" for t in a.tramos)
    leon = next(t for t in a.tramos if t.nombre == "Arroyo León")
    lon, lat = leon.coords[len(leon.coords) // 2]
    assert a.cercano(lat, lon, 50)[0].nombre == "Arroyo León"
    assert a.cabeceras("Arroyo León")


# --- API -----------------------------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def cliente():
    from fastapi.testclient import TestClient

    import app.main as M

    async def seco(celdas):
        base = datetime.now(AV.ZONA).replace(minute=0, second=0, microsecond=0)
        return [{"hourly": {"time": [(base + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(24)],
                            "precipitation": [0.0] * 24, "precipitation_probability": [0] * 24}} for _ in celdas]

    M.recalcular()
    M.arroyos.cache_clear()
    original = M.PRONOSTICO
    M.PRONOSTICO = AV.ServicioPronostico(obtener=seco)
    yield TestClient(M.app), M
    M.PRONOSTICO = original
    M.ESCENARIO["clave"] = None


def _punto_leon(M):
    t = next(t for t in M.arroyos().tramos if t.nombre == "Arroyo León")
    lon, lat = t.coords[len(t.coords) // 2]
    return {"id": "x", "nombre": "Mi casa", "lat": lat, "lon": lon}


def test_api_evaluar_real_seco_y_escenario(cliente):
    c, M = cliente
    lugar = _punto_leon(M)
    d = c.post("/api/avisos/evaluar", json={"lugares": [lugar]}).json()
    assert d["escenario"] is None and d["reglas"]["modo"] == "demostracion"
    assert d["avisos"][0]["estado"] == "verde" and d["avisos"][0]["arroyo"]["nombre"] == "Arroyo León"

    assert c.put("/api/avisos/escenario", json={"clave": "lluvia_aguas_arriba"}).json()["activo"] == "lluvia_aguas_arriba"
    d = c.post("/api/avisos/evaluar", json={"lugares": [lugar]}).json()
    assert d["escenario"]["clave"] == "lluvia_aguas_arriba" and d["avisos"][0]["estado"] == "naranja"

    e = c.post("/api/avisos/explicar", json=lugar).json()
    assert e["generado_por"] == "determinista" and e["texto"].startswith("Naranja")

    assert c.put("/api/avisos/escenario", json={"clave": "ovni"}).status_code == 422
    assert c.put("/api/avisos/escenario", json={"clave": None}).json()["activo"] is None


def test_api_limites(cliente):
    c, _ = cliente
    muchos = [{"nombre": f"L{i}", "lat": 10.95, "lon": -74.8} for i in range(11)]
    assert c.post("/api/avisos/evaluar", json={"lugares": muchos}).status_code == 422
    assert c.post("/api/avisos/evaluar", json={"lugares": [{"nombre": "", "lat": 10.95, "lon": -74.8}]}).status_code == 422
    assert c.get("/api/arroyos").json()["metadatos"]["atribucion"].startswith("©")
