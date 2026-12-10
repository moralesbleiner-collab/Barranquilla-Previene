"""QVAC diseña las opciones y redacta el plan de acción; el programa simula, aplica las reglas y verifica cada frase."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import carga as K  # noqa: E402
from app import modelo as MO  # noqa: E402
from app import plan as P  # noqa: E402
from app import planificador as PL  # noqa: E402


class MotorGuion:
    """Responde según el paso que se le pide (diseñar, elegir o redactar), como si fuera QVAC."""

    def __init__(self, diseno: str | None, eleccion: str | None, plan: str | None):
        self.respuestas = {PL.SISTEMA_DISENO: diseno, PL.SISTEMA: eleccion, PL.SISTEMA_PLAN: plan}
        self.estado = "listo"
        self.modelo = "MODELO_FALSO"
        self.llamadas = 0

    async def completar(self, mensajes, predict, timeout_s=None):
        self.llamadas += 1
        r = self.respuestas.get(mensajes[0]["content"])
        return r, None if r else "sin respuesta", 0.3


@pytest.fixture(scope="module")
def datos():
    return K.cargar()


def _plan(datos):
    m = MO.Modelo(datos)
    return P.planificar(datos, m, {i.id: m.evaluar(i) for i in datos.inmuebles})


def _zona(plan, tipo="inundacion"):
    return next(z for z in plan.zonas if z.zona.tipo == tipo and z.diagnostico["criticos"] and
                any(c == "CANAL" for c, _ in z.menu))


DISENO = ("1. Limpiar y mejorar | OBRA+MEJORAR+VIGILAR | Limpieza del cauce con viviendas reforzadas.\n"
          "2. Solo vigilar | VIGILAR | Control de la ocupación mientras llegan los recursos.\n"
          "3. Reasentar ya | REUBICAR_ALTA+MEJORAR+VIGILAR | Trasladar primero a las familias en amenaza alta.\n")


def test_parsear_diseno_filtra_piezas_y_repetidas():
    texto = ("1. Uno | OBRA+CANAL+MEJORAR | a\n2. Dos | MEJORAR+INVENTADA | b\n"
             "3. Tres | CANAL+MEJORAR | c\n4. Cuatro | VIGILAR | d")
    r = PL.parsear_diseno(texto, {"OBRA", "CANAL", "MEJORAR", "VIGILAR"})
    assert [x[1] for x in r] == [("CANAL", "MEJORAR"), ("MEJORAR",), ("VIGILAR",)]  # CANAL reemplaza a OBRA; sin repetidas


def test_las_reglas_de_seguridad_se_aplican_a_las_opciones_de_qvac(datos):
    plan = _plan(datos)
    z = _zona(plan)
    disenos = asyncio.run(PL.disenar(MotorGuion(DISENO, None, None), z))
    PL.aplicar_diseno(z, disenos)
    qvac = {o.nombre: o for o in z.opciones if o.origen == "qvac"}
    assert "Regla 1" in qvac["Solo vigilar"].descartada_por  # deja críticos en amenaza alta: nunca se elige
    limpiar = qvac["Limpiar y mejorar"]
    assert limpiar.piezas == ("OBRA", "MEJORAR", "VIGILAR") and limpiar.enfoque.startswith("Limpieza")
    assert limpiar.por_que.count("Simulado:") == 1
    assert any(c.medida == "comunicar" for c in limpiar.componentes)  # la comunicación va siempre
    admisibles = [o for o in z.opciones if not o.descartada_por]
    assert [o.letra for o in admisibles] == list("ABCDEFGH"[:len(admisibles)])
    assert [o.costo_horizonte_cop for o in admisibles] == sorted(o.costo_horizonte_cop for o in admisibles)
    assert z.elegida in {o.codigo for o in admisibles}


def test_nombre_que_contradice_las_piezas_se_reemplaza(datos):
    plan = _plan(datos)
    z = _zona(plan)
    texto = "1. Reasentar y vigilar | MEJORAR+VIGILAR | Se traslada a las familias en riesgo.\n"
    d = asyncio.run(PL.disenar(MotorGuion(texto, None, None), z))[0]
    assert d["nombre"] == "Mejoramiento de viviendas + Vigilancia y control urbano"
    assert d["enfoque"] == "" and "traslad" in d["motivo"]


def test_enfoque_con_palabras_deformadas_se_descarta(datos):
    plan = _plan(datos)
    z = _zona(plan)
    bien = "Limpieza del cauce y mejoramiento de viviendas, con monitoreo constante de construcciones nuevas."
    assert PL.palabra_desconocida(bien, z) is None
    mal = "Se mejoran las viviendas y se reasitan los inmuebles con obra."
    assert PL.palabra_desconocida(mal, z) == "reasitan"
    d = asyncio.run(PL.disenar(MotorGuion(f"1. Mejorar | OBRA+MEJORAR | {mal}\n", None, None), z))[0]
    assert d["enfoque"] == "" and "reasitan" in d["motivo"]
    PL.aplicar_diseno(z, [{"nombre": "Mejorar", "piezas": ["OBRA", "MEJORAR"], "enfoque": mal}])  # caché vieja
    assert all("reasitan" not in o.por_que for o in z.opciones)


def test_plan_de_accion_verifica_cada_frase(datos):
    plan = _plan(datos)
    z = next(x for x in plan.zonas if x.zona.tipo == "deslizamiento" and x.diagnostico["criticos"])
    o = z.opcion(z.elegida)
    personas = o.metricas["personas_que_salen"]
    texto = (f"OBJETIVO:\n- Sacar de riesgo crítico a {personas} personas.\n"
             "PRIMEROS 3 MESES:\n- Hacer las visitas técnicas y el control urbano.\n"
             "- Activar el plan familiar de emergencia y las alertas por lluvia.\n"
             "DE 3 A 12 MESES:\n- Ejecutar el mejoramiento estructural de las viviendas.\n"
             "- Construir los muros de contención y el drenaje de la ladera.\n"
             "- Canalizar 987654 m del arroyo.\n"
             "DE 1 A 3 AÑOS:\n- Mantener el control urbano para evitar que se construya de nuevo.\n"
             "- Garantizar la seguridad total de las familias.\n"
             "CON LA COMUNIDAD:\n- Avisar a los hogares que aceptaron notificaciones.\n"
             "CÓMO SE MIDE:\n- Inmuebles críticos que quedan.\n")
    r = asyncio.run(PL.redactar_plan(MotorGuion(None, None, texto), z))
    assert r["por"] == "qvac"
    frases = [x["texto"] for s in r["secciones"] for x in s["puntos"]]
    assert not any("987654" in f or "Garantizar" in f for f in frases)  # cifra inventada y promesa: fuera
    assert any("evitar que se construya" in f for f in frases)  # control urbano: no es una promesa
    assert {q["frase"][:9] for q in r["quitadas"]} == {"Canalizar", "Garantiza"}
    assert [s["titulo"] for s in r["secciones"]] == list(PL.SECCIONES)


def test_plan_que_copia_acciones_ajenas_cae_a_la_plantilla(datos):
    plan = _plan(datos)
    z = next(x for x in plan.zonas if x.zona.tipo == "inundacion" and x.diagnostico["criticos"]
             and not any(c.medida == "reubicar" for c in x.componentes))
    texto = ("OBJETIVO:\n- Reasentar a los hogares de la ladera.\nPRIMEROS 3 MESES:\n- Construir muros en la ladera.\n"
             "DE 3 A 12 MESES:\n- Reubicar a las familias.\n")
    r = asyncio.run(PL.redactar_plan(MotorGuion(None, None, texto), z))
    assert r["por"] == "plantilla" and "verificación" in r["motivo"] and len(r["quitadas"]) == 3
    assert all(x["de"] == "plantilla" for s in r["secciones"] for x in s["puntos"])


def test_creador_hace_los_tres_pasos_y_los_reaplica(datos, tmp_path):
    plan = _plan(datos)
    z = _zona(plan)
    motor = MotorGuion(DISENO, "OPCION: A\nRAZON: Es la opción A.", None)
    creador = PL.CreadorPlan(motor, tmp_path / "plan.json")
    assert asyncio.run(creador.decidir_zona(plan, z))
    assert any(o.origen == "qvac" for o in z.opciones)
    assert z.plan_detallado and z.plan_detallado["opcion"] == z.elegida

    nuevo = _plan(datos)
    creador2 = PL.CreadorPlan(MotorGuion(None, None, None), tmp_path / "plan.json")
    creador2.aplicar_cache(nuevo)
    z2 = next(x for x in nuevo.zonas if x.zona.id == z.zona.id)
    assert [o.nombre for o in z2.opciones] == [o.nombre for o in z.opciones] and z2.elegida == z.elegida
    assert all(x.plan_detallado for x in nuevo.zonas)  # las demás zonas: plan de plantilla
    info = creador2.info(nuevo)
    assert info["opciones_qvac"] == sum(1 for o in z2.opciones if o.origen == "qvac")
