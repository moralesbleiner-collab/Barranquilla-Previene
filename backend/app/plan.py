"""Plan de prevención por zona: medida, inmuebles y personas cubiertas, orden, meta de reducción y costo.

Cada zona recibe un paquete de acciones. La medida principal sale de una regla explícita, en la línea de la
Ley 1523 de 2012 (primero reducir el riesgo; reubicar solo lo que no se puede mitigar):

1. Si hay inmuebles críticos, se simula MITIGAR: obra contra la amenaza (baja A) y mejoramiento estructural de
   las viviendas en riesgo alto o crítico con estado malo o regular, o material precario (baja Vf).
   - Los críticos que siguen críticos después de mitigar, con amenaza alta de inundación o deslizamiento, son
     riesgo no mitigable: se propone REUBICAR a sus hogares (E = 0).
   - Si los no mitigables son la mitad o más de los críticos, la medida principal es reubicar; si no, mitigar.
2. Si no hay críticos pero sí inmuebles en riesgo alto o construcciones nuevas: VIGILAR Y CONTROLAR LA OCUPACIÓN.
3. Si no: COMUNICAR A LAS FAMILIAS.

En todas las zonas se suman, cuando aplican, la vigilancia (visita técnica a construcciones nuevas, informales sin
visita vigente o con datos vacíos) y la comunicación a las familias (mensaje directo solo a quien aceptó
notificaciones; a los demás, alerta general de zona y visita).

Orden de intervención: primero la zona con más personas vulnerables (menores de 5, adultos mayores y personas con
discapacidad) en inmuebles críticos; a igualdad, más inmuebles críticos, más personas en críticos y mayor riesgo
medio. Los costos salen de costos_referencia.csv; las cantidades (metros, hectáreas) son supuestos declarados.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field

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

    @property
    def costo_cop(self) -> float:
        return sum(c.costo_cop for c in self.componentes)

    @property
    def costo_anual_cop(self) -> float:
        return sum(c.costo_anual_cop for c in self.componentes)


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


def planificar_zona(d: Datos, modelo: Modelo, zona: Zona, inms: list[Inmueble],
                    antes: dict[str, Evaluacion]) -> PlanZona:
    c = d.costos
    ev0 = {i.id: antes[i.id] for i in inms}
    criticos = [i for i in inms if ev0[i.id].nivel == "critico"]
    altos_crit = [i for i in inms if ev0[i.id].nivel in ("alto", "critico")]
    nuevas = [i for i in inms if i.construccion_nueva]
    obra = OBRA[zona.tipo]

    # Quiénes reciben obra y mejoramiento.
    mejorables = [i for i in altos_crit if i.num_personas and (
        i.estado_estructural in (None, "Malo", "Regular") or i.material in (None, *PRECARIOS))]
    con_obra = inms if obra["alcance"] == "zona" else [i for i in altos_crit if not i.muro_contencion]
    ids_obra = {i.id for i in con_obra}
    ids_mej = {i.id for i in mejorables}

    def ajustes(reubicar: set[str], factor: float | None = obra["factor_amenaza"], mejorar: bool = True,
                ) -> dict[str, Ajuste]:
        return {i.id: Ajuste(factor_amenaza=factor if factor and i.id in ids_obra else 1.0,
                             mejoramiento=mejorar and i.id in ids_mej, reubicado=i.id in reubicar) for i in inms}

    def evaluar(aj: dict[str, Ajuste]) -> dict[str, Evaluacion]:
        return {i.id: modelo.evaluar(i, aj[i.id]) for i in inms}

    ev_mit = evaluar(ajustes(set()))
    no_mitigables = [i for i in criticos if ev_mit[i.id].nivel == "critico" and i.nivel_amenaza == "alta"
                     and zona.tipo in TIPOS_REUBICABLES]
    ids_reub = {i.id for i in no_mitigables}

    # Medida principal (regla del docstring).
    if criticos:
        bajan = sum(1 for i in criticos if ev_mit[i.id].nivel != "critico")
        if no_mitigables and len(no_mitigables) >= UMBRAL_NO_MITIGABLE * len(criticos):
            medida = "reubicar"
            por_que = (f"{plural(len(no_mitigables), 'inmueble crítico', 'inmuebles críticos')} de "
                       f"{len(criticos)} sigue{'' if len(no_mitigables) == 1 else 'n'} en riesgo crítico aun con obra "
                       f"y mejoramiento: es riesgo no mitigable. Se reubica a esos hogares y se mitiga el resto.")
        else:
            medida = "mitigar"
            por_que = (f"Tiene {plural(len(criticos), 'inmueble crítico', 'inmuebles críticos')} y con obra y "
                       f"mejoramiento {bajan} baja{'' if bajan == 1 else 'n'} de nivel: el riesgo es mitigable.")
            if no_mitigables:
                por_que += (f" {plural(len(no_mitigables), 'inmueble', 'inmuebles')} con amenaza alta no "
                            f"baja{'' if len(no_mitigables) == 1 else 'n'}: se propone reubicar a sus hogares.")
        aj = ajustes(ids_reub)
    else:
        medida = "vigilar" if (altos_crit or nuevas) else "comunicar"
        por_que = (f"No tiene inmuebles críticos, pero sí {plural(len(altos_crit), 'inmueble', 'inmuebles')} en riesgo "
                   f"alto y {plural(len(nuevas), 'construcción nueva', 'construcciones nuevas')}: hay que vigilar y "
                   f"evitar que la ocupación crezca." if medida == "vigilar"
                   else "Solo tiene riesgo medio o bajo: basta con preparar a las familias.")
        aj = ajustes(set(), factor=None, mejorar=False)
        ids_obra, ids_mej, ids_reub = set(), set(), set()
    despues = evaluar(aj)

    componentes: list[Componente] = []
    if ids_obra:
        if zona.tipo == "inundacion":
            largo = geo.longitud_m(zona.cauce or [])
            costo, anual = 0.0, largo * c["limpieza_cauce"].valor_cop
            detalle = f"{_miles(largo)} m de cauce × {_cop(c['limpieza_cauce'].valor_cop)}/m al año"
        elif zona.tipo == "deslizamiento":
            metros = METROS_MURO_POR_VIVIENDA * len([i for i in ids_obra if i not in ids_reub])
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
        componentes.append(_componente("mitigar", obra["accion"], regla,
                                       [i for i in inms if i.id in ids_obra and i.id not in ids_reub],
                                       costo_cop=costo, costo_anual_cop=anual, detalle_costo=detalle))
    mej = [i for i in mejorables if i.id in ids_mej and i.id not in ids_reub]
    if mej:
        componentes.append(_componente(
            "mitigar", "Mejoramiento estructural de vivienda",
            "Viviendas en riesgo alto o crítico con estado malo o regular, material precario o sin dato.", mej,
            costo_cop=len(mej) * c["mejoramiento"].valor_cop,
            detalle_costo=f"{len(mej)} viviendas × {_cop(c['mejoramiento'].valor_cop)}"))
    reub = [i for i in inms if i.id in ids_reub]
    if reub:
        viviendas = sum(max(1, len(i.hogares)) for i in reub)
        componentes.append(_componente(
            "reubicar", "Reasentar a los hogares en vivienda VIP/VIS y recuperar el predio",
            "Críticos con amenaza alta que siguen críticos después de mitigar.", reub,
            costo_cop=viviendas * c["reubicacion"].valor_cop,
            detalle_costo=f"{viviendas} viviendas (una por hogar) × {_cop(c['reubicacion'].valor_cop)}"))
    vigilar = [i for i in inms if i.id not in ids_reub and (
        i.construccion_nueva or (i.tipo_ocupacion == "Informal" and not i.visita_vigente)
        or "material_faltante" in i.marcas or "estado_faltante" in i.marcas or "nivel_distinto_al_mapa" in i.marcas)]
    if vigilar:
        componentes.append(_componente(
            "vigilar", "Visita técnica y control urbano de la ocupación",
            "Construcciones nuevas, informales sin visita en los últimos 3 años o con datos vacíos.", vigilar,
            costo_cop=len(vigilar) * c["visita"].valor_cop,
            detalle_costo=f"{len(vigilar)} visitas × {_cop(c['visita'].valor_cop)}"))
    con_hogares = [i for i in inms if i.hogares]
    if con_hogares:
        acepta = sum(h.acepta_notificaciones for i in con_hogares for h in i.hogares)
        total_h = sum(len(i.hogares) for i in con_hogares)
        componentes.append(_componente(
            "comunicar", "Plan familiar de emergencia, rutas de evacuación y alertas por lluvia",
            f"Todos los hogares de la zona. Mensaje directo a los {acepta} de {total_h} hogares que aceptaron "
            f"notificaciones; a los demás, alerta general de zona y visita.", con_hogares,
            detalle_costo="Costo operativo: no está en la tabla de costos de referencia."))

    # Comparación mitigar vs reubicar (donde hay críticos y la reubicación aplica).
    alternativas: list[Alternativa] = []
    if criticos and zona.tipo in TIPOS_REUBICABLES:
        costo_mej_todos = len(mejorables) * c["mejoramiento"].valor_cop
        mayor = OBRA_MAYOR.get(zona.tipo)
        if mayor:  # inundación: canalización del tramo crítico + mejoramiento
            tramo = _tramo_critico_m(zona, criticos)
            ev_m = evaluar(ajustes(set(), factor=mayor["factor_amenaza"]))
            nombre = f"Solo mitigar: canalizar {_miles(tramo)} m del cauce y mejorar viviendas"
            costo_m = tramo * c["canalizacion"].valor_cop + costo_mej_todos
        else:  # deslizamiento: muros y drenaje + mejoramiento, sin reubicar
            ev_m = ev_mit
            nombre = "Solo mitigar: muros, drenaje y mejoramiento de viviendas"
            costo_m = (METROS_MURO_POR_VIVIENDA * len(ids_obra) * (c["muro"].valor_cop + c["drenaje"].valor_cop)
                       + costo_mej_todos)
        alternativas.append(Alternativa("solo_mitigar", nombre, costo_m, *_salen(ev0, ev_m), 0))
        todos = {i.id for i in criticos}
        ev_r = evaluar(ajustes(todos, factor=None, mejorar=False))
        viviendas = sum(max(1, len(i.hogares)) for i in criticos)
        alternativas.append(Alternativa("reubicar_criticos", "Reubicar a todos los hogares de inmuebles críticos",
                                        viviendas * c["reubicacion"].valor_cop, *_salen(ev0, ev_r), len(criticos)))
        alternativas.append(Alternativa("propuesta", "Propuesta del plan", sum(x.costo_cop for x in componentes),
                                        *_salen(ev0, despues), len(ids_reub)))

    return PlanZona(zona, medida, por_que, componentes, [i.id for i in inms], alternativas, ev0, despues)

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
            z.por_que_orden = (f"{plural(vul, 'persona vulnerable', 'personas vulnerables')} (menores de 5, adultos "
                               f"mayores o con discapacidad) en {plural(len(crit), 'inmueble crítico', 'inmuebles críticos')}"
                               f", donde viven {plural(per, 'persona', 'personas')}.")
        else:
            z.por_que_orden = f"No tiene inmuebles críticos; tiene {plural(altos, 'inmueble', 'inmuebles')} en riesgo alto."
    zonas.sort(key=lambda z: z.llave_orden, reverse=True)
    for n, z in enumerate(zonas, 1):
        z.orden = n
    despues = dict(antes)
    for z in zonas:
        despues.update(z.despues)
    return Plan(zonas, antes, despues)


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
