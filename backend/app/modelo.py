"""Puntaje de riesgo explicable (0-100) por inmueble, con las variables del formato oficial.

    Riesgo = 100 × A × E × (0,5 × Vf + 0,5 × Vs)

- A, amenaza (0-1): nivel de la zona, cercanía al origen de la amenaza (cauce, pendiente o vegetación según el
  tipo) y frecuencia de eventos históricos en la zona.
- Vf, vulnerabilidad física (0-1): material, estado estructural, ocupación formal o informal, alcantarillado,
  muro de contención, pisos y eventos previos en el inmueble. Lo que pesa depende del tipo de amenaza.
- Vs, vulnerabilidad social (0-1): menores de 5 y adultos mayores, discapacidad, grupo SISBÉN y tenencia.
- E, exposición (0-1): cuántas personas viven en el inmueble. Reubicar deja E = 0.

Cada factor de vulnerabilidad aporta una cantidad exacta de puntos (aporte = 100 × A × E × 0,5 × peso × valor):
la suma de los aportes es el puntaje. A y E se explican como multiplicadores con su propio desglose.
Un dato vacío no se inventa: se usa VALOR_FALTANTE y el factor queda marcado.
Todos los valores y pesos son supuestos declarados (docs/modelo.md y /api/modelo) y se pueden ajustar.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .carga import NOMBRE_TIPO, Datos, Inmueble

VERSION = "2.0"
VALOR_FALTANTE = 0.5
PESO_VF = 0.5
PESO_VS = 0.5

# --- Amenaza ---
VALOR_NIVEL = {"baja": 0.3, "media": 0.6, "alta": 1.0}
PESOS_AMENAZA = {"nivel": 0.55, "cercania": 0.25, "historial": 0.20}
CERCANIA = {  # (variable, distancia o pendiente con valor 0, con valor 1)
    "inundacion": ("distancia_cauce_m", 300.0, 0.0),       # a 0 m del cauce = 1; a 300 m o más = 0
    "deslizamiento": ("pendiente_pct", 5.0, 45.0),        # 5 % de pendiente = 0; 45 % o más = 1
    "incendio_forestal": ("distancia_vegetacion_m", 200.0, 0.0),
}
NOMBRE_CERCANIA = {
    "inundacion": "Cercanía al cauce",
    "deslizamiento": "Pendiente del terreno",
    "incendio_forestal": "Cercanía a la vegetación",
}

# --- Vulnerabilidad física ---
VALOR_MATERIAL = {
    "Materiales recuperados": 1.0, "Madera": 0.85, "Bahareque": 0.7, "Mixto": 0.5, "Bloque/concreto": 0.15,
}
VALOR_MATERIAL_INCENDIO = {  # ante el fuego lo que pesa es si el material arde
    "Materiales recuperados": 1.0, "Madera": 1.0, "Bahareque": 0.6, "Mixto": 0.5, "Bloque/concreto": 0.1,
}
VALOR_ESTADO = {"Malo": 1.0, "Regular": 0.55, "Bueno": 0.1}
VALOR_OCUPACION = {"Informal": 1.0, "Formal": 0.2}
PESOS_VF = {
    "inundacion": {"material": 0.20, "estado": 0.20, "ocupacion": 0.10, "alcantarillado": 0.15, "pisos": 0.15,
                   "eventos": 0.20},
    "deslizamiento": {"material": 0.20, "estado": 0.20, "ocupacion": 0.15, "muro": 0.20, "alcantarillado": 0.05,
                      "eventos": 0.20},
    "incendio_forestal": {"material": 0.40, "estado": 0.15, "ocupacion": 0.20, "eventos": 0.25},
}
EVENTOS_SATURAN = 4  # 4 o más eventos previos en el inmueble = valor 1

# --- Vulnerabilidad social ---
VALOR_SISBEN = {"A": 1.0, "B": 0.75, "C": 0.45, "D": 0.1}  # A pobreza extrema … D población no pobre
VALOR_TENENCIA = {"Posesión sin título": 1.0, "Arriendo": 0.7, "Familiar/cedida": 0.6, "Propia": 0.2}
PESOS_VS = {"dependientes": 0.25, "discapacidad": 0.20, "sisben": 0.35, "tenencia": 0.20}

# --- Exposición ---
E_MIN = 0.5            # un inmueble sin residentes conserva exposición (bienes, trabajadores, transeúntes)
PERSONAS_SATURAN = 8   # 8 o más personas = exposición 1

NIVELES = ("bajo", "medio", "alto", "critico")
NOMBRE_NIVEL = {"bajo": "Bajo", "medio": "Medio", "alto": "Alto", "critico": "Crítico"}
UMBRALES = {"medio": 20.0, "alto": 35.0, "critico": 50.0}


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
    grupo: str           # amenaza | exposicion | fisica | social
    clave: str
    nombre: str
    valor: str           # el dato como se lee
    puntaje: float       # 0-1
    peso: float
    aporte: float = 0.0  # puntos sobre 100 (solo vulnerabilidad)
    faltante: bool = False


@dataclass
class Ajuste:
    """Efecto simulado de una medida sobre un inmueble."""
    factor_amenaza: float = 1.0    # obra de mitigación: A × factor
    mejoramiento: bool = False     # mejoramiento estructural: estado Bueno y material no precario
    factor_vs: float = 1.0         # vigilancia o comunicación: Vs × factor
    reubicado: bool = False        # reubicación: E = 0


@dataclass
class Evaluacion:
    id: str
    puntaje: float
    nivel: str
    a: float
    e: float
    vf: float
    vs: float
    amenaza: list[Factor]
    exposicion: Factor
    factores: list[Factor]   # vulnerabilidad física y social, con aporte
    personas: int
    vulnerables: int
    reubicado: bool = False
    posicion: int | None = None
    faltantes: list[str] = field(default_factory=list)


def _lineal(x: float, cero: float, uno: float) -> float:
    return max(0.0, min(1.0, (x - cero) / (uno - cero)))


def eventos_por_zona(d: Datos) -> dict[str, int]:
    out = {z: 0 for z in d.zonas}
    for e in d.eventos:
        out[e.id_zona] = out.get(e.id_zona, 0) + 1
    return out


class Modelo:
    """Evalúa inmuebles. Guarda el contexto de la zona (historial de eventos) para no recalcularlo."""

    def __init__(self, datos: Datos):
        self.eventos_zona = eventos_por_zona(datos)
        self.max_eventos = max(self.eventos_zona.values(), default=0) or 1

    # Amenaza
    def amenaza(self, i: Inmueble) -> list[Factor]:
        out = [Factor("amenaza", "nivel", "Nivel de amenaza de la zona", i.nivel_amenaza,
                      VALOR_NIVEL.get(i.nivel_amenaza, VALOR_FALTANTE), PESOS_AMENAZA["nivel"])]
        var, cero, uno = CERCANIA[i.tipo_amenaza]
        x = getattr(i, var)
        unidad = " m" if var.startswith("distancia") else " %"
        out.append(Factor("amenaza", "cercania", NOMBRE_CERCANIA[i.tipo_amenaza],
                          "sin dato" if x is None else f"{x:g}".replace(".", ",") + unidad,
                          VALOR_FALTANTE if x is None else _lineal(x, cero, uno), PESOS_AMENAZA["cercania"],
                          faltante=x is None))
        n = self.eventos_zona.get(i.id_zona, 0)
        out.append(Factor("amenaza", "historial", "Eventos históricos en la zona", f"{n} desde 2015",
                          n / self.max_eventos, PESOS_AMENAZA["historial"]))
        return out

    @staticmethod
    def fisicos(i: Inmueble, aj: Ajuste) -> list[Factor]:
        out = []
        for clave, peso in PESOS_VF[i.tipo_amenaza].items():
            v: float | None
            if clave == "material":
                mat = i.material
                tabla = VALOR_MATERIAL_INCENDIO if i.tipo_amenaza == "incendio_forestal" else VALOR_MATERIAL
                if aj.mejoramiento and (mat is None or tabla.get(mat, 0) >= 0.7):
                    mat = "Bloque/concreto"
                v, texto, nombre = (tabla.get(mat) if mat else None), mat or "sin dato", "Material predominante"
            elif clave == "estado":
                est = "Bueno" if aj.mejoramiento else i.estado_estructural
                v, texto, nombre = (VALOR_ESTADO.get(est) if est else None), est or "sin dato", "Estado estructural"
            elif clave == "ocupacion":
                v = VALOR_OCUPACION.get(i.tipo_ocupacion) if i.tipo_ocupacion else None
                texto, nombre = i.tipo_ocupacion or "sin dato", "Tipo de ocupación"
            elif clave == "alcantarillado":
                v = None if i.alcantarillado is None else (0.2 if i.alcantarillado else 1.0)
                texto = "sin dato" if i.alcantarillado is None else ("sí" if i.alcantarillado else "no")
                nombre = "Alcantarillado"
            elif clave == "muro":
                v = None if i.muro_contencion is None else (0.25 if i.muro_contencion else 1.0)
                texto = "sin dato" if i.muro_contencion is None else ("sí" if i.muro_contencion else "no")
                nombre = "Muro de contención"
            elif clave == "pisos":
                p = i.num_pisos
                v = None if p is None else (1.0 if p <= 1 else 0.5 if p == 2 else 0.2)
                texto, nombre = ("sin dato" if p is None else f"{p}"), "Pisos (refugio en altura)"
            else:  # eventos previos
                v = min(1.0, i.eventos_previos / EVENTOS_SATURAN)
                texto, nombre = f"{i.eventos_previos}", "Eventos previos en el inmueble"
            out.append(Factor("fisica", clave, nombre, texto, VALOR_FALTANTE if v is None else v, peso,
                              faltante=v is None))
        return out

    @staticmethod
    def sociales(i: Inmueble) -> list[Factor]:
        out = []
        p = i.num_personas
        dep = i.menores_5 + i.adultos_mayores
        # Dependientes: proporción de menores de 5 y adultos mayores; se satura cuando son la mitad del hogar.
        v = min(1.0, 2 * dep / p) if p else 0.0
        out.append(Factor("social", "dependientes", "Menores de 5 y adultos mayores",
                          (f"{i.menores_5} {'menor' if i.menores_5 == 1 else 'menores'} de 5 y {i.adultos_mayores} "
                           f"{'adulto mayor' if i.adultos_mayores == 1 else 'adultos mayores'} de {p} personas")
                          if p else "sin residentes",
                          v, PESOS_VS["dependientes"]))
        out.append(Factor("social", "discapacidad", "Personas con discapacidad",
                          str(i.personas_discapacidad) if p else "sin residentes",
                          1.0 if i.personas_discapacidad else 0.0, PESOS_VS["discapacidad"]))

        def promedio(tabla: dict[str, float], attr: str) -> tuple[float | None, str]:
            pares = [(tabla.get(getattr(h, attr) or ""), h.num_personas, getattr(h, attr)) for h in i.hogares]
            conocidos = [(v, n) for v, n, _ in pares if v is not None]
            textos = sorted({t or "sin dato" for _, _, t in pares})
            if not conocidos:
                return None, ", ".join(textos) or "sin hogares"
            peso_total = sum(max(n, 1) for _, n in conocidos)
            return sum(v * max(n, 1) for v, n in conocidos) / peso_total, ", ".join(textos)

        if i.hogares:
            v_s, t_s = promedio(VALOR_SISBEN, "grupo_sisben")
            v_t, t_t = promedio(VALOR_TENENCIA, "tenencia")
            out.append(Factor("social", "sisben", "Grupo SISBÉN", t_s, VALOR_FALTANTE if v_s is None else v_s,
                              PESOS_VS["sisben"], faltante=v_s is None))
            out.append(Factor("social", "tenencia", "Tenencia de la vivienda", t_t,
                              VALOR_FALTANTE if v_t is None else v_t, PESOS_VS["tenencia"], faltante=v_t is None))
        else:  # sin hogares (uso comercial sin residentes): no hay vulnerabilidad social que sumar
            out.append(Factor("social", "sisben", "Grupo SISBÉN", "sin hogares", 0.0, PESOS_VS["sisben"]))
            out.append(Factor("social", "tenencia", "Tenencia de la vivienda", "sin hogares", 0.0,
                              PESOS_VS["tenencia"]))
        return out

    def evaluar(self, i: Inmueble, aj: Ajuste | None = None) -> Evaluacion:
        aj = aj or Ajuste()
        amenaza = self.amenaza(i)
        a = min(1.0, sum(f.peso * f.puntaje for f in amenaza) * aj.factor_amenaza)
        e = 0.0 if aj.reubicado else E_MIN + (1 - E_MIN) * min(1.0, i.num_personas / PERSONAS_SATURAN)
        expo = Factor("exposicion", "personas", "Personas expuestas",
                      "reubicadas" if aj.reubicado else f"{i.num_personas}", e, 1.0)
        fis = self.fisicos(i, aj)
        soc = self.sociales(i)
        for f in soc:
            f.puntaje *= aj.factor_vs
        vf = sum(f.peso * f.puntaje for f in fis)
        vs = sum(f.peso * f.puntaje for f in soc)
        for f in fis:
            f.aporte = 100 * a * e * PESO_VF * f.peso * f.puntaje
        for f in soc:
            f.aporte = 100 * a * e * PESO_VS * f.peso * f.puntaje
        puntaje = round(100 * a * e * (PESO_VF * vf + PESO_VS * vs), 1)
        faltantes = [f.nombre for f in amenaza + fis + soc if f.faltante]
        return Evaluacion(i.id, puntaje, nivel(puntaje), a, e, vf, vs, amenaza, expo, fis + soc, i.num_personas,
                          i.vulnerables, aj.reubicado, faltantes=faltantes)


def priorizar(evaluaciones: dict[str, Evaluacion]) -> list[Evaluacion]:
    """Orden de atención: mayor puntaje; a igualdad, más personas vulnerables; luego más personas; luego id."""
    orden = sorted(evaluaciones.values(), key=lambda e: (-e.puntaje, -e.vulnerables, -e.personas, e.id))
    for n, e in enumerate(orden, 1):
        e.posicion = n
    return orden


def _f(x: float, dec: int = 2) -> str:
    return f"{x:.{dec}f}".replace(".", ",")


def explicar(ev: Evaluacion, i: Inmueble) -> str:
    """Frase corta y verificable: por qué este inmueble tiene este puntaje."""
    if ev.reubicado:
        return "Reubicado: los hogares salen de la zona de amenaza y la exposición pasa a 0."
    principales = [f for f in sorted(ev.factores, key=lambda f: f.aporte, reverse=True) if f.aporte > 0][:3]
    partes = "; ".join(f"{f.nombre.lower()}: {f.valor} (+{f.aporte:.0f})" for f in principales)
    cerc = next(f for f in ev.amenaza if f.clave == "cercania")
    posicion = f", posición {ev.posicion}" if ev.posicion else ""
    texto = (f"Riesgo {NOMBRE_NIVEL[ev.nivel].lower()} ({ev.puntaje:.0f}/100{posicion}). "
             f"Amenaza {i.nivel_amenaza} de {NOMBRE_TIPO[i.tipo_amenaza].lower()} "
             f"({cerc.nombre.lower()}: {cerc.valor}; A = {_f(ev.a)}), {ev.personas} personas expuestas "
             f"(E = {_f(ev.e)}). Lo que más suma: {partes}.")
    if ev.faltantes:
        texto += f" Sin dato (se usa 0,5 y se pide visita): {', '.join(x.lower() for x in ev.faltantes)}."
    return texto


def parametros() -> dict:
    return {
        "version": VERSION,
        "formula": "Riesgo = 100 × A × E × (0,5 × Vf + 0,5 × Vs)",
        "peso_vf": PESO_VF, "peso_vs": PESO_VS,
        "amenaza": {"pesos": PESOS_AMENAZA, "valor_nivel": VALOR_NIVEL,
                    "cercania": {t: {"variable": v, "valor_0_en": c, "valor_1_en": u, "nombre": NOMBRE_CERCANIA[t]}
                                 for t, (v, c, u) in CERCANIA.items()},
                    "historial": "eventos de la zona ÷ eventos de la zona con más eventos"},
        "vulnerabilidad_fisica": {"pesos": PESOS_VF, "material": VALOR_MATERIAL,
                                  "material_incendio": VALOR_MATERIAL_INCENDIO, "estado": VALOR_ESTADO,
                                  "ocupacion": VALOR_OCUPACION, "alcantarillado": {"no": 1.0, "sí": 0.2},
                                  "muro": {"no": 1.0, "sí": 0.25}, "pisos": {"1": 1.0, "2": 0.5, "3 o más": 0.2},
                                  "eventos_previos": f"eventos ÷ {EVENTOS_SATURAN} (máximo 1)"},
        "vulnerabilidad_social": {"pesos": PESOS_VS, "sisben": VALOR_SISBEN, "tenencia": VALOR_TENENCIA,
                                  "dependientes": "2 × (menores de 5 + adultos mayores) ÷ personas (máximo 1)",
                                  "discapacidad": "1 si hay al menos una persona con discapacidad"},
        "exposicion": {"formula": f"E = {E_MIN} + {1 - E_MIN} × mín(1, personas ÷ {PERSONAS_SATURAN})",
                       "reubicado": 0},
        "valor_faltante": VALOR_FALTANTE,
        "umbrales": UMBRALES,
        "niveles": NIVELES,
    }
