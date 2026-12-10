"""El modelo QVAC crea el plan de cada zona en tres pasos, y el programa verifica cada uno.

1. Diseña las opciones: recibe el diagnóstico y el menú de piezas de intervención de la zona (obra, canalización,
   mejoramiento, reasentamiento, vigilancia) y propone tres combinaciones con nombre y enfoque. El programa las
   simula con el modelo de riesgo, las costea y les aplica las mismas reglas de seguridad que a las de la regla
   (Ley 1523 de 2012, nunca «solo vigilar» con riesgo alto...): una opción de QVAC que deje gente en peligro se
   descarta con el motivo a la vista.
2. Elige: recibe la tabla de opciones admisibles (las suyas y las de la regla), elige una letra y da su razón. La
   letra debe ser admisible y la razón no puede traer cifras que no estén en la tabla, promesas ni exageraciones.
3. Redacta el plan de acción de la opción elegida (objetivo, primeros 3 meses, de 3 a 12 meses, de 1 a 3 años,
   trabajo con la comunidad y cómo se mide). Debe nombrar todas las acciones de la opción y no puede inventar
   cifras; si no pasa, se muestra el plan de plantilla con el motivo.

Las decisiones se guardan en disco (reportes/plan_qvac.json) con una llave que depende del texto exacto que vio el
modelo: si los datos de la zona cambian (por ejemplo, tras una visita de campo), la llave cambia y QVAC vuelve a
diseñar, decidir y redactar esa zona. La creación corre en segundo plano; mientras tanto el plan se sirve con la regla.
"""
from __future__ import annotations

import asyncio
import difflib
import hashlib
import json
import logging
import os
import re
import threading
from functools import lru_cache
from datetime import datetime
from pathlib import Path
from typing import Any, Callable
from zoneinfo import ZoneInfo

from . import conocimiento as KB
from . import narrador as N
from .carga import NOMBRE_TIPO
from .plan import ALERTAS, MEDIDAS, NOMBRE_PIEZA, PIEZAS, Decision, Opcion, Plan, PlanZona, plural, preferida, recomponer

log = logging.getLogger("previene.planificador")
VERSION_PROMPT = "plan-v7"
BOGOTA = ZoneInfo("America/Bogota")

SISTEMA = (
    "Eres el planificador de la oficina de gestión del riesgo de Barranquilla. Para una zona recibes un diagnóstico "
    "y varias opciones de intervención ya simuladas con el modelo de riesgo. Todas cumplen las reglas de seguridad y "
    "la Ley 1523 de 2012. Eliges UNA opción.\n"
    "Criterios, en este orden:\n"
    "1. Proteger la vida: la opción que saque de riesgo crítico a más personas, sobre todo vulnerables.\n"
    "2. Presupuesto limitado: compara el costo en 10 años; no elijas una opción que cueste más del doble que otra "
    "si no saca de riesgo crítico a más personas.\n"
    "3. Si sigue el empate, la que baje de nivel a más inmuebles en riesgo.\n"
    "Responde exactamente con dos líneas y nada más:\n"
    "OPCION: <letra>\n"
    "RAZON: <una o dos frases que comparen la opción elegida con las demás usando solo cifras de la tabla>"
)
EJEMPLO_ENTRADA = (
    "Zona ZX-09 (inundación). 300 inmuebles, 900 personas.\n"
    "Hoy: 4 inmuebles críticos (14 personas, 5 vulnerables) y 20 en riesgo alto. Construcciones nuevas: 3.\n"
    "Todas las opciones sacan de riesgo crítico a las mismas 14 personas.\n"
    "Opciones:\n"
    "A) Mitigar: limpieza del cauce y mejoramiento de viviendas. Críticos que quedan: 0. Personas que salen de riesgo "
    "crítico: 14 (5 vulnerables). Inmuebles que bajan de nivel: 22. Hogares trasladados: 0. Costo en 10 años: 1.220 "
    "millones (inversión 420 millones y 80 millones al año). Es la más barata en 10 años; no traslada hogares.\n"
    "B) Obra mayor: canalizar 500 m del cauce y mejorar viviendas. Críticos que quedan: 0. Personas que salen de "
    "riesgo crítico: 14 (5 vulnerables). Inmuebles que bajan de nivel: 40. Hogares trasladados: 0. Costo en 10 años: "
    "9.000 millones (inversión 9.000 millones y 0 millones al año). Es la que más inmuebles baja de nivel; no traslada "
    "hogares."
)
EJEMPLO_SALIDA = (
    "OPCION: A\n"
    "RAZON: Las dos sacan de riesgo crítico a las 14 personas; A cuesta 1.220 millones en 10 años y B 9.000, más del "
    "doble, aunque B baja de nivel a 40 inmuebles en vez de 22."
)
# Para validar la razón: límite de largo y palabras vigiladas (las del sistema también valen).
TAREA = N.Tarea("planificar", SISTEMA, EJEMPLO_ENTRADA, EJEMPLO_SALIDA, max_absoluto=480, predict=200)
_RE_OPCION = re.compile(r"OPCI[OÓ]N\s*:?\s*\**\s*\(?([A-H])\b", re.IGNORECASE)
_RE_RAZON = re.compile(r"RAZ[OÓ]N\s*:?\s*\**\s*(.+)", re.IGNORECASE | re.DOTALL)
_RE_MAS_BARATA = re.compile(r"m[aá]s (econ[oó]mic|barat)|menor costo|m[aá]s bajo costo|cuesta menos que (las|todas)",
                            re.IGNORECASE)


def _millones(cop: float) -> str:
    return f"{round(cop / 1e6):,}".replace(",", ".")


def _admisibles(z: PlanZona) -> list[Opcion]:
    return [o for o in z.opciones if not o.descartada_por]


def rotulos(o: Opcion, ops: list[Opcion]) -> list[str]:
    """Hechos comparativos verificados por el programa, para que el modelo no tenga que calcularlos."""
    if len(ops) < 2:
        return []
    r = []
    if o.costo_horizonte_cop == min(x.costo_horizonte_cop for x in ops):
        r.append("es la más barata en 10 años")
    if o.metricas["bajan_de_nivel"] == max(x.metricas["bajan_de_nivel"] for x in ops):
        r.append("es la que más inmuebles baja de nivel")
    if len({x.metricas["personas_que_salen"] for x in ops}) > 1 and \
            o.metricas["personas_que_salen"] == max(x.metricas["personas_que_salen"] for x in ops):
        r.append("es la que más personas saca de riesgo crítico")
    if o.metricas["hogares_reubicados"] == 0:
        r.append("no traslada hogares")
    return r


def texto_zona(z: PlanZona) -> str:
    """Lo que ve el modelo: diagnóstico y opciones admisibles, solo cifras calculadas por el programa."""
    g = z.diagnostico
    ops = _admisibles(z)
    lineas = [
        f"Zona {z.zona.id} ({NOMBRE_TIPO[z.zona.tipo].lower()}). {g['inmuebles']} inmuebles, {g['personas']} personas.",
        f"Hoy: {plural(g['criticos'], 'inmueble crítico', 'inmuebles críticos')} ({g['personas_en_criticos']} personas, "
        f"{g['vulnerables_en_criticos']} vulnerables) y {g['altos']} en riesgo alto. Construcciones nuevas: "
        f"{g['construcciones_nuevas']}.",
    ]
    personas = {o.metricas["personas_que_salen"] for o in ops}
    if len(ops) > 1 and len(personas) == 1:
        p = personas.pop()
        lineas.append(f"Todas las opciones sacan de riesgo crítico a las mismas {p} personas." if p
                      else "Ninguna opción cambia el riesgo crítico: la zona no tiene inmuebles críticos.")
    lineas.append("Opciones:")
    for o in ops:
        m = o.metricas
        r = rotulos(o, ops)
        lineas.append(
            f"{o.letra}) {o.nombre}. Críticos que quedan: {m['criticos_quedan']}. Personas que salen de riesgo crítico: "
            f"{m['personas_que_salen']} ({m['vulnerables_que_salen']} vulnerables). Inmuebles que bajan de nivel: "
            f"{m['bajan_de_nivel']}. Hogares trasladados: {m['hogares_reubicados']}. Costo en 10 años: "
            f"{_millones(o.costo_horizonte_cop)} millones (inversión {_millones(o.costo_cop)} millones y "
            f"{_millones(o.costo_anual_cop)} millones al año)." + (f" {'; '.join(r).capitalize()}." if r else ""))
    return "\n".join(lineas)


def afirmacion_falsa(razon: str, o: Opcion, ops: list[Opcion]) -> str | None:
    """Revisa lo que el programa puede comprobar de la razón. Devuelve la afirmación falsa o None."""
    if _RE_MAS_BARATA.search(razon):
        if o.costo_cop > min(x.costo_cop for x in ops) and \
                o.costo_horizonte_cop > min(x.costo_horizonte_cop for x in ops):
            return "dice que la opción elegida es la más económica y no lo es"
    return None


def mas_cara_sin_beneficio(o: Opcion, ops: list[Opcion]) -> Opcion | None:
    """Otra opción admisible que saca de riesgo crítico a las mismas personas o más (y vulnerables) por menos de la
    mitad del costo en 10 años. Es el criterio 2 del sistema: si existe, la elección no se acepta."""
    m = o.metricas
    return next((p for p in ops if p is not o
                 and p.metricas["personas_que_salen"] >= m["personas_que_salen"]
                 and p.metricas["vulnerables_que_salen"] >= m["vulnerables_que_salen"]
                 and 2 * p.costo_horizonte_cop < o.costo_horizonte_cop), None)


def parsear(texto: str) -> tuple[str | None, str]:
    """(letra, razón) de la respuesta del modelo; letra None si no se reconoce."""
    texto = re.sub(r"<think>.*?</think>", "", texto or "", flags=re.S).strip()
    m = _RE_OPCION.search(texto)
    r = _RE_RAZON.search(texto)
    razon = " ".join(r.group(1).split()).strip(' "*') if r else ""
    return (m.group(1).upper() if m else None), razon


def razon_plantilla(z: PlanZona, codigo: str) -> str:
    o = z.opcion(codigo)
    ops = _admisibles(z)
    texto = f"QVAC eligió la opción {o.letra}: {o.nombre[:1].lower() + o.nombre[1:]}."
    r = rotulos(o, ops)
    if r:
        texto += f" Frente a las otras {len(ops) - 1}, {', '.join(r)}."
    return texto


# --- 1. QVAC diseña las opciones de la zona ----------------------------------------------------------------------

SISTEMA_DISENO = (
    "Eres el planificador de la oficina de gestión del riesgo de Barranquilla. Para una zona recibes un diagnóstico "
    "y un menú de piezas de intervención. Diseña TRES opciones distintas combinando piezas del menú (cada opción usa "
    "una o varias). Piensa en enfoques diferentes: una que mitigue con obra pequeña y mejoramiento, otra con obra "
    "grande si está en el menú, y otra que priorice reasentar o vigilar. Prefiere opciones simples que atiendan la "
    "causa: no combines todas las piezas sin motivo. La comunicación con las familias va siempre "
    "incluida; no la pongas. No escribas cifras: el programa calcula costos y efectos. Describe acciones, no "
    "resultados: no uses «proteger», «seguridad», «evitar», «eliminar», «inmediato» ni «salvar».\n"
    "Responde exactamente tres líneas con este formato y nada más:\n"
    "1. <nombre corto de la opción> | <PIEZAS separadas por +> | <una frase con el enfoque>"
)
EJEMPLO_DISENO_ENTRADA = (
    "Zona ZX-09 (deslizamiento). Hoy: 6 inmuebles críticos (20 personas, 7 vulnerables), 15 en riesgo alto, "
    "construcciones nuevas: 2.\nMenú:\nOBRA: Muros de contención y drenaje de la ladera\n"
    "MEJORAR: Mejoramiento estructural de 12 viviendas\n"
    "REUBICAR_NM: Reasentar solo los hogares que siguen críticos con la obra\n"
    "REUBICAR_ALTA: Reasentar los hogares de los 6 inmuebles críticos en amenaza alta\n"
    "VIGILAR: Visitas técnicas y control de la ocupación"
)
EJEMPLO_DISENO_SALIDA = (
    "1. Estabilizar la ladera | OBRA+MEJORAR+VIGILAR | Muros y drenaje con viviendas reforzadas para que las familias "
    "se queden en su barrio.\n"
    "2. Estabilizar y reasentar lo no mitigable | OBRA+MEJORAR+REUBICAR_NM+VIGILAR | Se protege la ladera y solo se "
    "traslada a quien sigue en peligro.\n"
    "3. Reasentar a los críticos | REUBICAR_ALTA+MEJORAR+VIGILAR | Sacar primero a las familias en amenaza alta sin "
    "esperar la obra."
)
TAREA_DISENO = N.Tarea("disenar", SISTEMA_DISENO, EJEMPLO_DISENO_ENTRADA, EJEMPLO_DISENO_SALIDA, max_absoluto=260,
                       predict=280)
_RE_LINEA_DISENO = re.compile(r"^\s*\**\s*\d\s*[.)]\s*(.+?)\s*\|\s*([A-Za-z_+ ]+?)\s*\|\s*(.+?)\s*$", re.M)


def texto_menu(z: PlanZona) -> str:
    """Lo que ve el modelo para diseñar: diagnóstico y piezas disponibles (cifras calculadas por el programa)."""
    g = z.diagnostico
    return (f"Zona {z.zona.id} ({NOMBRE_TIPO[z.zona.tipo].lower()}). Hoy: "
            f"{plural(g['criticos'], 'inmueble crítico', 'inmuebles críticos')} ({g['personas_en_criticos']} personas, "
            f"{g['vulnerables_en_criticos']} vulnerables), {g['altos']} en riesgo alto, construcciones nuevas: "
            f"{g['construcciones_nuevas']}.\nMenú:\n" + "\n".join(f"{c}: {d}" for c, d in z.menu))


# Qué palabras exigen qué pieza: un nombre que dice «reasentar» sin pieza de reasentamiento engaña a quien lo lee.
_PALABRAS_PIEZA = ((("reasent", "reubic", "traslad"), ("REUBICAR_NM", "REUBICAR_ALTA")), (("canaliz",), ("CANAL",)),
                   (("muro", "drenaje", "cauce", "limpi", "cortafuego", "franja"), ("OBRA", "CANAL")))


def contradice_piezas(texto: str, piezas: tuple[str, ...]) -> str | None:
    """La palabra del nombre o del enfoque que pide una pieza que la opción no tiene; None si todo cuadra."""
    bajo = _RE_NEGACION.sub(" ", texto.lower())
    for palabras, requiere in _PALABRAS_PIEZA:
        hallada = next((x for x in palabras if x in bajo), None)
        if hallada and not set(requiere) & set(piezas):
            return hallada
    return None


_RE_PALABRA = re.compile(r"[a-záéíóúñü]+")


# Palabras correctas y comunes en un plan que no salen en los textos del programa ni en la guía.
_VOCABULARIO_COMUN = "constante permanente monitorear monitoreo supervisar supervisión acompañamiento reforzar refuerzo"


@lru_cache(maxsize=1)
def _raices_conocidas() -> frozenset[str]:
    """Raíces (6 letras) de las palabras que el programa ya usa: sus propios textos y la guía de planes, si está."""
    textos = [_VOCABULARIO_COMUN, *(Path(__file__).with_name(f).read_text(encoding="utf-8") for f in ("plan.py", "planificador.py"))]
    if (c := KB.carpeta()) is not None:
        textos += [p.read_text(encoding="utf-8") for p in sorted(c.rglob("*.md"))]
    return frozenset(p[:6] for t in textos for p in _RE_PALABRA.findall(t.lower()) if len(p) >= 5)


def palabra_desconocida(texto: str, z: PlanZona) -> str | None:
    """La primera palabra larga cuya raíz no aparece ni en lo que vio el modelo ni en los textos del programa; None si
    todas se reconocen. El modelo pequeño a veces deforma palabras: el validador mira cifras y promesas,
    no ortografía, y una frase así no puede llegar al plan oficial. (Sin ejemplos aquí: este archivo es vocabulario.)"""
    raices = _raices_conocidas() | {p[:6] for p in _RE_PALABRA.findall(texto_menu(z).lower()) if len(p) >= 6}
    return next((p for p in _RE_PALABRA.findall(texto.lower()) if len(p) >= 7 and p[:6] not in raices), None)


def nombre_por_piezas(piezas: tuple[str, ...]) -> str:
    return " + ".join(NOMBRE_PIEZA[p] for p in piezas)


def parsear_diseno(texto: str, disponibles: set[str]) -> list[tuple[str, tuple[str, ...], str]]:
    """[(nombre, piezas, enfoque)] de la respuesta del modelo. Solo piezas del menú; sin repetidas; máximo 3."""
    texto = re.sub(r"<think>.*?</think>", "", texto or "", flags=re.S)
    salida, vistas = [], set()
    for nombre, crudo, enfoque in _RE_LINEA_DISENO.findall(texto):
        ps = {p.strip().upper() for p in crudo.split("+")} & disponibles
        if "CANAL" in ps:
            ps.discard("OBRA")  # la canalización reemplaza a la obra pequeña
        if "REUBICAR_ALTA" in ps:
            ps.discard("REUBICAR_NM")
        piezas = tuple(p for p in PIEZAS if p in ps)
        if not piezas or piezas in vistas:
            continue
        vistas.add(piezas)
        salida.append((nombre.strip(" *\"'«»"), piezas, enfoque.strip(" *\"'«»")))
    return salida[:3]


async def disenar(motor: N.MotorQVAC, z: PlanZona) -> list[dict] | None:
    """Pide a QVAC que diseñe las opciones de la zona. None si no respondió; [] si no propuso nada válido."""
    base = texto_menu(z)
    mensajes = [
        {"role": "system", "content": SISTEMA_DISENO},
        {"role": "user", "content": f"{EJEMPLO_DISENO_ENTRADA}\n/no_think"},
        {"role": "assistant", "content": EJEMPLO_DISENO_SALIDA},
        {"role": "user", "content": f"{base}\n/no_think"},
    ]
    texto, _fallo, latencia = await motor.completar(mensajes, TAREA_DISENO.predict)
    if texto is None:
        return None
    contexto = base  # sin el texto del sistema: allí se nombran las palabras que no puede usar
    disenos = []
    for nombre, piezas, enfoque in parsear_diseno(texto, {c for c, _ in z.menu}):
        # El nombre y el enfoque se validan como cualquier texto de QVAC: sin cifras inventadas ni promesas.
        if not nombre or len(nombre) > 90 or N.validar(nombre, contexto, TAREA_DISENO, obligatorios=[]) \
                or contradice_piezas(nombre, piezas):
            nombre = nombre_por_piezas(piezas)
        motivo = N.validar(enfoque, contexto, TAREA_DISENO, obligatorios=[])
        if not motivo and (palabra := contradice_piezas(enfoque, piezas)):
            motivo = f"nombra «{palabra}», que no está en las piezas elegidas"
        if not motivo and (palabra := palabra_desconocida(enfoque, z)):
            motivo = f"usa «{palabra}», que no se reconoce"
        disenos.append({"nombre": nombre, "piezas": list(piezas), "enfoque": "" if motivo else enfoque,
                        "motivo": motivo, "latencia_s": latencia})
    return disenos


def aplicar_diseno(z: PlanZona, disenos: list[dict]) -> None:
    """Simula y costea las opciones de QVAC y las suma a la zona; las reglas de seguridad se aplican a todas."""
    if not disenos or z.armador is None:
        return
    nuevas = []
    for k, d in enumerate(disenos, 1):
        o = z.armador(f"qvac_{k}", d["nombre"], tuple(d["piezas"]))
        o.enfoque = d.get("enfoque") or ""
        if o.enfoque and palabra_desconocida(o.enfoque, z):  # también lo que ya estaba en la caché
            o.enfoque = ""
        if o.enfoque:
            o.por_que = f"{o.enfoque} {o.por_que}"
        nuevas.append(o)
    z.agregar_opciones(nuevas)


# --- 3. QVAC redacta el plan de acción detallado de la opción elegida ----------------------------------------------

SECCIONES = ("OBJETIVO", "PRIMEROS 3 MESES", "DE 3 A 12 MESES", "DE 1 A 3 AÑOS", "CON LA COMUNIDAD", "CÓMO SE MIDE")
SISTEMA_PLAN = (
    "Eres el planificador de la oficina de gestión del riesgo de Barranquilla. Redacta el plan de acción de una zona "
    "a partir de la opción ya elegida, sus acciones y la guía de cada acción. Ordena en el tiempo: en los primeros 3 "
    "meses, visitas, avisos a las familias, trámites de reasentamiento y los estudios que pide la guía; de 3 a 12 "
    "meses, ejecutar lo aprobado (mejoramientos y obras); de 1 a 3 años, mantener, revisar nuevas ocupaciones y "
    "recalcular el riesgo. Di cómo se trabaja con la comunidad y cómo se medirá el avance.\n"
    "Reglas obligatorias:\n"
    "- Usa SOLO las acciones y las cifras de los datos; no inventes obras, montos, plazos distintos ni entidades.\n"
    "- Una obra (muros, drenaje, canalización, franja cortafuego) se ejecuta solo después del estudio o permiso que "
    "pide la guía: primero se solicita, después se construye si se aprueba.\n"
    "- Verbos directos (revisar, inspeccionar, solicitar, ejecutar, verificar) y una idea por frase. Nada de "
    "«implementar estrategias integrales».\n"
    "- No repitas una acción ni una inversión en dos secciones.\n"
    "- No prometas resultados; usa «se espera», «se propone». Describe acciones: no uses «proteger», «seguridad», "
    "«evitar», «eliminar», «inmediato», «salvar», «nunca» ni «siempre».\n"
    "Responde con estas secciones, en este orden, cada una con 1 a 3 viñetas que empiezan con «- »:\n"
    + "\n".join(f"{s}:" for s in SECCIONES)
)
_EJ_PLAN_LADERA_ENTRADA = (
    "Zona ZX-09 · Ladera Las Flores (deslizamiento), Localidad Suroccidente. Barrios: Las Flores.\n"
    "Hoy: 6 inmuebles críticos (20 personas, 7 vulnerables), 15 en riesgo alto, construcciones nuevas: 2, hogares: 40.\n"
    "Opción elegida: Estabilizar la ladera (medida: Mitigar).\n"
    "Acciones:\n"
    "- Muros de contención y drenaje de la ladera: 18 viviendas. Inversión 1.100 millones.\n"
    "- Mejoramiento estructural de vivienda: 12 viviendas. Inversión 336 millones.\n"
    "- Visita técnica y control urbano de la ocupación: 5 inmuebles. Inversión 2 millones.\n"
    "- Plan familiar de emergencia, rutas de evacuación y alertas por lluvia: 40 hogares; mensaje directo a 25 de 40 "
    "hogares que aceptaron notificaciones.\n"
    "Resultado simulado: críticos que quedan 0; personas que salen de riesgo crítico 20 (7 vulnerables); inmuebles que "
    "bajan de nivel 19; hogares trasladados 0. Costo: inversión 1.438 millones y 0 millones al año; 1.438 millones en 10 "
    "años."
)
_EJ_PLAN_LADERA_SALIDA = (
    "OBJETIVO:\n- Sacar de riesgo crítico a 20 personas (7 vulnerables) de Las Flores estabilizando la ladera, sin "
    "trasladar hogares.\n"
    "PRIMEROS 3 MESES:\n- Visitar los 5 inmuebles con construcción nueva o datos vacíos y documentar grietas o "
    "filtraciones.\n"
    "- Solicitar el estudio geotécnico y el diseño de los muros de contención y el drenaje.\n"
    "- Activar el plan familiar de emergencia y las alertas por lluvia para los 40 hogares.\n"
    "DE 3 A 12 MESES:\n- Ejecutar el mejoramiento estructural de las 12 viviendas después de su evaluación técnica.\n"
    "- Construir los muros de contención y el drenaje frente a las 18 viviendas, si el estudio los aprueba.\n"
    "DE 1 A 3 AÑOS:\n- Inspeccionar el talud, mantener los drenajes y revisar nuevas ocupaciones en la ladera.\n"
    "CON LA COMUNIDAD:\n- Explicar a las familias qué grietas o movimientos del terreno reportar y avisar directamente "
    "a los 25 hogares que aceptaron notificaciones.\n"
    "CÓMO SE MIDE:\n- Inmuebles críticos que quedan (meta 0) y personas fuera de riesgo crítico (meta 20), "
    "recalculados después de la obra.\n"
    "- Inversión ejecutada frente a 1.438 millones."
)
_EJ_PLAN_INUNDACION_ENTRADA = (
    "Zona ZX-03 · Arroyo El Recreo (inundación), Localidad Metropolitana. Barrios: El Recreo, La Paz.\n"
    "Hoy: 5 inmuebles críticos (17 personas, 6 vulnerables), 22 en riesgo alto, construcciones nuevas: 1, hogares: 60.\n"
    "Opción elegida: Limpiar el arroyo y mejorar viviendas (medida: Mitigar).\n"
    "Acciones:\n"
    "- Limpieza y mantenimiento del cauce y sus desagües: 60 inmuebles. 95 millones al año.\n"
    "- Mejoramiento estructural de vivienda: 9 viviendas. Inversión 250 millones.\n"
    "- Visita técnica y control urbano de la ocupación: 4 inmuebles. Inversión 2 millones.\n"
    "- Plan familiar de emergencia, rutas de evacuación y alertas por lluvia: 60 hogares; mensaje directo a 41 de 60 "
    "hogares que aceptaron notificaciones.\n"
    "Resultado simulado: críticos que quedan 0; personas que salen de riesgo crítico 17 (6 vulnerables); inmuebles que "
    "bajan de nivel 14; hogares trasladados 0. Costo: inversión 252 millones y 95 millones al año; 1.202 millones en 10 "
    "años."
)
_EJ_PLAN_INUNDACION_SALIDA = (
    "OBJETIVO:\n- Sacar de riesgo crítico a 17 personas (6 vulnerables) de El Recreo y La Paz limpiando el cauce y "
    "mejorando viviendas, sin trasladar hogares.\n"
    "PRIMEROS 3 MESES:\n- Recorrer el cauce con personal competente, registrar obstrucciones y limpiar el cauce y sus "
    "desagües antes de la temporada de lluvias.\n"
    "- Visitar los 4 inmuebles y activar el plan familiar de emergencia y las alertas por lluvia para los 60 hogares.\n"
    "DE 3 A 12 MESES:\n- Ejecutar el mejoramiento estructural de las 9 viviendas después de su diagnóstico técnico.\n"
    "DE 1 A 3 AÑOS:\n- Mantener la limpieza del cauce cada año (95 millones al año), revisar nuevas ocupaciones en las "
    "orillas y recalcular el riesgo.\n"
    "CON LA COMUNIDAD:\n- Explicar por qué no cruzar arroyos ni calles inundadas y avisar directamente a los 41 hogares "
    "que aceptaron notificaciones; a los demás, alerta general de zona y visita.\n"
    "CÓMO SE MIDE:\n- Inmuebles críticos que quedan (meta 0) y personas fuera de riesgo crítico (meta 17).\n"
    "- Inversión ejecutada frente a 252 millones y limpieza anual cumplida."
)
_EJ_PLAN_INCENDIO_ENTRADA = (
    "Zona ZX-07 · Cerro La Cruz (incendio forestal), Localidad Suroccidente. Barrios: La Cruz.\n"
    "Hoy: 3 inmuebles críticos (11 personas, 4 vulnerables), 12 en riesgo alto, construcciones nuevas: 2, hogares: 35.\n"
    "Opción elegida: Franja cortafuego y viviendas reforzadas (medida: Mitigar).\n"
    "Acciones:\n"
    "- Franja cortafuego y limpieza de vegetación: 15 inmuebles. Inversión 120 millones.\n"
    "- Mejoramiento estructural de vivienda: 6 viviendas. Inversión 170 millones.\n"
    "- Visita técnica y control urbano de la ocupación: 5 inmuebles. Inversión 2 millones.\n"
    "- Plan familiar de emergencia, rutas de evacuación y alertas: 35 hogares; mensaje directo a 22 de 35 hogares que "
    "aceptaron notificaciones.\n"
    "Resultado simulado: críticos que quedan 0; personas que salen de riesgo crítico 11 (4 vulnerables); inmuebles que "
    "bajan de nivel 13; hogares trasladados 0. Costo: inversión 292 millones y 0 millones al año; 292 millones en 10 años."
)
_EJ_PLAN_INCENDIO_SALIDA = (
    "OBJETIVO:\n- Sacar de riesgo crítico a 11 personas (4 vulnerables) de La Cruz con la franja cortafuego, sin "
    "trasladar hogares.\n"
    "PRIMEROS 3 MESES:\n- Inspeccionar el borde entre viviendas y vegetación frente a los 15 inmuebles y solicitar los "
    "permisos ambientales de la franja cortafuego.\n"
    "- Visitar los 5 inmuebles y activar el plan familiar de emergencia para los 35 hogares.\n"
    "DE 3 A 12 MESES:\n- Abrir la franja cortafuego y limpiar la vegetación autorizada, si el permiso se aprueba.\n"
    "- Ejecutar el mejoramiento estructural de las 6 viviendas.\n"
    "DE 1 A 3 AÑOS:\n- Revisar la franja, los nuevos focos de exposición y las nuevas ocupaciones.\n"
    "CON LA COMUNIDAD:\n- Explicar a los 35 hogares por qué no quemar basura ni vegetación y avisar directamente a los "
    "22 que aceptaron notificaciones.\n"
    "CÓMO SE MIDE:\n- Inmuebles críticos que quedan (meta 0) y personas fuera de riesgo crítico (meta 11).\n"
    "- Inversión ejecutada frente a 292 millones."
)
PIEZAS_EJEMPLO = {"deslizamiento": ("OBRA", "MEJORAR", "VIGILAR"), "inundacion": ("OBRA", "MEJORAR", "VIGILAR"),
                  "incendio_forestal": ("OBRA", "MEJORAR", "VIGILAR")}
EJEMPLOS_PLAN = {
    "deslizamiento": (_EJ_PLAN_LADERA_ENTRADA, _EJ_PLAN_LADERA_SALIDA),
    "inundacion": (_EJ_PLAN_INUNDACION_ENTRADA, _EJ_PLAN_INUNDACION_SALIDA),
    "incendio_forestal": (_EJ_PLAN_INCENDIO_ENTRADA, _EJ_PLAN_INCENDIO_SALIDA),
}
TAREA_PLAN = N.Tarea("plan_detallado", SISTEMA_PLAN, _EJ_PLAN_LADERA_ENTRADA, _EJ_PLAN_LADERA_SALIDA, max_absoluto=2400,
                     predict=700)
_NUMEROS_SECCIONES = " ".join(SECCIONES) + " 10"
# Cada acción de la opción elegida debe aparecer en el plan redactado (alguna de estas raíces).
_RAICES_ACCION = (("canaliz",), ("cortafuego", "vegetaci"), ("cauce", "desag", "limpieza"), ("muro", "drenaje"),
                  ("mejora",), ("reasent", "reubic", "traslad"), ("visita", "control"),
                  ("plan familiar", "alerta", "aviso", "avisar", "evacuaci"))
# Obras y medidas que el plan no puede nombrar si la opción elegida no las trae (el modelo copia del ejemplo).
_RAICES_AJENAS = (("canaliz",), ("cortafuego", "franja"), ("cauce", "desag", "limpieza"), ("muro", "drenaje"),
                  ("mejoramiento",), ("reasent", "reubic", "traslad"))
_RE_NEGACION = re.compile(r"\b(sin|ni|no se|ningún|ninguna|nadie)\s+(\w+\s+){0,2}?\w*(traslad|reubic|reasent)\w*"
                          r"|\w*(traslad|reubic|reasent)\w*\s+(a\s+)?0\b|\w*(traslad|reubic|reasent)\w*\s+\(meta 0\)",
                          re.IGNORECASE)
# «Evitar que se construya / la ocupación de las orillas» es una acción de control urbano, no una promesa.
_RE_EVITAR_OCUPACION = re.compile(r"\bevit\w*\s+(que\s+(no\s+)?(se\s+)?(vuelv\w+\s+a\s+)?(construy|ocup|surj|levant)\w*"
                                  r"|(la\s+|las\s+|nuevas?\s+)*(construcci|ocupaci)\w*)", re.IGNORECASE)


def accion_ajena(z: PlanZona, frase: str) -> str | None:
    """La obra o medida que la frase nombra y que la opción elegida no tiene (o «ladera» fuera de un deslizamiento)."""
    acciones = " ".join(c.accion.lower() for c in z.componentes)
    bajo = _RE_NEGACION.sub(" ", frase.lower())
    for raices in _RAICES_AJENAS:
        if any(x in bajo for x in raices) and not any(x in acciones for x in raices):
            return next(x for x in raices if x in bajo)
    if "ladera" in bajo and z.zona.tipo != "deslizamiento":
        return "ladera"
    return None


def acciones_faltantes(z: PlanZona, plano: str) -> list[str]:
    """Las acciones de la opción elegida que el plan redactado no nombra (la primera raíz que describe cada una)."""
    bajo, faltan = plano.lower(), []
    for c in z.componentes:
        accion = c.accion.lower()
        raices = next((r for r in _RAICES_ACCION if any(x in accion for x in r)), None)
        if raices and not any(x in bajo for x in raices) and raices[0] not in faltan:
            faltan.append(raices[0])
    return faltan


def texto_plan(z: PlanZona) -> str:
    """Datos de la opción elegida para redactar el plan: solo lo que calculó el programa."""
    g = z.diagnostico
    o = z.opcion(z.elegida)
    m = o.metricas if o else {}
    lineas = [
        f"Zona {z.zona.id} · {z.zona.nombre} ({NOMBRE_TIPO[z.zona.tipo].lower()}), {z.zona.localidad}. "
        f"Barrios: {', '.join(z.zona.barrios) or 'sin dato'}.",
        f"Hoy: {plural(g['criticos'], 'inmueble crítico', 'inmuebles críticos')} ({g['personas_en_criticos']} personas, "
        f"{g['vulnerables_en_criticos']} vulnerables), {g['altos']} en riesgo alto, construcciones nuevas: "
        f"{g['construcciones_nuevas']}, hogares: {g['hogares']}."
        + (f" Umbral de lluvia de la zona: {z.zona.umbral_lluvia_mm_h} mm/h." if z.zona.umbral_lluvia_mm_h else ""),
        f"Opción elegida: {o.nombre if o else z.medida} (medida: {MEDIDAS[z.medida]})."
        + (f" Enfoque: {o.enfoque}" if o and o.enfoque else ""),
        "Acciones:",
    ]
    for c in z.componentes:
        cuanto = (f"{plural(len(c.inmuebles), 'inmueble', 'inmuebles')}, {plural(c.hogares, 'hogar', 'hogares')}, "
                  f"{plural(c.personas, 'persona', 'personas')}")
        costo = (f" Inversión {_millones(c.costo_cop)} millones" if c.costo_cop else "") + \
                (f"; {_millones(c.costo_anual_cop)} millones al año" if c.costo_anual_cop else "")
        lineas.append(f"- {c.accion}: {cuanto}.{costo + '.' if costo else ''} {c.regla}".rstrip())
    if o:
        lineas.append(
            f"Resultado simulado: críticos que quedan {m['criticos_quedan']}; personas que salen de riesgo crítico "
            f"{m['personas_que_salen']} ({m['vulnerables_que_salen']} vulnerables); inmuebles que bajan de nivel "
            f"{m['bajan_de_nivel']}; hogares trasladados {m['hogares_reubicados']}. Costo: inversión "
            f"{_millones(o.costo_cop)} millones y {_millones(o.costo_anual_cop)} millones al año; "
            f"{_millones(o.costo_horizonte_cop)} millones en 10 años.")
    if any(c.medida == "reubicar" for c in z.componentes):
        lineas.append("El reasentamiento sigue la Ley 1523 de 2012: solo para riesgo no mitigable.")
    return "\n".join(lineas)


def _sin_tildes(s: str) -> str:
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", s.upper()) if unicodedata.category(c) != "Mn")


def parsear_plan(texto: str) -> list[dict]:
    """[{titulo, puntos}] en el orden de SECCIONES; las secciones que falten no aparecen."""
    texto = re.sub(r"<think>.*?</think>", "", texto or "", flags=re.S)
    claves = {_sin_tildes(s): s for s in SECCIONES}
    actual, partes = None, {}
    for linea in texto.splitlines():
        limpia = linea.strip().strip("*#").strip()
        cab = _sin_tildes(limpia.rstrip(":").strip("*").strip())
        resto = ""
        for k, s in claves.items():
            if cab == k or _sin_tildes(limpia).startswith(k + ":"):
                actual = s
                resto = limpia.split(":", 1)[1].strip() if ":" in limpia else ""
                partes.setdefault(s, [])
                break
        else:
            resto = limpia
        if actual and resto:
            punto = re.sub(r"^[-•*·]\s*|^\d+[.)]\s*", "", resto).strip()
            if punto:
                partes[actual].append(punto)
    return [{"titulo": s, "puntos": partes[s][:4]} for s in SECCIONES if partes.get(s)]


def plan_plantilla(z: PlanZona) -> dict:
    """Plan de acción armado por reglas, cuando QVAC no está o su texto no pasa la verificación."""
    o = z.opcion(z.elegida)
    m = o.metricas if o else {"personas_que_salen": 0, "vulnerables_que_salen": 0, "criticos_quedan": 0,
                              "bajan_de_nivel": 0, "hogares_reubicados": 0}
    comps = {c.efecto.get("tipo") or c.medida: c for c in z.componentes}
    barrios = ", ".join(z.zona.barrios) or z.zona.nombre
    inmediato, corto, largo, comunidad = [], [], [], []
    if "vigilar" in comps:
        c = comps["vigilar"]
        inmediato.append(f"Hacer las visitas técnicas y el control urbano en {plural(len(c.inmuebles), 'inmueble', 'inmuebles')} "
                         f"con construcción nueva, ocupación informal sin visita o datos vacíos.")
    if "comunicar" in comps:
        c = comps["comunicar"]
        inmediato.append(f"Activar el plan familiar de emergencia, las rutas de evacuación y {CON_ARTICULO[z.zona.tipo]} para "
                         f"{plural(c.hogares, 'hogar', 'hogares')}.")
        comunidad.append(c.regla)
    if "reubicacion" in comps:
        c = comps["reubicacion"]
        inmediato.append(f"Iniciar con las familias el reasentamiento de {plural(c.hogares, 'hogar', 'hogares')} en "
                         f"vivienda VIP/VIS (Ley 1523 de 2012: riesgo no mitigable).")
        comunidad.append("Acordar el reasentamiento con cada hogar y recuperar los predios para que no se vuelvan a ocupar.")
    if "mejoramiento" in comps:
        c = comps["mejoramiento"]
        corto.append(f"Ejecutar el mejoramiento estructural de {plural(len(c.inmuebles), 'vivienda', 'viviendas')}.")
    obra = comps.get("obra")
    if obra:
        if obra.costo_anual_cop and not obra.costo_cop:
            inmediato.append(f"{obra.accion} antes de la temporada de lluvias.")
            largo.append(f"Mantener {obra.accion[:1].lower() + obra.accion[1:]} cada año "
                         f"({_millones(obra.costo_anual_cop)} millones al año).")
        elif "canaliz" in obra.accion.lower():
            inmediato.append("Solicitar el estudio hidráulico del tramo crítico y de su efecto aguas abajo.")
            largo.append(f"{obra.accion} ({obra.detalle_costo}), si el estudio la aprueba; requiere cofinanciación.")
        else:
            estudio = ("los permisos ambientales" if "cortafuego" in obra.accion.lower()
                       else "el estudio geotécnico y el diseño")
            inmediato.append(f"Solicitar {estudio} de: {obra.accion[:1].lower() + obra.accion[1:]}.")
            corto.append(f"{obra.accion} ({obra.detalle_costo}), si se aprueba.")
    largo.append("Mantener el control urbano para que no surjan nuevas construcciones en la zona de amenaza.")
    objetivo = (f"Sacar de riesgo crítico a {plural(m['personas_que_salen'], 'persona', 'personas')} "
                f"({m['vulnerables_que_salen']} vulnerables) en {barrios} y bajar de nivel "
                f"{plural(m['bajan_de_nivel'], 'inmueble', 'inmuebles')}"
                + (f", trasladando {plural(m['hogares_reubicados'], 'hogar', 'hogares')}." if m["hogares_reubicados"]
                   else ", sin trasladar hogares.")) if m["personas_que_salen"] else \
        f"Evitar que el riesgo crezca en {barrios}: vigilar la ocupación y preparar a las familias."
    mide = [f"Inmuebles críticos que quedan (meta {m['criticos_quedan']}) y personas fuera de riesgo crítico "
            f"(meta {m['personas_que_salen']})."]
    if o and o.costo_cop:
        mide.append(f"Inversión ejecutada frente a {_millones(o.costo_cop)} millones.")
    secciones = [("OBJETIVO", [objetivo]), ("PRIMEROS 3 MESES", inmediato), ("DE 3 A 12 MESES", corto),
                 ("DE 1 A 3 AÑOS", largo), ("CON LA COMUNIDAD", comunidad), ("CÓMO SE MIDE", mide)]
    return {"secciones": [{"titulo": t, "puntos": [{"texto": x, "de": "plantilla"} for x in p]}
                          for t, p in secciones if p], "por": "plantilla",
            "motivo": None, "modelo": None, "latencia_s": None, "opcion": z.elegida, "quitadas": []}


async def redactar_plan(motor: N.MotorQVAC, z: PlanZona) -> dict | None:
    """Plan de acción redactado por QVAC y verificado; si no pasa, el de plantilla con el motivo. None si no respondió."""
    base = texto_plan(z)
    tipo = z.zona.tipo if z.zona.tipo in EJEMPLOS_PLAN else "deslizamiento"
    ej_entrada, ej_salida = EJEMPLOS_PLAN[tipo]
    o = z.opcion(z.elegida)
    guia_ej = KB.texto_para_modelo(tipo, PIEZAS_EJEMPLO[tipo])
    guia = KB.texto_para_modelo(z.zona.tipo, o.piezas if o else ())
    mensajes = [
        {"role": "system", "content": SISTEMA_PLAN},
        {"role": "user", "content": "\n".join(x for x in (ej_entrada, guia_ej, "/no_think") if x)},
        {"role": "assistant", "content": ej_salida},
        {"role": "user", "content": "\n".join(x for x in (base, guia, "/no_think") if x)},
    ]
    texto, _fallo, latencia = await motor.completar(mensajes, TAREA_PLAN.predict, timeout_s=90)
    if texto is None:
        return None
    plantilla = plan_plantilla(z)
    propias: dict[str, list[dict]] = {}
    quitadas = []
    for s in parsear_plan(texto):
        # Cada frase se verifica sola (cifras de los datos, sin promesas, sin acciones que la opción no trae);
        # las que no pasan se quitan y quedan a la vista con su motivo.
        for p in s["puntos"]:
            m = N.validar(_RE_EVITAR_OCUPACION.sub(" ", p), base, TAREA_PLAN, obligatorios=[],
                          extra_numeros=_NUMEROS_SECCIONES)
            if not m and (ajena := accion_ajena(z, p)):
                m = f"nombra «{ajena}», que no está en la opción elegida"
            if not m and any(difflib.SequenceMatcher(None, p.lower(), x["texto"].lower()).ratio() > 0.75
                             for v in propias.values() for x in v):
                m = "repite otra frase del plan"
            if m:
                quitadas.append({"frase": p, "motivo": m})
            else:
                propias.setdefault(s["titulo"], []).append({"texto": p, "de": "qvac"})
    n_propias = sum(len(v) for v in propias.values())
    if len(propias) < 3 or n_propias < 4:
        motivo = (f"solo {plural(n_propias, 'frase', 'frases')} de QVAC pasaron la verificación"
                  + (f"; por ejemplo, se quitó una porque {quitadas[0]['motivo']}" if quitadas else ""))
        log.info("plan de %s redactado por QVAC no pasó: %s", z.zona.id, motivo)
        return {**plantilla, "motivo": f"El plan de QVAC no pasó la verificación ({motivo}); se muestra el de "
                                       f"plantilla.", "latencia_s": latencia, "quitadas": quitadas}
    # Lo que QVAC dejó fuera se completa con la plantilla, marcado como tal: secciones vacías y acciones sin nombrar.
    de_plantilla = {s["titulo"]: s["puntos"] for s in plantilla["secciones"]}
    completadas = 0
    for titulo in SECCIONES:
        if titulo not in propias and de_plantilla.get(titulo):
            propias[titulo] = list(de_plantilla[titulo])
            completadas += len(de_plantilla[titulo])
    plano = " ".join(x["texto"] for v in propias.values() for x in v)
    for raiz in acciones_faltantes(z, plano):
        grupo = next(r for r in _RAICES_ACCION if r[0] == raiz)
        for titulo, puntos in de_plantilla.items():
            punto = next((x for x in puntos if any(r in x["texto"].lower() for r in grupo)), None)
            if punto and punto not in propias.setdefault(titulo, []):
                propias[titulo].append(punto)
                completadas += 1
                break
    secciones = [{"titulo": t, "puntos": propias[t]} for t in SECCIONES if propias.get(t)]
    notas = []
    if quitadas:
        notas.append("Se quitó 1 frase que no pasó la verificación." if len(quitadas) == 1 else
                     f"Se quitaron {len(quitadas)} frases que no pasaron la verificación.")
    if completadas:
        notas.append("Se completó 1 punto con la plantilla." if completadas == 1 else
                     f"Se completaron {completadas} puntos con la plantilla.")
    return {"secciones": secciones, "por": "qvac", "motivo": " ".join(notas) or None, "modelo": motor.modelo,
            "latencia_s": latencia, "opcion": z.elegida, "quitadas": quitadas}


CON_ARTICULO = {t: ("los " if a.startswith("avisos") else "las ") + a for t, a in ALERTAS.items()}
HORIZONTES = ("PRIMEROS 3 MESES", "DE 3 A 12 MESES", "DE 1 A 3 AÑOS")


def con_guia(pd: dict, z: PlanZona) -> dict:
    """El plan con lo que la guía de conocimiento dice de forma fija, sin pasar por el modelo: responsable y evidencia
    sugeridos para cada acción con plazo, qué pueden hacer las familias y qué falta confirmar antes de ejecutar
    (estudios, permisos). Sin guía en disco, el plan queda igual."""
    fuente = KB.fuente(z.zona.tipo)
    if not fuente:
        return pd
    o = z.opcion(pd.get("opcion") or z.elegida)
    secciones = []
    for s in pd["secciones"]:
        puntos = []
        for x in s["puntos"]:
            y = dict(x)
            if s["titulo"] in HORIZONTES and (rol := KB.rol_y_evidencia(x["texto"])):
                y["responsable"], y["evidencia"] = rol
            puntos.append(y)
        secciones.append({**s, "puntos": puntos})
    return {**pd, "secciones": secciones, "guia": {
        "fuente": fuente, "fuente_roles": KB.FUENTE_ROLES, "familias": KB.para_familias(z.zona.tipo),
        "por_confirmar": [f"{s.solucion}: {s.condicion}" for s in KB.soluciones_de(z.zona.tipo, o.piezas if o else ())]}}


# --- 2. QVAC elige entre las opciones admisibles -----------------------------------------------------------------

async def decidir(motor: N.MotorQVAC, z: PlanZona) -> tuple[Decision, str | None] | None:
    """Pide a QVAC la decisión de una zona: (decisión, código de la opción elegida o None si decide la regla).
    None si QVAC no respondió (se reintenta más tarde)."""
    ops = _admisibles(z)
    admisibles = {o.letra: o for o in ops}
    base = texto_zona(z)
    if len(admisibles) == 1:  # no hay nada que elegir: lo dice la regla, sin gastar al modelo
        unica = ops[0]
        return Decision("regla", unica.por_que, "regla", motivo="Solo una opción cumple las reglas de seguridad."), None
    mensajes = [
        {"role": "system", "content": SISTEMA},
        {"role": "user", "content": f"{EJEMPLO_ENTRADA}\n/no_think"},
        {"role": "assistant", "content": EJEMPLO_SALIDA},
        {"role": "user", "content": f"{base}\n/no_think"},
    ]
    texto, fallo, latencia = await motor.completar(mensajes, TAREA.predict)
    if texto is None:
        return None
    letra, razon = parsear(texto)
    if letra not in admisibles:
        log.info("QVAC eligió una opción no válida en %s: %r", z.zona.id, texto[:120])
        return Decision("regla", "", "regla", latencia_s=latencia,
                        motivo=f"QVAC respondió una opción no válida ({letra or 'sin letra'}); decidió la regla."), None
    o = admisibles[letra]
    falsa = afirmacion_falsa(razon, o, ops)
    if falsa:  # una justificación falsa delata una elección confundida: no se acepta
        log.info("QVAC justificó con una afirmación falsa en %s: %s", z.zona.id, razon[:160])
        return Decision("regla", "", "regla", latencia_s=latencia,
                        motivo=f"QVAC eligió la opción {letra}, pero {falsa}; decidió la regla."), None
    cara = mas_cara_sin_beneficio(o, ops)
    if cara is not None:  # el criterio 2 del sistema lo comprueba el programa: el modelo de 1.7B a veces lo ignora
        log.info("QVAC eligió en %s una opción más del doble de cara sin beneficio: %s", z.zona.id, letra)
        return Decision("regla", "", "regla", latencia_s=latencia,
                        motivo=f"QVAC eligió la opción {letra}, que cuesta más del doble en 10 años que la {cara.letra} "
                               f"sin sacar de riesgo crítico a más personas; decidió la regla."), None
    contexto = "\n".join([SISTEMA, base, *(x.por_que for x in ops)])  # palabras que ya usa el programa
    motivo = N.validar(razon, contexto, TAREA, obligatorios=[])
    if motivo:
        return Decision("qvac", razon_plantilla(z, o.codigo), "plantilla", motor.modelo, latencia,
                        motivo=f"La razón de QVAC no pasó la validación ({motivo}); se muestra una de plantilla."), o.codigo
    return Decision("qvac", razon, "qvac", motor.modelo, latencia), o.codigo


class CreadorPlan:
    """Corre en segundo plano: espera a QVAC y le pide decidir cada zona, en el orden del plan."""

    def __init__(self, motor: N.MotorQVAC, ruta: Path | str | None = None):
        self.motor = motor
        self.ruta = Path(ruta) if ruta else None
        self.en_base = ruta == EN_BASE  # ver ruta_defecto
        if self.en_base:
            self.ruta = None
        self.estado = "esperando_qvac"
        self.zona_actual: str | None = None
        self.terminado: str | None = None
        self.error: str | None = None
        self._cache: dict[str, dict] = self._leer()
        self._lock = threading.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._evento: asyncio.Event | None = None
        self._forzar = False

    # --- caché: archivo JSON o tabla plan_qvac_cache (PostgreSQL) ---
    def _leer(self) -> dict[str, dict]:
        if self.en_base:
            from . import db
            from .db.repositorio import leer_cache_qvac
            try:
                return leer_cache_qvac(db.motor())
            except Exception:
                log.warning("no se pudo leer la caché de QVAC en PostgreSQL; se empieza de cero")
                return {}
        if self.ruta and self.ruta.exists():
            try:
                return json.loads(self.ruta.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                log.warning("no se pudo leer %s; se empieza de cero", self.ruta)
        return {}

    def _guardar(self) -> None:
        if self.en_base:
            from . import db
            from .db.repositorio import guardar_cache_qvac
            try:
                guardar_cache_qvac(db.motor(), self._cache)
            except Exception:
                log.warning("no se pudo guardar la caché de QVAC en PostgreSQL")
            return
        if not self.ruta:
            return
        self.ruta.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.ruta.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._cache, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.ruta)

    def _hash(self, paso: str, texto: str) -> str:
        crudo = f"{VERSION_PROMPT}|{self.motor.modelo}|{paso}|{texto}"
        return hashlib.sha256(crudo.encode("utf-8")).hexdigest()[:20]

    def llave(self, z: PlanZona) -> str:
        return self._hash("decidir", texto_zona(z))

    def llave_diseno(self, z: PlanZona) -> str:
        return self._hash("disenar", texto_menu(z))

    def llave_plan(self, z: PlanZona) -> str:
        return self._hash("redactar", texto_plan(z))

    def llave_alcaldia(self, z: PlanZona) -> str:
        """La elección de la alcaldía vale para estas mismas opciones: si los datos o las opciones cambian, caduca."""
        return self._hash("alcaldia", texto_zona(z))

    def _poner_plan(self, z: PlanZona) -> None:
        """El plan de acción de la opción elegida: el redactado por QVAC si ya está en caché, si no el de plantilla."""
        g = self._cache.get(self.llave_plan(z))
        z.plan_detallado = g["plan"] if g and g.get("plan") else plan_plantilla(z)

    def aplicar_cache(self, plan: Plan) -> int:
        """Aplica lo que QVAC ya hizo (mismos datos, mismo modelo): opciones diseñadas, decisiones y planes
        redactados. Devuelve cuántas decisiones de QVAC aplicó."""
        for z in plan.zonas:
            d = self._cache.get(self.llave_diseno(z))
            if d and d.get("disenos"):
                aplicar_diseno(z, d["disenos"])
        n = 0
        for z in plan.zonas:
            g = self._cache.get(self.llave(z))
            if g and g.get("por") == "regla":
                z.decision.motivo = g.get("motivo")
            if not g or g.get("por") != "qvac":
                continue
            o = z.opcion(g["codigo"])
            if o is None or o.descartada_por:
                continue
            z.elegir(o.codigo, Decision("qvac", g["razon"], g["razon_de"], g.get("modelo"), g.get("latencia_s"),
                                        g.get("motivo")))
            n += 1
        for z in plan.zonas:  # al final, lo que eligió la alcaldía (solo si sigue siendo admisible)
            g = self._cache.get(self.llave_alcaldia(z))
            o = z.opcion(g["codigo"]) if g else None
            if o is not None and not o.descartada_por and o.codigo != z.elegida:
                z.elegir(o.codigo, Decision("alcaldia", "", "alcaldia", recomendada=z.elegida, previa=z.decision))
        recomponer(plan)
        for z in plan.zonas:
            self._poner_plan(z)
        return n

    # --- ciclo en segundo plano ---
    def despertar(self, forzar: bool = False) -> None:
        """Pide (re)crear el plan. Se puede llamar desde cualquier hilo."""
        if forzar:
            with self._lock:
                self._forzar = True
        if self._loop and self._evento:
            self._loop.call_soon_threadsafe(self._evento.set)

    async def bucle(self, obtener_plan: Callable[[], Plan]) -> None:
        self._loop = asyncio.get_running_loop()
        self._evento = asyncio.Event()
        self._evento.set()
        while True:
            await self._evento.wait()
            self._evento.clear()
            try:
                while self.motor.estado in ("sin_iniciar", "cargando"):
                    self.estado = "esperando_qvac"
                    await asyncio.sleep(2)
                if self.motor.estado != "listo":
                    self.estado = "sin_qvac"
                    continue
                await self._crear(obtener_plan)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - el plan de la regla sigue sirviéndose
                self.estado, self.error = "error", f"{type(exc).__name__}: {exc}"
                log.exception("fallo creando el plan con QVAC")

    async def _crear(self, obtener_plan: Callable[[], Plan]) -> None:
        with self._lock:
            forzar, self._forzar = self._forzar, False
        plan = await asyncio.to_thread(obtener_plan)
        self.estado, self.error = "creando", None
        cambio = False
        for z in plan.zonas:
            self.zona_actual = z.zona.id
            if forzar or self.llave_diseno(z) not in self._cache:
                if not await self._disenar(z):
                    continue  # QVAC no respondió a tiempo: se deja la regla y se sigue
            llave = self.llave(z)
            ya = self._cache.get(llave, {}).get("por")
            # "regla": no hubo nada que elegir; no insistir. Lo que eligió la alcaldía no se vuelve a decidir.
            if z.decision.por != "alcaldia" and (forzar or (z.decision.por != "qvac" and ya != "regla")):
                r = await decidir(self.motor, z)
                if r is None:
                    continue
                if await asyncio.to_thread(obtener_plan) is not plan:
                    self.despertar()  # los datos cambiaron mientras tanto (visita de campo): empezar de nuevo
                    break
                cambio = self._aplicar(plan, z, *r) or cambio
            if forzar or self.llave_plan(z) not in self._cache:
                await self._redactar(z)
        self.zona_actual = None
        self.estado = "listo"
        self.terminado = datetime.now(BOGOTA).isoformat(timespec="seconds")
        if cambio:
            log.info("plan creado con QVAC")

    async def _disenar(self, z: PlanZona) -> bool:
        """Paso 1: QVAC diseña las opciones de la zona. False si no respondió."""
        disenos = await disenar(self.motor, z)
        if disenos is None:
            return False
        self._cache[self.llave_diseno(z)] = {
            "zona": z.zona.id, "paso": "disenar", "disenos": disenos, "modelo": self.motor.modelo,
            "fecha": datetime.now(BOGOTA).isoformat(timespec="seconds")}
        self._guardar()
        aplicar_diseno(z, disenos)
        self._poner_plan(z)
        return True

    async def _redactar(self, z: PlanZona) -> bool:
        """Paso 3: QVAC redacta el plan de acción de la opción elegida. False si no respondió."""
        llave = self.llave_plan(z)
        p = await redactar_plan(self.motor, z)
        if p is None:
            return False
        if llave != self.llave_plan(z):
            return False  # la zona cambió mientras QVAC escribía: el texto ya no corresponde
        self._cache[llave] = {"zona": z.zona.id, "paso": "redactar", "plan": p,
                              "fecha": datetime.now(BOGOTA).isoformat(timespec="seconds")}
        self._guardar()
        z.plan_detallado = p
        return True

    def _aplicar(self, plan: Plan, z: PlanZona, dec: Decision, codigo: str | None) -> bool:
        """Aplica la decisión a la zona (o la regla, si QVAC no eligió bien) y la guarda. True si decidió QVAC."""
        if codigo:
            z.elegir(codigo, dec)
        else:
            o = preferida(z.opciones)
            z.elegir(o.codigo, Decision("regla", o.por_que, "regla", latencia_s=dec.latencia_s, motivo=dec.motivo))
        recomponer(plan)
        self._cache[self.llave(z)] = {
            "zona": z.zona.id, "por": dec.por, "codigo": z.elegida, "razon": z.decision.razon,
            "razon_de": z.decision.razon_de, "modelo": dec.modelo, "latencia_s": dec.latencia_s, "motivo": dec.motivo,
            "fecha": datetime.now(BOGOTA).isoformat(timespec="seconds")}
        self._guardar()
        self._poner_plan(z)
        return bool(codigo)

    async def decidir_zona(self, plan: Plan, z: PlanZona) -> bool:
        """Pide a QVAC, ahora, los tres pasos de una sola zona (botón «Crear con QVAC»): diseñar las opciones,
        elegir y redactar el plan. False si no respondió."""
        self._cache.pop(self.llave_alcaldia(z), None)  # pedir a QVAC deja sin efecto la elección de la alcaldía
        if not await self._disenar(z):
            return False
        r = await decidir(self.motor, z)
        if r is None:
            return False
        self._aplicar(plan, z, *r)
        await self._redactar(z)
        return True

    def elegir_alcaldia(self, plan: Plan, z: PlanZona, codigo: str) -> None:
        """La alcaldía elige una opción admisible de la zona. Volver a la recomendada deshace la elección y recupera
        la decisión de QVAC o de la regla. Una opción descartada no se puede elegir (ValueError); KeyError si no existe.
        Lo enviado a campo no cambia hasta que se vuelva a enviar."""
        o = z.opcion(codigo)
        if o is None:
            raise KeyError(codigo)
        if o.descartada_por:
            raise ValueError(o.descartada_por)
        alcaldia = z.decision.por == "alcaldia"
        base = (z.decision.previa if alcaldia else z.decision) or Decision()
        recomendada = z.decision.recomendada if alcaldia else z.elegida
        llave = self.llave_alcaldia(z)
        if codigo == recomendada:
            z.elegir(codigo, base)
            self._cache.pop(llave, None)
        else:
            z.elegir(codigo, Decision("alcaldia", "", "alcaldia", recomendada=recomendada, previa=base))
            self._cache[llave] = {"zona": z.zona.id, "paso": "alcaldia", "codigo": codigo,
                                  "fecha": datetime.now(BOGOTA).isoformat(timespec="seconds")}
        recomponer(plan)
        self._guardar()
        self._poner_plan(z)  # plan de acción de la nueva opción: el de QVAC si ya está en caché; si no, el de plantilla

    def info(self, plan: Plan | None = None) -> dict:
        d: dict[str, Any] = {"estado": self.estado, "zona_actual": self.zona_actual, "terminado": self.terminado,
                             "error": self.error, "modelo": self.motor.modelo, "qvac": self.motor.estado}
        if plan is not None:
            d["zonas"] = len(plan.zonas)
            d["por_qvac"] = sum(1 for z in plan.zonas if z.decision.por == "qvac")
            d["por_regla"] = d["zonas"] - d["por_qvac"]
            d["opciones_qvac"] = sum(1 for z in plan.zonas for o in z.opciones if o.origen == "qvac")
            d["opciones_qvac_admisibles"] = sum(1 for z in plan.zonas for o in z.opciones
                                                if o.origen == "qvac" and not o.descartada_por)
            d["planes_qvac"] = sum(1 for z in plan.zonas if (z.plan_detallado or {}).get("por") == "qvac")
            d["medidas"] = {MEDIDAS[k]: sum(1 for z in plan.zonas if z.medida == k) for k in MEDIDAS}
        return d


EN_BASE = "postgresql"  # la caché de QVAC va a la tabla plan_qvac_cache


def ruta_defecto(raiz: Path) -> Path | str:
    """PREVIENE_PLAN_QVAC manda; si no, PostgreSQL si está activo; si no, backend/reportes/plan_qvac.json."""
    from . import db
    if os.environ.get("PREVIENE_PLAN_QVAC"):
        return Path(os.environ["PREVIENE_PLAN_QVAC"])
    return EN_BASE if db.activo() else raiz / "reportes" / "plan_qvac.json"
