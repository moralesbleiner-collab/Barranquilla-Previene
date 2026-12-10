"""Archivos de resultados que pide el reto: priorización, plan por zona, indicadores y reporte de limpieza."""
from __future__ import annotations

import csv
import io
from pathlib import Path

from .carga import NOMBRE_TIPO, Datos
from .modelo import NOMBRE_NIVEL, Evaluacion
from .plan import MEDIDAS, Plan, conteo, meta

COLUMNAS_PRIORIZACION = ("id_inmueble", "puntaje", "nivel", "posicion", "direccion", "id_zona", "barrio", "localidad",
                         "tipo_amenaza", "nivel_amenaza", "personas", "menores_5", "adultos_mayores",
                         "personas_discapacidad", "medida_zona", "puntaje_con_plan", "nivel_con_plan",
                         "puntaje_sin_tope", "amenaza_dominante", "confianza_nivel")
COLUMNAS_PLAN = ("orden", "id_zona", "nombre_zona", "tipo_amenaza", "medida", "inmuebles", "hogares", "personas",
                 "criticos_antes", "criticos_que_bajan", "criticos_despues", "personas_en_criticos_antes",
                 "personas_que_salen_de_critico", "inmuebles_que_bajan_de_nivel", "personas_que_bajan_de_nivel",
                 "costo_cop", "costo_anual_cop", "justificacion_medida", "justificacion_orden", "decidido_por",
                 "razon_decision", "opciones_evaluadas", "plan_redactado_por", "plan_de_accion")


def filtrar(d: Datos, orden: list[Evaluacion], localidad: str | None = None, barrio: str | None = None,
            zona: str | None = None, tipo: str | None = None, nivel: str | None = None) -> list[Evaluacion]:
    por_id = d.por_id
    out = []
    for e in orden:
        i = por_id[e.id]
        if (localidad and i.localidad != localidad) or (barrio and i.barrio != barrio) or \
                (zona and i.id_zona != zona) or (tipo and i.tipo_amenaza != tipo) or (nivel and e.nivel != nivel):
            continue
        out.append(e)
    return out


def filas_priorizacion(d: Datos, evs: list[Evaluacion], plan: Plan) -> list[dict]:
    por_id = d.por_id
    medida = {z.zona.id: z.medida for z in plan.zonas}
    filas = []
    for e in evs:
        i = por_id[e.id]
        dsp = plan.despues[e.id]
        filas.append({
            "id_inmueble": e.id, "puntaje": f"{e.puntaje:.1f}", "nivel": e.nivel, "posicion": e.posicion,
            "direccion": i.direccion_aprox, "id_zona": i.id_zona, "barrio": i.barrio, "localidad": i.localidad,
            "tipo_amenaza": i.tipo_amenaza,
            "nivel_amenaza": i.nivel_amenaza, "personas": i.num_personas, "menores_5": i.menores_5,
            "adultos_mayores": i.adultos_mayores, "personas_discapacidad": i.personas_discapacidad,
            "medida_zona": medida.get(i.id_zona, ""), "puntaje_con_plan": f"{dsp.puntaje:.1f}",
            "nivel_con_plan": "reubicado" if dsp.reubicado else dsp.nivel,
            "puntaje_sin_tope": f"{e.sin_tope:.1f}", "amenaza_dominante": e.amenaza_dominante,
            "confianza_nivel": e.confianza or "",
        })
    return filas


def texto_plan_accion(pd: dict) -> str:
    """El plan de acción en una celda: «ETAPA: punto; punto | ETAPA: …»; los puntos de plantilla van marcados."""
    return " | ".join(
        f"{s['titulo']}: " + "; ".join(
            x["texto"] + (" [plantilla]" if pd["por"] == "qvac" and x["de"] == "plantilla" else "")
            + (f" [responsable sugerido: {x['responsable']}; evidencia: {x['evidencia']}]" if x.get("responsable") else "")
            for x in s["puntos"])
        for s in pd["secciones"]) + "".join(
        f" | POR CONFIRMAR: {'; '.join(pd['guia']['por_confirmar'])}" if pd.get("guia", {}).get("por_confirmar") else "")


def filas_plan(plan: Plan, d: Datos) -> list[dict]:
    from .planificador import con_guia, plan_plantilla  # aquí, para no cargar el planificador al importar

    por_id = d.por_id
    filas = []
    for z in plan.zonas:
        m = meta(z.antes, z.despues, por_id)
        pd = con_guia(z.plan_detallado or plan_plantilla(z), z)
        hogares = sum(len(por_id[k].hogares) for k in z.inmuebles)
        filas.append({
            "orden": z.orden, "id_zona": z.zona.id, "nombre_zona": z.zona.nombre, "tipo_amenaza": z.zona.tipo,
            "medida": MEDIDAS[z.medida], "inmuebles": len(z.inmuebles), "hogares": hogares,
            "personas": sum(por_id[k].num_personas for k in z.inmuebles),
            "criticos_antes": m["criticos_antes"], "criticos_que_bajan": m["criticos_que_bajan"],
            "criticos_despues": m["criticos_despues"], "personas_en_criticos_antes": m["personas_en_criticos_antes"],
            "personas_que_salen_de_critico": m["personas_que_salen_de_critico"],
            "inmuebles_que_bajan_de_nivel": m["inmuebles_que_bajan_de_nivel"],
            "personas_que_bajan_de_nivel": m["personas_que_bajan_de_nivel"],
            "costo_cop": round(z.costo_cop), "costo_anual_cop": round(z.costo_anual_cop),
            "justificacion_medida": z.por_que, "justificacion_orden": z.por_que_orden,
            "decidido_por": f"QVAC ({z.decision.modelo})" if z.decision.por == "qvac" else "alcaldía" if z.decision.por == "alcaldia" else "regla",
            "razon_decision": z.decision.razon,
            "opciones_evaluadas": " | ".join(
                f"{o.letra or 'descartada'}: {o.nombre}" + (" [diseñada por QVAC]" if o.origen == "qvac" else "")
                + (" (elegida)" if o.codigo == z.elegida else "")
                for o in z.opciones),
            "plan_redactado_por": f"QVAC ({pd['modelo']})" if pd["por"] == "qvac" else "plantilla",
            "plan_de_accion": texto_plan_accion(pd),
        })
    return filas


def csv_texto(filas: list[dict], columnas: tuple[str, ...]) -> str:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=list(columnas), extrasaction="ignore", lineterminator="\n")
    w.writeheader()
    w.writerows(filas)
    return buf.getvalue()


def reporte_limpieza_md(d: Datos) -> str:
    r = d.resumen_limpieza
    lineas = [
        "# Reporte de limpieza de datos",
        "",
        f"Fuente: `backend/data/{Path(d.origen).name}` (datos del reto). Fecha de corte del análisis: "
        f"{d.metadatos['fecha_corte']}.",
        "",
        f"- Filas leídas en inmuebles.csv: {r['filas_leidas']}",
        f"- Inmuebles válidos después de limpiar: {r['inmuebles_validos']}",
        f"- Hogares: {r['hogares']} · Personas: {r['personas']}",
        f"- Correcciones aplicadas: {r['correcciones']} · Excluidos: {r['excluidos']} · "
        f"Vacíos marcados: {r['vacios_marcados']}",
        "",
        "| Revisión | Casos | Qué se hizo | Ids |",
        "|---|---:|---|---|",
    ]
    for c in d.limpieza:
        ids = ", ".join(c.ids[:12]) + (f" y {len(c.ids) - 12} más" if len(c.ids) > 12 else "")
        detalle = f" ({'; '.join(c.detalle)})" if c.detalle else ""
        lineas.append(f"| {c.titulo} | {c.cantidad} | {c.accion}{detalle} | {ids or '—'} |")
    lineas += ["", "La limpieza no inventa datos: los vacíos se dejan vacíos, se marcan y el inmueble entra a la lista "
                   "de visitas técnicas. El código está en `backend/app/carga.py`.", ""]
    return "\n".join(lineas)


def indicadores(plan: Plan, d: Datos) -> dict:
    por_id = d.por_id
    return {
        "antes": conteo(plan.antes, por_id),
        "despues": conteo(plan.despues, por_id),
        "meta": meta(plan.antes, plan.despues, por_id),
        "por_tipo": {NOMBRE_TIPO[t]: sum(1 for i in d.inmuebles if i.tipo_amenaza == t) for t in NOMBRE_TIPO},
        "niveles": {n: NOMBRE_NIVEL[n] for n in NOMBRE_NIVEL},
    }
