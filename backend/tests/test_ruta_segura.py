"""SafeRoutingEngine: rutas reales sin puntos intermedios, extremos exactos anclados a la calle, puntuación dinámica
(clima, arroyos por canalización, reportes activos, salida de zonas), refugios del mismo lado de las vías rápidas y
proveedores desacoplados."""
from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import carga as K  # noqa: E402
from app import proveedores_rutas as P  # noqa: E402
from app import red_peatonal as RP  # noqa: E402
from app import ruta_segura as RS  # noqa: E402
from app.geo import caja, distancia_m, longitud_m  # noqa: E402
from app.rutas_ayuda import crear_router  # noqa: E402

O = (10.950, -74.800)    # (lat, lon) del pin de origen
D = (10.950, -74.790)
ZONA = {"type": "Polygon", "coordinates": [[[-74.799, 10.9485], [-74.791, 10.9485], [-74.791, 10.9495],
                                            [-74.799, 10.9495], [-74.799, 10.9485]]]}
POLS = [K.Poligono("ZI-T", "Zona de prueba", "inundacion", "alta", ZONA, caja(ZONA))]
SUR = [[-74.8, 10.9501], [-74.7995, 10.9490], [-74.7905, 10.9490], [-74.79, 10.9501]]     # cruza zona y arroyo
NORTE = [[-74.8, 10.9501], [-74.7995, 10.9530], [-74.7905, 10.9530], [-74.79, 10.9501]]   # limpia y más larga
RECTA = [[-74.8, 10.9501], [-74.79, 10.9501]]                                              # corta
ARROYO = [[-74.7950, 10.9470], [-74.7950, 10.9500]]       # lo cruza SUR
ARROYO_LARGO = [[-74.7950, 10.9470], [-74.7950, 10.9510]]  # lo cruzan SUR y RECTA
# Una calle de barrio a lo largo de la latitud 10.9501 y una vía rápida (trunk) en la longitud -74.7965.
CALLES = {"clases": ["residential", "trunk"],
          "nodos": [[-74.801, 10.9501], [-74.789, 10.9501], [-74.7965, 10.94], [-74.7965, 10.96]],
          "vias": [[0, 0, [0, 1]], [1, 0, [2, 3]]]}
RED = RP.RedPeatonal(CALLES)


class Falso:
    """Proveedor de prueba: devuelve las líneas dadas y anota cada pedido."""
    nombre = "mapbox"

    def __init__(self, lineas: list[list] | None):
        self.lineas, self.pedidos = lineas, []

    def disponible(self) -> bool:
        return self.lineas is not None

    def rutas(self, o, d, modo):
        self.pedidos.append((o, d, modo))
        if not self.lineas:
            return None
        return [P.RutaCruda(c, longitud_m(c), longitud_m(c) / 1.3) for c in self.lineas]


def _motor(lineas, arroyos=(ARROYO,), canalizados=()):
    prov = Falso(lineas)
    return RS.MotorRutaSegura(proveedor=prov, red=RED, arroyos_dados=(list(arroyos), list(canalizados))), prov


def test_solo_origen_y_destino_anclados_a_la_calle_y_extremos_exactos():
    pedidas: list[httpx.Request] = []

    def manejar(req: httpx.Request) -> httpx.Response:
        pedidas.append(req)
        return httpx.Response(200, json={"code": "Ok", "routes": [
            {"distance": longitud_m(RECTA), "duration": 700, "geometry": {"type": "LineString", "coordinates": RECTA}}]})

    prov = P.MapboxRutas(token=lambda: "pk.x", transporte=httpx.MockTransport(manejar))
    m = RS.MotorRutaSegura(proveedor=prov, red=RED, arroyos_dados=([], []))
    r = m.calcular(O, D, "walking", POLS)
    assert len(pedidas) == 1  # ningún desvío: una sola consulta
    puntos = pedidas[0].url.path.rsplit("/", 1)[1].split(";")
    assert puntos == ["-74.800000,10.950100", "-74.790000,10.950100"]  # los pines proyectados sobre la calle
    q = pedidas[0].url.params
    assert {k: q[k] for k in ("alternatives", "geometries", "overview", "steps")} == {
        "alternatives": "true", "geometries": "geojson", "overview": "full", "steps": "true"}
    c = r["rutas"][0]["geometria"]["coordinates"]
    assert c[0] == [O[1], O[0]] and c[-1] == [D[1], D[0]]
    assert c[1] == [-74.8, 10.9501]  # del pin baja en ángulo recto a la calle
    assert r["rutas"][0]["etiqueta"] == "Ruta recomendada" and len(r["rutas"]) == 1
    assert r["anclaje_m"]["origen"] == 11


def test_anclaje_ignora_vias_rapidas():
    a = RED.anclar(10.9510, -74.7966)  # a 10 m de la vía rápida y a 100 m de la calle de barrio
    assert a is not None and abs(a[0] - 10.9501) < 1e-6
    assert RED.anclar(10.9700, -74.7966) is None  # a más de 150 m de toda calle: no es tierra firme


def test_emergencia_prefiere_la_que_no_cruza_y_preventivo_la_corta():
    m, _ = _motor([RECTA, NORTE], arroyos=(ARROYO_LARGO,))
    seco = m.calcular(O, D, "walking", [], modo="preventivo")
    assert seco["modo"] == "preventivo" and seco["rutas"][0]["cruces_abiertos"] == 1  # 15 puntos < 600 m más
    assert seco["rutas"][0]["insignia"] == {"texto": "⚠️ Cruza 1 arroyo", "tono": "ambar"}
    lluvia = m.calcular(O, D, "walking", [], modo="emergencia")
    uno, dos = lluvia["rutas"]
    assert uno["cruces_abiertos"] == 0 and uno["etiqueta"] == "Ruta 1 · Más segura"
    assert uno["insignia"] == {"texto": "✓ Sin arroyos abiertos · 0 reportes", "tono": "verde"}
    assert dos["etiqueta"] == "Ruta 2 · Alternativa" and dos["insignia"]["tono"] == "coral"


def test_arroyo_canalizado_pesa_poco():
    m, _ = _motor([RECTA, NORTE], arroyos=(), canalizados=(ARROYO_LARGO,))
    r = m.calcular(O, D, "walking", [], modo="emergencia")
    assert r["rutas"][0]["cruces_canalizados"] == 1 and r["rutas"][0]["cruces_abiertos"] == 0  # -10, sigue siendo la corta
    assert "canalizado" in r["rutas"][0]["detalle"]


def test_reporte_activo_penaliza_y_al_atenderlo_libera_la_via():
    rep = {"lat": 10.9502, "lon": -74.7950, "tipo": "encharcamiento", "estado": "recibido"}
    m, prov = _motor([RECTA, NORTE], arroyos=())
    r = m.calcular(O, D, "walking", [], reportes=[rep], modo="preventivo")
    assert r["rutas"][0]["reportes_criticos"] == 0 and r["rutas"][1]["insignia"]["texto"] == "⚠️ Reporte activo en vía"
    rep["estado"] = "atendido"
    r = m.calcular(O, D, "walking", [], reportes=[rep], modo="preventivo")
    assert r["rutas"][0]["reportes_criticos"] == 0 and len(r["rutas"][0]["geometria"]["coordinates"]) <= 4  # la recta
    assert len(prov.pedidos) == 1  # la caché guarda las rutas crudas, no la puntuación
    medio = RS.evaluar(RECTA, [], [], [], [{"lat": 10.9502, "lon": -74.795, "tipo": "arbol", "estado": "recibido"}])
    lejos = RS.evaluar(RECTA, [], [], [], [{"lat": 10.9510, "lon": -74.795, "tipo": "encharcamiento"}])  # ~100 m
    assert medio["reportes_medios"] == 1 and lejos["reportes_criticos"] == 0
    assert RS.puntos(medio, 0, "preventivo") == 40


def test_tiempo_del_proveedor_mas_demora_por_reportes_en_la_via():
    class Trafico(Falso):
        def rutas(self, o, d, modo):
            self.pedidos.append((o, d, modo))
            return [P.RutaCruda(RECTA, longitud_m(RECTA), 600.0, "google", 420.0)]  # 10 min con tráfico, 7 sin él
    prov = Trafico([RECTA])
    m = RS.MotorRutaSegura(proveedor=prov, red=RED, arroyos_dados=([], []))
    r = m.calcular(O, D, "driving", [])["rutas"][0]
    assert r["minutos_base"] == 10 and r["trafico_min"] == 3 and r["retraso_reportes_min"] == 0 and r["minutos"] == 10
    reps = [{"lat": 10.9502, "lon": -74.7950, "tipo": "encharcamiento", "estado": "recibido"},
            {"lat": 10.9502, "lon": -74.7960, "tipo": "arbol", "estado": "en_revision"},
            {"lat": 10.9502, "lon": -74.7940, "tipo": "encharcamiento", "estado": "atendido"}]  # atendido: no cuenta
    r = m.calcular(O, D, "driving", [], reportes=reps)["rutas"][0]
    assert r["retraso_reportes_min"] == 6 and r["minutos"] == r["minutos_base"] + 6  # +4 inundación, +2 árbol
    assert r["duracion_s"] == r["duracion_base_s"] + 360


def test_salida_rapida_de_la_zona():
    dentro = (10.9490, -74.7980)  # el origen está en la zona
    sale = [[-74.798, 10.9490], [-74.798, 10.9501], [-74.79, 10.9501]]
    queda = [[-74.798, 10.9490], [-74.7905, 10.9490], [-74.79, 10.9501]]
    a, b = RS.evaluar(sale, POLS, [], [], []), RS.evaluar(queda, POLS, [], [], [])
    assert a["salida_zona_m"] < 100 < b["salida_zona_m"]
    assert RS.puntos(a, 0, "emergencia") < RS.puntos(b, 0, "emergencia")
    m, _ = _motor([queda, sale], arroyos=())
    r = m.calcular(dentro, D, "walking", POLS, modo="emergencia")
    assert r["origen_en_zona"]["id"] == "ZI-T" and r["rutas"][0]["salida_zona_m"] < 100


def test_origen_lejos_de_las_calles_se_rechaza_en_modo_estricto():
    m, prov = _motor([RECTA])
    r = m.calcular((10.9700, -74.8000), D, "walking", [], estricto=True)
    assert r["disponible"] is False and r["origen_fuera_de_calle"] and not prov.pedidos


def test_sin_proveedor_usa_la_ruta_local(monkeypatch):
    monkeypatch.setattr(RS, "ruta_local", lambda o, d, p: P.RutaCruda([[-74.8, 10.9501], [-74.79, 10.9501]], 1090.0, 980.0))
    m, _ = _motor(None)
    r = m.calcular(O, D, "driving", POLS)
    assert r["fuente"] == "local" and r["perfil"] == "walking" and len(r["rutas"]) == 1
    c = r["rutas"][0]["geometria"]["coordinates"]
    assert c[0] == [O[1], O[0]] and c[-1] == [D[1], D[0]]


def test_api_publica_valida_y_usa_el_modo_del_origen():
    m, _ = _motor([RECTA, NORTE], arroyos=(ARROYO_LARGO,))
    datos = SimpleNamespace(poligonos=[], zonas={})

    async def modo(lat, lon):
        return "emergencia"

    app = FastAPI()
    app.include_router(crear_router(lambda: "f", lambda: datos, motor=m, obtener_reportes=lambda: [], obtener_modo=modo))
    c = TestClient(app)
    ok = c.post("/api/publico/ruta-segura", json={"origen": {"lat": O[0], "lon": O[1]}, "destino": {"lat": D[0], "lon": D[1]}})
    assert ok.status_code == 200 and ok.json()["modo"] == "emergencia" and ok.json()["rutas"][0]["cruces_abiertos"] == 0
    fuera = c.post("/api/publico/ruta-segura", json={"origen": {"lat": 4.6, "lon": -74.08}, "destino": {"lat": D[0], "lon": D[1]}})
    assert fuera.status_code == 422
    assert c.post("/api/publico/ruta-segura", json={"origen": {"lat": O[0], "lon": O[1]}, "destino": {"lat": D[0], "lon": D[1]},
                                                    "perfil": "volando"}).status_code == 422


def test_refugios_del_otro_lado_de_la_via_rapida_se_descartan(monkeypatch):
    from app import ayuda as A

    class Punto(SimpleNamespace):
        def a_dict(self, d):
            return {"id": self.id, "lat": self.lat, "lon": self.lon, "distancia_m": round(d)}

    otro_lado = Punto(id="cruza", categoria="hospital", lat=10.950, lon=-74.7955)   # al este de la vía rápida
    este_lado = Punto(id="mismo", categoria="colegio", lat=10.950, lon=-74.7990)   # al oeste, como el origen
    falso = SimpleNamespace(disponible=True, puntos=[otro_lado, este_lado],
                            seguros_cerca=lambda lat, lon, am, n: [(0, 300.0), (1, 450.0)])
    monkeypatch.setattr(A, "ayuda", lambda: falso)
    origen = (10.950, -74.7975)
    assert RED.cruza_arterial(origen, (otro_lado.lat, otro_lado.lon)) and not RED.cruza_arterial(origen, (este_lado.lat, este_lado.lon))
    assert [p["id"] for p in RS.refugios_cercanos(*origen, [], 3, red=RED)] == ["mismo"]
    solo_cruza = SimpleNamespace(disponible=True, puntos=[otro_lado], seguros_cerca=lambda lat, lon, am, n: [(0, 300.0)])
    monkeypatch.setattr(A, "ayuda", lambda: solo_cruza)
    assert [p["cruza_via_rapida"] for p in RS.refugios_cercanos(*origen, [], 3, red=RED)] == [True]  # no hay otro


def test_buscador_local_sin_duplicados(monkeypatch):
    from app import ayuda as A
    p = lambda i, n, lat: SimpleNamespace(id=i, nombre=n, rotulo="Universidad", lat=lat, lon=-74.85, categoria="universidad")  # noqa: E731
    falso = SimpleNamespace(disponible=True, puntos=[p("a", "Universidad del Norte", 11.0200), p("b", "Universidad del Norte", 11.0205),
                                                     p("c", "Universidad Libre Sede Norte", 11.0)])
    monkeypatch.setattr(A, "ayuda", lambda: falso)
    assert [x["id"] for x in RS.buscar_lugares("universidad norte")] == ["a", "c"]
    assert RS.buscar_lugares("x") == []
    assert distancia_m(*O, *D) > 1000


def test_reportes_en_via_con_la_misma_vigencia_que_el_mapa():
    from datetime import datetime, timedelta, timezone
    from app import vigencia_reportes as V
    ahora = datetime.now(timezone.utc)
    hace = lambda h: (ahora - timedelta(hours=h)).isoformat()  # noqa: E731
    arbol = {"codigo": "R-ABC234", "lat": 10.9502, "lon": -74.7950, "tipo": "arbol", "estado": "en_revision",
             "creado_en": hace(3), "descripcion": "Un árbol grande sobre la calle"}
    viejo = {"codigo": "R-XYZ789", "lat": 10.9502, "lon": -74.7960, "tipo": "encharcamiento", "estado": "recibido",
             "creado_en": hace(13)}  # el agua baja: 12 h de vigencia
    m, _ = _motor([RECTA], arroyos=())
    r = m.calcular(O, D, "driving", [], reportes=[arbol, viejo])["rutas"][0]
    assert r["reportes_medios"] == 1 and r["reportes_criticos"] == 0 and r["retraso_reportes_min"] == 2
    (rv,) = r["reportes_en_via"]
    assert rv["categoria"] == "Árbol o poste caído" and rv["minutos_extra"] == 2 and rv["estado"] == "en_revision"
    assert (rv["lat"], rv["lng"]) == (10.9502, -74.795) and rv["creado_en"] == arbol["creado_en"]
    assert rv["id"].startswith("RV-") and "R-ABC234" not in str(rv) and "descripcion" not in rv
    # La regla es la misma que usa el mapa (campo «vigente» de la bandeja).
    assert V.vigente(arbol) and not V.vigente(viejo)
    assert not V.vigente({**arbol, "estado": "atendido"}) and not V.vigente({**arbol, "creado_en": hace(49)})
    calle = {**viejo, "creado_en": hace(1), "descripcion": "Calle inundada: el agua llega a la rodilla"}
    r = m.calcular(O, D, "driving", [], reportes=[calle])["rutas"][0]
    assert r["reportes_en_via"][0]["categoria"] == "Calle inundada" and r["reportes_en_via"][0]["minutos_extra"] == 4
    limpia = m.calcular(O, D, "driving", [], reportes=[viejo])["rutas"][0]
    assert limpia["reportes_en_via"] == [] and limpia["retraso_reportes_min"] == 0
