"""Puntaje de riesgo explicable (0-100) por inmueble: el motor del equipo de datos (contrato de datos v1.4.0).

    Riesgo = A × (0,45 × VF + 0,55 × VS) × E          Puntaje = mín(100, 100 × Riesgo ÷ REF × 100), REF = 45,5

- A, amenaza (0-1) de la amenaza propia del inmueble (la de su zona):
    0,45 × nivel (alta 1, media 0,6, baja 0,2) + 0,315 × variable física (cercanía al cauce, a la vegetación o
    pendiente) + 0,135 × eventos previos en el inmueble (÷ 6) + 0,10 × historial de la zona (tasa de eventos por 100
    inmuebles con decaimiento de 5 años y encogimiento hacia el promedio del tipo de zona, escalada 0-1 entre zonas).
    Donde la zona tiene umbral de lluvia: A = 0,95 × lo anterior + 0,05 × sensibilidad a la lluvia ((40 - umbral) ÷ 20).
- VF, vulnerabilidad física (0-1): material 0,30, estado estructural 0,35, ocupación informal 0,10 y la variable
  específica de la amenaza 0,25 (sin alcantarillado en inundación, sin muro en deslizamiento; en incendio no aplica y
  los demás pesos se reparten).
- VS, vulnerabilidad social (0-1): composición del hogar 0,486 (menores de 5, mayores y discapacidad ÷ personas ÷ 0,6),
  SISBÉN 0,2025, tenencia 0,1215 (ambos promediados por personas), hacinamiento 0,09 (m² por persona) y acceso a
  salud 0,05 y a vía de salida 0,05. Un inmueble sin hogares o sin personas recibe la mediana de VS.
- E, exposición (0,1-1): log(1 + personas) ÷ log(1 + 14), con piso 0,1. Reubicar deja E = 0.
- Multiamenaza: las otras dos amenazas se calculan con capas externas (DEM y cobertura) y el peso de cada amenaza en
  la zona según su historial de eventos. El puntaje es el de la amenaza dominante; el orden usa el puntaje sin el
  tope de 100.

Niveles: bajo < 25 ≤ medio < 50 ≤ alto < 75 ≤ crítico.

Cada factor de vulnerabilidad aporta una cantidad exacta de puntos; la suma de los aportes es el puntaje. A y E se
explican como multiplicadores con su propio desglose. Un dato vacío no se inventa: se usa el valor «Sin dato» que
declara el motor y el factor queda marcado. La reproducción exacta de resultados_riesgo.csv se prueba en
tests/test_entrega.py.
"""
from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass, field
from statistics import median

from .carga import NOMBRE_TIPO, TIPOS, Datos, Inmueble

VERSION = "3.0 (motor del equipo de datos, contrato v1.4.0)"

# --- Amenaza ---
PESOS_AMENAZA = {"nivel": 0.45, "fisica": 0.315, "eventos": 0.135, "zona": 0.10}
VALOR_NIVEL = {"alta": 1.0, "media": 0.6, "baja": 0.2}
FISICA = {  # (variable, valor 0 en, valor 1 en)
    "inundacion": ("distancia_cauce_m", 300.0, 0.0),
    "incendio_forestal": ("distancia_vegetacion_m", 250.0, 0.0),
    "deslizamiento": ("pendiente_pct", 0.0, 50.0),
}
NOMBRE_FISICA = {
    "inundacion": "Cercanía al cauce",
    "deslizamiento": "Pendiente del terreno",
    "incendio_forestal": "Cercanía a la vegetación",
}
EVENTOS_SATURAN = 6
K_ENCOGIMIENTO = 20          # pseudo-inmuebles con el promedio del tipo de zona
VIDA_MEDIA_EVENTOS = 5       # años en que un evento pierde la mitad de su peso
ANIO_REF = 2026
PESO_UMBRAL = 0.05           # sensibilidad a la lluvia dentro de A (zonas con umbral)
UMBRAL_LLUVIA_MM_H = (20.0, 40.0)

# --- Vulnerabilidad ---
PESO_VF = 0.45
PESO_VS = 0.55
VALOR_MATERIAL = {"Bloque/concreto": 0.2, "Mixto": 0.5, "Bahareque": 0.7, "Madera": 0.8,
                  "Materiales recuperados": 1.0}
VALOR_ESTADO = {"Bueno": 0.0, "Regular": 0.5, "Malo": 1.0}
SIN_DATO = {"material": 0.65, "estado": 0.7}
PESOS_VF = {"material": 0.30, "estado": 0.35, "informal": 0.10, "especifica": 0.25}
VALOR_SISBEN = {"A": 1.0, "B": 0.75, "C": 0.4, "D": 0.1, "Sin encuesta": 0.6}
VALOR_TENENCIA = {"Posesión sin título": 1.0, "Familiar/cedida": 0.6, "Arriendo": 0.5, "Propia": 0.1}
PESOS_VS = {"composicion": 0.486, "sisben": 0.2025, "tenencia": 0.1215, "hacinamiento": 0.09,
            "acceso_salud": 0.05, "acceso_via": 0.05}
COMPOSICION_SATURA = 0.6     # 60 % de personas vulnerables = valor 1
HACINAMIENTO_M2 = (6.0, 12.0)
DIST_SALUD_M = (500.0, 2500.0)
DIST_VIA_M = (100.0, 700.0)

# --- Exposición ---
PERSONAS_TOPE = 14
E_MIN = 0.10

# --- Multiamenaza ---
K_HIST = 10
HAND_REF_M = 6.0
FRAC_ARBOLADO_MIN = 0.4
AMENAZA_EVENTO = {"Deslizamiento": "deslizamiento", "Agrietamiento de viviendas": "deslizamiento",
                  "Caída de muro": "deslizamiento", "Inundación": "inundacion", "Encharcamiento": "inundacion",
                  "Arrastre por corriente": "inundacion"}  # el resto: incendio forestal

REF = 45.5                   # p99 de 100 × A × V × E en los datos de la entrega
ESCALA = 100 * 100 / REF

NIVELES = ("bajo", "medio", "alto", "critico")
NOMBRE_NIVEL = {"bajo": "Bajo", "medio": "Medio", "alto": "Alto", "critico": "Crítico"}
UMBRALES = {"medio": 25.0, "alto": 50.0, "critico": 75.0}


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
    factor_amenaza: float = 1.0    # obra de mitigación: A de la amenaza propia × factor
    mejoramiento: bool = False     # mejoramiento estructural: estado Bueno y material no precario
    factor_vs: float = 1.0         # vigilancia o comunicación: VS × factor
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
    factores: list[Factor]   # vulnerabilidad física y social de la amenaza dominante, con aporte
    personas: int
    vulnerables: int
    reubicado: bool = False
    posicion: int | None = None
    faltantes: list[str] = field(default_factory=list)
    sin_tope: float = 0.0                    # puntaje sin el tope de 100: ordena la priorización
    amenaza_dominante: str = ""
    secundaria_dominante: bool = False       # domina una amenaza que no es la de la zona (capa externa)
    riesgos: dict[str, float] = field(default_factory=dict)   # puntaje por amenaza
    confianza: str | None = None             # estabilidad del nivel (análisis de sensibilidad de la entrega)


def _lineal(x: float, cero: float, uno: float) -> float:
    return max(0.0, min(1.0, (x - cero) / (uno - cero)))


def _clip(x: float) -> float:
    return max(0.0, min(1.0, x))


def _num(x: float, dec: int = 0) -> str:
    return f"{x:,.{dec}f}".replace(",", " ").replace(".", ",")


def eventos_por_zona(d: Datos) -> dict[str, int]:
    out = {z: 0 for z in d.zonas}
    for e in d.eventos:
        out[e.id_zona] = out.get(e.id_zona, 0) + 1
    return out


def exposicion(personas: int) -> float:
    # Con 3 decimales, como la guarda y usa el motor de la entrega.
    return round(max(E_MIN, min(1.0, math.log1p(personas) / math.log1p(PERSONAS_TOPE))), 3)


class Modelo:
    """Evalúa inmuebles. Calcula una vez el contexto de cada zona (historial, umbral de lluvia, peso de cada
    amenaza) y la VS de referencia para inmuebles sin hogares."""

    def __init__(self, datos: Datos):
        self.eventos_zona = eventos_por_zona(datos)
        inms = datos.inmuebles
        n_inm: dict[str, int] = defaultdict(int)
        tipo_zona: dict[str, str] = {}
        for i in inms:
            n_inm[i.id_zona] += 1
            tipo_zona.setdefault(i.id_zona, i.tipo_amenaza)
        # Historial de la zona: eventos con decaimiento (normalizados a promedio 1), encogidos hacia el tipo de zona.
        pesos = [0.5 ** ((ANIO_REF - e.fecha.year) / VIDA_MEDIA_EVENTOS) for e in datos.eventos]
        media = sum(pesos) / len(pesos) if pesos else 1.0
        n_ev: dict[str, float] = defaultdict(float)
        for e, w in zip(datos.eventos, pesos):
            n_ev[e.id_zona] += w / media
        prefijo = {z: z[:2] for z in n_inm}
        ev_tipo: dict[str, float] = defaultdict(float)
        inm_tipo: dict[str, int] = defaultdict(int)
        for z in n_inm:
            ev_tipo[prefijo[z]] += n_ev.get(z, 0.0)
            inm_tipo[prefijo[z]] += n_inm[z]
        tasa = {z: (n_ev.get(z, 0.0) + K_ENCOGIMIENTO * ev_tipo[prefijo[z]] / inm_tipo[prefijo[z]])
                / (n_inm[z] + K_ENCOGIMIENTO) * 100 for z in n_inm}
        lo, hi = min(tasa.values(), default=0.0), max(tasa.values(), default=1.0)
        self.tasa_zona = tasa
        # El motor de la entrega guarda ambos factores de zona con 3 decimales y calcula A con ese valor.
        self.factor_zona = {z: round((t - lo) / (hi - lo), 3) if hi > lo else 0.0 for z, t in tasa.items()}
        # Sensibilidad a la lluvia desde el umbral de la zona (incendio no tiene umbral).
        u0, u1 = UMBRAL_LLUVIA_MM_H
        self.umbral_zona = {z.id: z.umbral_lluvia_mm_h for z in datos.zonas.values()}
        self.factor_umbral = {z: round(_clip((u1 - u) / (u1 - u0)), 3) for z, u in self.umbral_zona.items() if u is not None}
        # Peso de cada amenaza en la zona (participación de sus eventos, relativa a la amenaza propia, máx. 1).
        n_zj: dict[str, dict[str, int]] = {z: {t: 0 for t in TIPOS} for z in n_inm}
        for e in datos.eventos:
            if e.id_zona in n_zj:
                n_zj[e.id_zona][AMENAZA_EVENTO.get(e.tipo_evento, "incendio_forestal")] += 1
        self.peso_amenaza: dict[str, dict[str, float]] = {}
        for z, c in n_zj.items():
            total = sum(c.values())
            s = {t: (c[t] + K_HIST / len(TIPOS)) / (total + K_HIST) for t in TIPOS}
            self.peso_amenaza[z] = {t: min(1.0, s[t] / s[tipo_zona[z]]) for t in TIPOS}
        # VS de referencia: mediana de los inmuebles con hogares y personas.
        vs = [v for v in (self._vs_bruta(i) for i in inms) if v is not None]
        self.vs_referencia = median(vs) if vs else 0.5

    # --- Amenaza ---
    def amenaza(self, i: Inmueble) -> list[Factor]:
        con_umbral = i.id_zona in self.factor_umbral
        k = (1 - PESO_UMBRAL) if con_umbral else 1.0
        out = [Factor("amenaza", "nivel", "Nivel de amenaza de la zona", i.nivel_amenaza,
                      VALOR_NIVEL.get(i.nivel_amenaza, VALOR_NIVEL["media"]), PESOS_AMENAZA["nivel"] * k,
                      faltante=i.nivel_amenaza not in VALOR_NIVEL)]
        var, cero, uno = FISICA[i.tipo_amenaza]
        x = getattr(i, var)
        unidad = " %" if var == "pendiente_pct" else " m"
        out.append(Factor("amenaza", "fisica", NOMBRE_FISICA[i.tipo_amenaza],
                          "sin dato" if x is None else f"{x:g}".replace(".", ",") + unidad,
                          0.0 if x is None else _lineal(x, cero, uno), PESOS_AMENAZA["fisica"] * k, faltante=x is None))
        out.append(Factor("amenaza", "eventos", "Eventos previos en el inmueble", str(i.eventos_previos),
                          min(1.0, i.eventos_previos / EVENTOS_SATURAN), PESOS_AMENAZA["eventos"] * k))
        n = self.eventos_zona.get(i.id_zona, 0)
        out.append(Factor("amenaza", "zona", "Historial de eventos de la zona",
                          f"{n} eventos · {_num(self.tasa_zona.get(i.id_zona, 0.0), 1)} por 100 inmuebles",
                          self.factor_zona.get(i.id_zona, 0.0), PESOS_AMENAZA["zona"] * k))
        if con_umbral:
            out.append(Factor("amenaza", "lluvia", "Sensibilidad a la lluvia (umbral de la zona)",
                              f"{_num(self.umbral_zona[i.id_zona])} mm/h", self.factor_umbral[i.id_zona], PESO_UMBRAL))
        return out

    def _susceptibilidad_externa(self, i: Inmueble, tipo: str) -> float | None:
        c = i.capas
        try:
            if tipo == "inundacion":
                return _clip(0.5 * (1 - c["dist_drenaje_dem_m"] / 300) + 0.5 * (1 - c["hand_m"] / HAND_REF_M))
            if tipo == "deslizamiento":
                return _clip(c["pend_dem_pct"] / 50)
            return _clip(1 - c["dist_arbolado_m"] / 250) * _clip(c["frac_arbolado_250m"] / FRAC_ARBOLADO_MIN)
        except KeyError:
            return None

    # --- Vulnerabilidad física ---
    @staticmethod
    def fisicos(i: Inmueble, aj: Ajuste, tipo: str | None = None) -> list[Factor]:
        tipo = tipo or i.tipo_amenaza
        mat = i.material
        if aj.mejoramiento and (mat is None or VALOR_MATERIAL.get(mat, 1.0) >= 0.7):
            mat = "Bloque/concreto"
        est = "Bueno" if aj.mejoramiento else i.estado_estructural
        filas: list[tuple[str, str, str, float, bool]] = [
            ("material", "Material predominante", mat or "sin dato",
             VALOR_MATERIAL.get(mat, SIN_DATO["material"]) if mat else SIN_DATO["material"], mat not in VALOR_MATERIAL),
            ("estado", "Estado estructural", est or "sin dato",
             VALOR_ESTADO.get(est, SIN_DATO["estado"]) if est else SIN_DATO["estado"], est not in VALOR_ESTADO),
            ("informal", "Ocupación informal", i.tipo_ocupacion or "sin dato",
             1.0 if i.tipo_ocupacion == "Informal" else 0.0, False),
        ]
        if tipo == "inundacion" and i.alcantarillado is not None:
            filas.append(("especifica", "Sin alcantarillado", "sí tiene" if i.alcantarillado else "no tiene",
                          0.0 if i.alcantarillado else 1.0, False))
        elif tipo == "deslizamiento" and i.muro_contencion is not None:
            filas.append(("especifica", "Sin muro de contención", "sí tiene" if i.muro_contencion else "no tiene",
                          0.0 if i.muro_contencion else 1.0, False))
        total = sum(PESOS_VF[c] for c, *_ in filas)
        return [Factor("fisica", c, n, t, v, PESOS_VF[c] / total, faltante=f) for c, n, t, v, f in filas]

    # --- Vulnerabilidad social ---
    @staticmethod
    def _promedio_hogares(i: Inmueble, tabla: dict[str, float], attr: str) -> tuple[float | None, str]:
        pares = [(tabla.get(getattr(h, attr) or "", tabla.get("Sin encuesta", 0.6)), h.num_personas, getattr(h, attr))
                 for h in i.hogares]
        peso = sum(n for _, n, _ in pares)
        textos = ", ".join(sorted({t or "sin dato" for _, _, t in pares}))
        if not pares or peso <= 0:
            return None, textos or "sin hogares"
        return sum(v * n for v, n, _ in pares) / peso, textos

    def _componentes_sociales(self, i: Inmueble) -> list[Factor] | None:
        """Los seis componentes de VS, o None si el inmueble no tiene hogares o personas (usa la mediana)."""
        p = i.num_personas
        if p <= 0 or not i.hogares:
            return None
        v_s, t_s = self._promedio_hogares(i, VALOR_SISBEN, "grupo_sisben")
        v_t, t_t = self._promedio_hogares(i, VALOR_TENENCIA, "tenencia")
        if v_s is None or v_t is None:
            return None
        vul = i.vulnerables
        filas: list[tuple[str, str, str, float | None]] = [
            ("composicion", "Menores de 5, mayores y personas con discapacidad", f"{vul} de {p} personas",
             _clip(vul / p / COMPOSICION_SATURA)),
            ("sisben", "Grupo SISBÉN", t_s, v_s),
            ("tenencia", "Tenencia de la vivienda", t_t, v_t),
        ]
        m2 = i.area_m2 / p if i.area_m2 else None
        filas.append(("hacinamiento", "Hacinamiento (m² por persona)",
                      "sin dato" if m2 is None else f"{_num(m2, 1)} m²",
                      None if m2 is None else _lineal(m2, HACINAMIENTO_M2[1], HACINAMIENTO_M2[0])))
        filas.append(("acceso_salud", "Distancia al centro de salud",
                      "sin dato" if i.dist_salud_m is None else f"{_num(i.dist_salud_m)} m",
                      None if i.dist_salud_m is None else _lineal(i.dist_salud_m, *DIST_SALUD_M)))
        filas.append(("acceso_via", "Distancia a la vía de salida",
                      "sin dato" if i.dist_via_salida_m is None else f"{_num(i.dist_via_salida_m)} m",
                      None if i.dist_via_salida_m is None else _lineal(i.dist_via_salida_m, *DIST_VIA_M)))
        # Datos crudos sin capa de accesos: los componentes que faltan no cuentan y se reparten sus pesos.
        conocidos = [(c, n, t, v) for c, n, t, v in filas if v is not None]
        total = sum(PESOS_VS[c] for c, *_ in conocidos)
        return [Factor("social", c, n, t, v, PESOS_VS[c] / total) for c, n, t, v in conocidos]

    def _vs_bruta(self, i: Inmueble) -> float | None:
        comp = self._componentes_sociales(i)
        return None if comp is None else sum(f.peso * f.puntaje for f in comp)

    def sociales(self, i: Inmueble) -> list[Factor]:
        comp = self._componentes_sociales(i)
        if comp is not None:
            return comp
        motivo = "sin hogares registrados" if not i.hogares else "sin personas registradas"
        return [Factor("social", "referencia", "Vulnerabilidad social de referencia",
                       f"mediana de la ciudad ({motivo})", self.vs_referencia, 1.0)]

    # --- Evaluación ---
    def evaluar(self, i: Inmueble, aj: Ajuste | None = None) -> Evaluacion:
        aj = aj or Ajuste()
        amenaza = self.amenaza(i)
        a_propia = min(1.0, sum(f.peso * f.puntaje for f in amenaza) * aj.factor_amenaza)
        e = 0.0 if aj.reubicado else exposicion(i.num_personas)
        expo = Factor("exposicion", "personas", "Personas expuestas",
                      "reubicadas" if aj.reubicado else f"{i.num_personas}", e, 1.0)
        soc = self.sociales(i)
        for f in soc:
            f.puntaje *= aj.factor_vs
        vs = sum(f.peso * f.puntaje for f in soc)

        # Riesgo por amenaza: la propia con A completa; las otras con la capa externa y el peso de la zona.
        brutos: dict[str, tuple[float, float, list[Factor], list[Factor]]] = {}
        for t in TIPOS:
            if t == i.tipo_amenaza:
                a_t, fa = a_propia, amenaza
            else:
                sus = self._susceptibilidad_externa(i, t)
                if sus is None:
                    continue
                w = self.peso_amenaza.get(i.id_zona, {}).get(t, 0.0)
                a_t = w * sus
                fa = [Factor("amenaza", "externa", f"Susceptibilidad a {NOMBRE_TIPO[t].lower()} (capa externa)",
                             f"{_num(sus, 2)} × peso de la amenaza en la zona {_num(w, 2)}", sus, w)]
            fis = self.fisicos(i, aj, t)
            vf_t = sum(f.peso * f.puntaje for f in fis)
            brutos[t] = (ESCALA * a_t * e * (PESO_VF * vf_t + PESO_VS * vs), a_t, fa, fis)
        riesgos = {t: round(min(100.0, b[0]), 1) for t, b in brutos.items()}
        propio = riesgos[i.tipo_amenaza]
        dom = max((t for t in riesgos if t != i.tipo_amenaza), key=lambda t: riesgos[t], default=None)
        secundaria = dom is not None and riesgos[dom] > propio
        t_dom = dom if secundaria else i.tipo_amenaza
        bruto, a, fa, fis = brutos[t_dom]
        escala = min(1.0, 100.0 / bruto) if bruto > 0 else 1.0
        vf = sum(f.peso * f.puntaje for f in fis)
        for f in fis:
            f.aporte = ESCALA * a * e * PESO_VF * f.peso * f.puntaje * escala
        for f in soc:
            f.aporte = ESCALA * a * e * PESO_VS * f.peso * f.puntaje * escala
        puntaje = riesgos[t_dom]
        faltantes = [f.nombre for f in amenaza + fis + soc if f.faltante]
        return Evaluacion(i.id, puntaje, nivel(puntaje), a, e, vf, vs, fa, expo, fis + soc, i.num_personas,
                          i.vulnerables, aj.reubicado, faltantes=faltantes,
                          sin_tope=max(b[0] for b in brutos.values()), amenaza_dominante=t_dom,
                          secundaria_dominante=secundaria, riesgos=riesgos, confianza=i.confianza_nivel)


def priorizar(evaluaciones: dict[str, Evaluacion]) -> list[Evaluacion]:
    """Orden de atención: mayor puntaje sin tope; a igualdad, más personas vulnerables; luego más personas; luego id."""
    orden = sorted(evaluaciones.values(), key=lambda e: (-e.sin_tope, -e.vulnerables, -e.personas, e.id))
    for n, e in enumerate(orden, 1):
        e.posicion = n
    return orden


def _f(x: float, dec: int = 2) -> str:
    return f"{x:.{dec}f}".replace(".", ",")


def explicar(ev: Evaluacion, i: Inmueble) -> str:
    """Frase corta y verificable: por qué este inmueble tiene este puntaje."""
    if ev.reubicado:
        return "Reubicado: los hogares salen de la zona de amenaza y la exposición pasa a 0."
    principales = [f for f in sorted(ev.factores, key=lambda f: f.aporte, reverse=True) if f.aporte >= 0.5][:3]
    partes = "; ".join(f"{f.nombre.lower()}: {f.valor} (+{f.aporte:.0f})" for f in principales)
    posicion = f", posición {ev.posicion}" if ev.posicion else ""
    if ev.secundaria_dominante:
        amenaza = (f"Domina la amenaza de {NOMBRE_TIPO[ev.amenaza_dominante].lower()} (capa externa, confianza baja; "
                   f"{ev.riesgos[ev.amenaza_dominante]:.0f} frente a {ev.riesgos[i.tipo_amenaza]:.0f} por "
                   f"{NOMBRE_TIPO[i.tipo_amenaza].lower()}, la amenaza de su zona; A = {_f(ev.a)})")
    else:
        fis = next(f for f in ev.amenaza if f.clave == "fisica")
        amenaza = (f"Amenaza {i.nivel_amenaza} de {NOMBRE_TIPO[i.tipo_amenaza].lower()} "
                   f"({fis.nombre.lower()}: {fis.valor}; A = {_f(ev.a)})")
    texto = (f"Riesgo {NOMBRE_NIVEL[ev.nivel].lower()} ({ev.puntaje:.0f}/100{posicion}). {amenaza}, "
             f"{ev.personas} personas expuestas (E = {_f(ev.e)}).")
    if partes:
        texto += f" Lo que más suma: {partes}."
    if ev.faltantes:
        texto += f" Sin dato (se usa el valor declarado y se pide visita): {', '.join(x.lower() for x in ev.faltantes)}."
    return texto


def parametros() -> dict:
    return {
        "version": VERSION,
        "fuente": "Motor de riesgo del equipo de datos (data/entrega, contrato de datos v1.4.0)",
        "formula": "Riesgo = A × (0,45 × VF + 0,55 × VS) × E; puntaje = mín(100, 100 × Riesgo ÷ 45,5 × 100)",
        "ref": REF, "peso_vf": PESO_VF, "peso_vs": PESO_VS,
        "amenaza": {"pesos": PESOS_AMENAZA, "valor_nivel": VALOR_NIVEL,
                    "fisica": {t: {"variable": v, "valor_0_en": c, "valor_1_en": u, "nombre": NOMBRE_FISICA[t]}
                               for t, (v, c, u) in FISICA.items()},
                    "eventos_previos": f"eventos ÷ {EVENTOS_SATURAN} (máximo 1)",
                    "historial_zona": (f"tasa de eventos por 100 inmuebles (vida media {VIDA_MEDIA_EVENTOS} años, "
                                       f"encogimiento K = {K_ENCOGIMIENTO}), escalada 0-1 entre zonas"),
                    "sensibilidad_lluvia": {"peso": PESO_UMBRAL, "umbral_mm_h_valor_1": UMBRAL_LLUVIA_MM_H[0],
                                            "umbral_mm_h_valor_0": UMBRAL_LLUVIA_MM_H[1]}},
        "vulnerabilidad_fisica": {"pesos": PESOS_VF, "material": VALOR_MATERIAL, "estado": VALOR_ESTADO,
                                  "sin_dato": SIN_DATO,
                                  "especifica": {"inundacion": "sin alcantarillado", "deslizamiento": "sin muro",
                                                 "incendio_forestal": "no aplica (se reparten los pesos)"}},
        "vulnerabilidad_social": {"pesos": PESOS_VS, "sisben": VALOR_SISBEN, "tenencia": VALOR_TENENCIA,
                                  "composicion": f"(menores de 5 + mayores + discapacidad) ÷ personas ÷ {COMPOSICION_SATURA}",
                                  "hacinamiento_m2_por_persona": HACINAMIENTO_M2, "acceso_salud_m": DIST_SALUD_M,
                                  "acceso_via_m": DIST_VIA_M, "sin_hogares": "mediana de VS"},
        "exposicion": {"formula": f"E = máx({E_MIN}, mín(1, log(1 + personas) ÷ log(1 + {PERSONAS_TOPE})))",
                       "reubicado": 0},
        "multiamenaza": {"k_hist": K_HIST, "hand_ref_m": HAND_REF_M, "frac_arbolado_min": FRAC_ARBOLADO_MIN,
                         "regla": "puntaje de la amenaza dominante; el orden usa el puntaje sin tope"},
        "valor_faltante": SIN_DATO,
        "umbrales": UMBRALES,
        "niveles": NIVELES,
    }
