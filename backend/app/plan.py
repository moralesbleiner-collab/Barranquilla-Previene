"""Plan de prevención por zona: medida, inmuebles y personas cubiertas, orden, meta de reducción y costo.

Quién hace qué:

- El PROGRAMA arma para cada zona varias opciones completas (paquetes de acciones) y simula cada una con el
  modelo de riesgo: críticos que quedan, personas y vulnerables que salen de riesgo crítico, inmuebles que bajan
  de nivel, hogares reubicados y costo.
- Las REGLAS DE SEGURIDAD descartan las opciones inaceptables, en la línea de la Ley 1523 de 2012:
  1. primero la vida: ninguna opción puede dejar más inmuebles con amenaza alta en riesgo crítico que otra;
  2. no dejar en riesgo crítico inmuebles que otra opción sí saca;
  3. en zonas con riesgo alto o construcciones nuevas no basta con comunicar: hay que vigilar la ocupación;
  4. Ley 1523: solo se traslada a hogares cuyo riesgo no se puede mitigar a un costo razonable. Si otra opción saca
     de riesgo crítico a las mismas personas (y vulnerables) trasladando menos hogares y cuesta como máximo el doble
     en 10 años (TOPE_COSTO_MITIGAR), la que traslada más se descarta;
  5. se descarta la opción que otra supera en todo (igual o más personas fuera de riesgo crítico, igual o más
     inmuebles que bajan de nivel, igual o menos hogares trasladados y menor o igual costo a 10 años).
  Solo se reubica a hogares de inmuebles críticos con amenaza alta de inundación o deslizamiento.
- El MODELO QVAC (planificador.py) elige una opción admisible y explica por qué. Si QVAC no está listo, falla o
  elige una opción no válida, decide la regla: la primera admisible en el orden de PREFERENCIA_REGLA (mitigar con
  obra local y mejoramiento, y reubicar solo lo no mitigable; si no hay críticos, vigilar; si no, comunicar).

Opciones que se simulan:
- Con inmuebles críticos: MITIGAR (obra local + mejoramiento + reubicar lo no mitigable), OBRA MAYOR (inundación:
  canalización del tramo crítico), REUBICAR LOS CRÍTICOS en amenaza alta sin obra, y SOLO VIGILAR (para mostrar
  que las reglas la descartan).
- Sin críticos: VIGILAR, PREVENIR (obra local + mejoramiento de los inmuebles en riesgo alto) y SOLO COMUNICAR.

En todas las opciones se suman, cuando aplican, la vigilancia (visita técnica a construcciones nuevas, informales
sin visita vigente o con datos vacíos) y la comunicación a las familias (mensaje directo solo a quien aceptó
notificaciones; a los demás, alerta general de zona y visita).

Orden de intervención: primero la zona con más condiciones de vulnerabilidad (menores de 5, adultos mayores y
personas con discapacidad; una persona puede sumar más de una) en inmuebles críticos; a igualdad, más inmuebles
críticos, más personas en críticos, más inmuebles en riesgo alto y mayor riesgo medio. Los costos salen de costos_referencia.csv; las cantidades (metros, hectáreas) son supuestos declarados.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from typing import Callable

from . import geo
from .carga import NOMBRE_TIPO, Datos, Inmueble, Zona
from .modelo import NIVELES, Ajuste, Evaluacion, Modelo

MEDIDAS = {
    "mitigar": "Mitigar",
    "reubicar": "Reubicar",
    "vigilar": "Vigilar y controlar la ocupación",
    "comunicar": "Comunicar a las familias",
}
OBRA = {  # obra de mitigación incluida en la propuesta (costo bajo, se puede hacer ya)
    "inundacion": {"factor_amenaza": 0.85, "accion": "Limpieza y mantenimiento del cauce y sus desagües",
                   "alcance": "zona"},
    "deslizamiento": {"factor_amenaza": 0.7, "accion": "Muros de contención y drenaje de la ladera",
                      "alcance": "vivienda"},
    "incendio_forestal": {"factor_amenaza": 0.5, "accion": "Franja cortafuego y limpieza de vegetación",
                          "alcance": "zona"},
}
OBRA_MAYOR = {  # obra grande: se compara como alternativa, no entra por defecto (requiere cofinanciación)
    "inundacion": {"factor_amenaza": 0.6, "accion": "Canalización del tramo crítico del cauce"},
}
UMBRAL_NO_MITIGABLE = 0.5        # fracción de críticos no mitigables a partir de la cual la medida es reubicar
DISTANCIA_TRAMO_CRITICO_M = 100  # tramo de cauce a canalizar: a menos de esta distancia de inmuebles críticos
METROS_MURO_POR_VIVIENDA = 12    # frente de muro y drenaje por vivienda en ladera (supuesto)
PRECARIOS = ("Materiales recuperados", "Madera", "Bahareque")
TIPOS_REUBICABLES = ("inundacion", "deslizamiento")
HORIZONTE_ANOS = 10            # el costo se compara con inversión + mantenimiento de 10 años
TOPE_COSTO_MITIGAR = 2.0       # regla 4: mitigar en vez de trasladar si cuesta hasta el doble en 10 años
PREFERENCIA_REGLA = ("mitigar", "obra_mayor", "reubicar_criticos", "vigilar", "mitigar_preventivo", "comunicar")
# Piezas con las que QVAC diseña opciones. El programa sabe simular cada una con el modelo de riesgo y costearla con
# la tabla de costos de referencia: el modelo decide la combinación, nunca las cifras.
PIEZAS = ("OBRA", "CANAL", "MEJORAR", "REUBICAR_NM", "REUBICAR_ALTA", "VIGILAR")
DUPLICADA = "Mismo efecto y costo que otra opción de la lista."
NOMBRE_PIEZA = {"OBRA": "Obra de mitigación", "CANAL": "Canalización del tramo crítico", "MEJORAR": "Mejoramiento de viviendas",
                "REUBICAR_NM": "Reasentar lo no mitigable", "REUBICAR_ALTA": "Reasentar críticos en amenaza alta",
                "VIGILAR": "Vigilancia y control urbano"}


# Las zonas de incendio forestal no tienen umbral de lluvia: la amenaza es la sequía (ver lluvia.py).
ALERTAS = {"inundacion": "alertas por lluvia", "deslizamiento": "alertas por lluvia",
           "incendio_forestal": "avisos de prevención de quemas"}

def plural(n: int, singular: str, plural_: str | None = None) -> str:
    return f"{n} {singular if n == 1 else (plural_ or singular + 's')}"


@dataclass
class Componente:
    medida: str
    accion: str
    regla: str
    inmuebles: list[str]
    hogares: int
    personas: int
    vulnerables: int
    costo_cop: float = 0.0
    costo_anual_cop: float = 0.0
    detalle_costo: str = ""
    efecto: dict = field(default_factory=dict)  # cómo cambia el modelo: obra (factor), mejoramiento, reubicación


@dataclass
class Alternativa:
    clave: str
    nombre: str
    costo_cop: float
    criticos_que_bajan: int
    personas_que_salen_de_critico: int
    vulnerables_que_salen_de_critico: int
    reubicados: int


@dataclass
class Opcion:
    """Un paquete completo de acciones para una zona, ya simulado con el modelo de riesgo."""
    codigo: str
    nombre: str
    medida: str
    por_que: str
    componentes: list[Componente]
    despues: dict[str, Evaluacion]
    reubicados: set[str]
    metricas: dict
    letra: str = ""            # A, B, C… solo las admisibles
    descartada_por: str = ""   # regla que incumple; vacío = admisible
    origen: str = "regla"      # qvac (diseñada por el modelo) | regla (plantilla del programa)
    piezas: tuple[str, ...] = ()
    enfoque: str = ""          # frase de QVAC con la idea de la opción (validada); los efectos van en por_que
    equivale: str = ""         # código de la opción de la regla con el mismo efecto (QVAC la diseñó igual)

    @property
    def costo_cop(self) -> float:
        return sum(c.costo_cop for c in self.componentes)

    @property
    def costo_anual_cop(self) -> float:
        return sum(c.costo_anual_cop for c in self.componentes)

    @property
    def costo_horizonte_cop(self) -> float:
        return self.costo_cop + HORIZONTE_ANOS * self.costo_anual_cop


@dataclass
class Decision:
    """Quién eligió la opción de la zona y por qué."""
    por: str = "regla"              # qvac | regla | alcaldia
    razon: str = ""
    razon_de: str = "regla"         # qvac | plantilla | regla | alcaldia
    modelo: str | None = None
    latencia_s: float | None = None
    motivo: str | None = None       # por qué no decidió QVAC, o por qué se reemplazó su razón
    # Si eligió la alcaldía: la opción que recomendaron QVAC o la regla y esa decisión, para mostrarla y poder volver.
    recomendada: str | None = None
    previa: Decision | None = None


@dataclass
class PlanZona:
    zona: Zona
    medida: str
    por_que: str
    componentes: list[Componente]
    inmuebles: list[str]
    alternativas: list[Alternativa]
    antes: dict[str, Evaluacion]
    despues: dict[str, Evaluacion]
    orden: int = 0
    por_que_orden: str = ""
    llave_orden: tuple = field(default_factory=tuple)
    opciones: list[Opcion] = field(default_factory=list)
    elegida: str = ""
    decision: Decision = field(default_factory=Decision)
    diagnostico: dict = field(default_factory=dict)
    menu: list[tuple[str, str]] = field(default_factory=list)   # piezas disponibles en la zona: (código, qué hace)
    hay_alto_o_nuevas: bool = False
    armador: Callable[[str, str, tuple[str, ...]], Opcion] | None = field(default=None, repr=False, compare=False)
    plan_detallado: dict | None = None   # plan de acción redactado (QVAC o plantilla) para la opción elegida

    @property
    def costo_cop(self) -> float:
        return sum(c.costo_cop for c in self.componentes)

    @property
    def costo_anual_cop(self) -> float:
        return sum(c.costo_anual_cop for c in self.componentes)

    def opcion(self, codigo: str) -> Opcion | None:
        return next((o for o in self.opciones if o.codigo == codigo), None)

    def agregar_opciones(self, nuevas: list[Opcion]) -> None:
        """Suma las opciones diseñadas por QVAC y vuelve a aplicar TODAS las reglas de seguridad sobre el conjunto
        (las de la regla sirven de referencia: si QVAC olvida una pieza que salva vidas, su opción se descarta).
        Una opción de la regla con el mismo efecto que una de QVAC se quita: queda la de QVAC."""
        previas = [o for o in self.opciones if o.origen != "qvac"]
        for o in previas:
            o.descartada_por, o.letra = "", ""
        self.opciones = [*nuevas, *previas]
        _descartar(self.opciones, self.hay_alto_o_nuevas)
        self.opciones = [o for o in self.opciones if not (o.origen == "regla" and o.descartada_por == DUPLICADA)]
        # Admisibles primero y de la más barata a la más cara en 10 años: así se leen (y se eligen) por costo.
        self.opciones.sort(key=lambda o: (bool(o.descartada_por), o.costo_horizonte_cop if not o.descartada_por else 0))
        _letras(self.opciones)
        actual = self.opcion(self.elegida)
        if actual is None or actual.descartada_por:
            o = preferida(self.opciones)
            self.elegir(o.codigo, Decision("regla", o.por_que, "regla"))

    def elegir(self, codigo: str, decision: Decision) -> None:
        """Aplica una opción admisible a la zona. Una opción descartada nunca se aplica, la elija quien la elija."""
        o = self.opcion(codigo)
        if o is None or o.descartada_por:
            raise ValueError(f"opción no admisible: {codigo}")
        self.elegida, self.medida, self.por_que = o.codigo, o.medida, o.por_que
        self.componentes, self.despues, self.decision = o.componentes, o.despues, decision
        self.alternativas = [a for a in self.alternativas if a.clave != "propuesta"]
        if self.alternativas:
            self.alternativas.append(Alternativa("propuesta", "Propuesta del plan", o.costo_cop,
                                                 *_salen(self.antes, o.despues), len(o.reubicados)))


@dataclass
class Plan:
    zonas: list[PlanZona]
    antes: dict[str, Evaluacion]
    despues: dict[str, Evaluacion]


def _personas(inms: list[Inmueble]) -> tuple[int, int, int]:
    return (sum(max(1, len(i.hogares)) if i.num_personas else 0 for i in inms), sum(i.num_personas for i in inms),
            sum(i.vulnerables for i in inms))


def _componente(medida: str, accion: str, regla: str, inms: list[Inmueble], **costos) -> Componente:
    h, p, v = _personas(inms)
    return Componente(medida, accion, regla, [i.id for i in inms], h, p, v, **costos)


def _salen(antes: dict[str, Evaluacion], despues: dict[str, Evaluacion]) -> tuple[int, int, int]:
    criticos = [k for k, e in antes.items() if e.nivel == "critico" and despues[k].nivel != "critico"]
    return (len(criticos), sum(antes[k].personas for k in criticos), sum(antes[k].vulnerables for k in criticos))


def _tramo_critico_m(zona: Zona, expuestos: list[Inmueble]) -> float:
    """Metros de cauce a menos de DISTANCIA_TRAMO_CRITICO_M de algún inmueble crítico."""
    if not zona.cauce or not expuestos:
        return 0.0
    total = 0.0
    pasos = 40
    for a, b in zip(zona.cauce, zona.cauce[1:]):
        largo = geo.longitud_m([a, b])
        cerca = 0
        for k in range(pasos):
            lon = a[0] + (b[0] - a[0]) * (k + 0.5) / pasos
            lat = a[1] + (b[1] - a[1]) * (k + 0.5) / pasos
            if any(geo.distancia_m(lat, lon, i.lat, i.lon) <= DISTANCIA_TRAMO_CRITICO_M for i in expuestos):
                cerca += 1
        total += largo * cerca / pasos
    return total


def _cop(x: float) -> str:
    return f"${x:,.0f}".replace(",", ".")


def _miles(x: float) -> str:
    return f"{x:,.0f}".replace(",", ".")


def preferida(opciones: list[Opcion]) -> Opcion:
    """La opción que elige la regla cuando no decide QVAC: la primera admisible según PREFERENCIA_REGLA (las
    diseñadas por QVAC, después y en su orden)."""
    admisibles = [o for o in opciones if not o.descartada_por]
    def rango(o: Opcion) -> int:
        codigo = o.equivale or o.codigo
        return PREFERENCIA_REGLA.index(codigo) if codigo in PREFERENCIA_REGLA else len(PREFERENCIA_REGLA)
    return min(admisibles, key=lambda o: (rango(o), opciones.index(o)))


def planificar_zona(d: Datos, modelo: Modelo, zona: Zona, inms: list[Inmueble],
                    antes: dict[str, Evaluacion]) -> PlanZona:
    c = d.costos
    por_id = {i.id: i for i in inms}
    ev0 = {i.id: antes[i.id] for i in inms}
    criticos = [i for i in inms if ev0[i.id].nivel == "critico"]
    altos = [i for i in inms if ev0[i.id].nivel == "alto"]
    altos_crit = [i for i in inms if ev0[i.id].nivel in ("alto", "critico")]
    nuevas = [i for i in inms if i.construccion_nueva]
    obra = OBRA[zona.tipo]
    mayor = OBRA_MAYOR.get(zona.tipo)

    # Quiénes reciben obra y mejoramiento.
    mejorables = [i for i in altos_crit if i.num_personas and (
        i.estado_estructural in (None, "Malo", "Regular") or i.material in (None, *PRECARIOS))]
    con_obra_local = inms if obra["alcance"] == "zona" else [i for i in altos_crit if not i.muro_contencion]
    ids_mej_todos = {i.id for i in mejorables}

    def evaluar(ids_obra: set[str], factor: float, ids_mej: set[str], reub: set[str]) -> dict[str, Evaluacion]:
        return {i.id: modelo.evaluar(i, Ajuste(factor_amenaza=factor if i.id in ids_obra else 1.0,
                                                mejoramiento=i.id in ids_mej, reubicado=i.id in reub))
                for i in inms}

    def no_mitigables(ev: dict[str, Evaluacion]) -> set[str]:
        """Críticos con amenaza alta que siguen críticos después de mitigar (inundación o deslizamiento)."""
        if zona.tipo not in TIPOS_REUBICABLES:
            return set()
        return {i.id for i in criticos if ev[i.id].nivel == "critico" and i.nivel_amenaza == "alta"}

    def componente_obra(tipo_obra: str, ids_obra: set[str], reub: set[str]) -> Componente:
        if tipo_obra == "mayor":
            tramo = _tramo_critico_m(zona, criticos)
            return _componente("mitigar", mayor["accion"], "Tramo de cauce a menos de "
                               f"{DISTANCIA_TRAMO_CRITICO_M} m de inmuebles críticos; toda la zona se beneficia.",
                               [i for i in inms if i.id in ids_obra and i.id not in reub],
                               costo_cop=tramo * c["canalizacion"].valor_cop,
                               detalle_costo=f"{_miles(tramo)} m de cauce × {_cop(c['canalizacion'].valor_cop)}/m")
        if zona.tipo == "inundacion":
            largo = geo.longitud_m(zona.cauce or [])
            costo, anual = 0.0, largo * c["limpieza_cauce"].valor_cop
            detalle = f"{_miles(largo)} m de cauce × {_cop(c['limpieza_cauce'].valor_cop)}/m al año"
        elif zona.tipo == "deslizamiento":
            metros = METROS_MURO_POR_VIVIENDA * len([k for k in ids_obra if k not in reub])
            unit = c["muro"].valor_cop + c["drenaje"].valor_cop
            costo, anual = metros * unit, 0.0
            detalle = (f"{_miles(metros)} m de muro y drenaje ({METROS_MURO_POR_VIVIENDA} m por vivienda sin muro) × "
                       f"{_cop(unit)}/m")
        else:
            ha = geo.area_ha(zona.poligonos[0].geometria)
            costo, anual = ha * c["cortafuego"].valor_cop, 0.0
            detalle = f"{ha:.1f} ha de amenaza alta × {_cop(c['cortafuego'].valor_cop)}/ha".replace(".", ",", 1)
        regla = ("Toda la zona se beneficia de la obra." if obra["alcance"] == "zona"
                 else "Viviendas en riesgo alto o crítico sin muro de contención.")
        return _componente("mitigar", obra["accion"], regla, [i for i in inms if i.id in ids_obra and i.id not in reub],
                           costo_cop=costo, costo_anual_cop=anual, detalle_costo=detalle)

    def armar(codigo: str, nombre: str, tipo_obra: str | None, mejorar: bool, reub: set[str],
              vigilar: bool = True) -> Opcion:
        if tipo_obra == "local":
            ids_obra, factor = {i.id for i in con_obra_local}, obra["factor_amenaza"]
        elif tipo_obra == "mayor":
            ids_obra, factor = {i.id for i in inms}, mayor["factor_amenaza"]
        else:
            ids_obra, factor = set(), 1.0
        ids_mej = ids_mej_todos if mejorar else set()
        despues = evaluar(ids_obra, factor, ids_mej, reub)
        comps: list[Componente] = []
        if ids_obra:
            comps.append(componente_obra(tipo_obra, ids_obra, reub))
            comps[-1].efecto = {"tipo": "obra", "factor_amenaza": factor}
        mej = [i for i in mejorables if i.id in ids_mej and i.id not in reub]
        if mej:
            comps.append(_componente(
                "mitigar", "Mejoramiento estructural de vivienda",
                "Viviendas en riesgo alto o crítico con estado malo o regular, material precario o sin dato.", mej,
                costo_cop=len(mej) * c["mejoramiento"].valor_cop,
                detalle_costo=f"{len(mej)} viviendas × {_cop(c['mejoramiento'].valor_cop)}",
                efecto={"tipo": "mejoramiento"}))
        re = [i for i in inms if i.id in reub]
        if re:
            viviendas = sum(max(1, len(i.hogares)) for i in re)
            comps.append(_componente(
                "reubicar", "Reasentar a los hogares en vivienda VIP/VIS y recuperar el predio",
                "Críticos con amenaza alta que siguen críticos con la obra de esta opción.", re,
                costo_cop=viviendas * c["reubicacion"].valor_cop,
                detalle_costo=f"{viviendas} viviendas (una por hogar) × {_cop(c['reubicacion'].valor_cop)}",
                efecto={"tipo": "reubicacion"}))
        vig = [i for i in inms if i.id not in reub and (
            i.construccion_nueva or (i.tipo_ocupacion == "Informal" and not i.visita_vigente)
            or "material_faltante" in i.marcas or "estado_faltante" in i.marcas
            or "nivel_distinto_al_mapa" in i.marcas)]
        if vigilar and vig:
            comps.append(_componente(
                "vigilar", "Visita técnica y control urbano de la ocupación",
                "Construcciones nuevas, informales sin visita en los últimos 3 años o con datos vacíos.", vig,
                costo_cop=len(vig) * c["visita"].valor_cop,
                detalle_costo=f"{len(vig)} visitas × {_cop(c['visita'].valor_cop)}"))
        con_hogares = [i for i in inms if i.hogares]
        if con_hogares:
            acepta = sum(h.acepta_notificaciones for i in con_hogares for h in i.hogares)
            total_h = sum(len(i.hogares) for i in con_hogares)
            comps.append(_componente(
                "comunicar", f"Plan familiar de emergencia, rutas de evacuación y {ALERTAS[zona.tipo]}",
                f"Todos los hogares de la zona. Mensaje directo a los {acepta} de {total_h} hogares que aceptaron "
                f"notificaciones; a los demás, alerta general de zona y visita.", con_hogares,
                detalle_costo="Costo operativo: no está en la tabla de costos de referencia."))

        quedan = [k for k, e in despues.items() if e.nivel == "critico" and not e.reubicado]
        bajan, per, vul = _salen(ev0, despues)
        metricas = {
            "criticos_quedan": len(quedan),
            "criticos_alta_quedan": sum(1 for k in quedan if por_id[k].nivel_amenaza == "alta"),
            "criticos_que_bajan": bajan, "personas_que_salen": per, "vulnerables_que_salen": vul,
            "bajan_de_nivel": sum(1 for k, e in despues.items()
                                  if e.reubicado or NIVELES.index(e.nivel) < NIVELES.index(ev0[k].nivel)),
            "altos_quedan": sum(1 for e in despues.values() if e.nivel == "alto" and not e.reubicado),
            "reubicados": len(reub), "hogares_reubicados": sum(len(por_id[k].hogares) for k in reub),
        }
        if criticos and reub and len(reub) >= UMBRAL_NO_MITIGABLE * len(criticos):
            medida = "reubicar"
        elif tipo_obra or mej:
            medida = "mitigar"
        elif vigilar and (vig or altos_crit or nuevas):
            medida = "vigilar"
        else:
            medida = "comunicar"
        return Opcion(codigo, nombre, medida, "", comps, despues, set(reub), metricas)

    opciones: list[Opcion] = []
    accion_local = obra["accion"][:1].lower() + obra["accion"][1:]
    if criticos:
        ev_local = evaluar({i.id for i in con_obra_local}, obra["factor_amenaza"], ids_mej_todos, set())
        nm = no_mitigables(ev_local)
        o = armar("mitigar", f"Mitigar: {accion_local} y mejoramiento de viviendas"
                  + (f"; reubicar {plural(len(nm), 'inmueble no mitigable', 'inmuebles no mitigables')}" if nm else ""),
                  "local", True, nm)
        o.piezas = ("OBRA", "MEJORAR", *(("REUBICAR_NM",) if nm else ()), "VIGILAR")
        bajan_mit = sum(1 for i in criticos if ev_local[i.id].nivel != "critico")
        if o.medida == "reubicar":
            o.por_que = (f"{plural(len(nm), 'inmueble crítico', 'inmuebles críticos')} de "
                         f"{len(criticos)} sigue{'' if len(nm) == 1 else 'n'} en riesgo crítico aun con obra "
                         f"y mejoramiento: es riesgo no mitigable. Se reubica a esos hogares y se mitiga el resto.")
        else:
            o.por_que = (f"Tiene {plural(len(criticos), 'inmueble crítico', 'inmuebles críticos')} y con obra y "
                         f"mejoramiento {bajan_mit} baja{'' if bajan_mit == 1 else 'n'} de nivel: el riesgo es mitigable.")
            if nm:
                o.por_que += (f" {plural(len(nm), 'inmueble', 'inmuebles')} con amenaza alta no "
                              f"baja{'' if len(nm) == 1 else 'n'}: se propone reubicar a sus hogares.")
        opciones.append(o)
        if mayor:
            tramo = _tramo_critico_m(zona, criticos)
            nm_m = no_mitigables(evaluar({i.id for i in inms}, mayor["factor_amenaza"], ids_mej_todos, set()))
            o = armar("obra_mayor", f"Obra mayor: canalizar {_miles(tramo)} m del cauce y mejorar viviendas"
                      + (f"; reubicar {plural(len(nm_m), 'inmueble no mitigable', 'inmuebles no mitigables')}"
                         if nm_m else ""), "mayor", True, nm_m)
            o.piezas = ("CANAL", "MEJORAR", *(("REUBICAR_NM",) if nm_m else ()), "VIGILAR")
            m = o.metricas
            o.por_que = (f"La canalización baja más la amenaza que la limpieza del cauce: {m['criticos_que_bajan']} de "
                         f"{len(criticos)} críticos salen de riesgo crítico y {m['bajan_de_nivel']} inmuebles bajan de "
                         f"nivel, con {plural(len(nm_m), 'inmueble reubicado', 'inmuebles reubicados')}. Requiere "
                         f"cofinanciación.")
            opciones.append(o)
        if zona.tipo in TIPOS_REUBICABLES:
            reub_alta = {i.id for i in criticos if i.nivel_amenaza == "alta"}
            if reub_alta:
                o = armar("reubicar_criticos", f"Reubicar {plural(len(reub_alta), 'inmueble crítico', 'inmuebles críticos')}"
                          f" en amenaza alta y mejorar viviendas, sin obra", None, True, reub_alta)
                o.piezas = ("MEJORAR", "REUBICAR_ALTA", "VIGILAR")
                m = o.metricas
                o.por_que = (f"Se reasienta a los hogares de {plural(len(reub_alta), 'inmueble crítico', 'inmuebles críticos')}"
                             f" en amenaza alta y se mejoran las viviendas en riesgo alto, sin obra: "
                             f"{m['criticos_que_bajan']} de {len(criticos)} críticos salen de riesgo crítico.")
                opciones.append(o)
        o = armar("vigilar", "Solo vigilar y comunicar", None, False, set())
        o.medida = "vigilar"
        o.piezas = ("VIGILAR",)
        o.por_que = "Solo visitas técnicas y comunicación, sin obra, mejoramiento ni reubicación."
        opciones.append(o)
    else:
        if altos_crit or nuevas:
            o = armar("vigilar", "Vigilar y controlar la ocupación, y comunicar", None, False, set())
            o.medida = "vigilar"
            o.piezas = ("VIGILAR",)
            o.por_que = (f"No tiene inmuebles críticos, pero sí {plural(len(altos), 'inmueble', 'inmuebles')} en riesgo "
                         f"alto y {plural(len(nuevas), 'construcción nueva', 'construcciones nuevas')}: hay que vigilar y "
                         f"evitar que la ocupación crezca.")
            opciones.append(o)
        if altos:
            o = armar("mitigar_preventivo", f"Prevenir: {accion_local} y mejoramiento de viviendas en riesgo alto",
                      "local", True, set())
            o.piezas = ("OBRA", "MEJORAR", "VIGILAR")
            o.por_que = (f"No tiene inmuebles críticos; la obra y el mejoramiento bajan de nivel a "
                         f"{plural(o.metricas['bajan_de_nivel'], 'inmueble', 'inmuebles')} antes de que el riesgo crezca.")
            opciones.append(o)
        o = armar("comunicar", "Solo comunicar a las familias", None, False, set(), vigilar=False)
        o.medida = "comunicar"
        o.por_que = "Solo tiene riesgo medio o bajo: basta con preparar a las familias."
        opciones.append(o)

    reub_alta_todos = {i.id for i in criticos if i.nivel_amenaza == "alta"} if zona.tipo in TIPOS_REUBICABLES else set()
    tramo_mayor = _tramo_critico_m(zona, criticos) if mayor and criticos else 0.0

    def desde_piezas(codigo: str, nombre: str, piezas: tuple[str, ...]) -> Opcion:
        """Arma, simula y costea una opción a partir de piezas (las que diseña QVAC)."""
        ps = set(piezas)
        tipo_obra = "mayor" if "CANAL" in ps and mayor and tramo_mayor > 0 else ("local" if "OBRA" in ps else None)
        mejorar = "MEJORAR" in ps and bool(ids_mej_todos)
        if "REUBICAR_ALTA" in ps and reub_alta_todos:
            reub = set(reub_alta_todos)
        elif "REUBICAR_NM" in ps and criticos:
            ids_o = ({i.id for i in inms} if tipo_obra == "mayor" else {i.id for i in con_obra_local}
                     if tipo_obra == "local" else set())
            factor = mayor["factor_amenaza"] if tipo_obra == "mayor" else obra["factor_amenaza"] if tipo_obra else 1.0
            reub = no_mitigables(evaluar(ids_o, factor, ids_mej_todos if mejorar else set(), set()))
        else:
            reub = set()
        o = armar(codigo, nombre, tipo_obra, mejorar, reub, vigilar="VIGILAR" in ps)
        o.piezas = tuple(p for p in PIEZAS if p in ps)
        o.origen = "qvac"
        m = o.metricas
        traslado = ("no se traslada a ningún hogar" if not m["hogares_reubicados"] else
                    f"se traslada{'' if m['hogares_reubicados'] == 1 else 'n'} {plural(m['hogares_reubicados'], 'hogar', 'hogares')}")
        o.por_que = (f"Simulado: {m['criticos_que_bajan']} de {len(criticos)} inmuebles críticos salen de riesgo crítico, "
                     f"{plural(m['bajan_de_nivel'], 'inmueble baja', 'inmuebles bajan')} de nivel y {traslado}.")
        return o

    menu = [("OBRA", f"{obra['accion']} ({'toda la zona' if obra['alcance'] == 'zona' else 'viviendas en riesgo alto o crítico sin muro'})")]
    if tramo_mayor > 0:
        menu.append(("CANAL", f"Obra mayor: canalizar {_miles(tramo_mayor)} m del tramo crítico del cauce "
                              f"(baja más la amenaza que la limpieza; reemplaza a OBRA)"))
    if ids_mej_todos:
        menu.append(("MEJORAR", f"Mejoramiento estructural de {plural(len(ids_mej_todos), 'vivienda', 'viviendas')} "
                                f"en riesgo alto o crítico con estado malo o regular o material precario"))
    if criticos and zona.tipo in TIPOS_REUBICABLES:
        menu.append(("REUBICAR_NM", "Reasentar solo los hogares de inmuebles que siguen críticos con la obra elegida "
                                    "(riesgo no mitigable)"))
    if reub_alta_todos:
        menu.append(("REUBICAR_ALTA", f"Reasentar los hogares de los {plural(len(reub_alta_todos), 'inmueble crítico', 'inmuebles críticos')} "
                                      f"en amenaza alta, con o sin obra"))
    menu.append(("VIGILAR", "Visitas técnicas y control urbano de construcciones nuevas, informales o con datos vacíos"))

    _descartar(opciones, hay_alto_o_nuevas=bool(altos_crit or nuevas))

    # Comparación mitigar vs reubicar (donde hay críticos y la reubicación aplica).
    alternativas: list[Alternativa] = []
    if criticos and zona.tipo in TIPOS_REUBICABLES:
        costo_mej_todos = len(mejorables) * c["mejoramiento"].valor_cop
        if mayor:  # inundación: canalización del tramo crítico + mejoramiento
            tramo = _tramo_critico_m(zona, criticos)
            ev_m = evaluar({i.id for i in inms}, mayor["factor_amenaza"], ids_mej_todos, set())
            nombre = f"Solo mitigar: canalizar {_miles(tramo)} m del cauce y mejorar viviendas"
            costo_m = tramo * c["canalizacion"].valor_cop + costo_mej_todos
        else:  # deslizamiento: muros y drenaje + mejoramiento, sin reubicar
            ev_m = evaluar({i.id for i in con_obra_local}, obra["factor_amenaza"], ids_mej_todos, set())
            nombre = "Solo mitigar: muros, drenaje y mejoramiento de viviendas"
            costo_m = (METROS_MURO_POR_VIVIENDA * len(con_obra_local) * (c["muro"].valor_cop + c["drenaje"].valor_cop)
                       + costo_mej_todos)
        alternativas.append(Alternativa("solo_mitigar", nombre, costo_m, *_salen(ev0, ev_m), 0))
        todos = {i.id for i in criticos}
        ev_r = evaluar(set(), 1.0, set(), todos)
        viviendas = sum(max(1, len(i.hogares)) for i in criticos)
        alternativas.append(Alternativa("reubicar_criticos", "Reubicar a todos los hogares de inmuebles críticos",
                                        viviendas * c["reubicacion"].valor_cop, *_salen(ev0, ev_r), len(criticos)))

    vul_crit = sum(ev0[i.id].vulnerables for i in criticos)
    diagnostico = {
        "inmuebles": len(inms), "personas": sum(i.num_personas for i in inms),
        "hogares": sum(len(i.hogares) for i in inms), "criticos": len(criticos),
        "personas_en_criticos": sum(ev0[i.id].personas for i in criticos), "vulnerables_en_criticos": vul_crit,
        "altos": len(altos), "construcciones_nuevas": len(nuevas),
    }
    pz = PlanZona(zona, "", "", [], [i.id for i in inms], alternativas, ev0, {}, opciones=opciones,
                  diagnostico=diagnostico, menu=menu, hay_alto_o_nuevas=bool(altos_crit or nuevas),
                  armador=desde_piezas)
    elegida = preferida(opciones)
    pz.elegir(elegida.codigo, Decision("regla", elegida.por_que, "regla"))
    return pz


def _descartar(opciones: list[Opcion], hay_alto_o_nuevas: bool) -> None:
    """Marca las opciones que incumplen las reglas de seguridad y da letra (A, B, C…) a las admisibles."""
    minimo_alta = min(o.metricas["criticos_alta_quedan"] for o in opciones)
    for o in opciones:
        m = o.metricas
        if m["criticos_alta_quedan"] > minimo_alta:
            o.descartada_por = (f"Deja {plural(m['criticos_alta_quedan'], 'inmueble', 'inmuebles')} con amenaza alta "
                                f"en riesgo crítico; otra opción deja {minimo_alta}. Regla 1: primero la vida.")
    mejor = min((o.metricas["criticos_quedan"] for o in opciones if not o.descartada_por), default=0)
    for o in opciones:
        if not o.descartada_por and o.metricas["criticos_quedan"] > mejor:
            o.descartada_por = (f"Deja {o.metricas['criticos_quedan']} en riesgo crítico; otra opción deja {mejor}. "
                                f"Regla 2: no dejar críticos que se pueden sacar.")
        if not o.descartada_por and o.codigo == "comunicar" and hay_alto_o_nuevas:
            o.descartada_por = ("La zona tiene riesgo alto o construcciones nuevas: no basta con comunicar. "
                                "Regla 3: vigilar la ocupación.")
    def supera(p: Opcion, o: Opcion) -> bool:
        a, b = p.metricas, o.metricas
        mejor_o_igual = (a["personas_que_salen"] >= b["personas_que_salen"]
                         and a["vulnerables_que_salen"] >= b["vulnerables_que_salen"]
                         and a["bajan_de_nivel"] >= b["bajan_de_nivel"]
                         and a["hogares_reubicados"] <= b["hogares_reubicados"]
                         and p.costo_horizonte_cop <= o.costo_horizonte_cop)
        estricto = (a["personas_que_salen"] > b["personas_que_salen"] or a["bajan_de_nivel"] > b["bajan_de_nivel"]
                    or a["hogares_reubicados"] < b["hogares_reubicados"]
                    or p.costo_horizonte_cop < o.costo_horizonte_cop)
        return mejor_o_igual and estricto

    vivas = [o for o in opciones if not o.descartada_por]
    for o in vivas:
        p = next((p for p in vivas if p is not o
                  and p.metricas["personas_que_salen"] >= o.metricas["personas_que_salen"]
                  and p.metricas["vulnerables_que_salen"] >= o.metricas["vulnerables_que_salen"]
                  and p.metricas["hogares_reubicados"] < o.metricas["hogares_reubicados"]
                  and p.costo_horizonte_cop <= TOPE_COSTO_MITIGAR * o.costo_horizonte_cop), None)
        if p is not None:
            o.descartada_por = (f"Traslada {plural(o.metricas['hogares_reubicados'], 'hogar', 'hogares')}, y «{p.nombre}» "
                                f"saca de riesgo crítico a las mismas personas trasladando "
                                f"{p.metricas['hogares_reubicados']}, por no más del doble del costo en 10 años. "
                                f"Regla 4 (Ley 1523): trasladar solo lo que no se puede mitigar a un costo razonable.")
    vivas = [o for o in opciones if not o.descartada_por]
    for o in vivas:
        p = next((p for p in vivas if p is not o and supera(p, o)), None)
        if p is not None:
            o.descartada_por = (f"«{p.nombre}» saca de riesgo a las mismas personas o más, baja de nivel a más "
                                f"inmuebles, traslada menos hogares y cuesta menos. Regla 5: no elegir una opción "
                                f"peor en todo.")
    vistas: dict[tuple, Opcion] = {}
    for o in opciones:  # dos opciones con el mismo efecto y costo son una sola
        if o.descartada_por:
            continue
        firma = (round(o.costo_cop), round(o.costo_anual_cop), tuple(sorted(o.reubicados)),
                 tuple(sorted((k, e.nivel) for k, e in o.despues.items())))
        if firma in vistas:
            o.descartada_por = DUPLICADA
            primera = vistas[firma]
            if primera.origen == "qvac" and o.origen == "regla":
                primera.equivale = o.codigo
        else:
            vistas[firma] = o
    _letras(opciones)


def _letras(opciones: list[Opcion]) -> None:
    letras = iter("ABCDEFGHIJ")
    for o in opciones:
        o.letra = "" if o.descartada_por else next(letras)


def recomponer(plan: Plan) -> None:
    """Rehace el «después» del plan completo con la opción elegida en cada zona."""
    despues = dict(plan.antes)
    for z in plan.zonas:
        despues.update(z.despues)
    plan.despues = despues


def planificar(d: Datos, modelo: Modelo, antes: dict[str, Evaluacion]) -> Plan:
    por_zona: dict[str, list[Inmueble]] = {}
    for i in d.inmuebles:
        por_zona.setdefault(i.id_zona, []).append(i)
    zonas = [planificar_zona(d, modelo, d.zonas[z], inms, antes) for z, inms in por_zona.items() if z in d.zonas]
    for z in zonas:
        crit = [k for k, e in z.antes.items() if e.nivel == "critico"]
        vul = sum(z.antes[k].vulnerables for k in crit)
        per = sum(z.antes[k].personas for k in crit)
        altos = sum(1 for e in z.antes.values() if e.nivel == "alto")
        medio = sum(e.puntaje for e in z.antes.values()) / max(1, len(z.antes))
        z.llave_orden = (vul, len(crit), per, altos, medio)
        if crit:
            # `vul` suma condiciones (menor de 5, adulto mayor, discapacidad): una persona puede contar dos veces.
            z.por_que_orden = (f"{plural(vul, 'condición de vulnerabilidad', 'condiciones de vulnerabilidad')} (menores de 5, "
                               f"adultos mayores o con discapacidad; una persona puede sumar más de una) en "
                               f"{plural(len(crit), 'inmueble crítico', 'inmuebles críticos')}, donde viven "
                               f"{plural(per, 'persona', 'personas')}.")
        else:
            z.por_que_orden = f"No tiene inmuebles críticos; tiene {plural(altos, 'inmueble', 'inmuebles')} en riesgo alto."
    zonas.sort(key=lambda z: z.llave_orden, reverse=True)
    for n, z in enumerate(zonas, 1):
        z.orden = n
    plan = Plan(zonas, antes, {})
    recomponer(plan)
    return plan


# --- Indicadores ---------------------------------------------------------------------------------------------

def conteo(evs: dict[str, Evaluacion], inms: dict[str, Inmueble]) -> dict:
    """Inmuebles, personas y población vulnerable por nivel."""
    out = {}
    for n in NIVELES:
        ids = [k for k, e in evs.items() if e.nivel == n and not e.reubicado]
        out[n] = {
            "inmuebles": len(ids),
            "personas": sum(inms[k].num_personas for k in ids),
            "menores_5": sum(inms[k].menores_5 for k in ids),
            "adultos_mayores": sum(inms[k].adultos_mayores for k in ids),
            "personas_discapacidad": sum(inms[k].personas_discapacidad for k in ids),
        }
    reub = [k for k, e in evs.items() if e.reubicado]
    out["reubicado"] = {"inmuebles": len(reub), "personas": sum(inms[k].num_personas for k in reub),
                        "menores_5": sum(inms[k].menores_5 for k in reub),
                        "adultos_mayores": sum(inms[k].adultos_mayores for k in reub),
                        "personas_discapacidad": sum(inms[k].personas_discapacidad for k in reub)}
    return out


def meta(antes: dict[str, Evaluacion], despues: dict[str, Evaluacion], inms: dict[str, Inmueble]) -> dict:
    crit = [k for k, e in antes.items() if e.nivel == "critico"]
    bajan = [k for k in crit if despues[k].nivel != "critico"]
    bajan_nivel = [k for k in antes if NIVELES.index(despues[k].nivel) < NIVELES.index(antes[k].nivel)
                   or despues[k].reubicado]
    return {
        "criticos_antes": len(crit),
        "criticos_que_bajan": len(bajan),
        "criticos_despues": sum(1 for e in despues.values() if e.nivel == "critico" and not e.reubicado),
        "personas_en_criticos_antes": sum(inms[k].num_personas for k in crit),
        "personas_que_salen_de_critico": sum(inms[k].num_personas for k in bajan),
        "menores_5_que_salen_de_critico": sum(inms[k].menores_5 for k in bajan),
        "adultos_mayores_que_salen_de_critico": sum(inms[k].adultos_mayores for k in bajan),
        "discapacidad_que_salen_de_critico": sum(inms[k].personas_discapacidad for k in bajan),
        "inmuebles_que_bajan_de_nivel": len(bajan_nivel),
        "personas_que_bajan_de_nivel": sum(inms[k].num_personas for k in bajan_nivel),
        "reubicados": sum(1 for e in despues.values() if e.reubicado),
        "riesgo_medio_antes": round(sum(e.puntaje for e in antes.values()) / max(1, len(antes)), 1),
        "riesgo_medio_despues": round(sum(e.puntaje for e in despues.values()) / max(1, len(despues)), 1),
    }


def resumen_tipos(d: Datos) -> dict[str, int]:
    return dict(Counter(NOMBRE_TIPO[i.tipo_amenaza] for i in d.inmuebles))
