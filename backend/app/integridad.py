"""Contraste de cifras: un texto redactado (por QVAC o por la plantilla) frente a los campos estructurados de la zona.

El texto no se cambia: es el registro de lo que se propuso o se envió a campo. Aquí solo se señala cuándo una cifra
del texto contradice los datos, por ejemplo «92 hogares» cuando 92 son inmuebles (en ellos viven 131 hogares), o
«43 vulnerables» cuando 43 son condiciones de vulnerabilidad (una persona puede sumar más de una).
Solo se señala lo que contradice un dato; una cifra que no aparece en los datos no se marca (no se puede verificar)."""
from __future__ import annotations

import re
from dataclasses import dataclass

# Unidad con la que se escribe la cifra → unidad del dato estructurado.
UNIDAD = {
    "hogar": "hogares", "hogares": "hogares", "familia": "hogares", "familias": "hogares",
    "inmueble": "inmuebles", "inmuebles": "inmuebles", "vivienda": "inmuebles", "viviendas": "inmuebles",
    "predio": "inmuebles", "predios": "inmuebles",
    "persona": "personas", "personas": "personas",
    "vulnerable": "vulnerables", "vulnerables": "vulnerables",
}
NOMBRE = {"hogares": "hogares", "inmuebles": "inmuebles", "personas": "personas",
          "condiciones": "condiciones de vulnerabilidad"}
_CIFRA = re.compile(r"(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+)\s+(" + "|".join(sorted(UNIDAD, key=len, reverse=True)) + r")\b",
                    re.IGNORECASE)


@dataclass(frozen=True)
class Hecho:
    valor: int
    unidad: str  # hogares | inmuebles | personas | condiciones
    donde: str   # de dónde sale, con sus otras cifras: «la intervención «…» (92 inmuebles, 131 hogares)»


def _n(v) -> int | None:
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def hechos_zona(d: dict) -> list[Hecho]:
    """Cifras verificables de una zona (el diccionario del funcionario de main._zona_dict)."""
    out: list[Hecho] = []

    def agregar(donde: str, **cifras):
        for u, v in cifras.items():
            if _n(v) is not None:
                out.append(Hecho(v, u, donde))

    agregar(f"la zona ({d['inmuebles']} inmuebles, {d['hogares']} hogares, {d['personas']} personas)",
            inmuebles=d["inmuebles"], hogares=d["hogares"], personas=d["personas"])
    for c in d.get("componentes", []):
        agregar(f"la intervención «{c['accion']}» ({c['inmuebles']} inmuebles, {c['hogares']} hogares, {c['personas']} personas)",
                inmuebles=c["inmuebles"], hogares=c["hogares"], personas=c["personas"])
    m = d.get("meta") or {}
    agregar("la meta de la zona (inmuebles en riesgo crítico)", inmuebles=m.get("criticos_antes"))
    agregar("la meta de la zona (inmuebles que salen de riesgo crítico)", inmuebles=m.get("criticos_que_bajan"))
    agregar("la meta de la zona (inmuebles que bajan de nivel)", inmuebles=m.get("inmuebles_que_bajan_de_nivel"))
    agregar("la meta de la zona (inmuebles reubicados)", inmuebles=m.get("reubicados"))
    agregar("la meta de la zona (personas en inmuebles críticos)", personas=m.get("personas_en_criticos_antes"))
    agregar("la meta de la zona (personas que salen de riesgo crítico)", personas=m.get("personas_que_salen_de_critico"))
    agregar("la meta de la zona (personas en inmuebles que bajan de nivel)", personas=m.get("personas_que_bajan_de_nivel"))
    for k, v in (d.get("conteo_antes") or {}).items():
        agregar(f"los inmuebles en riesgo {k} de la zona", inmuebles=v)
    com = d.get("comunicacion") or {}
    agregar("los hogares que autorizaron mensajes directos", hogares=com.get("autorizan"))
    agregar("los hogares sin autorización de mensajes directos",
            hogares=(com["hogares"] - com["autorizan"]) if _n(com.get("hogares")) is not None and _n(com.get("autorizan")) is not None else None)
    for o in d.get("opciones") or []:
        agregar(f"la opción «{o['nombre']}» (hogares trasladados)", hogares=o.get("hogares_reubicados"))
        agregar(f"la opción «{o['nombre']}» (inmuebles reubicados)", inmuebles=o.get("reubicados"))
    agregar("el criterio de orden (condiciones de vulnerabilidad en inmuebles críticos: una persona puede sumar más de una)",
            condiciones=d.get("vulnerables_en_criticos"))
    for o in d.get("opciones") or []:
        if o.get("elegida"):
            agregar("la opción elegida (condiciones de vulnerabilidad de quienes salen de riesgo crítico)",
                    condiciones=o.get("vulnerables_que_salen"))
    return out


def _palabras(s: str) -> set[str]:
    return {w[:6] for w in re.findall(r"[a-záéíóúñ]{5,}", s.lower())}


def revisar(texto: str, hechos: list[Hecho]) -> list[dict]:
    """Cifras del texto que contradicen los datos: [{"cita": "92 hogares", "nota": "…"}]."""
    out: list[dict] = []
    vistos: set[str] = set()
    for m in _CIFRA.finditer(texto or ""):
        valor, palabra = int(m.group(1).replace(".", "")), m.group(2).lower()
        unidad, cita = UNIDAD[palabra], m.group(0)
        if cita in vistos:
            continue
        mismos = [h for h in hechos if h.valor == valor]
        if unidad == "vulnerables":
            cond = next((h for h in mismos if h.unidad == "condiciones"), None)
            if cond:
                vistos.add(cita)
                out.append({"cita": cita, "nota": f"«{cita}» no cuenta personas: {valor} son condiciones de vulnerabilidad "
                                                  f"(menores de 5, adultos mayores o con discapacidad), según {cond.donde}."})
            continue
        if any(h.unidad == unidad for h in mismos):
            continue  # la cifra coincide con un dato de la misma unidad
        # Entre los datos con esa cifra, el que más se parece a lo que dice el texto alrededor de la cita.
        contexto = _palabras(texto[max(0, m.start() - 90):m.end() + 40])
        candidatos = [h for h in mismos if h.unidad in ("hogares", "inmuebles", "personas")]
        otra = max(candidatos, key=lambda h: len(_palabras(h.donde) & contexto), default=None)
        if otra:
            vistos.add(cita)
            out.append({"cita": cita, "nota": f"El texto dice «{cita}», pero en los datos {valor} son {NOMBRE[otra.unidad]}: "
                                              f"{otra.donde}."})
    return out


def anotar_plan(plan: dict | None, hechos: list[Hecho]) -> dict | None:
    """Agrega «revisar» a cada punto del plan cuyo texto contradice los datos (sin tocar el texto)."""
    if not plan:
        return plan
    for s in plan.get("secciones", []):
        for x in s.get("puntos", []):
            r = revisar(x.get("texto", ""), hechos)
            if r:
                x["revisar"] = r
    return plan
