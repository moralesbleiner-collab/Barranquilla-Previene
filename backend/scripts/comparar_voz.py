"""Compara modelos de voz de QVAC sobre las mismas grabaciones.

Uso (desde backend/):
    .venv/Scripts/python scripts/comparar_voz.py CARPETA_CON_WAV [MODELO ...]

Cada archivo .wav (16 kHz, mono) puede tener al lado un .txt con lo que se dijo en realidad; si está, se calcula
el error por palabras (WER: palabras cambiadas, de más o de menos, sobre el total dicho). Los audios no salen del
equipo. Por defecto compara WHISPER_SPANISH_TINY_Q8_0, WHISPER_SMALL_Q8_0 y PARAKEET_TDT_0_6B_V3_Q4_0.
"""
from __future__ import annotations

import asyncio
import base64
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import ciudadano as C  # noqa: E402
from app import narrador as N  # noqa: E402
from app import voz as VZ  # noqa: E402

MODELOS = ["WHISPER_SPANISH_TINY_Q8_0", "WHISPER_SMALL_Q8_0", "PARAKEET_TDT_0_6B_V3_Q4_0"]


def palabras(t: str) -> list[str]:
    return [w for w in "".join(c if c.isalnum() else " " for c in C.normalizar(t)).split()]


def wer(ref: str, hip: str) -> float:
    r, h = palabras(ref), palabras(hip)
    d = list(range(len(h) + 1))
    for i in range(1, len(r) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(h) + 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (r[i - 1] != h[j - 1]))
    return d[len(h)] / max(1, len(r))


def main() -> None:
    carpeta = Path(sys.argv[1])
    modelos = sys.argv[2:] or MODELOS
    audios = sorted(carpeta.glob("*.wav"))
    resultados: dict[str, list[tuple[str, str, float, float | None]]] = {}
    for nombre in modelos:
        m = N.MotorQVAC(modelo_voz=nombre)
        m.iniciar_en_segundo_plano()
        t0 = time.time()
        while (m.estado not in ("listo", "error") or m.estado_voz not in ("listo", "error")) and time.time() - t0 < 1800:
            time.sleep(1)
        print(f"== {nombre}: {m.estado_voz} {m.error_voz or ''}", flush=True)
        filas = []
        for a in audios:
            b64 = base64.b64encode(a.read_bytes()).decode()
            texto, fallo, lat = asyncio.run(m.transcribir(b64, VZ.PROMPT_WHISPER))
            ref = a.with_suffix(".txt")
            e = wer(ref.read_text(encoding="utf-8"), texto or "") if ref.exists() else None
            filas.append((a.name, texto or f"[{fallo}]", lat, e))
            print(f"  {a.name} ({lat:.2f} s{'' if e is None else f', WER {e:.0%}'}): {texto or fallo}", flush=True)
        resultados[nombre] = filas
        asyncio.run(m.cerrar())
    print("\nResumen")
    for nombre, filas in resultados.items():
        errores = [f[3] for f in filas if f[3] is not None]
        lat = sum(f[2] for f in filas) / max(1, len(filas))
        txt = f"WER medio {sum(errores) / len(errores):.0%}" if errores else "sin textos de referencia"
        print(f"  {nombre:30} {txt} · {lat:.2f} s por audio")


if __name__ == "__main__":
    main()
