"""Umbral de lluvia propio de cada inmueble y riesgo en vivo.

El umbral de la zona (`umbral_lluvia_mm_h`) vale para la zona entera. Pero no todas las casas de la zona aguantan
lo mismo: una vivienda frágil a 20 m del arroyo se inunda o se la lleva la corriente con menos lluvia que una casa de
bloque a 250 m. Por eso cada inmueble tiene su propio umbral:

    umbral_inmueble = umbral_zona × (1 − REDUCCION_MAX × susceptibilidad)

    susceptibilidad = 0,50 × cercanía (al cauce en inundación; pendiente en ladera)
                    + 0,35 × fragilidad de la vivienda (su vulnerabilidad física, Vf)
                    + 0,15 × eventos previos en el inmueble

Con la lluvia que está cayendo, la amenaza del inmueble se llena hacia 1 a medida que la lluvia se acerca a su
umbral, y el puntaje se recalcula con la misma fórmula del modelo:

    intensidad = lluvia ÷ umbral_inmueble        (en ladera, también la lluvia de 72 h ÷ su umbral acumulado)
    A_en_vivo  = A + (1 − A) × mín(1, intensidad)
    Riesgo en vivo = 100 × A_en_vivo × E × (0,5 × Vf + 0,5 × Vs)

Así, con la misma lluvia, la casa frágil junto al arroyo sube de nivel antes y más que la casa firme lejos de él.
Otras señales en vivo suben la intensidad: la alerta oficial de deslizamientos (IDEAM) en ladera, la alerta oficial
de incendios y los focos de fuego vistos por satélite (NASA FIRMS) cerca de las zonas de incendio forestal.

Son supuestos declarados, no calibrados con pérdidas reales; se cambian aquí y todo se recalcula.
"""
from __future__ import annotations

from dataclasses import dataclass, field, replace

from .carga import Datos, Inmueble
from .modelo import ESCALA, PESO_VF, PESO_VS, Evaluacion, nivel

REDUCCION_MAX = 0.5        # el umbral de un inmueble puede bajar hasta la mitad del de la zona
PESOS_SUSCEPTIBILIDAD = {"cercania": 0.50, "vivienda": 0.35, "eventos": 0.15}
EVENTOS_SATURAN = 4        # igual que en el modelo
HORAS_ACUMULADO = 72       # las laderas responden a la lluvia de varios días
FACTOR_ACUMULADO = 4.0     # umbral de 72 h = 4 horas seguidas a su umbral horario
FRACCION_PREAVISO = 0.75   # igual que la regla de zona
FUEGO_CERCA_M = 1000       # un foco de fuego a 1 km o menos: intensidad 1
FUEGO_LEJOS_M = 5000       # a 5 km o más: 0
INTENSIDAD_ALERTA = {"alta": 1.0, "moderada": FRACCION_PREAVISO, "baja": 0.0}  # alertas oficiales por nivel
ESTADOS = ("normal", "preaviso", "alerta")

NOMBRE_COMPONENTE = {
    "cercania": {"inundacion": "Cercanía al cauce", "deslizamiento": "Pendiente del terreno",
                 "incendio_forestal": "Cercanía a la vegetación"},
    "vivienda": "Fragilidad de la vivienda",
    "eventos": "Eventos previos en el inmueble",
}


@dataclass
class UmbralInmueble:
    id: str
    tipo: str
    umbral_zona_mm_h: float | None
    umbral_mm_h: float | None            # None en zonas sin umbral de lluvia (incendio forestal)
    umbral_acumulado_mm: float | None    # solo en ladera
    susceptibilidad: float
    componentes: list[dict] = field(default_factory=list)  # cuánto baja el umbral cada componente


@dataclass
class Senales:
    """Lo que está pasando ahora en una zona. Cada valor dice de qué fuente sale."""
    mm_h: float | None = None
    acumulado_72h: float | None = None
    fuente_lluvia: str | None = None
    alerta_deslizamiento: str | None = None  # alta | moderada | baja (alerta oficial vigente para la zona)
    alerta_incendio: str | None = None       # alta | moderada | baja
    fuente_alerta: str | None = None
    fuego_m: float | None = None         # distancia al foco de fuego más cercano (FIRMS); por inmueble
    fuente_fuego: str | None = None


@dataclass
class EnVivo:
    id: str
    intensidad: float
    estado: str
    puntaje: float
    nivel: str
    puntaje_en_vivo: float
    nivel_en_vivo: str
    motivo: str


# El factor de cercanía al cauce, pendiente o cercanía a la vegetación: «fisica» en el motor 3.0, «cercania» antes.
CLAVES_CERCANIA = ("fisica", "cercania")


def susceptibilidad(ev: Evaluacion, i: Inmueble) -> tuple[float, list[dict]]:
    fc = next((f for f in ev.amenaza if f.clave in CLAVES_CERCANIA), None)
    cerc = fc.puntaje if fc else 0.0
    partes = {"cercania": cerc, "vivienda": ev.vf, "eventos": min(1.0, i.eventos_previos / EVENTOS_SATURAN)}
    s = sum(PESOS_SUSCEPTIBILIDAD[k] * v for k, v in partes.items())
    comps = []
    for k, v in partes.items():
        nombre = NOMBRE_COMPONENTE[k][i.tipo_amenaza] if k == "cercania" else NOMBRE_COMPONENTE[k]
        dato = (fc.valor if fc and fc.valor != "sin dato" else "No registrado") if k == "cercania" else \
            (f"{i.eventos_previos}" if k == "eventos" else f"Vf {v:.2f}".replace(".", ","))
        comps.append({"clave": k, "nombre": nombre, "dato": dato, "valor": round(v, 3),
                      "peso": PESOS_SUSCEPTIBILIDAD[k], "reduccion": round(REDUCCION_MAX * PESOS_SUSCEPTIBILIDAD[k] * v, 4)})
    return round(s, 4), comps


def umbral_inmueble(ev: Evaluacion, i: Inmueble, umbral_zona: float | None,
                    tipico: dict[str, float] | None = None) -> UmbralInmueble:
    """`tipico`: valor promedio de cada componente en la zona. El umbral de la zona es el del inmueble típico: el más
    susceptible que el promedio baja su umbral y el más firme lo sube. Así no se multiplican los avisos de la zona,
    se reparten según cada casa."""
    s, comps = susceptibilidad(ev, i)
    if umbral_zona is None:
        return UmbralInmueble(i.id, i.tipo_amenaza, None, None, None, s, comps)
    tipico = tipico or {}
    delta = 0.0
    for c in comps:
        ref = tipico.get(c["clave"], 0.0)
        c["tipico"] = round(ref, 3)
        c["reduccion"] = round(REDUCCION_MAX * c["peso"] * (c["valor"] - ref), 4)
        c["mm_h"] = round(umbral_zona * c["reduccion"], 1)  # mm/h que le quita (o, si es negativo, le suma)
        delta += c["reduccion"]
    factor = max(1 - REDUCCION_MAX, min(1 + REDUCCION_MAX, 1 - delta))
    u = round(umbral_zona * factor, 1)
    acum = round(FACTOR_ACUMULADO * u, 1) if i.tipo_amenaza == "deslizamiento" else None
    return UmbralInmueble(i.id, i.tipo_amenaza, umbral_zona, u, acum, s, comps)


def tipicos(d: Datos, evs: dict[str, Evaluacion]) -> dict[str, dict[str, float]]:
    """Promedio de cada componente de susceptibilidad por zona (el inmueble típico)."""
    suma: dict[str, dict[str, float]] = {}
    n: dict[str, int] = {}
    for i in d.inmuebles:
        if i.id not in evs:
            continue
        _, comps = susceptibilidad(evs[i.id], i)
        z = suma.setdefault(i.id_zona, {})
        for c in comps:
            z[c["clave"]] = z.get(c["clave"], 0.0) + c["valor"]
        n[i.id_zona] = n.get(i.id_zona, 0) + 1
    return {z: {k: v / n[z] for k, v in comps.items()} for z, comps in suma.items()}


def umbrales(d: Datos, evs: dict[str, Evaluacion]) -> dict[str, UmbralInmueble]:
    tip = tipicos(d, evs)
    return {i.id: umbral_inmueble(evs[i.id], i, d.zonas[i.id_zona].umbral_lluvia_mm_h if i.id_zona in d.zonas else None,
                                  tip.get(i.id_zona))
            for i in d.inmuebles if i.id in evs}


def _fuego(dist_m: float | None) -> float:
    if dist_m is None:
        return 0.0
    if dist_m <= FUEGO_CERCA_M:
        return 1.0
    return max(0.0, (FUEGO_LEJOS_M - dist_m) / (FUEGO_LEJOS_M - FUEGO_CERCA_M))


def intensidad(u: UmbralInmueble, s: Senales) -> tuple[float, str]:
    """Qué tan cerca está lo que pasa ahora del umbral del inmueble (1 = lo alcanza) y por qué."""
    candidatos: list[tuple[float, str]] = []
    if u.umbral_mm_h and s.mm_h is not None:
        candidatos.append((s.mm_h / u.umbral_mm_h, f"lluvia de {s.mm_h:g} mm/h; su umbral es {u.umbral_mm_h:g}"))
    if u.umbral_acumulado_mm and s.acumulado_72h is not None:
        candidatos.append((s.acumulado_72h / u.umbral_acumulado_mm,
                           f"{s.acumulado_72h:g} mm en 72 h; su umbral acumulado es {u.umbral_acumulado_mm:g}"))
    de = s.fuente_alerta or "alerta oficial"
    if u.tipo == "deslizamiento" and INTENSIDAD_ALERTA.get(s.alerta_deslizamiento or "", 0) > 0:
        candidatos.append((INTENSIDAD_ALERTA[s.alerta_deslizamiento], f"alerta {s.alerta_deslizamiento} por deslizamiento ({de})"))
    if u.tipo == "incendio_forestal" and INTENSIDAD_ALERTA.get(s.alerta_incendio or "", 0) > 0:
        candidatos.append((INTENSIDAD_ALERTA[s.alerta_incendio], f"alerta {s.alerta_incendio} por incendio ({de})"))
    if s.fuego_m is not None and _fuego(s.fuego_m) > 0:
        candidatos.append((_fuego(s.fuego_m), f"foco de fuego visto por satélite a {s.fuego_m / 1000:.1f} km".replace(".", ",")))
    if not candidatos:
        return 0.0, "sin lluvia ni señales en este momento"
    r, motivo = max(candidatos, key=lambda x: x[0])
    return round(r, 3), motivo


def estado(r: float) -> str:
    return "alerta" if r >= 1 else "preaviso" if r >= FRACCION_PREAVISO else "normal"


def en_vivo(ev: Evaluacion, u: UmbralInmueble, s: Senales) -> EnVivo:
    r, motivo = intensidad(u, s)
    a = ev.a + (1 - ev.a) * min(1.0, r)
    # Misma fórmula del motor (escala de la entrega, tope 100) con la amenaza dominante; la lluvia solo puede subirlo.
    p = max(ev.puntaje, round(min(100.0, ESCALA * a * ev.e * (PESO_VF * ev.vf + PESO_VS * ev.vs)), 1))
    return EnVivo(ev.id, r, estado(r), ev.puntaje, ev.nivel, p, nivel(p), motivo)


def evaluar_zonas(d: Datos, evs: dict[str, Evaluacion], us: dict[str, UmbralInmueble],
                  senales: dict[str, Senales], fuego_por_inmueble: dict[str, float] | None = None) -> dict[str, EnVivo]:
    """Riesgo en vivo de cada inmueble con las señales de su zona (y la distancia al fuego, si la hay)."""
    out = {}
    for i in d.inmuebles:
        if i.id not in evs:
            continue
        s = senales.get(i.id_zona) or Senales()
        if fuego_por_inmueble and i.id in fuego_por_inmueble:
            s = replace(s, fuego_m=fuego_por_inmueble[i.id])
        out[i.id] = en_vivo(evs[i.id], us[i.id], s)
    return out


def resumen(d: Datos, vivos: dict[str, EnVivo]) -> dict:
    personas = {i.id: i for i in d.inmuebles}
    def contar(filtro) -> dict:
        ids = [v.id for v in vivos.values() if filtro(v)]
        return {"inmuebles": len(ids), "personas": sum(personas[x].num_personas for x in ids),
                "vulnerables": sum(personas[x].vulnerables for x in ids)}
    return {
        "en_alerta": contar(lambda v: v.estado == "alerta"),
        "en_preaviso": contar(lambda v: v.estado == "preaviso"),
        "suben_a_critico": contar(lambda v: v.nivel != "critico" and v.nivel_en_vivo == "critico"),
        "suben_de_nivel": contar(lambda v: v.nivel_en_vivo != v.nivel),
        "criticos_en_vivo": contar(lambda v: v.nivel_en_vivo == "critico"),
    }


def parametros() -> dict:
    return {
        "formula_umbral": "umbral_inmueble = umbral_zona × (1 − 0,5 × susceptibilidad)",
        "susceptibilidad": PESOS_SUSCEPTIBILIDAD, "reduccion_max": REDUCCION_MAX,
        "formula_en_vivo": "A_en_vivo = A + (1 − A) × mín(1, lluvia ÷ umbral_inmueble); misma fórmula de riesgo",
        "acumulado": {"horas": HORAS_ACUMULADO, "factor": FACTOR_ACUMULADO, "solo": "deslizamiento"},
        "preaviso": FRACCION_PREAVISO, "fuego_m": [FUEGO_CERCA_M, FUEGO_LEJOS_M], "alertas_oficiales": INTENSIDAD_ALERTA,
        "nota": "Supuestos declarados, no calibrados con pérdidas reales.",
    }
