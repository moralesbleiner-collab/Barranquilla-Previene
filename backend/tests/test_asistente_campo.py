"""Asistente de campo (chat en /campo): intenciones, confirmación de cambios, reglas de evidencia y privacidad."""
from __future__ import annotations

import asyncio
import json
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import asistente_campo as AC  # noqa: E402
from app import operacion as O  # noqa: E402

AHORA = "2026-12-09T10:00:00-05:00"
ANA = "Ana Campo"


def plan(nombre: str, acciones: list[tuple[str, str, str | None, str | None]]) -> dict:
    secciones: dict[str, list] = {}
    for seccion, texto, responsable, evidencia in acciones:
        secciones.setdefault(seccion, []).append({"texto": texto, "responsable": responsable, "evidencia": evidencia})
    return {"nombre_zona": nombre, "tipo": "remocion",
            "secciones": [{"titulo": "OBJETIVO", "puntos": [{"texto": "Reducir el riesgo"}]},
                          *({"titulo": s, "puntos": p} for s, p in secciones.items())],
            "guia": {"familias": ["Revisar grietas"], "por_confirmar": []}}


PLAN_1 = plan("Ladera de prueba", [
    ("PRIMEROS 3 MESES", "Limpiar el cauce del arroyo de la calle 5", "Secretaría de Obras", "Foto del cauce limpio"),
    ("PRIMEROS 3 MESES", "Revisar los muros de contención", "Gestión del Riesgo", None),
    ("CON LA COMUNIDAD", "Reunión con la junta; el líder deja su número 3001234567", "Gestión Social", "Acta"),
])
PLAN_2 = plan("Barrio del arroyo", [("PRIMEROS 3 MESES", "Instalar sensores de nivel", "Secretaría de Obras", None)])


class MotorFalso:
    """QVAC de mentira: devuelve el texto fijado (o None, como si estuviera cargando)."""

    def __init__(self, respuesta: str | None = None):
        self.respuesta, self.llamadas = respuesta, 0

    async def completar(self, mensajes, predict, timeout_s=None):
        self.llamadas += 1
        if self.respuesta is None:
            return None, "QVAC cargando", 0.0
        return self.respuesta, None, 0.2


@pytest.fixture()
def op(tmp_path):
    o = O.Operacion(tmp_path / "operacion.sqlite")
    o.seguimiento.enviar("ZI-01", PLAN_1, "Alcaldía", AHORA)
    return o


def asistente(op, motor=None) -> AC.AsistenteCampo:
    return AC.AsistenteCampo(op.seguimiento, motor, op.registrar, ahora=lambda: AHORA)


def decir(a: AC.AsistenteCampo, texto: str = "", **kw) -> dict:
    return asyncio.run(a.responder(ANA, texto, **kw))


def confirmacion(r: dict) -> dict:
    return next(s["confirmar"] for s in r["acciones_sugeridas"] if s["tipo"] == "confirmar")


def ids(op) -> list[int]:
    return [t["id"] for t in op.seguimiento.plan("ZI-01")["tareas"]]


# --- Interpretación por reglas ----------------------------------------------------------------------------------

@pytest.mark.parametrize("texto, intencion, numero, estado, zona, nota", [
    ("¿Qué me falta en ZI-01?", "pendientes", None, None, "ZI-01", ""),
    ("¿qué hago primero?", "siguiente", None, None, None, ""),
    ("¿Cuál es la siguiente acción?", "siguiente", None, None, None, ""),
    ("marca la 3 como hecha: limpiamos el cauce", "cambiar_estado", 3, "hecha", None, "Limpiamos el cauce"),
    ("la 2 está bloqueada porque no hay material", "cambiar_estado", 2, "bloqueada", None, "No hay material"),
    ("terminamos la 1, se limpiaron 2 cauces", "cambiar_estado", 1, "hecha", None, "Se limpiaron 2 cauces"),
    ("empecé la tres", "cambiar_estado", 3, "en_curso", None, ""),
    ("La 2 en curso en ZI-01", "cambiar_estado", 2, "en_curso", "ZI-01", ""),
    ("resumen de mi avance", "resumen", None, None, None, ""),
    ("¿qué es la 2?", "detalle", 2, None, None, ""),
    ("¿la 3 está hecha?", "detalle", 3, None, None, ""),
    ("3", "detalle", 3, None, None, ""),
    ("¿qué está bloqueado?", "bloqueadas", None, None, None, ""),
    ("ayuda", "ayuda", None, None, None, ""),
])
def test_reglas(texto, intencion, numero, estado, zona, nota):
    i = AC.por_reglas(texto, {"ZI-01", "ZI-02"})
    assert (i.intencion, i.numero, i.estado, i.zona, i.nota, i.por) == (intencion, numero, estado, zona, nota, "reglas")


def test_frase_sin_sentido_no_la_entienden_las_reglas():
    assert AC.por_reglas("el perro de mi vecino ladra mucho", {"ZI-01"}) is None


# --- Consultas --------------------------------------------------------------------------------------------------

def test_que_me_falta_y_que_hago_primero(op):
    a = asistente(op)
    r = decir(a, "¿Qué me falta en ZI-01?")
    assert r["intencion"] == "pendientes" and r["zona"] == "ZI-01" and r["interpretado_por"] == "reglas"
    assert r["respuesta"].startswith("En ZI-01 te faltan 3 de 3 acciones:")
    assert "1. [Pendiente] Limpiar el cauce" in r["respuesta"] and "Reducir el riesgo" not in r["respuesta"]
    r = decir(a, "¿qué hago primero?")  # una sola zona enviada: no hace falta decirla
    assert "Empieza por la 1" in r["respuesta"] and "Responsable sugerido: Secretaría de Obras" in r["respuesta"]
    assert "Evidencia que pide la guía: Foto del cauce limpio" in r["respuesta"]
    assert r["tarea_id"] == ids(op)[0]
    assert any(s["texto"] == "La 1 en curso" for s in r["acciones_sugeridas"])
    # Lo empezado va primero.
    op.seguimiento.actualizar(ids(op)[1], "en_curso", "", [], ANA, AHORA)
    assert "Sigue con la 2, que ya está en curso" in decir(a, "¿Cuál es la siguiente acción?")["respuesta"]


def test_detalle_resumen_y_planes(op):
    a = asistente(op)
    r = decir(a, "¿qué es la 2?")
    assert r["respuesta"].startswith("La 2 de ZI-01 (primeros 3 meses): «Revisar los muros de contención».")
    assert {s["texto"] for s in r["acciones_sugeridas"]} == {"La 2 en curso", "La 2 hecha", "La 2 bloqueada"}
    assert "no hay una acción 9" in decir(a, "¿qué es la 9?")["respuesta"]
    op.seguimiento.actualizar(ids(op)[0], "hecha", "Listo", [], ANA, AHORA)
    op.seguimiento.actualizar(ids(op)[1], "bloqueada", "Sin material", [], "Otra Persona", AHORA)
    r = decir(a, "resumen de mi avance")
    assert "ZI-01 · Ladera de prueba: 1 de 3 hechas, 1 bloqueada (con bloqueos)" in r["respuesta"]
    assert "Tú registraste 1 cambio" in r["respuesta"] and "Otra Persona" not in r["respuesta"]
    r = decir(a, "¿qué está bloqueado?")
    assert "2. [Bloqueada] Revisar los muros" in r["respuesta"] and "motivo: Sin material" in r["respuesta"]


def test_con_varias_zonas_pregunta_cual(op):
    op.seguimiento.enviar("ZI-02", PLAN_2, "Alcaldía", AHORA)
    a = asistente(op)
    r = decir(a, "¿qué hago primero?")
    assert r["respuesta"].startswith("¿De qué zona?") and len(r["acciones_sugeridas"]) == 2
    assert "Instalar sensores" in decir(a, "¿qué hago primero?", zona="ZI-02")["respuesta"]
    assert "Instalar sensores" in decir(a, "¿Qué me falta en zi-02?", zona="ZI-01")["respuesta"]  # la frase manda
    r = decir(a, "¿qué planes tengo?")
    assert r["intencion"] == "planes" and "ZI-01" in r["respuesta"] and "ZI-02" in r["respuesta"]


def test_texto_desconocido_recibe_ayuda(op):
    motor = MotorFalso(None)  # QVAC cargando: solo reglas
    r = decir(asistente(op, motor), "el perro de mi vecino ladra mucho")
    assert r["respuesta"].startswith("No te entendí bien. Puedo ayudarte")
    assert "¿qué me falta en ZI-01?" in r["respuesta"] and r["interpretado_por"] == "reglas"
    assert motor.llamadas == 1 and len(r["acciones_sugeridas"]) >= 2


def test_sin_planes_enviados(tmp_path):
    a = AC.AsistenteCampo(O.Operacion(tmp_path / "op.sqlite").seguimiento)
    assert "todavía no ha enviado planes" in decir(a, "¿qué me falta?")["respuesta"]


# --- Cambios con confirmación -----------------------------------------------------------------------------------

def test_nada_cambia_sin_confirmar(op):
    a = asistente(op)
    t3 = ids(op)[2]
    r = decir(a, "marca la 3 como hecha: hicimos la reunión")
    assert r["respuesta"].startswith("¿Confirmas? La 3 de ZI-01")
    assert "pasa de Pendiente a Hecha, con la nota: «Hicimos la reunión»" in r["respuesta"]
    assert [s["tipo"] for s in r["acciones_sugeridas"]] == ["confirmar", "cancelar"]
    assert op.seguimiento.tarea(t3)["estado"] == "pendiente" and r["cambio_aplicado"] is None
    c = decir(a, confirmar=confirmacion(r))
    assert c["cambio_aplicado"] == {"tarea_id": t3, "zona": "ZI-01", "numero": 3, "estado": "hecha",
                                    "estado_nombre": "Hecha", "nota": "Hicimos la reunión"}
    assert c["respuesta"] == "Listo: la 3 de ZI-01 quedó hecha. Van 1 de 3 hechas."
    t = op.seguimiento.tarea(t3)
    assert t["estado"] == "hecha" and t["actualizado_por"] == ANA
    assert op.seguimiento.plan("ZI-01")["historial"][0]["por"] == ANA
    assert any(b["accion"] == "avance_plan_campo" and b["persona"] == ANA for b in op.bitacora())
    # Confirmar dos veces la misma propuesta no repite el cambio: la acción ya cambió.
    otra = decir(a, confirmar=confirmacion(r))
    assert otra["cambio_aplicado"] is None and "cambió mientras tanto" in otra["respuesta"]


def test_cancelar(op):
    a = asistente(op)
    decir(a, "la 2 en curso")
    r = decir(a, "no")
    assert r["respuesta"] == "Listo, no cambié nada." and op.seguimiento.tarea(ids(op)[1])["estado"] == "pendiente"


def test_hecha_sin_evidencia_pide_la_nota(op):
    a = asistente(op)
    t1 = ids(op)[0]
    r = decir(a, "la 1 hecha")
    assert "necesito una nota de lo que se hizo" in r["respuesta"] and "foto del cauce limpio" in r["respuesta"]
    assert r["espera"] == {"tarea_id": t1, "estado": "hecha"}
    assert not any(s["tipo"] == "confirmar" for s in r["acciones_sugeridas"])
    r = decir(a, "falta poco, se sacaron 3 bultos de basura", espera=r["espera"])  # la siguiente frase es la nota
    assert "con la nota: «falta poco, se sacaron 3 bultos de basura»" in r["respuesta"]
    assert decir(a, confirmar=confirmacion(r))["cambio_aplicado"]["estado"] == "hecha"
    # Con una foto ya puesta en la acción, no hace falta nota.
    t2 = ids(op)[1]
    from tests.test_fotos import jpeg_de_prueba
    from app import fotos as FT
    op.seguimiento.actualizar(t2, "en_curso", "", [FT.limpiar_jpeg(jpeg_de_prueba())], ANA, AHORA)
    r = decir(a, "la 2 hecha")
    assert r["respuesta"].startswith("¿Confirmas?") and confirmacion(r)["nota"] == ""


def test_bloqueada_pide_el_motivo(op):
    a = asistente(op)
    t2 = ids(op)[1]
    r = decir(a, "la 2 está bloqueada")
    assert "¿Qué está frenando la 2" in r["respuesta"] and r["espera"] == {"tarea_id": t2, "estado": "bloqueada"}
    r = decir(a, "no ha llegado el cemento", espera=r["espera"])
    assert "pasa de Pendiente a Bloqueada, con la nota: «no ha llegado el cemento»" in r["respuesta"]
    decir(a, confirmar=confirmacion(r))
    assert op.seguimiento.tarea(t2)["estado"] == "bloqueada"
    assert "ya está bloqueada" in decir(a, "la 2 bloqueada")["respuesta"]  # ya lo está y no hay motivo nuevo


def test_confirmacion_manipulada_respeta_las_reglas(op):
    a = asistente(op)
    t1 = ids(op)[0]
    r = decir(a, confirmar={"tarea_id": t1, "estado": "hecha", "nota": ""})  # sin pasar por la propuesta
    assert r["cambio_aplicado"] is None and "necesito una nota" in r["respuesta"]
    assert decir(a, confirmar={"tarea_id": "1; DROP", "estado": "hecha"})["respuesta"].startswith("No pude leer")
    assert decir(a, confirmar={"tarea_id": 99999, "estado": "hecha", "nota": "x"})["cambio_aplicado"] is None
    assert op.seguimiento.tarea(t1)["estado"] == "pendiente"


def test_accion_elegida_como_contexto(op):
    a = asistente(op)
    t3 = ids(op)[2]
    r = decir(a, "márcala en curso", tarea_id=t3)
    assert r["respuesta"].startswith("¿Confirmas? La 3 de ZI-01") and confirmacion(r)["estado"] == "en_curso"


# --- QVAC solo clasifica ----------------------------------------------------------------------------------------

def test_qvac_clasifica_cuando_las_reglas_no_bastan(op):
    motor = MotorFalso('{"intencion": "cambiar_estado", "numero": 2, "estado": "hecha", "zona": null, '
                       '"nota": "los muros están bien"}')
    a = asistente(op, motor)
    r = decir(a, "oiga, ya revisé lo de la 2 y los muros están bien")
    assert r["interpretado_por"] == "qvac" and motor.llamadas == 1
    assert "La 2 de ZI-01" in r["respuesta"] and "«los muros están bien»" in r["respuesta"]
    assert op.seguimiento.tarea(ids(op)[1])["estado"] == "pendiente"  # también pide confirmar
    # Las reglas van primero: si entienden, QVAC no se usa.
    decir(a, "¿qué hago primero?")
    assert motor.llamadas == 1


@pytest.mark.parametrize("salida", [
    '{"intencion": "cambiar_estado", "numero": 7, "estado": "hecha", "zona": null, "nota": null}',   # número inventado
    '{"intencion": "borrar_todo", "numero": null, "estado": null, "zona": null, "nota": null}',      # fuera de la lista
    '{"intencion": "cambiar_estado", "numero": 2, "estado": "cerrada", "zona": null, "nota": null}',  # estado inventado
    'no sé', None,
])
def test_qvac_no_valido_cae_en_la_ayuda(op, salida):
    r = decir(asistente(op, MotorFalso(salida)), "oiga, lo de la 2 ya mismo")
    assert r["interpretado_por"] == "reglas" and r["respuesta"].startswith("No te entendí bien")


def test_qvac_no_escribe_la_nota_ni_la_zona():
    i = AC.validar_qvac({"intencion": "cambiar_estado", "numero": 2, "estado": "hecha", "zona": "ZI-09",
                         "nota": "se terminó con éxito"}, "oiga la 2 ya quedó", {"ZI-01", "ZI-09"})
    assert i.nota == "" and i.zona is None and i.numero == 2


# --- Privacidad -------------------------------------------------------------------------------------------------

def test_ninguna_respuesta_lleva_datos_personales(op):
    op.seguimiento.actualizar(ids(op)[1], "bloqueada", "El señor Pérez, cc 1.234.567.890, cel 3109876543", [],
                              "Otra Persona", AHORA)
    a = asistente(op)
    salidas = [decir(a, t) for t in ("¿Qué me falta en ZI-01?", "¿qué es la 3?", "¿qué es la 2?", "¿qué está bloqueado?",
                                     "resumen de mi avance", "¿qué hago primero?", "hola")]
    r = decir(a, "la 1 hecha: hablamos con don José al 300 765 4321")
    salidas += [r, decir(a, confirmar=confirmacion(r))]
    todo = json.dumps(salidas, ensure_ascii=False)
    for prohibido in ("HOG-", "INM-", "sisben", "SISBÉN", "telefono", "3001234567", "3109876543", "765 4321",
                      "1.234.567", "Otra Persona"):
        assert prohibido not in todo
    assert not re.search(r"(?<!\d)3\d{2}[\s-]?\d{3}[\s-]?\d{4}(?!\d)", todo)
    assert "Quité 1 dato personal de la nota" in r["respuesta"]
    assert "4321" not in op.seguimiento.tarea(ids(op)[0])["nota"]


# --- Ruta -------------------------------------------------------------------------------------------------------

def test_ruta(op):
    from fastapi import FastAPI, Header, HTTPException
    from fastapi.testclient import TestClient

    from app import rutas_asistente

    def solo_campo(x_rol: str | None = Header(default=None)) -> str:
        if x_rol != "campo":
            raise HTTPException(401, "Esta información requiere una sesión del equipo de campo.")
        return x_rol

    def quien(x_nombre: str | None = Header(default=None)) -> str:
        return x_nombre or ""

    app = FastAPI()
    app.include_router(rutas_asistente.crear_router(solo_campo, quien, lambda: op.seguimiento, MotorFalso(None),
                                                    registrar=op.registrar))
    c = TestClient(app)
    H = {"X-Rol": "campo", "X-Nombre": "Ana Campo"}
    assert c.post("/api/campo/asistente", json={"texto": "hola"}).status_code == 401
    assert c.post("/api/campo/asistente", headers={"X-Rol": "funcionario"}, json={"texto": "hola"}).status_code == 401
    assert c.post("/api/campo/asistente", headers=H, json={"texto": "  "}).status_code == 422
    r = c.post("/api/campo/asistente", headers=H, json={"texto": "la 2 en curso", "zona": "ZI-01"}).json()
    assert set(r) >= {"respuesta", "acciones_sugeridas", "cambio_aplicado", "interpretado_por"}
    r = c.post("/api/campo/asistente", headers=H, json={"confirmar": confirmacion(r)}).json()
    assert r["cambio_aplicado"]["estado"] == "en_curso"
    assert op.seguimiento.tarea(ids(op)[1])["actualizado_por"] == "Ana Campo"
