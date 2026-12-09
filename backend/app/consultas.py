"""Preguntarle al plan en lenguaje natural: «¿qué zonas tienen más niños en riesgo crítico y cuestan menos de 500
millones?».

QVAC NO responde la pregunta: la traduce a una consulta estructurada (filtros, orden y límite sobre una tabla de
zonas con campos fijos). El programa valida la consulta contra la lista de campos y operadores permitidos, la
ejecuta sobre los datos y redacta la respuesta. Así la respuesta siempre sale de los datos, nunca inventada, y la
pantalla muestra cómo se entendió la pregunta para que el funcionario lo verifique.

Si QVAC no está listo o su consulta no es válida, un intérprete de palabras clave hace lo mismo con reglas.
"""
from __future__ import annotations

import json
import re
import unicodedata
from typing import Any

from . import narrador as N
from .carga import NOMBRE_TIPO, Datos
from .plan import MEDIDAS, Plan

# campo: (nombre para mostrar, tipo)
CAMPOS: dict[str, tuple[str, str]] = {
    "zona": ("Zona", "texto"),
    "tipo": ("Tipo de amenaza", "texto"),          # inundacion | deslizamiento | incendio_forestal
    "medida": ("Medida", "texto"),                 # mitigar | reubicar | vigilar | comunicar
    "localidad": ("Localidad", "texto"),
    "orden": ("Orden de intervención", "numero"),
    "inmuebles": ("Inmuebles", "numero"),
    "personas": ("Personas", "numero"),
    "criticos": ("Inmuebles críticos", "numero"),
    "altos": ("Inmuebles en riesgo alto", "numero"),
    "personas_en_criticos": ("Personas en riesgo crítico", "numero"),
    "menores_5_criticos": ("Menores de 5 en riesgo crítico", "numero"),
    "adultos_mayores_criticos": ("Adultos mayores en riesgo crítico", "numero"),
    "discapacidad_criticos": ("Personas con discapacidad en riesgo crítico", "numero"),
    "vulnerables_criticos": ("Vulnerables en riesgo crítico", "numero"),
    "costo_millones": ("Inversión (millones)", "numero"),
    "costo_anual_millones": ("Mantenimiento al año (millones)", "numero"),
    "costo_10_anos_millones": ("Costo en 10 años (millones)", "numero"),
    "personas_que_salen": ("Personas que salen de riesgo crítico", "numero"),
    "reubicados": ("Inmuebles reubicados", "numero"),
}
OPERADORES = {"=": "es", "!=": "no es", "<": "menor que", "<=": "hasta", ">": "mayor que", ">=": "desde"}

SISTEMA = (
    "Traduces preguntas sobre un plan de prevención del riesgo a una consulta JSON sobre una tabla de zonas. "
    "No respondes la pregunta: solo escribes el JSON.\n"
    "Campos: " + ", ".join(CAMPOS) + ".\n"
    "tipo vale inundacion, deslizamiento o incendio_forestal. medida vale mitigar, reubicar, vigilar o comunicar. "
    "Los costos van en millones de pesos (mil millones = 1000).\n"
    "Formato: {\"filtros\": [{\"campo\": ..., \"op\": \"<|<=|>|>=|=|!=\", \"valor\": ...}], "
    "\"orden\": {\"campo\": ..., \"desc\": true|false} o null, \"limite\": número o null}\n"
    "Responde solo con el JSON, en una línea."
)
EJEMPLOS = [
    ("¿Qué zonas tienen más niños en riesgo crítico y cuestan menos de 500 millones?",
     '{"filtros": [{"campo": "costo_millones", "op": "<", "valor": 500}], '
     '"orden": {"campo": "menores_5_criticos", "desc": true}, "limite": null}'),
    ("Las 3 zonas de deslizamiento más baratas",
     '{"filtros": [{"campo": "tipo", "op": "=", "valor": "deslizamiento"}], '
     '"orden": {"campo": "costo_millones", "desc": false}, "limite": 3}'),
    ("¿Dónde se propone reubicar y cuántos adultos mayores hay en riesgo crítico?",
     '{"filtros": [{"campo": "medida", "op": "=", "valor": "reubicar"}], '
     '"orden": {"campo": "adultos_mayores_criticos", "desc": true}, "limite": null}'),
]
EJEMPLOS_PREGUNTAS = [
    "¿Qué zonas tienen más niños en riesgo crítico y cuestan menos de 500 millones?",
    "Las 3 zonas de inundación con más personas en riesgo crítico",
    "¿Dónde se propone reubicar?",
    "Zonas con personas con discapacidad en riesgo crítico, de la más barata a la más cara",
]


def tabla(plan: Plan, d: Datos) -> list[dict]:
    por_id = d.por_id
    filas = []
    for z in plan.zonas:
        crit = [k for k, e in z.antes.items() if e.nivel == "critico"]
        sale = [k for k in crit if z.despues[k].nivel != "critico"]
        m5 = sum(por_id[k].menores_5 for k in crit)
        am = sum(por_id[k].adultos_mayores for k in crit)
        di = sum(por_id[k].personas_discapacidad for k in crit)
        filas.append({
            "zona": z.zona.id, "nombre": z.zona.nombre, "tipo": z.zona.tipo, "medida": z.medida,
            "localidad": z.zona.localidad, "orden": z.orden, "inmuebles": len(z.inmuebles),
            "personas": sum(por_id[k].num_personas for k in z.inmuebles), "criticos": len(crit),
            "altos": sum(1 for e in z.antes.values() if e.nivel == "alto"),
            "personas_en_criticos": sum(por_id[k].num_personas for k in crit),
            "menores_5_criticos": m5, "adultos_mayores_criticos": am, "discapacidad_criticos": di,
            "vulnerables_criticos": m5 + am + di,
            "costo_millones": round(z.costo_cop / 1e6), "costo_anual_millones": round(z.costo_anual_cop / 1e6),
            "costo_10_anos_millones": round((z.costo_cop + 10 * z.costo_anual_cop) / 1e6),
            "personas_que_salen": sum(por_id[k].num_personas for k in sale),
            "reubicados": sum(1 for e in z.despues.values() if e.reubicado),
        })
    return filas


def _sin_tildes(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


def validar(c: Any) -> dict | None:
    """Deja solo lo permitido. None si la consulta no sirve."""
    if not isinstance(c, dict):
        return None
    filtros = []
    for f in c.get("filtros") or []:
        if not isinstance(f, dict) or f.get("campo") not in CAMPOS or f.get("op") not in OPERADORES:
            return None
        tipo = CAMPOS[f["campo"]][1]
        v = f.get("valor")
        if tipo == "numero":
            try:
                v = float(v)
            except (TypeError, ValueError):
                return None
        else:
            if f["op"] not in ("=", "!="):
                return None
            v = _sin_tildes(str(v)).replace(" ", "_")
            if f["campo"] == "tipo" and v not in NOMBRE_TIPO:
                return None
            if f["campo"] == "medida" and v not in MEDIDAS:
                return None
        filtros.append({"campo": f["campo"], "op": f["op"], "valor": v})
    orden = c.get("orden")
    if orden is not None:
        if not isinstance(orden, dict) or orden.get("campo") not in CAMPOS:
            return None
        orden = {"campo": orden["campo"], "desc": bool(orden.get("desc", True))}
    limite = c.get("limite")
    if limite is not None:
        try:
            limite = max(1, min(50, int(limite)))
        except (TypeError, ValueError):
            limite = None
    return {"filtros": filtros, "orden": orden, "limite": limite}


def por_palabras(pregunta: str) -> dict:
    """Intérprete de respaldo: reconoce tipo, medida, topes de costo, orden y «las N zonas»."""
    p = _sin_tildes(pregunta)
    filtros: list[dict] = []
    for clave, palabras in {"inundacion": ("inundacion", "inunda", "arroyo", "cauce"),
                            "deslizamiento": ("deslizamiento", "ladera", "derrumbe"),
                            "incendio_forestal": ("incendio", "fuego", "quema")}.items():
        if any(w in p for w in palabras):
            filtros.append({"campo": "tipo", "op": "=", "valor": clave})
    for clave, palabras in {"reubicar": ("reubic", "reasent", "traslad"), "mitigar": ("mitig",),
                            "vigilar": ("vigil",), "comunicar": ("comunic",)}.items():
        if any(w in p for w in palabras):
            filtros.append({"campo": "medida", "op": "=", "valor": clave})
    m = re.search(r"(menos de|menor a|menor que|hasta|maximo|mas de|mayor a|mayor que|minimo)\s*\$?\s*([\d.,]+)\s*"
                  r"(mil millones|millones)?", p)
    if m:
        n = float(m.group(2).replace(".", "").replace(",", "."))
        n *= 1000 if m.group(3) == "mil millones" else 1
        op = "<" if m.group(1) in ("menos de", "menor a", "menor que") else "<=" if m.group(1) in ("hasta", "maximo") \
            else ">=" if m.group(1) == "minimo" else ">"
        filtros.append({"campo": "costo_millones", "op": op, "valor": n})
    orden = None
    for campo, palabras in (("menores_5_criticos", ("nino", "menores", "bebe")),
                            ("adultos_mayores_criticos", ("adulto", "mayores", "ancian")),
                            ("discapacidad_criticos", ("discapacidad",)), ("vulnerables_criticos", ("vulnerable",)),
                            ("personas_en_criticos", ("personas", "gente")), ("criticos", ("critico",))):
        if any(w in p for w in palabras):
            orden = {"campo": campo, "desc": True}
            break
    # Si se pregunta por un grupo de población, solo cuentan las zonas que lo tienen en riesgo crítico.
    if orden and orden["campo"].endswith("_criticos") and orden["campo"] != "criticos":
        filtros.append({"campo": orden["campo"], "op": ">", "valor": 0})
    if re.search(r"barat|econom", p):
        orden = {"campo": "costo_millones", "desc": False}
    elif re.search(r"\bcar[ao]s?\b|costos[ao]s?", p):
        orden = {"campo": "costo_millones", "desc": True}
    lim = re.search(r"\b(?:las|los)?\s*(\d{1,2})\s+zonas", p)
    return {"filtros": filtros, "orden": orden or {"campo": "orden", "desc": False},
            "limite": int(lim.group(1)) if lim else None}


def _json_de(texto: str) -> Any:
    m = re.search(r"\{.*\}", texto or "", re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except ValueError:
        return None


def ejecutar(c: dict, filas: list[dict]) -> list[dict]:
    def cumple(f: dict, fila: dict) -> bool:
        a, b = fila[f["campo"]], f["valor"]
        return {"=": a == b, "!=": a != b, "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b}[f["op"]]

    out = [x for x in filas if all(cumple(f, x) for f in c["filtros"])]
    if c["orden"]:
        out.sort(key=lambda x: x[c["orden"]["campo"]], reverse=c["orden"]["desc"])
    return out[: c["limite"]] if c["limite"] else out


POBLACION = ("personas_en_criticos", "menores_5_criticos", "adultos_mayores_criticos", "discapacidad_criticos",
             "vulnerables_criticos")


def completar(c: dict) -> dict:
    """«Más niños en riesgo crítico» implica que los haya: al ordenar de mayor a menor por un grupo de población,
    solo cuentan las zonas que lo tienen (el filtro se muestra en «cómo se entendió»)."""
    o = c["orden"]
    if o and o["desc"] and o["campo"] in POBLACION and not any(f["campo"] == o["campo"] for f in c["filtros"]):
        c = {**c, "filtros": [*c["filtros"], {"campo": o["campo"], "op": ">", "valor": 0.0}]}
    return c


def _valor_txt(campo: str, v: Any) -> str:
    if campo.endswith("_millones") and isinstance(v, (int, float)):
        return f"${v:,.0f} millones".replace(",", ".")
    if campo == "tipo":
        return NOMBRE_TIPO.get(v, v).lower()
    if campo == "medida":
        return MEDIDAS.get(v, v).lower()
    return f"{v:,.0f}".replace(",", ".") if isinstance(v, (int, float)) else str(v)


def explicar(c: dict) -> str:
    """Cómo se entendió la pregunta, en palabras."""
    partes = [f"{CAMPOS[f['campo']][0].lower()} {OPERADORES[f['op']]} {_valor_txt(f['campo'], f['valor'])}"
              for f in c["filtros"]]
    txt = ("Zonas con " + "; ".join(partes)) if partes else "Todas las zonas"
    if c["orden"]:
        txt += f", ordenadas por {CAMPOS[c['orden']['campo']][0].lower()} " \
               f"({'de mayor a menor' if c['orden']['desc'] else 'de menor a mayor'})"
    if c["limite"]:
        txt += f", las primeras {c['limite']}"
    return txt + "."


def columnas(c: dict) -> list[str]:
    cols = ["zona", "medida"]
    for campo in [f["campo"] for f in c["filtros"]] + ([c["orden"]["campo"]] if c["orden"] else []):
        if campo not in cols:
            cols.append(campo)
    for extra in ("criticos", "costo_millones"):
        if extra not in cols and len(cols) < 6:
            cols.append(extra)
    return cols


async def preguntar(motor: N.MotorQVAC, pregunta: str, plan: Plan, d: Datos) -> dict:
    filas = tabla(plan, d)
    consulta, por, motivo, latencia = None, "palabras_clave", None, None
    mensajes = [{"role": "system", "content": SISTEMA}]
    for q, a in EJEMPLOS:
        mensajes += [{"role": "user", "content": f"{q}\n/no_think"}, {"role": "assistant", "content": a}]
    mensajes.append({"role": "user", "content": f"{pregunta}\n/no_think"})
    texto, fallo, latencia = await motor.completar(mensajes, 160)
    if texto is not None:
        consulta = validar(_json_de(texto))
        if consulta is not None:
            por = "qvac"
        else:
            motivo = "QVAC devolvió una consulta no válida; se usaron palabras clave."
    else:
        motivo = f"{fallo}; se usaron palabras clave."
    if consulta is None:
        consulta = validar(por_palabras(pregunta)) or {"filtros": [], "orden": None, "limite": None}
    consulta = completar(consulta)
    res = ejecutar(consulta, filas)
    cols = columnas(consulta)
    n = len(res)
    respuesta = (f"{'Ninguna zona cumple' if n == 0 else ('1 zona cumple' if n == 1 else f'{n} zonas cumplen')} "
                 f"de {len(filas)}.")
    if n and consulta["orden"]:
        top = res[0]
        campo = consulta["orden"]["campo"]
        respuesta += (f" La primera es {top['zona']} ({top['nombre']}): "
                      f"{CAMPOS[campo][0].lower()}, {_valor_txt(campo, top[campo])}.")
    return {
        "pregunta": pregunta, "interpretada_por": por, "motivo": motivo, "latencia_s": latencia if por == "qvac" else None,
        "consulta": consulta, "entendido": explicar(consulta), "respuesta": respuesta,
        "columnas": [{"campo": c, "nombre": CAMPOS[c][0]} for c in cols],
        "filas": [{**{c: x[c] for c in cols}, "nombre": x["nombre"],
                   "tipo_nombre": NOMBRE_TIPO[x["tipo"]], "medida_nombre": MEDIDAS[x["medida"]]} for x in res],
    }
