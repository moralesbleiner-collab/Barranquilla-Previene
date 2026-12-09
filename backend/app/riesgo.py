"""Puntaje de riesgo explicable (0-100) por inmueble.

    riesgo = 100 × A × (0,5 × Vf + 0,5 × Vs)

A es la amenaza (0-1), Vf la vulnerabilidad física y Vs la social (ambas 0-1).
Vf y Vs son sumas ponderadas de factores, así que cada factor aporta una cantidad exacta de puntos:

    aporte = 100 × A × 0,5 × peso × valor

La suma de los aportes es el puntaje, sin residuos. Con varias amenazas sobre un inmueble se calcula
el riesgo de cada una y manda la mayor (la dominante). Los valores y pesos son supuestos del modelo,
declarados en docs/metodologia.md y en /api/supuestos.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .datos import NOMBRE_TIPO, Inmueble

VALOR_AMENAZA = {"baja": 0.3, "media": 0.6, "alta": 1.0}
VALOR_MATERIAL = {"precario": 1.0, "bahareque": 0.75, "mamposteria_simple": 0.5, "mamposteria_confinada": 0.2}
NOMBRE_MATERIAL = {
    "precario": "precario (madera, zinc, desechos)",
    "bahareque": "bahareque, tapia o adobe",
    "mamposteria_simple": "bloque o ladrillo sin confinar",
    "mamposteria_confinada": "mampostería confinada o concreto",
}
VALOR_ESTADO = {"malo": 1.0, "regular": 0.5, "bueno": 0.1}
VALOR_FALTANTE = 0.5
PESO_FISICA = 0.5
PESO_SOCIAL = 0.5

# Qué pesa en la vulnerabilidad física depende de la amenaza:
# - inundación: un solo piso deja a la familia sin refugio dentro de la casa;
# - deslizamiento: la ocupación informal suele ser construcción sin diseño para ladera;
# - incendio: el material decide si la vivienda arde.
PESOS_FISICA = {
    "inundacion": {"material": 0.35, "estado": 0.30, "pisos": 0.35},
    "deslizamiento": {"material": 0.30, "estado": 0.35, "informal": 0.35},
    "incendio": {"material": 0.60, "estado": 0.20, "informal": 0.20},
}
PESOS_SOCIAL = {"dependientes": 0.30, "discapacidad": 0.20, "pobreza": 0.30, "personas": 0.20}

NIVELES = ("bajo", "medio", "alto", "critico")
UMBRALES = {"medio": 25, "alto": 50, "critico": 75}


def nivel(puntaje: float) -> str:
    if puntaje >= UMBRALES["critico"]:
        return "critico"
    if puntaje >= UMBRALES["alto"]:
        return "alto"
    if puntaje >= UMBRALES["medio"]:
        return "medio"
    return "bajo"


@dataclass
class Factor:
    grupo: str          # fisica | social
    clave: str
    nombre: str
    valor: str          # el dato tal como se lee
    puntaje: float      # 0-1
    peso: float
    aporte: float = 0.0  # puntos sobre 100
    faltante: bool = False


@dataclass
class RiesgoTipo:
    tipo: str
    nombre_tipo: str
    nivel_amenaza: str
    a: float
    vf: float
    vs: float
    puntaje: float
    factores: list[Factor]


@dataclass
class Ajuste:
    """Efecto de una medida del plan sobre un inmueble."""
    factor_amenaza: dict[str, float] = field(default_factory=dict)  # tipo -> multiplicador de A
    factor_social: float = 1.0                                       # multiplicador de Vs
    reubicado: bool = False


@dataclass
class Evaluacion:
    inmueble_id: str
    puntaje: float
    nivel: str
    tipo_dominante: str
    por_tipo: list[RiesgoTipo]
    reubicado: bool = False
    personas: int | None = None


def _factores_fisicos(inm: Inmueble, tipo: str) -> list[Factor]:
    pesos = PESOS_FISICA[tipo]
    out = []
    for clave, peso in pesos.items():
        if clave == "material":
            v = VALOR_MATERIAL.get(inm.material) if inm.material else None
            texto = NOMBRE_MATERIAL.get(inm.material, inm.material_original or "sin dato")
            nombre = "Material combustible" if tipo == "incendio" else "Material de muros"
        elif clave == "estado":
            v = VALOR_ESTADO.get(inm.estado) if inm.estado else None
            texto, nombre = inm.estado or "sin dato", "Estado de la estructura"
        elif clave == "pisos":
            v = None if inm.pisos is None else (1.0 if inm.pisos <= 1 else 0.5 if inm.pisos == 2 else 0.2)
            texto = "sin dato" if inm.pisos is None else f"{inm.pisos} piso{'s' if inm.pisos != 1 else ''}"
            nombre = "Pisos (refugio en altura)"
        else:  # informal
            v = None if inm.ocupacion_informal is None else (1.0 if inm.ocupacion_informal else 0.2)
            texto = "sin dato" if inm.ocupacion_informal is None else ("sí" if inm.ocupacion_informal else "no")
            nombre = "Ocupación informal"
        out.append(Factor("fisica", clave, nombre, texto, VALOR_FALTANTE if v is None else v, peso,
                          faltante=v is None))
    return out


def _escala_personas(n: int) -> float:
    if n >= 8:
        return 1.0
    if n >= 5:
        return 0.7
    if n >= 3:
        return 0.4
    return 0.2


def factores_sociales(inm: Inmueble) -> tuple[list[Factor], int | None]:
    hs = inm.hogares
    personas = sum(h.personas for h in hs if h.personas is not None) if any(h.personas is not None for h in hs) \
        else None
    out = []

    # Dependientes: menores de 5 y mayores de 65 sobre el total de personas.
    conocidos = [h for h in hs if h.personas and h.menores_5 is not None and h.mayores_65 is not None]
    if conocidos:
        dep = sum(h.menores_5 + h.mayores_65 for h in conocidos)
        tot = sum(h.personas for h in conocidos)
        v, texto = min(1.0, dep / tot), f"{dep} de {tot} personas"
    else:
        v, texto = None, "sin dato"
    out.append(Factor("social", "dependientes", "Menores de 5 y mayores de 65", texto, v, PESOS_SOCIAL["dependientes"]))

    disc = [h.personas_discapacidad for h in hs if h.personas_discapacidad is not None]
    if disc:
        n = sum(disc)
        v, texto = (1.0 if n > 0 else 0.0), (f"{n} persona{'s' if n != 1 else ''}" if n else "ninguna")
    else:
        v, texto = None, "sin dato"
    out.append(Factor("social", "discapacidad", "Personas con discapacidad", texto, v, PESOS_SOCIAL["discapacidad"]))

    pob = [h.pobreza for h in hs if h.pobreza is not None]
    if pob:
        n = sum(pob)
        v, texto = n / len(pob), f"{n} de {len(pob)} hogares"
    else:
        v, texto = None, "sin dato"
    out.append(Factor("social", "pobreza", "Hogares en pobreza", texto, v, PESOS_SOCIAL["pobreza"]))

    if personas:
        v, texto = _escala_personas(personas), f"{personas} personas"
    else:
        v, texto = None, "sin dato"
    out.append(Factor("social", "personas", "Personas expuestas", texto, v, PESOS_SOCIAL["personas"]))

    for f in out:
        if f.puntaje is None:
            f.puntaje, f.faltante = VALOR_FALTANTE, True
    return out, personas


def evaluar(inm: Inmueble, ajuste: Ajuste | None = None) -> Evaluacion:
    ajuste = ajuste or Ajuste()
    sociales, personas = factores_sociales(inm)
    por_tipo: list[RiesgoTipo] = []
    for tipo, (niv, _zona) in inm.amenazas.items():
        a = 0.0 if ajuste.reubicado else VALOR_AMENAZA[niv] * ajuste.factor_amenaza.get(tipo, 1.0)
        fis = _factores_fisicos(inm, tipo)
        soc = [Factor(**{**f.__dict__}) for f in sociales]
        for f in soc:
            f.puntaje *= ajuste.factor_social
        vf = sum(f.peso * f.puntaje for f in fis)
        vs = sum(f.peso * f.puntaje for f in soc)
        for f in fis:
            f.aporte = 100 * a * PESO_FISICA * f.peso * f.puntaje
        for f in soc:
            f.aporte = 100 * a * PESO_SOCIAL * f.peso * f.puntaje
        puntaje = 100 * a * (PESO_FISICA * vf + PESO_SOCIAL * vs)
        por_tipo.append(RiesgoTipo(tipo, NOMBRE_TIPO[tipo], niv, a, vf, vs, puntaje, fis + soc))
    por_tipo.sort(key=lambda r: r.puntaje, reverse=True)
    dom = por_tipo[0]
    p = round(dom.puntaje, 1)
    return Evaluacion(inm.id, p, nivel(p), dom.tipo, por_tipo, ajuste.reubicado, personas)


def explicar(ev: Evaluacion) -> str:
    """Frase corta: por qué este inmueble tiene este puntaje."""
    if ev.reubicado:
        return "Reubicado: la familia sale de la zona de amenaza y el riesgo del inmueble deja de contar."
    d = ev.por_tipo[0]
    principales = sorted(d.factores, key=lambda f: f.aporte, reverse=True)[:3]
    partes = "; ".join(f"{f.nombre.lower()}: {f.valor} (+{f.aporte:.0f})" for f in principales)
    nombre_nivel = {"critico": "crítico"}.get(ev.nivel, ev.nivel)
    a_texto = f"{d.a:.2f}".replace(".", ",")
    texto = (f"Riesgo {nombre_nivel} ({ev.puntaje:.0f}/100) por amenaza {d.nivel_amenaza} de "
             f"{d.nombre_tipo.lower()} (A = {a_texto}). Lo que más suma: {partes}.")
    faltan = [f.nombre.lower() for f in d.factores if f.faltante]
    if faltan:
        texto += f" Sin dato (se usa 0,5): {', '.join(faltan)}."
    return texto
