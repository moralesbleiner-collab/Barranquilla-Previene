"""Plan de prevención por zona: qué medida, en qué orden y cuánto bajaría el riesgo.

Para cada zona se simulan las cuatro medidas sobre sus inmuebles y se elige una con reglas explícitas,
en la línea de la Ley 1523 de 2012 (primero reducir el riesgo; reubicar solo si no es mitigable):

1. Si hay inmuebles críticos:
   - se simula mitigar (obras contra la amenaza dominante de la zona);
   - si después de mitigar más de la mitad de los críticos sigue en riesgo alto o crítico, y la amenaza
     es inundación o deslizamiento, el riesgo se considera no mitigable: se recomienda reubicar a los
     hogares críticos con amenaza alta;
   - si no, se recomienda mitigar.
2. Si no hay críticos pero sí inmuebles en riesgo alto: vigilar (monitoreo y alerta temprana).
3. Si solo hay riesgo medio o bajo: comunicar (información y preparación de los hogares).

Orden de intervención: más inmuebles críticos primero; a igualdad, más inmuebles en riesgo alto;
luego mayor riesgo medio. Los efectos de cada medida son supuestos declarados (MEDIDAS) y se pueden
cambiar con data/<conjunto>/medidas.json sin tocar el código.
"""
from __future__ import annotations

import json
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from .datos import NOMBRE_TIPO, Inmueble
from .riesgo import NIVELES, Ajuste, Evaluacion, evaluar

MEDIDAS: dict[str, dict] = {
    "mitigar": {
        "nombre": "Mitigar",
        "descripcion": "Obras que reducen la amenaza dominante en toda la zona.",
        "efecto": "Multiplica la amenaza (A) de ese tipo por el factor indicado.",
        "factor_amenaza": {"inundacion": 0.6, "deslizamiento": 0.75, "incendio": 0.4},
        "acciones": {
            "inundacion": "canalizar y limpiar el cauce, mejorar el drenaje pluvial",
            "deslizamiento": "muros de contención, drenaje y revegetalización de la ladera",
            "incendio": "limpiar lotes con vegetación y abrir franjas cortafuego",
        },
    },
    "reubicar": {
        "nombre": "Reubicar",
        "descripcion": "Trasladar a los hogares de los inmuebles críticos con amenaza alta.",
        "efecto": "El inmueble sale de la zona de amenaza: su riesgo pasa a 0.",
        "solo_tipos": ["inundacion", "deslizamiento"],
        "acciones": {
            "inundacion": "reasentar a los hogares de la ribera o el cauce en vivienda segura",
            "deslizamiento": "reasentar a los hogares de la ladera inestable en vivienda segura",
        },
    },
    "vigilar": {
        "nombre": "Vigilar",
        "descripcion": "Monitoreo y alerta temprana para que los hogares evacúen a tiempo.",
        "efecto": "Multiplica la vulnerabilidad social (Vs) por el factor indicado.",
        "factor_social": 0.7,
        "acciones": {
            "inundacion": "sensores de nivel en el cauce y alerta por SMS y sirena",
            "deslizamiento": "inspección de grietas y pluviómetros con umbral de alerta",
            "incendio": "vigilancia de lotes en temporada seca y alerta a vecinos",
        },
    },
    "comunicar": {
        "nombre": "Comunicar",
        "descripcion": "Información y preparación de los hogares: plan familiar, rutas y puntos de encuentro.",
        "efecto": "Multiplica la vulnerabilidad social (Vs) por el factor indicado.",
        "factor_social": 0.85,
        "acciones": {
            "inundacion": "talleres de plan familiar de emergencia y señalización de rutas",
            "deslizamiento": "talleres sobre señales de alerta en la ladera y rutas de evacuación",
            "incendio": "campaña contra quemas y sobre cómo actuar ante un incendio",
        },
    },
}
UMBRAL_NO_MITIGABLE = 0.5
ORDEN_MEDIDAS = ("mitigar", "reubicar", "vigilar", "comunicar")


def cargar_medidas(directorio: Path | None) -> dict[str, dict]:
    """Copia de MEDIDAS con los cambios de medidas.json (si existe en el conjunto de datos)."""
    medidas = json.loads(json.dumps(MEDIDAS))
    if directorio and (directorio / "medidas.json").exists():
        cambios = json.loads((directorio / "medidas.json").read_text(encoding="utf-8"))
        for clave, valores in cambios.items():
            if clave in medidas and isinstance(valores, dict):
                medidas[clave].update(valores)
    return medidas


@dataclass
class Simulacion:
    medida: str
    aplicable: bool
    nota: str
    despues: dict[str, Evaluacion] = field(default_factory=dict)
    criticos_despues: int = 0
    criticos_que_bajan: int = 0
    criticos_siguen_altos: int = 0  # críticos que después de la medida siguen en riesgo alto o crítico
    inmuebles_que_bajan: int = 0
    riesgo_medio_despues: float = 0.0
    reubicados: int = 0


@dataclass
class PlanZona:
    zona: str
    tipo_dominante: str
    inmuebles: list[str]
    personas: int
    conteo_antes: dict[str, int]
    riesgo_medio_antes: float
    simulaciones: dict[str, Simulacion]
    medida: str
    por_que: str
    orden: int = 0
    por_que_orden: str = ""

    @property
    def elegida(self) -> Simulacion:
        return self.simulaciones[self.medida]


def _conteo(evs: list[Evaluacion]) -> dict[str, int]:
    c = Counter(e.nivel for e in evs)
    return {n: c.get(n, 0) for n in NIVELES}


def _tipo_dominante(inms: list[Inmueble], antes: dict[str, Evaluacion]) -> str:
    suma: Counter = Counter()
    for inm in inms:
        for r in antes[inm.id].por_tipo:
            suma[r.tipo] += r.puntaje
    return suma.most_common(1)[0][0]


def _simular(medida: str, cfg: dict, tipo: str, inms: list[Inmueble],
             antes: dict[str, Evaluacion]) -> Simulacion:
    sim = Simulacion(medida, True, "")
    if medida == "reubicar" and tipo not in cfg.get("solo_tipos", []):
        return Simulacion(medida, False, f"No aplica a {NOMBRE_TIPO[tipo].lower()}: la amenaza se puede mitigar.")
    for inm in inms:
        a = antes[inm.id]
        if medida == "mitigar":
            ajuste = Ajuste(factor_amenaza={tipo: cfg["factor_amenaza"][tipo]})
        elif medida == "reubicar":
            elegible = a.nivel == "critico" and inm.amenazas.get(tipo, ("",))[0] == "alta"
            ajuste = Ajuste(reubicado=elegible)
            sim.reubicados += elegible
        else:
            ajuste = Ajuste(factor_social=cfg["factor_social"])
        sim.despues[inm.id] = evaluar(inm, ajuste)
    if medida == "reubicar" and sim.reubicados == 0:
        return Simulacion(medida, False, "Ningún inmueble crítico de la zona tiene amenaza alta.")
    evs = list(sim.despues.values())
    sim.criticos_despues = sum(e.nivel == "critico" for e in evs)
    sim.criticos_que_bajan = sum(antes[i].nivel == "critico" and d.nivel != "critico" for i, d in sim.despues.items())
    sim.criticos_siguen_altos = sum(antes[i].nivel == "critico" and d.nivel in ("alto", "critico")
                                    for i, d in sim.despues.items())
    sim.inmuebles_que_bajan = sum(NIVELES.index(d.nivel) < NIVELES.index(antes[i].nivel)
                                  for i, d in sim.despues.items())
    sim.riesgo_medio_despues = sum(e.puntaje for e in evs) / len(evs)
    return sim


def _n(cantidad: int, singular: str, plural: str) -> str:
    return f"{cantidad} {singular if cantidad == 1 else plural}"


ARTICULO_TIPO = {"inundacion": "la inundación", "deslizamiento": "el deslizamiento", "incendio": "el incendio"}


def _elegir(criticos: int, altos: int, tipo: str, sims: dict[str, Simulacion],
            antes: dict[str, Evaluacion]) -> tuple[str, str]:
    amenaza = ARTICULO_TIPO[tipo]
    if criticos:
        mit, reu = sims["mitigar"], sims["reubicar"]
        siguen_altos = mit.criticos_siguen_altos  # aun con la obra, siguen en riesgo alto o crítico
        if siguen_altos / criticos > UMBRAL_NO_MITIGABLE:
            if reu.aplicable:
                return "reubicar", (
                    f"Hay {_n(criticos, 'inmueble crítico', 'inmuebles críticos')}. Aun mitigando {amenaza}, {siguen_altos} seguirían en "
                    f"riesgo alto o crítico (más de la mitad): para esos hogares el riesgo no es mitigable. "
                    f"Se recomienda reubicar a los {reu.reubicados} críticos con amenaza alta."
                    + (f" Los {altos} inmuebles en riesgo alto no cambian con esta medida: conviene vigilarlos."
                       if altos else ""))
            motivo = reu.nota.rstrip(".") if reu.nota else "no aplica"
            return "mitigar", (
                f"Hay {_n(criticos, 'inmueble crítico', 'inmuebles críticos')} y, aun mitigando {amenaza}, {siguen_altos} seguirían en riesgo "
                f"alto. Reubicar no es opción ({motivo[0].lower() + motivo[1:]}), así que se mitiga y se "
                f"recomienda vigilar después.")
        return "mitigar", (
            f"Hay {_n(criticos, 'inmueble crítico', 'inmuebles críticos')}. Mitigar {amenaza} bajaría de nivel a {mit.criticos_que_bajan} "
            f"de ellos y a {mit.inmuebles_que_bajan} inmuebles en total, sin trasladar a nadie: "
            f"el riesgo es mitigable.")
    if altos:
        return "vigilar", (
            f"No hay inmuebles críticos, pero {_n(altos, 'inmueble está', 'inmuebles están')} en riesgo alto: "
            f"la alerta temprana protege a esos hogares mientras se programan obras.")
    return "comunicar", "Solo hay riesgo medio o bajo: basta informar y preparar a los hogares."


def planificar(inmuebles: list[Inmueble], antes: dict[str, Evaluacion],
               medidas: dict[str, dict] | None = None) -> list[PlanZona]:
    medidas = medidas or MEDIDAS
    por_zona: dict[str, list[Inmueble]] = {}
    for inm in inmuebles:
        por_zona.setdefault(inm.zona, []).append(inm)

    zonas: list[PlanZona] = []
    for nombre, inms in por_zona.items():
        evs = [antes[i.id] for i in inms]
        conteo = _conteo(evs)
        tipo = _tipo_dominante(inms, antes)
        sims = {m: _simular(m, medidas[m], tipo, inms, antes) for m in ORDEN_MEDIDAS}
        medida, por_que = _elegir(conteo["critico"], conteo["alto"], tipo, sims, antes)
        zonas.append(PlanZona(
            zona=nombre, tipo_dominante=tipo, inmuebles=[i.id for i in inms],
            personas=sum(e.personas or 0 for e in evs), conteo_antes=conteo,
            riesgo_medio_antes=sum(e.puntaje for e in evs) / len(evs),
            simulaciones=sims, medida=medida, por_que=por_que,
        ))

    zonas.sort(key=lambda z: (-z.conteo_antes["critico"], -z.conteo_antes["alto"], -z.riesgo_medio_antes, z.zona))
    for i, z in enumerate(zonas, start=1):
        z.orden = i
        c, a = z.conteo_antes["critico"], z.conteo_antes["alto"]
        if c:
            z.por_que_orden = f"{c} inmuebles críticos y {a} en riesgo alto, con riesgo medio {z.riesgo_medio_antes:.0f}."
        elif a:
            z.por_que_orden = f"Sin críticos; {a} inmuebles en riesgo alto, con riesgo medio {z.riesgo_medio_antes:.0f}."
        else:
            z.por_que_orden = f"Sin riesgo alto ni crítico; riesgo medio {z.riesgo_medio_antes:.0f}."
        if i > 1:
            prev = zonas[i - 2]
            if (prev.conteo_antes["critico"], prev.conteo_antes["alto"]) == (c, a) and c + a:
                z.por_que_orden += " Empata con la anterior en críticos y altos; va después por menor riesgo medio."
    return zonas


def evaluaciones_con_plan(zonas: list[PlanZona]) -> dict[str, Evaluacion]:
    out: dict[str, Evaluacion] = {}
    for z in zonas:
        out.update(z.elegida.despues)
    return out
