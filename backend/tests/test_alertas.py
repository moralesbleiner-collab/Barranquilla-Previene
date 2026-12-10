"""Alertas tempranas: consentimiento, texto del SMS, enfriamiento de 120 min y respuestas de Vonage.

Ninguna prueba envía un SMS real: el envío se reemplaza por funciones falsas y conftest.py deja sin credenciales.
"""
from __future__ import annotations

import sqlite3
import sys
import threading
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import alertas_notificaciones as AL  # noqa: E402

HORA = datetime(2026, 12, 10, 15, 0, tzinfo=AL.ZONA_HORARIA)
CFG_REAL = AL.ConfigSMS(proveedor="vonage", api_key="k3y-prueba", api_secret="s3cr3t-prueba",
                        remitente="Vonage APIs", telefono_prueba="573001112233")


def _datos():
    """Una zona con tres inmuebles: crítico (2 hogares, uno sin consentimiento), alto y bajo."""
    h = lambda i, ok, tel="300***1234", canal="SMS": NS(id=i, acepta_notificaciones=ok,  # noqa: E731
                                                       telefono_enmascarado=tel, canal_contacto=canal)
    inms = [NS(id="I1", id_zona="ZX", vulnerables=2, hogares=[h("H1", True), h("H2", False)]),
            NS(id="I2", id_zona="ZX", vulnerables=0, hogares=[h("H3", True, "310***5555", "WhatsApp")]),
            NS(id="I3", id_zona="ZX", vulnerables=0, hogares=[h("H4", True)]),
            NS(id="I4", id_zona="ZY", vulnerables=0, hogares=[h("H5", True)])]
    zonas = {"ZX": NS(id="ZX", nombre="Ribera Ñuñoa - Peñón", tipo="inundacion", umbral_lluvia_mm_h=20.0),
             "ZY": NS(id="ZY", nombre="Otra", tipo="deslizamiento", umbral_lluvia_mm_h=15.0)}
    evs = {"I1": NS(nivel="critico"), "I2": NS(nivel="alto"), "I3": NS(nivel="bajo"), "I4": NS(nivel="alto")}
    return NS(zonas=zonas, inmuebles=inms), evs


class FalsoVonage:
    def __init__(self, respuesta="ok"):
        self.llamadas, self.respuesta = [], respuesta

    def __call__(self, cfg, destino, texto):
        self.llamadas.append((destino, texto))
        if self.respuesta == "ok":
            return {"modo": "real", "destino": AL.enmascarar(destino), "message_id": f"MSG-{len(self.llamadas)}"}
        return {"modo": "simulado", "destino": AL.enmascarar(destino), "message_id": None, "motivo": "falló"}


def _motor(cfg=CFG_REAL, envio=None, push=None):
    con = sqlite3.connect(":memory:", check_same_thread=False)
    con.row_factory = sqlite3.Row
    almacen = AL.Almacen(con, threading.Lock())
    envio = envio or FalsoVonage()
    refugio = {"nombre": "Colegio San José de la Peña", "lat": 11.0, "lon": -74.8}
    return AL.MotorAlertas(almacen, config=lambda: cfg, enviar_sms=envio, refugio_de=lambda d, z: refugio,
                           push=push), envio


# 1. Consentimiento -------------------------------------------------------------------------------------------

def test_solo_hogares_que_autorizaron_y_primero_criticos():
    datos, evs = _datos()
    elegibles, excluidos = AL.MotorAlertas.destinatarios(datos, evs, "ZX")
    assert [h["id_hogar"] for h in elegibles] == ["H1", "H3", "H4"]  # crítico, alto, bajo; H2 fuera
    assert excluidos == 1
    motor, envio = _motor()
    r = motor.despachar(datos, evs, "ZX", ahora=HORA)
    assert r["enviados_simulados_dataset"] == 3 and r["excluidos_sin_consentimiento"] == 1
    assert len(envio.llamadas) == 1  # un solo SMS real: al número de prueba, nunca a hogares del dataset
    assert envio.llamadas[0][0] == CFG_REAL.telefono_prueba


def test_hogares_reales_del_reto_sin_consentimiento_quedan_fuera():
    import app.main as M
    s = M.estado()
    for zona in s.datos.zonas:
        elegibles, excluidos = AL.MotorAlertas.destinatarios(s.datos, s.antes, zona)
        ids = {h["id_hogar"] for h in elegibles}
        hogares = [h for i in s.datos.inmuebles if i.id_zona == zona for h in i.hogares]
        assert ids == {h.id for h in hogares if h.acepta_notificaciones is True}
        assert excluidos == sum(1 for h in hogares if h.acepta_notificaciones is not True)
    elegibles, _ = AL.MotorAlertas.destinatarios(s.datos, s.antes, "ZI-01")
    assert len(elegibles) == 106  # los 106 hogares de ZI-01 que autorizaron


# 2. Texto del SMS --------------------------------------------------------------------------------------------

def test_sms_en_ascii_y_con_145_caracteres_como_maximo():
    t = AL.texto_sms("Inundación por lluvia fuerte 🌧️", "ZX Ribera Ñuñoa – Peñón del Río Magdalena y alrededores",
                     "Institución Educativa Distrital María Auxiliadora de la Peña sede principal número dos",
                     zona_corta="ZX")
    assert t.isascii() and len(t) <= AL.MAX_SMS
    assert t.startswith("ALERTA Barranquilla Previene: Inundacion por lluvia fuerte en ")
    assert "Evacua hacia Institucion Educativa" in t and t.endswith("Emergencias: 123")
    assert AL.ascii_sms("Ñandú, acción ✅") == "Nandu, accion"
    corto = AL.texto_sms("Riesgo", "ZY", "Parque")
    assert corto == "ALERTA Barranquilla Previene: Riesgo en ZY. Evacua hacia Parque. Emergencias: 123"


def test_sms_de_todas_las_zonas_del_reto_cumple_el_formato():
    import app.main as M
    s = M.estado()
    motor, _ = _motor()
    for zona in s.datos.zonas:
        v = motor.vista_previa(s.datos, s.antes, zona)
        assert v["sms"]["ascii"] and v["sms"]["caracteres"] <= AL.MAX_SMS, v["sms"]
        assert "Evacua hacia" in v["sms"]["texto"] and v["sms"]["texto"].endswith("Emergencias: 123")


def test_telefonos_siempre_enmascarados():
    assert AL.enmascarar("573009998877") == "57300***8877"
    assert AL.enmascarar("+57 300 999 8877") == "57300***8877"
    assert AL.enmascarar("314***6696") == "314***6696"
    datos, evs = _datos()
    motor, _ = _motor()
    r = motor.despachar(datos, evs, "ZX", ahora=HORA)
    assert r["enviados_reales_vonage"][0]["destino"] == "57300***2233"
    assert "573001112233" not in repr(r) and "573001112233" not in repr(motor.almacen.despachos())


# 3. Enfriamiento de 120 minutos ------------------------------------------------------------------------------

def test_enfriamiento_bloquea_automaticos_repetidos_y_no_los_manuales():
    datos, evs = _datos()
    motor, envio = _motor()
    a = motor.despachar(datos, evs, "ZX", disparo="automatico", ahora=HORA)
    assert len(a["enviados_reales_vonage"]) == 1 and a["enviados_simulados_dataset"] == 3
    b = motor.despachar(datos, evs, "ZX", disparo="automatico", ahora=HORA + timedelta(minutes=119))
    assert b["enviados_reales_vonage"] == [] and b["enviados_simulados_dataset"] == 0
    assert b["omitidos_por_enfriamiento"] == 3 and len(envio.llamadas) == 1
    # Otra zona no comparte la espera
    c = motor.despachar(datos, evs, "ZY", disparo="automatico", ahora=HORA + timedelta(minutes=5))
    assert len(c["enviados_reales_vonage"]) == 1
    # Manual de la alcaldía: sin espera
    m = motor.despachar(datos, evs, "ZX", disparo="manual", ahora=HORA + timedelta(minutes=10))
    assert len(m["enviados_reales_vonage"]) == 1 and m["enviados_simulados_dataset"] == 3
    # Pasados 120 minutos desde el último envío, el automático vuelve a salir
    d = motor.despachar(datos, evs, "ZX", disparo="automatico", ahora=HORA + timedelta(minutes=10 + 121))
    assert len(d["enviados_reales_vonage"]) == 1 and d["enviados_simulados_dataset"] == 3


def test_matriz_de_lluvia_preventiva_emergencia_y_normalizacion():
    datos, evs = _datos()
    motor, envio = _motor()
    assert AL.nivel_por_lluvia(14.9, 20) == 0 and AL.nivel_por_lluvia(15, 20) == 1
    assert AL.nivel_por_lluvia(19.9, 20) == 1 and AL.nivel_por_lluvia(20, 20) == 2
    p = motor.evaluar_lluvia(datos, evs, "ZX", 16.0, HORA)
    assert p["nivel"] == 1 and p["sms"] is None and envio.llamadas == []  # preventiva: sin SMS
    assert motor.evaluar_lluvia(datos, evs, "ZX", 17.0, HORA + timedelta(minutes=5)) is None  # ya avisada
    e = motor.evaluar_lluvia(datos, evs, "ZX", 25.0, HORA + timedelta(minutes=10))
    assert e["nivel"] == 2 and e["disparo"] == "automatico" and len(envio.llamadas) == 1
    assert motor.evaluar_lluvia(datos, evs, "ZX", 30.0, HORA + timedelta(minutes=15)) is None
    assert motor.evaluar_lluvia(datos, evs, "ZX", 12.0, HORA + timedelta(minutes=20)) is None  # empieza a bajar
    assert motor.evaluar_lluvia(datos, evs, "ZX", 10.0, HORA + timedelta(minutes=45)) is None  # 25 min bajo
    n = motor.evaluar_lluvia(datos, evs, "ZX", 8.0, HORA + timedelta(minutes=50))  # 30 min bajo el umbral
    assert n["nivel"] == 3 and n["nombre_nivel"] == "Normalizada"
    assert motor.almacen.activas(zona="ZX") == []
    assert motor.evaluar_lluvia(datos, evs, "ZX", None, HORA + timedelta(minutes=55)) is None


# 4. Vonage ---------------------------------------------------------------------------------------------------

def test_parseo_de_respuestas_de_vonage():
    ok = {"message-count": "1", "messages": [{"to": "573001112233", "message-id": "0A0000000123ABCD1",
                                              "status": "0", "remaining-balance": "3.14"}]}
    assert AL.parsear_vonage(ok) == {"ok": True, "message_id": "0A0000000123ABCD1", "estado": "0", "error": None,
                                     "partes": 1}
    mal = {"message-count": "1", "messages": [{"status": "29", "error-text": "Non White-listed Destination"}]}
    r = AL.parsear_vonage(mal)
    assert not r["ok"] and r["estado"] == "29" and "White-listed" in r["error"]
    assert not AL.parsear_vonage({})["ok"] and not AL.parsear_vonage(None)["ok"]
    assert not AL.parsear_vonage({"messages": "basura"})["ok"]


def test_envio_vonage_con_respaldo_seguro():
    llamadas = []

    def post_ok(url, datos):
        llamadas.append((url, datos))
        return {"message-count": "1", "messages": [{"status": "0", "message-id": "ID-1"}]}

    r = AL.enviar_vonage(CFG_REAL, "573001112233", "Alerta de prueba en Peñón", post=post_ok)
    assert r == {"modo": "real", "destino": "57300***2233", "message_id": "ID-1", "motivo": None}
    url, datos = llamadas[0]
    assert url == "https://rest.nexmo.com/sms/json" and datos["text"] == "Alerta de prueba en Penon"
    assert set(datos) == {"api_key", "api_secret", "from", "to", "text"} and datos["to"] == "573001112233"

    def post_falla(url, datos):
        raise TimeoutError("sin red")

    r = AL.enviar_vonage(CFG_REAL, "573001112233", "x", post=post_falla)
    assert r["modo"] == "simulado" and "TimeoutError" in r["motivo"]
    r = AL.enviar_vonage(CFG_REAL, "573001112233", "x",
                         post=lambda u, d: {"messages": [{"status": "9", "error-text": "Partner quota exceeded"}]})
    assert r["modo"] == "simulado" and "quota" in r["motivo"]
    sin = AL.ConfigSMS(proveedor="vonage", api_key="", api_secret="", telefono_prueba="573001112233")
    r = AL.enviar_vonage(sin, "573001112233", "x", post=post_falla)
    assert r["modo"] == "simulado" and "Sin credenciales" in r["motivo"]
    ejemplo = AL.ConfigSMS(proveedor="vonage", api_key="tu_api_key_vonage", api_secret="tu_api_secret_vonage",
                           telefono_prueba="573001112233")
    assert not ejemplo.credenciales and ejemplo.modo == "simulado"


def test_despacho_sigue_simulado_si_vonage_falla():
    datos, evs = _datos()
    motor, envio = _motor(envio=FalsoVonage(respuesta="falla"))
    r = motor.despachar(datos, evs, "ZX", ahora=HORA)
    assert r["enviados_reales_vonage"] == [] and r["enviados_simulados_dataset"] == 3 and r["notas"] == ["falló"]
    sin = AL.ConfigSMS()
    motor2, envio2 = _motor(cfg=sin)
    r = motor2.despachar(datos, evs, "ZX", ahora=HORA)
    assert envio2.llamadas == [] and r["enviados_simulados_dataset"] == 3 and r["sms_config"]["modo"] == "simulado"


# API ---------------------------------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def cliente():
    from fastapi.testclient import TestClient

    import app.main as M

    mp = pytest.MonkeyPatch()
    mp.setenv("PREVIENE_OPERACION", ":memory:")
    M.operacion.cache_clear()
    M.alertas.cache_clear()
    c = TestClient(M.app)
    tf = c.post("/api/sesion", json={"clave": "previene-demo-2026"}).json()["token"]
    tc = c.post("/api/sesion", json={"clave": "campo-demo-2026", "nombre": "Prueba"}).json()["token"]
    yield c, {"Authorization": f"Bearer {tf}"}, {"Authorization": f"Bearer {tc}"}
    M.operacion.cache_clear()
    M.alertas.cache_clear()
    mp.undo()


def test_api_despacho_solo_alcaldia_y_bandeja_publica_sin_datos_de_hogares(cliente):
    c, fun, campo = cliente
    for h in ({}, campo):
        assert c.post("/api/alertas/despachar", json={"zona": "ZI-01"}, headers=h).status_code == 401
        assert c.get("/api/alertas/vista-previa?zona=ZI-01", headers=h).status_code == 401
        assert c.get("/api/funcionario/alertas/despachos", headers=h).status_code == 401
    v = c.get("/api/alertas/vista-previa?zona=ZI-01", headers=fun).json()
    assert v["elegibles"] == 106 and v["sms"]["caracteres"] <= 145 and v["sms_config"]["modo"] == "simulado"
    r = c.post("/api/alertas/despachar", json={"zona": "ZI-01"}, headers=fun).json()
    assert r["enviados_reales_vonage"] == [] and r["enviados_simulados_dataset"] == 106
    assert r["excluidos_sin_consentimiento"] == v["excluidos_sin_consentimiento"] > 0
    assert all("***" in t for t in r["telefonos_muestra"])
    d = c.get("/api/funcionario/alertas/despachos", headers=fun).json()
    assert {x["canal"] for x in d[:2]} == {"SMS Vonage", "Push"} and d[0]["disparo"] == "manual"
    b = c.get("/api/ciudadano/notificaciones?dispositivo=prueba-123456").json()
    assert b["no_leidas"] >= 1 and b["alertas"][0]["zona"] == "ZI-01" and b["alertas"][0]["nivel"] == 2
    texto = repr(b)
    assert "id_hogar" not in texto and "telefono" not in texto and "***" not in texto
    ids = [a["id"] for a in b["alertas"]]
    assert c.post("/api/ciudadano/notificaciones/leer", json={"dispositivo": "prueba-123456", "ids": ids}).status_code == 200
    assert c.get("/api/ciudadano/notificaciones?dispositivo=prueba-123456").json()["no_leidas"] == 0
    cfg = c.get("/api/config").json()["alertas"]
    assert cfg["modo"] == "simulado" and set(cfg) == {"sms", "modo"}


def test_reporte_validado_preventiva_y_atendido_normaliza_y_campo_emergencia():
    datos, evs = _datos()
    enviadas = []
    motor, envio = _motor(push=lambda a: enviadas.append(a) or {"enviadas": 1})
    rep = {"codigo": "R-1", "lat": 11.00049, "lon": -74.80031, "tipo": "encharcamiento", "nombre_tipo": "Arroyo o agua",
           "urgente": True}
    p = motor.reporte_validado(datos, evs, rep, "ZX")
    assert p["nivel"] == 1 and p["sms"] is None and envio.llamadas == []  # preventiva: push y bandeja, sin SMS
    assert p["alerta"]["punto"] == {"lat": 11.0, "lon": -74.8}  # punto redondeado (~100 m), para el radio de 200 m
    assert motor.reporte_validado(datos, evs, rep, "ZX") is None  # no se repite
    n = motor.reporte_atendido(datos, evs, rep, "ZX")
    assert n["nivel"] == 3 and motor.almacen.activas(origen="reporte") == []
    c = motor.evento_campo(datos, evs, "ZX")
    assert c["nivel"] == 2 and c["disparo"] == "campo" and len(envio.llamadas) == 1
    assert c["sms"]["texto"].isascii() and "Evento critico confirmado en campo" in c["sms"]["texto"]
    assert [a["nivel"] for a in enviadas] == [1, 3, 2]
    b = motor.bandeja(datos, "dispositivo-1")
    assert {a["nivel"] for a in b["alertas"]} == {1, 2, 3} and "telefono" not in repr(b)
