"""Revisa un conjunto de datos antes de usarlo: qué columnas reconoce, qué descarta y cómo queda el plan.

Uso:
    python scripts/validar_datos.py <carpeta>                    revisión básica
    python scripts/validar_datos.py <carpeta> --qvac             además, QVAC sugiere a qué campo va cada
                                                                 columna no reconocida (todo local)
    python scripts/validar_datos.py <carpeta> --qvac --guardar   guarda las sugerencias en <carpeta>/columnas.json
                                                                 (revísalo antes de usar los datos)
"""
from __future__ import annotations

import asyncio
import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app import datos as D  # noqa: E402
from app.plan import planificar  # noqa: E402
from app.riesgo import NIVELES, evaluar  # noqa: E402

ARCHIVOS = {"inmuebles": ("inmuebles.csv", D.ALIAS_INMUEBLE), "hogares": ("hogares.csv", D.ALIAS_HOGAR)}


def revisar_columnas(carpeta: Path, manual: dict) -> dict[str, tuple[dict[str, list[str]], list[str]]]:
    """Imprime el mapeo y devuelve, por archivo, (columnas sin usar con muestras, campos que faltan)."""
    pendientes = {}
    for clave, (archivo, alias) in ARCHIVOS.items():
        ruta = carpeta / archivo
        if not ruta.exists():
            print(f"[{archivo}] no existe")
            continue
        columnas, filas = D._leer_csv(ruta)
        mapa = D.mapear_columnas(columnas, alias, manual.get(clave))
        sin_usar = [c for c in columnas if c not in mapa.values()]
        faltan = [c for c in alias if c not in mapa]
        print(f"[{archivo}] {len(filas)} filas")
        print("  reconocidas:", ", ".join(f"{k} ← {v}" for k, v in mapa.items()) or "ninguna")
        print("  sin usar:", ", ".join(sin_usar) or "ninguna")
        print("  faltan:", ", ".join(faltan) or "ninguna")
        muestras = {}
        for c in sin_usar:
            vistos: list[str] = []
            for f in filas:
                v = str(f.get(c, "")).strip()
                if v and v not in vistos:
                    vistos.append(v)
                if len(vistos) == 3:
                    break
            muestras[c] = vistos
        if sin_usar and faltan:
            pendientes[clave] = (muestras, faltan)
    return pendientes


async def sugerir(pendientes: dict) -> dict[str, dict[str, str]]:
    from app.narrador import MotorQVAC, sugerir_columnas

    motor = MotorQVAC(habilitado=True)
    motor.iniciar_en_segundo_plano()
    while motor.estado in ("sin_iniciar", "cargando"):
        await asyncio.sleep(0.5)
    if motor.estado != "listo":
        print(f"\nQVAC no disponible ({motor.error}); no hay sugerencias.")
        return {}
    salida = {}
    for clave, (muestras, faltan) in pendientes.items():
        r = await sugerir_columnas(motor, muestras, faltan)
        salida[clave] = r["sugerencias"]
        print(f"\nSugerencias de QVAC para {clave} ({r.get('latencia_s', '-')} s):")
        for col, campo in r["sugerencias"].items():
            print(f"  {col} -> {campo}   (muestra: {', '.join(muestras[col])})")
        if not r["sugerencias"]:
            print("  ninguna con suficiente certeza")
    await motor.cerrar()
    return salida


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 1:
        sys.exit(__doc__)
    carpeta = Path(args[0])
    manual = D.cargar_columnas_manuales(carpeta)
    if manual:
        print(f"Usando columnas.json: {manual}\n")
    pendientes = revisar_columnas(carpeta, manual)

    if "--qvac" in sys.argv and pendientes:
        sugerencias = asyncio.run(sugerir(pendientes))
        if "--guardar" in sys.argv and any(sugerencias.values()):
            for clave, s in sugerencias.items():
                manual.setdefault(clave, {}).update(s)
            (carpeta / "columnas.json").write_text(json.dumps(manual, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"\nGuardado en {carpeta / 'columnas.json'}. Revísalo: son sugerencias, no certezas.")
            pendientes = revisar_columnas(carpeta, manual)

    d = D.cargar(carpeta)
    print(f"\nZonas de amenaza: {len(d.amenazas)} · " +
          ", ".join(f"{t} {n}" for t, n in Counter(f"{z.tipo}/{z.nivel}" for z in d.amenazas).items()))
    print(f"Inmuebles en zona de amenaza: {len(d.inmuebles)} · fuera: {d.fuera_de_amenaza}")
    faltantes = Counter()
    for i in d.inmuebles:
        for campo in ("material", "estado", "pisos", "ocupacion_informal"):
            faltantes[campo] += getattr(i, campo) is None
        faltantes["hogares"] += not i.hogares
    print("Datos faltantes por campo:", dict(faltantes))
    print("\nAvisos:")
    for a in d.avisos:
        print("  -", a)
    if not d.inmuebles:
        return
    antes = {i.id: evaluar(i) for i in d.inmuebles}
    conteo = Counter(e.nivel for e in antes.values())
    print("\nNiveles hoy:", {n: conteo.get(n, 0) for n in NIVELES})
    zonas = planificar(d.inmuebles, antes)
    print("Plan (primeras 10 zonas):")
    for z in zonas[:10]:
        print(f"  {z.orden:>2}. {z.zona[:45]:45} {z.medida:9} críticos {z.conteo_antes['critico']:>3} → "
              f"{z.conteo_antes['critico'] - z.elegida.criticos_que_bajan}")


if __name__ == "__main__":
    main()
