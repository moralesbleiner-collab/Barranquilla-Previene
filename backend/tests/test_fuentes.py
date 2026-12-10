"""Fuentes en vivo de la NASA y del IDEAM: lectura de cada formato con muestras pequeñas tomadas de las respuestas
reales (9 dic 2026), asignación de estaciones, alertas vencidas, niveles y privacidad de las consultas."""
from __future__ import annotations

import asyncio
import json
import re
import time
from datetime import date, datetime, timezone

import httpx
import pytest

from app import carga as K
from app import fuentes_ideam as FI
from app import fuentes_nasa as FN
from app.senales import InfoZona, Tablero, info_zonas

# --- Muestras (recortes de lo que devolvieron los servicios el 9 dic 2026) -----------------------------------------

FIRMS_VIIRS = """latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight
-6.5897,-39.79974,313.53,0.62,0.72,2026-12-08,0317,N20,nominal,2.0NRT,288.3,4.09,N
10.86244,-74.80024,311.93,0.42,0.45,2026-12-09,0616,N20,nominal,2.0NRT,293.83,0.52,N
10.89944,-74.78901,306.55,0.55,0.51,2026-12-09,0701,N21,low,2.0NRT,293.37,1.69,N
11.00167,-74.67841,343.11,0.42,0.38,2026-12-08,1825,N21,high,2.0NRT,295.87,3.54,D
10.32205,-75.48879,305.34,0.45,0.47,2026-12-09,0616,N20,nominal,2.0NRT,292.05,1.5,N
"""
FIRMS_MODIS = """latitude,longitude,brightness,scan,track,acq_date,acq_time,satellite,confidence,version,bright_t31,frp,daynight
-11.25287,-37.76216,322.73,4.75,1.99,2026-12-08,1749,A,76,6.1NRT,299.95,111.01,D
10.95,-74.85,322.73,1.0,1.0,2026-12-09,1530,T,85,6.1NRT,299.95,20.5,D
"""

FILAS_IDEAM = [
    {"codigoestacion": "2904000176", "codigosensor": "0240", "fechaobservacion": "2026-12-09T18:30:00.000",
     "valorobservado": "0.4", "nombreestacion": "UNIREFORMADA - AUT [2904000176]", "municipio": "Barranquilla",
     "latitud": "10.98525", "longitud": "-74.815927778", "descripcionsensor": "Precipitación acumulada 10 minutos",
     "unidadmedida": "mm"},
    {"codigoestacion": "2904000176", "codigosensor": "0240", "fechaobservacion": "2026-12-09T18:20:00.000",
     "valorobservado": "1.2", "nombreestacion": "UNIREFORMADA - AUT [2904000176]", "municipio": "Barranquilla",
     "latitud": "10.98525", "longitud": "-74.815927778"},
    {"codigoestacion": "2904000176", "codigosensor": "0240", "fechaobservacion": "2026-12-09T17:20:00.000",
     "valorobservado": "5.0", "nombreestacion": "UNIREFORMADA - AUT [2904000176]", "municipio": "Barranquilla",
     "latitud": "10.98525", "longitud": "-74.815927778"},
    {"codigoestacion": "2904000177", "codigosensor": "0240", "fechaobservacion": "2026-12-09T18:30:00.000",
     "valorobservado": "0", "nombreestacion": "UNIAUTONOMA - AUT [2904000177]", "municipio": "Barranquilla",
     "latitud": "11.004", "longitud": "-74.824008333"},
    {"codigoestacion": "0029004520", "codigosensor": "0240", "fechaobservacion": "2026-12-09T15:20:00.000",
     "valorobservado": "2", "nombreestacion": "ESCUELA NAVAL BARRANQUILLA  - AUT [29004520]",
     "municipio": "Barranquilla", "latitud": "11.00638889", "longitud": "-74.785"},
    {"codigoestacion": "2904000177", "codigosensor": "0104", "fechaobservacion": "2026-12-09T18:30:00.000",
     "valorobservado": "250", "nombreestacion": "UNIAUTONOMA - AUT [2904000177]", "latitud": "11.004",
     "longitud": "-74.824008333"},
]

POWER = {"type": "Feature", "properties": {"parameter": {"PRECTOTCORR": {
    "2026120420": 9.0, "2026120500": 1.0, "2026120600": 0.5, "2026120719": 0.53, "2026120720": 0.67,
    "2026120723": 2.0, "2026120800": -999.0, "2026120801": -999.0}}},
    "header": {"fill_value": -999.0, "time_standard": "UTC"}}

DESLIZ = ("﻿OBJECTID;REGION;DEPARTAMENTO;MUNICIPIO;COD_DANE;TEXTO_AMENAZA;ACUMULADO_TRES;ACUMULADO_DIEZ;"
          "DIAS_LLUVIA;FECHA_EJECUCION\n"
          "1;ANDINA;ANTIOQUIA;ANGOSTURA;05038;ALTA;87.6;87.6;14.0;01/12/2026\n"
          "5;CARIBE;ATLÁNTICO;BARRANQUILLA;08001;ALTA;80.1;90.2;5.0;01/12/2026\n"
          "270;PACÍFICO;VALLE DEL CAUCA;SEVILLA;76736;MODERADA;32.7;35.3;15.0;02/12/2026\n"
          "9;CARIBE;ATLÁNTICO;BARRANQUILLA;08001;MODERADA;;;;02/12/2026\n")
INCEND = ("﻿OBJECTID;REGION;DEPARTAMENTO;MUNICIPIO;COD_DANE;TEXTO_AMENAZA;FECHA_EJECUCION\n"
          "189;CARIBE;ATLÁNTICO;BARRANQUILLA;08001;ALTA;01/12/2026\n"
          "251;ANDINA;CUNDINAMARCA;TENJO;25799;MODERADA;02/12/2026\n")
HIDRO = ("﻿CODIGO;ÁREA HIDROGRÁFICA;NOMBRE SZH;1/01/2026 0:00;30/11/2026 23:00;2026-12-01-23:30:19;"
         "2026-12-02-09:17;2026-12-02-15:31:30\n"
         "1101;ÁREA HIDROGRÁFICA CARIBE; Río Andágueda;2;2;3;3;3\n"
         "2904;ÁREA HIDROGRÁFICA MAGDALENA - CAUCA; Directos al Bajo Magdalena entre Calamar y desembocadura al "
         "mar Caribe (mi);0;1.0;2;2.0;2\n")
MARINA = ("﻿ALERTA;TIPO_ALERTA;ID_SECTOR;SECTOR;29/11/2026;30/11/2026;Unnamed: 99;1/12/2026;2/12/2026;"
          "2/12/2026.1\n"
          "Caso 1;Tiempo lluvioso;9;Centro del litoral Caribe;;1;;1;;1\n"
          "Caso 1;Advertencia por viento y oleaje;3;Caribe central;;;;2;2;\n"
          "Caso 1;Advertencia por pleamar;8;Occidente del litoral Caribe;1;1;;1;1;\n")

# Recorte OPeNDAP en ASCII según el formato documentado de Hyrax (encabezado «Dataset:» y una fila por
# [tiempo][lon] con los valores a lo largo de la latitud). NO verificado contra una respuesta real (requiere cuenta).
ASCII_IMERG = """Dataset: 3B-HHR-E.MS.MRG.3IMERG.20261209-S133000-E135959.0810.V07C.HDF5
precipitation[0][0], 0, 0, 0.5, 1.25
precipitation[0][1], 0, 0.1, 2.75, -9999.9
precipitation[0][2], 0.3, 0, 0, 0
"""
ASCII_IMERG_MALLA = """Dataset: 3B-HHR-E.MS.MRG.3IMERG.20261209-S133000-E135959.0810.V07C.HDF5
precipitation.precipitation[0][0], 0, 0, 0.5, 1.25
precipitation.precipitation[0][1], 0, 0.1, 2.75, -9999.9
precipitation.time, 1796823000
precipitation.lon, -74.95, -74.85, -74.75
precipitation.lat, 10.85, 10.95, 11.05, 11.15
"""


def zona(id_: str, tipo: str, lat: float, lon: float) -> InfoZona:
    return InfoZona(id_, tipo, lat, lon, (round(lon - 0.005, 4), round(lat - 0.005, 4),
                                          round(lon + 0.005, 4), round(lat + 0.005, 4)))


ZONAS = [zona("ZI-01", "inundacion", 10.9632, -74.7753), zona("ZD-01", "deslizamiento", 10.976, -74.83),
         zona("ZF-01", "incendio_forestal", 10.925, -74.847)]


# --- NASA FIRMS -----------------------------------------------------------------------------------------------------

def test_firms_guarda_solo_focos_cerca_de_la_ciudad_y_sin_baja_confianza():
    caja = FN.ampliar(FN.caja_ciudad(ZONAS), FN.MARGEN_FOCOS_GRADOS)
    focos = FN.parsear_firms(FIRMS_VIIRS, caja)
    assert [(f["lat"], f["lon"]) for f in focos] == [(10.86244, -74.80024), (11.00167, -74.67841)]
    assert focos[0]["fecha"] == "2026-12-09T01:16-05:00"          # 06:16 UTC → hora de Colombia
    assert focos[0]["confianza"] == "nominal" and focos[0]["satelite"] == "NOAA-20 (VIIRS)"
    assert focos[1]["confianza"] == "alta"
    assert len(FN.parsear_firms(FIRMS_VIIRS, caja, incluir_baja=True)) == 3


def test_firms_confianza_modis_y_viirs():
    assert [FN.confianza_firms(x) for x in ("l", "n", "h", "low", "nominal", "high", "10", "50", "85", "", None)] == \
        ["baja", "nominal", "alta", "baja", "nominal", "alta", "baja", "nominal", "alta", None, None]
    assert FN.hora_firms("2026-12-09", "616") == "2026-12-09T01:16-05:00"


def test_firms_une_archivos_y_da_los_focos_a_todas_las_zonas():
    def manejar(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=FIRMS_MODIS if "MODIS" in req.url.path else FIRMS_VIIRS)
    out = asyncio.run(FN.FirmsNasa(clave_api="", transporte=httpx.MockTransport(manejar)).leer(ZONAS))
    assert set(out) == {z.id for z in ZONAS}
    focos = out["ZF-01"].focos
    assert len(focos) == 3   # los dos VIIRS repetidos en N20 y N21 cuentan una vez; más el MODIS
    assert any(f["satelite"] == "Terra (MODIS)" and f["confianza"] == "alta" for f in focos)
    assert "3 foco(s)" in out["ZI-01"].detalle


def test_firms_con_clave_usa_la_api_por_area_y_no_muestra_la_clave_en_errores():
    vistas = []

    def manejar(req: httpx.Request) -> httpx.Response:
        vistas.append(str(req.url))
        return httpx.Response(403, text="Invalid MAP_KEY")
    p = FN.FirmsNasa(clave_api="CLAVESECRETA123", transporte=httpx.MockTransport(manejar))
    with pytest.raises(RuntimeError) as exc:
        asyncio.run(p.leer(ZONAS))
    assert "CLAVESECRETA123" not in str(exc.value) and "403" in str(exc.value)
    assert all(u.startswith("https://firms.modaps.eosdis.nasa.gov/api/area/csv/CLAVESECRETA123/") for u in vistas)
    assert vistas[0].endswith("/VIIRS_NOAA20_NRT/-74.99,10.79,-74.61,11.17/1")


# --- NASA GPM IMERG -------------------------------------------------------------------------------------------------

def test_imerg_nombre_de_archivo_y_candidatos():
    t = datetime(2026, 12, 9, 18, 30, tzinfo=timezone.utc)
    assert FN.archivo_imerg(t, "V07C") == "3B-HHR-E.MS.MRG.3IMERG.20261209-S183000-E185959.1110.V07C.HDF5"
    c = FN.candidatos_imerg(datetime(2026, 12, 9, 23, 59, tzinfo=timezone.utc))
    assert c[0] == datetime(2026, 12, 9, 19, 30, tzinfo=timezone.utc)
    assert c[-1] == datetime(2026, 12, 9, 14, 0, tzinfo=timezone.utc) and len(c) == 12
    url = FN.url_imerg(t, (-74.90, 10.88, -74.70, 11.08), "V07C")
    assert url == ("https://gpm1.gesdisc.eosdis.nasa.gov/opendap/GPM_L3/GPM_3IMERGHHE.07/2026/343/"
                   "3B-HHR-E.MS.MRG.3IMERG.20261209-S183000-E185959.1110.V07C.HDF5.ascii?precipitation[0][1051:1053][1008:1010]")


@pytest.mark.parametrize("texto", [ASCII_IMERG, ASCII_IMERG_MALLA])
def test_imerg_lee_el_ascii_de_opendap(texto):
    v = FN.parsear_ascii_imerg(texto)
    assert v[(0, 3)] == 1.25 and v[(1, 2)] == 2.75 and v[(1, 3)] is None   # −9999,9 es relleno
    assert (0, 4) not in v                                                  # las filas de coordenadas no cuentan
    with pytest.raises(ValueError):
        FN.parsear_ascii_imerg("<html>Earthdata Login</html>")


def test_imerg_toma_la_celda_del_centro_de_cada_zona():
    caja = (-74.90, 10.88, -74.70, 11.08)          # celdas de lon 1051.. y lat 1008..
    z = zona("ZI-01", "inundacion", 10.9632, -74.7753)   # lon 1052 → 1, lat 1009 → 1
    out = FN.lecturas_imerg(FN.parsear_ascii_imerg(ASCII_IMERG), caja, [z],
                            datetime(2026, 12, 9, 13, 30, tzinfo=timezone.utc))
    assert out["ZI-01"].mm_h == 0.1 and out["ZI-01"].hora == "2026-12-09T08:30-05:00"
    assert "IMERG" in out["ZI-01"].detalle


def test_imerg_sin_token_no_consulta():
    ok, motivo = FN.ImergNasa(token="").disponible()
    assert not ok and "PREVIENE_EARTHDATA_TOKEN" in motivo


def test_imerg_busca_el_archivo_mas_nuevo_y_manda_el_token_tambien_tras_redirigir():
    pedidos = []

    def manejar(req: httpx.Request) -> httpx.Response:
        pedidos.append((req.url.host, req.url.path, req.headers.get("authorization")))
        if req.url.host == "urs.earthdata.nasa.gov":
            return httpx.Response(302, headers={"location": "https://gpm1.gesdisc.eosdis.nasa.gov/data-redirect?ok"})
        if req.url.path == "/data-redirect":
            return httpx.Response(200, text=ASCII_IMERG)
        if "S193000" in req.url.path:
            return httpx.Response(404)
        return httpx.Response(302, headers={"location": "https://urs.earthdata.nasa.gov/oauth/authorize?x=1"})
    p = FN.ImergNasa(token="TOK", transporte=httpx.MockTransport(manejar))
    out = asyncio.run(p.leer(ZONAS, ahora=datetime(2026, 12, 9, 23, 59, tzinfo=timezone.utc)))
    assert all(a == "Bearer TOK" for _, _, a in pedidos)
    assert any("S190000" in path for _, path, _ in pedidos)
    assert out["ZI-01"].hora == "2026-12-09T14:00-05:00"


def test_imerg_servidor_caido_da_un_motivo_claro():
    def manejar(req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timeout", request=req)
    p = FN.ImergNasa(token="TOK", transporte=httpx.MockTransport(manejar))
    with pytest.raises(RuntimeError, match="no se pudo conectar con GES DISC") as exc:
        asyncio.run(p.leer(ZONAS, ahora=datetime(2026, 12, 9, 23, 59, tzinfo=timezone.utc)))
    assert "TOK" not in str(exc.value)


def test_imerg_token_rechazado():
    p = FN.ImergNasa(token="TOK", transporte=httpx.MockTransport(lambda r: httpx.Response(401)))
    with pytest.raises(RuntimeError, match="Earthdata rechazó"):
        asyncio.run(p.leer(ZONAS, ahora=datetime(2026, 12, 9, 23, 59, tzinfo=timezone.utc)))


# --- NASA POWER -----------------------------------------------------------------------------------------------------

def test_power_suma_72_h_hasta_el_ultimo_dato_y_salta_el_relleno():
    total, ultima = FN.parsear_power(POWER)
    assert ultima == datetime(2026, 12, 7, 23, tzinfo=timezone.utc)
    assert total == 4.7   # 1,0 (5 dic 0 h) + 0,5 + 0,53 + 0,67 + 2,0; el 9,0 de las 20 h queda fuera de las 72 h
    assert FN.parsear_power({"properties": {"parameter": {"PRECTOTCORR": {"2026120800": -999.0}}}}) is None


def test_power_es_solo_contexto():
    p = FN.PowerNasa(transporte=httpx.MockTransport(lambda r: httpx.Response(200, json=POWER)))
    out = asyncio.run(p.leer(ZONAS))
    assert p.tipo == "contexto" and set(out) == {z.id for z in ZONAS}
    l = out["ZD-01"]
    assert l.mm_h is None and l.acumulado_72h is None and l.alerta_deslizamiento is None
    assert l.detalle.startswith("NASA POWER: 4,7 mm en las 72 h hasta el 7 dic a las 18:00")


# --- IDEAM: lluvia de estaciones ------------------------------------------------------------------------------------

def test_ideam_estaciones_lee_solo_lluvia_y_limpia_nombres():
    est = FI.parsear_estaciones(FILAS_IDEAM)
    assert {e.nombre for e in est.values()} == {"UNIREFORMADA", "UNIAUTONOMA", "ESCUELA NAVAL BARRANQUILLA"}
    assert len(est["2904000177"].lecturas) == 1     # la fila del viento (sensor 0104) no cuenta


def test_ideam_lluvia_de_la_ultima_hora_y_sin_acumulado_si_no_hay_72_h():
    est = FI.parsear_estaciones(FILAS_IDEAM)
    r = FI.resumir_estacion(est["2904000176"], datetime(2026, 12, 9, 18, 59))
    assert r.reportando and r.mm_h == 1.6 and r.lecturas_hora == 2   # 17:20 queda fuera de la hora
    assert r.acumulado_72h is None and r.desde_primera == 6.6
    # con 72 h de lecturas sí hay acumulado
    e = FI.Estacion("X", "X", 11.0, -74.8, {datetime(2026, 12, 6, 18, 40): 3.0, datetime(2026, 12, 9, 18, 30): 1.0,
                                            datetime(2026, 12, 6, 18, 20): 50.0})
    assert FI.resumir_estacion(e, datetime(2026, 12, 9, 18, 59)).acumulado_72h == 4.0


def test_ideam_cada_zona_toma_la_estacion_mas_cercana_que_reporta():
    est = FI.parsear_estaciones(FILAS_IDEAM)
    z_naval = zona("ZI-02", "inundacion", 11.006, -74.786)    # pegada a la Escuela Naval, que no reporta desde 15:20
    z_auto = zona("ZD-09", "deslizamiento", 11.0, -74.825)
    out = FI.lecturas_lluvia([z_naval, z_auto], est, datetime(2026, 12, 9, 18, 59))
    assert out["ZD-09"].detalle.startswith("Estación IDEAM UNIAUTONOMA a 0,5 km")
    assert "UNIREFORMADA" in out["ZI-02"].detalle.split(";")[0]
    assert "La más cercana (ESCUELA NAVAL BARRANQUILLA) no reporta desde las 15:20 del 9 dic" in out["ZI-02"].detalle
    assert out["ZI-02"].hora == "2026-12-09T18:30-05:00"


def test_ideam_sin_estaciones_al_dia_no_da_lectura():
    est = FI.parsear_estaciones(FILAS_IDEAM)
    assert FI.lecturas_lluvia(ZONAS, est, datetime(2026, 12, 10, 9, 0)) == {}


def test_ideam_consulta_por_municipio_y_pagina():
    pedidos = []

    def manejar(req: httpx.Request) -> httpx.Response:
        pedidos.append(req.url)
        return httpx.Response(200, json=FILAS_IDEAM if req.url.params["$offset"] == "0" else [])
    p = FI.LluviaIdeam(transporte=httpx.MockTransport(manejar))
    out = asyncio.run(p.leer(ZONAS, ahora=datetime(2026, 12, 9, 18, 59, tzinfo=FI.ZONA_HORARIA)))
    assert set(out) == {z.id for z in ZONAS}
    q = pedidos[0].params
    assert q["municipio"] == "Barranquilla" and q["codigosensor"] == "0240"
    assert q["$where"] == "fechaobservacion > '2026-12-06T18:49:00'"


# --- IDEAM: alertas oficiales ---------------------------------------------------------------------------------------

def test_niveles_del_ideam():
    casos = {"ALTA": "alta", "Moderada": "moderada", "BAJA": "baja", "roja": "alta", "Naranja": "moderada",
             "amarilla": "baja", "Alerta Roja": "alta", "3": "alta", "2.0": "moderada", "1": "baja", "0": None,
             "0.0": None, "": None, "1.5": None, "otra": None}
    assert {k: FI.nivel_ideam(k) for k in casos} == casos


def test_fechas_del_ideam():
    assert FI.fecha_ideam("2/12/2026") == datetime(2026, 12, 2)
    assert FI.fecha_ideam("1/01/2026 0:00") == datetime(2026, 1, 1)
    assert FI.fecha_ideam("2026-12-02-15:31:30") == datetime(2026, 12, 2, 15, 31, 30)
    assert FI.fecha_ideam("2026-12-02-09:17") == datetime(2026, 12, 2, 9, 17)
    assert FI.fecha_ideam("2/12/2026.1") == datetime(2026, 12, 2)
    assert FI.fecha_ideam("Unnamed: 99") is None


def _lector(clase, texto, *a):
    lector = clase(*a)
    for linea in texto.splitlines():
        lector.linea(linea)
    return lector


def test_alerta_municipal_es_la_del_ultimo_boletin():
    d = _lector(FI.LectorMunicipal, DESLIZ)
    assert d.ultimo_boletin == date(2026, 12, 2) and d.alerta() == (date(2026, 12, 2), "moderada")
    i = _lector(FI.LectorMunicipal, INCEND)
    assert i.ultimo_boletin == date(2026, 12, 2) and i.alerta() is None   # salió el 1 dic, ya no el 2


def test_csv_anchos_hidrologicas_y_meteomarinas():
    h = _lector(FI.LectorAncho, HIDRO, "CODIGO", ["2904"])
    assert len(h.filas) == 1
    assert FI.estado_actual(h.filas[0]["serie"]) == ("moderada", datetime(2026, 12, 1, 23, 30, 19),
                                                     datetime(2026, 12, 2, 15, 31, 30))
    m = _lector(FI.LectorAncho, MARINA, "ID_SECTOR", FI.SECTORES_MARINOS)
    assert [f["meta"]["SECTOR"] for f in m.filas] == ["Centro del litoral Caribe", "Caribe central"]
    lluvia = dict(m.filas[0]["serie"])
    assert lluvia[datetime(2026, 12, 2)] == "baja"            # la columna repetida «2/12/2026.1» cuenta
    assert m.ultima_fecha == datetime(2026, 12, 2)


def _alertas(hoy):
    mun = {"deslizamiento": _lector(FI.LectorMunicipal, DESLIZ), "incendio": _lector(FI.LectorMunicipal, INCEND)}
    return FI.armar_alertas(ZONAS, mun, _lector(FI.LectorAncho, HIDRO, "CODIGO", ["2904"]),
                            _lector(FI.LectorAncho, MARINA, "ID_SECTOR", FI.SECTORES_MARINOS), hoy)


def test_alerta_vigente_sube_solo_en_su_tipo_de_zona():
    out = _alertas(date(2026, 12, 4))   # 2 días después del boletín
    assert out["ZD-01"].alerta_deslizamiento == "moderada" and out["ZI-01"].alerta_deslizamiento is None
    assert out["ZF-01"].alerta_incendio is None
    titulos_zi = [a["titulo"] for a in out["ZI-01"].alertas]
    assert any("río Magdalena" in t for t in titulos_zi)
    assert any("viento y oleaje" in t for t in titulos_zi)            # viento y oleaje: solo zonas de inundación
    assert not any("viento" in a["titulo"] for a in out["ZD-01"].alertas)
    assert any("Tiempo lluvioso" in a["titulo"] for a in out["ZD-01"].alertas)   # tiempo lluvioso: todas
    assert all(a["estado"] == "vigente" and a["fuente"] == "IDEAM" and a["url"].startswith("https://bart.ideam")
               for z in out.values() for a in z.alertas)
    assert "incendios: sin alerta para Barranquilla en el boletín del 2 dic" in out["ZF-01"].detalle


def test_alerta_de_mas_de_3_dias_queda_vencida_y_no_sube_el_riesgo():
    out = _alertas(date(2026, 12, 9))   # 7 días después
    assert out["ZD-01"].alerta_deslizamiento is None
    desl = [a for a in out["ZD-01"].alertas if "deslizamientos" in a["titulo"]]
    assert desl and desl[0]["estado"] == "vencida" and desl[0]["nivel"] == "moderada" and desl[0]["desde"] == "2026-12-02"
    assert "(vencida)" in out["ZD-01"].detalle
    assert FI.vencida(date(2026, 12, 6), date(2026, 12, 9)) is False
    assert FI.vencida(date(2026, 12, 5), date(2026, 12, 9)) is True


def test_alertas_ideam_en_flujo_y_por_el_tablero():
    archivos = {"alertas_deslizamientos.csv": DESLIZ, "alertas_incendios.csv": INCEND,
                "alertas_hidrologicas.csv": HIDRO, "alertas_meteomarinas.csv": MARINA}

    def manejar(req: httpx.Request) -> httpx.Response:
        nombre = req.url.path.rsplit("/", 1)[-1]
        return httpx.Response(200, content=archivos[nombre].encode("utf-8"),
                              headers={"content-type": "text/plain; charset=ISO-8859-1"})
    p = FI.AlertasIdeam(transporte=httpx.MockTransport(manejar))
    out = asyncio.run(p.leer(ZONAS, hoy=date(2026, 12, 3)))
    assert out["ZD-01"].alerta_deslizamiento == "moderada"
    t = Tablero([p])
    t.lecturas[p.clave] = {z: (time.monotonic(), l) for z, l in out.items()}   # como si acabara de leer
    s = t.senales()
    assert s["ZD-01"].alerta_deslizamiento == "moderada" and s["ZD-01"].fuente_alerta == "IDEAM: alertas oficiales"


# --- Privacidad: a los servicios solo van coordenadas de zonas o de la ciudad -------------------------------------

def test_las_consultas_solo_llevan_coordenadas_de_zonas_o_de_la_ciudad():
    d = K.cargar(K.DIR_DATOS_DEFECTO)
    zonas = info_zonas(d)
    urls: list[str] = []

    def manejar(req: httpx.Request) -> httpx.Response:
        urls.append(str(req.url))
        h, ruta = req.url.host, req.url.path
        if h == "www.datos.gov.co":
            return httpx.Response(200, json=FILAS_IDEAM)
        if h == "power.larc.nasa.gov":
            return httpx.Response(200, json=POWER)
        if h == "bart.ideam.gov.co":
            return httpx.Response(200, text={"alertas_deslizamientos.csv": DESLIZ, "alertas_incendios.csv": INCEND,
                                             "alertas_hidrologicas.csv": HIDRO}.get(ruta.rsplit("/", 1)[-1], MARINA))
        if h == "gpm1.gesdisc.eosdis.nasa.gov":
            return httpx.Response(200, text=ASCII_IMERG)
        return httpx.Response(200, text=FIRMS_VIIRS)

    tr = httpx.MockTransport(manejar)
    for p in (FN.FirmsNasa(clave_api="", transporte=tr), FN.FirmsNasa(clave_api="K", transporte=tr),
              FN.ImergNasa(token="T", transporte=tr), FN.PowerNasa(transporte=tr),
              FI.LluviaIdeam(transporte=tr), FI.AlertasIdeam(transporte=tr)):
        if isinstance(p, FI.LluviaIdeam):  # hora fija: las lecturas de prueba son del 9 de diciembre
            asyncio.run(p.leer(zonas, ahora=datetime(2026, 12, 9, 23, 59, tzinfo=timezone.utc)))
        else:
            asyncio.run(p.leer(zonas))
    assert {httpx.URL(u).host for u in urls} == {"firms.modaps.eosdis.nasa.gov", "gpm1.gesdisc.eosdis.nasa.gov",
                                                  "power.larc.nasa.gov", "www.datos.gov.co", "bart.ideam.gov.co"}
    caja = FN.caja_ciudad(zonas)
    permitidos = {round(v, 4) for z in zonas for v in (z.lat, z.lon, *z.caja)}
    permitidos |= {round(v, 4) for v in (*caja, *FN.ampliar(caja, FN.MARGEN_FOCOS_GRADOS), *FN.centro(caja))}
    de_inmuebles = {round(v, 4) for i in d.inmuebles for v in (i.lat, i.lon)}
    for u in urls:
        texto = httpx.URL(u).copy_with(query=None).path + "?" + httpx.URL(u).query.decode()
        for n in (float(x) for x in re.findall(r"-?\d+\.\d+", texto.replace("%2C", ","))):
            if 9 < abs(n) < 12 or 73 < abs(n) < 76:     # parece una latitud o longitud de la zona
                assert round(n, 4) in permitidos, (n, u)
                assert round(n, 4) not in de_inmuebles - permitidos, (n, u)
