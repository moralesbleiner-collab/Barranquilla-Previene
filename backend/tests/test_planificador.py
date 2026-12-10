"""El modelo QVAC crea el plan: opciones simuladas, reglas de seguridad, verificación de la respuesta y caché."""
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


class MotorFalso:
    """Responde siempre el mismo texto, como si fuera QVAC."""

    def __init__(self, respuesta: str | None):
        self.respuesta = respuesta
        self.estado = "listo"
        self.modelo = "MODELO_FALSO"
        self.llamadas = 0

    async def completar(self, mensajes, predict, timeout_s=None):
        self.llamadas += 1
        return self.respuesta, None if self.respuesta else "sin respuesta", 0.4


@pytest.fixture(scope="module")
def datos():
    return K.cargar()


def _plan(datos):
    m = MO.Modelo(datos)
    antes = {i.id: m.evaluar(i) for i in datos.inmuebles}
    return P.planificar(datos, m, antes)


@pytest.fixture()
def plan(datos):
    return _plan(datos)


def _zona_con_eleccion(plan, codigo: str) -> P.PlanZona:
    return next(z for z in plan.zonas if z.opcion(codigo) and not z.opcion(codigo).descartada_por
                and len([o for o in z.opciones if not o.descartada_por]) > 1)


def test_cada_zona_tiene_opciones_y_la_regla_elige_una_admisible(plan):
    for z in plan.zonas:
        admisibles = [o for o in z.opciones if not o.descartada_por]
        assert admisibles and [o.letra for o in admisibles] == list("ABCDEFGH"[:len(admisibles)])
        assert all(o.letra == "" for o in z.opciones if o.descartada_por)
        assert z.elegida in {o.codigo for o in admisibles}
        assert z.decision.por == "regla"
        assert any(c.medida == "comunicar" for o in admisibles for c in o.componentes)


def test_reglas_de_seguridad(plan):
    for z in plan.zonas:
        admisibles = [o for o in z.opciones if not o.descartada_por]
        mejor = min(o.metricas["criticos_quedan"] for o in z.opciones)
        # Regla 1 y 2: ninguna admisible deja más críticos que la mejor opción.
        assert all(o.metricas["criticos_quedan"] == mejor for o in admisibles)
        # Regla 3: con riesgo alto o construcciones nuevas, «solo comunicar» queda descartada.
        if z.diagnostico["altos"] or z.diagnostico["construcciones_nuevas"]:
            assert all(o.codigo != "comunicar" for o in admisibles)
        # Solo se reubica a hogares de críticos con amenaza alta de inundación o deslizamiento.
        for o in admisibles:
            for k in o.reubicados:
                assert z.antes[k].nivel == "critico"
                assert z.zona.tipo in P.TIPOS_REUBICABLES


def test_solo_vigilar_se_descarta_donde_hay_criticos(plan):
    z = next(z for z in plan.zonas if z.diagnostico["criticos"])
    assert z.opcion("vigilar").descartada_por
    with pytest.raises(ValueError):
        z.elegir("vigilar", P.Decision("qvac", "x"))


def test_texto_para_el_modelo_solo_trae_admisibles(plan):
    z = _zona_con_eleccion(plan, "obra_mayor")
    texto = PL.texto_zona(z)
    assert f"Zona {z.zona.id}" in texto and "A) " in texto and "B) " in texto
    assert "Solo vigilar" not in texto  # descartada: el modelo ni la ve


def test_parsear_respuestas():
    assert PL.parsear("OPCION: B\nRAZON: Cuesta menos.") == ("B", "Cuesta menos.")
    assert PL.parsear("<think>x</think>**Opción:** a\n**Razón:** Mejor.") == ("A", "Mejor.")
    assert PL.parsear("no sé") == (None, "")


def test_qvac_elige_y_el_plan_cambia(plan):
    z = _zona_con_eleccion(plan, "reubicar_criticos")
    o = z.opcion("reubicar_criticos")
    m = o.metricas
    motor = MotorFalso(f"OPCION: {o.letra}\nRAZON: Saca de riesgo crítico a las {m['personas_que_salen']} personas "
                       f"y cuesta {PL._millones(o.costo_cop)} millones.")
    dec, codigo = asyncio.run(PL.decidir(motor, z))
    assert codigo == "reubicar_criticos" and dec.por == "qvac" and dec.razon_de == "qvac"
    z.elegir(codigo, dec)
    P.recomponer(plan)
    assert z.medida == o.medida and z.componentes is o.componentes
    assert all(plan.despues[k] is e for k, e in z.despues.items())


def test_letra_invalida_decide_la_regla(plan):
    z = _zona_con_eleccion(plan, "mitigar")
    dec, codigo = asyncio.run(PL.decidir(MotorFalso("OPCION: H\nRAZON: Porque sí."), z))
    assert codigo is None and dec.por == "regla" and "no válida" in dec.motivo


def test_razon_con_cifra_inventada_se_reemplaza(plan):
    z = _zona_con_eleccion(plan, "mitigar")
    letra = z.opcion("mitigar").letra
    dec, codigo = asyncio.run(PL.decidir(MotorFalso(f"OPCION: {letra}\nRAZON: Protege a 987654 personas."), z))
    assert codigo == "mitigar" and dec.por == "qvac" and dec.razon_de == "plantilla"
    assert "987654" not in dec.razon and "validación" in dec.motivo


def test_sin_respuesta_no_decide(plan):
    z = _zona_con_eleccion(plan, "mitigar")
    assert asyncio.run(PL.decidir(MotorFalso(None), z)) is None


def test_creador_guarda_y_reaplica_decisiones(datos, tmp_path):
    plan = _plan(datos)
    z = _zona_con_eleccion(plan, "reubicar_criticos")
    letra = z.opcion("reubicar_criticos").letra
    motor = MotorFalso(f"OPCION: {letra}\nRAZON: Es la opción {letra}.")
    creador = PL.CreadorPlan(motor, tmp_path / "plan_qvac.json")
    asyncio.run(creador._crear(lambda: plan))
    assert creador.estado == "listo" and (tmp_path / "plan_qvac.json").exists()
    assert z.elegida == "reubicar_criticos" and z.decision.por == "qvac"
    info = creador.info(plan)
    assert info["por_qvac"] + info["por_regla"] == len(plan.zonas)

    # Al reiniciar el servidor: mismo plan de la regla + caché = mismas decisiones, sin llamar al modelo.
    nuevo = _plan(datos)
    motor2 = MotorFalso("OPCION: A\nRAZON: x")
    creador2 = PL.CreadorPlan(motor2, tmp_path / "plan_qvac.json")
    assert creador2.aplicar_cache(nuevo) == info["por_qvac"]
    z2 = next(x for x in nuevo.zonas if x.zona.id == z.zona.id)
    assert z2.elegida == "reubicar_criticos" and z2.decision.por == "qvac"
    asyncio.run(creador2._crear(lambda: nuevo))
    assert motor2.llamadas == 0


def test_regla_5_descarta_la_opcion_peor_en_todo(plan):
    for z in plan.zonas:
        ops = [o for o in z.opciones if not o.descartada_por]
        for o in ops:
            for p in ops:
                if p is o:
                    continue
                a, b = p.metricas, o.metricas
                peor_en_todo = (a["personas_que_salen"] >= b["personas_que_salen"]
                                and a["bajan_de_nivel"] >= b["bajan_de_nivel"]
                                and a["hogares_reubicados"] <= b["hogares_reubicados"]
                                and p.costo_horizonte_cop < o.costo_horizonte_cop)
                assert not peor_en_todo, (z.zona.id, o.codigo, p.codigo)


def test_justificacion_falsa_decide_la_regla(plan):
    z = next(z for z in plan.zonas
             if len([o for o in z.opciones if not o.descartada_por]) > 1 and z.opcion("obra_mayor")
             and not z.opcion("obra_mayor").descartada_por)
    letra = z.opcion("obra_mayor").letra  # la canalización nunca es la más barata
    dec, codigo = asyncio.run(PL.decidir(MotorFalso(f"OPCION: {letra}\nRAZON: Es la opción más económica."), z))
    assert codigo is None and dec.por == "regla" and "más económica" in dec.motivo
    assert "más barata en 10 años" in PL.texto_zona(z)


def test_regla_4_ley_1523_no_traslada_si_se_puede_mitigar(plan):
    for z in plan.zonas:
        ops = [o for o in z.opciones if not o.descartada_por]
        for o in ops:
            assert not any(p.metricas["personas_que_salen"] >= o.metricas["personas_que_salen"]
                           and p.metricas["vulnerables_que_salen"] >= o.metricas["vulnerables_que_salen"]
                           and p.metricas["hogares_reubicados"] < o.metricas["hogares_reubicados"]
                           and p.costo_horizonte_cop <= P.TOPE_COSTO_MITIGAR * o.costo_horizonte_cop for p in ops)
    assert any("Regla 4" in o.descartada_por for z in plan.zonas for o in z.opciones)


def test_decidir_una_sola_zona(datos, tmp_path):
    plan = _plan(datos)
    z = _zona_con_eleccion(plan, "reubicar_criticos")
    otras = {x.zona.id: x.elegida for x in plan.zonas if x is not z}
    letra = z.opcion("reubicar_criticos").letra
    creador = PL.CreadorPlan(MotorFalso(f"OPCION: {letra}\nRAZON: Es la opción {letra}."), tmp_path / "p.json")
    assert asyncio.run(creador.decidir_zona(plan, z))
    assert z.elegida == "reubicar_criticos" and z.decision.por == "qvac"
    assert {x.zona.id: x.elegida for x in plan.zonas if x is not z} == otras  # las demás zonas no cambian
    assert not asyncio.run(PL.CreadorPlan(MotorFalso(None)).decidir_zona(plan, z))  # sin respuesta: nada cambia
    assert z.elegida == "reubicar_criticos"


def test_eleccion_mas_del_doble_de_cara_sin_beneficio_decide_la_regla(plan):
    z = _zona_con_eleccion(plan, "obra_mayor")
    letra = z.opcion("obra_mayor").letra  # la canalización saca a las mismas personas por mucho más
    dec, codigo = asyncio.run(PL.decidir(MotorFalso(f"OPCION: {letra}\nRAZON: Baja de nivel a más inmuebles."), z))
    assert codigo is None and dec.por == "regla" and "más del doble" in dec.motivo
