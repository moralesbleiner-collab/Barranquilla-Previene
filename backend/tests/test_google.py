"""Google Maps Platform: rutas (Routes API), buscador (Places New), dirección (Geocoding) y respaldo silencioso en Mapbox
ante errores de cuota o de acceso. Sin red: transporte simulado."""
from __future__ import annotations

import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import lugares_mapa as LM  # noqa: E402
from app import proveedores_rutas as P  # noqa: E402

# Ejemplo de la documentación de Google: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453).
POLILINEA = "_p~iF~ps|U_ulLnnqC_mqNvxq`@"
O, D = [-74.8250, 10.9359], [-74.8207, 10.9313]


def test_decodificar_polilinea():
    assert P.decodificar_polilinea(POLILINEA) == [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]


def _google(respuesta: httpx.Response, pedidas: list | None = None) -> P.GoogleRutas:
    def manejar(req: httpx.Request) -> httpx.Response:
        if pedidas is not None:
            pedidas.append(req)
        return respuesta
    return P.GoogleRutas(clave=lambda: "AIzaPrueba", transporte=httpx.MockTransport(manejar))


def test_google_routes_caminando_con_alternativas():
    pedidas: list[httpx.Request] = []
    g = _google(httpx.Response(200, json={"routes": [
        {"distanceMeters": 940, "duration": "803s", "polyline": {"encodedPolyline": POLILINEA}},
        {"distanceMeters": 950, "duration": "805s", "polyline": {"encodedPolyline": POLILINEA}}]}), pedidas)
    r = g.rutas(O, D, "walking")
    assert [(x.fuente, x.distancia_m, x.duracion_s) for x in r] == [("google", 940, 803), ("google", 950, 805)]
    cuerpo = __import__("json").loads(pedidas[0].content)
    assert cuerpo["travelMode"] == "WALK" and cuerpo["computeAlternativeRoutes"] is True
    assert "intermediates" not in cuerpo  # sin puntos intermedios
    assert cuerpo["origin"]["location"]["latLng"] == {"latitude": O[1], "longitude": O[0]}
    assert pedidas[0].headers["X-Goog-Api-Key"] == "AIzaPrueba"
    assert _google(httpx.Response(200, json={"routes": []})).rutas(O, D, "driving") is None


def test_google_en_carro_usa_el_trafico_actual():
    pedidas: list[httpx.Request] = []
    g = _google(httpx.Response(200, json={"routes": [
        {"distanceMeters": 4200, "duration": "780s", "staticDuration": "600s", "polyline": {"encodedPolyline": POLILINEA}}]}), pedidas)
    r = g.rutas(O, D, "driving")
    assert (r[0].duracion_s, r[0].duracion_sin_trafico_s) == (780, 600)  # el tiempo de Google, sin recalcular
    import json
    cuerpo = json.loads(pedidas[0].content)
    assert cuerpo["travelMode"] == "DRIVE" and cuerpo["routingPreference"] == "TRAFFIC_AWARE"
    assert "departureTime" not in cuerpo  # sin hora: Google usa la de la petición (ahora)
    assert "routes.staticDuration" in pedidas[0].headers["X-Goog-FieldMask"]


def test_sin_cuota_pausa_google_y_la_cadena_usa_mapbox():
    pedidas: list[httpx.Request] = []
    g = _google(httpx.Response(429, json={"error": {"status": "RESOURCE_EXHAUSTED"}}), pedidas)
    mapbox = P.MapboxRutas(token=lambda: "pk.x", transporte=httpx.MockTransport(lambda req: httpx.Response(200, json={
        "code": "Ok", "routes": [{"distance": 900, "duration": 700, "geometry": {"type": "LineString", "coordinates": [O, D]}}]})))
    cadena = P.ConRespaldo(g, mapbox)
    r = cadena.rutas(O, D, "walking")
    assert r[0].fuente == "mapbox" and g.pausa.activa() and g.pausa.motivo == "RESOURCE_EXHAUSTED"
    cadena.rutas(O, D, "walking")
    assert len(pedidas) == 1  # en pausa: no se insiste con Google


def test_acceso_denegado_tambien_pasa_a_mapbox():
    g = _google(httpx.Response(403, json={"error": {"status": "PERMISSION_DENIED"}}))
    assert g.rutas(O, D, "walking") is None and not g.disponible()
    sin_clave = P.GoogleRutas(clave=lambda: None)
    assert not sin_clave.disponible() and sin_clave.rutas(O, D, "walking") is None


def test_proveedor_activo(monkeypatch):
    monkeypatch.setenv("MAP_PROVIDER", "google")
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "AIzaPrueba")
    assert isinstance(P.proveedor_activo(), P.ConRespaldo) and P.proveedor_activo().nombre == "google+mapbox"
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "")
    assert isinstance(P.proveedor_activo(), P.MapboxRutas)
    monkeypatch.setenv("MAP_PROVIDER", "mapbox")
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "AIzaPrueba")
    assert isinstance(P.proveedor_activo(), P.MapboxRutas)


def _lugares(google: httpx.Response, pedidas: list) -> LM.ServicioLugares:
    def manejar(req: httpx.Request) -> httpx.Response:
        pedidas.append(req)
        if req.url.host == "api.mapbox.com":
            if "," in req.url.path.rsplit("/", 1)[1]:  # inverso: lon,lat
                return httpx.Response(200, json={"features": [{"text": "Carrera 10", "address": "35-14", "place_type": ["address"],
                                                               "place_name": "Carrera 10 35-14, Barranquilla"}]})
            return httpx.Response(200, json={"features": [{"id": "address.1", "text": "Calle 72", "center": [-74.80, 11.0],
                                                           "place_name": "Calle 72, Barranquilla, Atlántico"}]})
        return google
    return LM.ServicioLugares(clave=lambda: "AIzaPrueba", token=lambda: "pk.x", proveedor=lambda: "google",
                              transporte=httpx.MockTransport(manejar))


def test_places_autocompletar_y_detalle_con_cache():
    pedidas: list[httpx.Request] = []
    s = _lugares(httpx.Response(200, json={"suggestions": [{"placePrediction": {
        "placeId": "ChIJ_prueba_123", "text": {"text": "Universidad del Norte, Vía Puerto Colombia"},
        "structuredFormat": {"mainText": {"text": "Universidad del Norte"}, "secondaryText": {"text": "Vía Puerto Colombia"}}}}]}), pedidas)
    a = s.autocompletar("Universidad  del Norte", "sesion-de-prueba")
    assert a == {"fuente": "google", "resultados": [{"id": "ChIJ_prueba_123", "nombre": "Universidad del Norte",
                                                     "detalle": "Vía Puerto Colombia", "fuente": "google"}]}
    import json
    cuerpo = json.loads(pedidas[0].content)
    assert cuerpo["sessionToken"] == "sesion-de-prueba" and cuerpo["locationRestriction"]["rectangle"]["low"] == {
        "latitude": 10.90, "longitude": -74.88}
    s.autocompletar("universidad del norte")
    assert len(pedidas) == 1  # caché en memoria
    assert s.autocompletar("ab") == {"fuente": None, "resultados": []}


def test_places_sin_cuota_usa_mapbox_y_direccion_tambien():
    pedidas: list[httpx.Request] = []
    s = _lugares(httpx.Response(200, json={"status": "OVER_QUERY_LIMIT", "results": []}), pedidas)
    d = s.direccion(10.9359, -74.8250)
    assert d == {"direccion": "Cra. 10 # 35-14", "fuente": "mapbox"} and s.pausa_geocoding.activa()
    s2 = _lugares(httpx.Response(429, json={"error": {"status": "RESOURCE_EXHAUSTED"}}), pedidas)
    a = s2.autocompletar("Calle 72")
    assert a["fuente"] == "mapbox" and a["resultados"][0]["lat"] == 11.0 and s2.pausa_places.activa()


def test_direccion_corta():
    assert LM.direccion_corta("Carrera 10 #35-14, Barranquilla, Atlántico, Colombia") == "Cra. 10 #35-14"
    assert LM.direccion_corta("Calle 72 # 41-50, Barranquilla") == "Cl. 72 # 41-50"
