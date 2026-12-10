"""Genera los archivos de entrega del reto en la carpeta entregables/ (en la raíz del repositorio).

- resultados_priorizacion.csv: id_inmueble, puntaje, nivel, posición en la priorización (y columnas de contexto).
- plan_por_zona.csv: medida, inmuebles, hogares y personas cubiertas, orden, justificación, meta, costo, quién
  decidió (QVAC o la regla), su razón y las opciones evaluadas. Usa las decisiones de QVAC ya guardadas por el
  servidor (backend/reportes/plan_qvac.json), para que coincida con lo que muestra la app; no carga el modelo.
- indicadores.json: inmuebles y personas por nivel, población vulnerable en riesgo crítico, antes y después.
- reporte_limpieza.md: qué se corrigió, cuántos casos y cuáles.
- alertas_lluvia.csv: episodios en que la lluvia superó el umbral de una zona (septiembre de 2026).
- inmuebles_limpios.csv: el inventario después de la limpieza, con las marcas de calidad.

Uso (desde backend/):  python -m scripts.generar_entregables  [--salida ../entregables] [--sin-qvac]
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import carga as K  # noqa: E402
from app import entregables as ENT  # noqa: E402
from app import narrador as N  # noqa: E402
from app import planificador as PL  # noqa: E402
from app.lluvia import Lluvia, expuestos  # noqa: E402
from app.modelo import Modelo, parametros, priorizar  # noqa: E402
from app.plan import planificar  # noqa: E402

COLUMNAS_LIMPIOS = ("id_inmueble", "codigo_predial", "barrio", "localidad", "latitud", "longitud", "id_zona",
                    "tipo_amenaza", "nivel_amenaza", "material_predominante", "estado_estructural", "tipo_ocupacion",
                    "num_pisos", "anio_construccion_aprox", "num_personas", "marcas")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--salida", default=str(Path(__file__).resolve().parents[2] / "entregables"))
    ap.add_argument("--datos", default=str(K.DIR_DATOS_DEFECTO))
    ap.add_argument("--sin-qvac", action="store_true", help="plan solo con la regla, sin decisiones de QVAC")
    args = ap.parse_args()
    salida = Path(args.salida)
    salida.mkdir(parents=True, exist_ok=True)

    d = K.cargar(Path(args.datos))
    m = Modelo(d)
    antes = {i.id: m.evaluar(i) for i in d.inmuebles}
    orden = priorizar(antes)
    plan = planificar(d, m, antes)
    creador = PL.CreadorPlan(N.MotorQVAC(habilitado=False), PL.ruta_defecto(Path(__file__).resolve().parents[1]))
    por_qvac = 0 if args.sin_qvac else creador.aplicar_cache(plan)
    lluvia = Lluvia(d)

    (salida / "resultados_priorizacion.csv").write_text(
        ENT.csv_texto(ENT.filas_priorizacion(d, orden, plan), ENT.COLUMNAS_PRIORIZACION), encoding="utf-8")
    (salida / "plan_por_zona.csv").write_text(
        ENT.csv_texto(ENT.filas_plan(plan, d), ENT.COLUMNAS_PLAN), encoding="utf-8")
    (salida / "reporte_limpieza.md").write_text(ENT.reporte_limpieza_md(d), encoding="utf-8")
    ind = {**ENT.indicadores(plan, d), "modelo": parametros(),
           "costo_plan_cop": round(sum(z.costo_cop for z in plan.zonas)),
           "costo_anual_cop": round(sum(z.costo_anual_cop for z in plan.zonas)),
           "plan_creado_por": {"qvac": por_qvac, "regla": len(plan.zonas) - por_qvac,
                               "modelo_qvac": creador.motor.modelo if por_qvac else None,
                               "opciones_disenadas_por_qvac": sum(1 for z in plan.zonas for o in z.opciones
                                                                  if o.origen == "qvac"),
                               "planes_de_accion_por_qvac": sum(1 for z in plan.zonas
                                                                if (z.plan_detallado or {}).get("por") == "qvac")},
           "validacion_lluvia": {k: v for k, v in lluvia.validar().items() if k != "detalle"}}
    (salida / "indicadores.json").write_text(json.dumps(ind, ensure_ascii=False, indent=2), encoding="utf-8")

    with (salida / "alertas_lluvia.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["id_zona", "estacion", "inicio", "fin", "horas", "pico_mm_h", "umbral_mm_h", "inmuebles", "personas"])
        for e in lluvia.episodios:
            x = expuestos(d, antes, e.zona)
            w.writerow([e.zona, e.estacion, e.inicio.isoformat(), e.fin.isoformat(), e.horas, e.pico_mm,
                        d.zonas[e.zona].umbral_lluvia_mm_h, x["inmuebles"], x["personas"]])

    with (salida / "inmuebles_limpios.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(COLUMNAS_LIMPIOS)
        for i in d.inmuebles:
            w.writerow([i.id, i.codigo_predial, i.barrio, i.localidad, i.lat, i.lon, i.id_zona, i.tipo_amenaza,
                        i.nivel_amenaza, i.material or "", i.estado_estructural or "", i.tipo_ocupacion or "",
                        i.num_pisos or "", i.anio_construccion or "", i.num_personas, "|".join(i.marcas)])

    print(f"Plan: QVAC decidió {por_qvac} de {len(plan.zonas)} zonas (el resto, la regla).")
    print(f"Entregables en {salida}:")
    for p in sorted(salida.iterdir()):
        print(f"  {p.name} ({p.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
