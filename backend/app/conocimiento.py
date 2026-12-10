"""Base de conocimiento para los planes: la guía FirstSignal en backend/data/conocimiento (Markdown).

La guía completa (~32 KB) no cabe en el contexto del modelo local (Qwen3 1,7B, unas 4.000 unidades de texto a la vez,
ya ocupadas en buena parte por las instrucciones del plan). Por eso se usa por partes:
- QVAC recibe, al redactar el plan de una zona, solo las filas de la tabla de soluciones de su amenaza que
  corresponden a las acciones de la opción elegida (qué es, para qué sirve, qué requiere antes de hacerse);
- el programa agrega al plan, sin pasar por el modelo, lo que la guía dice de forma fija: qué pueden hacer las
  familias, qué falta confirmar (estudios, permisos) y un responsable y una evidencia sugeridos por acción.

Los archivos se leen al usarse: si la guía cambia, el plan cambia. Si la carpeta no está, el plan funciona sin ella.
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

_RAIZ_DATOS = Path(__file__).resolve().parents[1] / "data" / "conocimiento"
ARCHIVO_TIPO = {"inundacion": "inundaciones.md", "deslizamiento": "deslizamientos.md", "incendio_forestal": "incendios.md"}
# Qué filas de la tabla de soluciones describen cada pieza del plan (por palabras de la columna «Solución candidata»).
CLAVES_PIEZA = {
    "OBRA": ("limpieza", "contención", "drenaje", "cortafuego"),
    "CANAL": ("canalización",),
    "MEJORAR": ("mejoramiento",),
    "REUBICAR_NM": ("reasentamiento",),
    "REUBICAR_ALTA": ("reasentamiento",),
    "VIGILAR": ("visita", "vigilancia"),
}


@dataclass(frozen=True)
class Solucion:
    problema: str
    solucion: str
    explicacion: str
    condicion: str


def carpeta() -> Path | None:
    """Carpeta de la guía (la que tiene 02_soluciones); None si no hay base de conocimiento."""
    base = Path(os.environ.get("PREVIENE_CONOCIMIENTO") or _RAIZ_DATOS)
    if not base.exists():
        return None
    return next((p.parent for p in sorted(base.rglob("02_soluciones")) if p.is_dir()), None)


def _leer(relativa: str) -> str:
    c = carpeta()
    p = c / relativa if c else None
    return p.read_text(encoding="utf-8") if p and p.exists() else ""


def fuente(tipo: str) -> str | None:
    """Ruta del archivo de la guía para la amenaza, relativa a la carpeta de conocimiento (para citarla)."""
    c = carpeta()
    if not c or tipo not in ARCHIVO_TIPO or not (c / "02_soluciones" / ARCHIVO_TIPO[tipo]).exists():
        return None
    return (c / "02_soluciones" / ARCHIVO_TIPO[tipo]).relative_to(Path(os.environ.get("PREVIENE_CONOCIMIENTO") or _RAIZ_DATOS)).as_posix()


def _filas_tabla(md: str) -> list[list[str]]:
    filas = []
    for linea in md.splitlines():
        if not linea.strip().startswith("|"):
            continue
        celdas = [c.strip() for c in linea.strip().strip("|").split("|")]
        if all(re.fullmatch(r":?-{2,}:?", c) for c in celdas if c):
            continue
        filas.append(celdas)
    return filas[1:]  # sin la fila de títulos


@lru_cache(maxsize=8)
def _soluciones(tipo: str, _marca: float) -> tuple[Solucion, ...]:
    md = _leer(f"02_soluciones/{ARCHIVO_TIPO.get(tipo, '')}")
    return tuple(Solucion(*f[:4]) for f in _filas_tabla(md) if len(f) >= 4)


def _marca(tipo: str) -> float:
    """Fecha de modificación del archivo: si la guía cambia, la caché se renueva."""
    c = carpeta()
    p = c / "02_soluciones" / ARCHIVO_TIPO.get(tipo, "") if c else None
    return p.stat().st_mtime if p and p.exists() and p.is_file() else 0.0


def soluciones(tipo: str) -> tuple[Solucion, ...]:
    return _soluciones(tipo, _marca(tipo))


def soluciones_de(tipo: str, piezas: tuple[str, ...] | list[str]) -> list[Solucion]:
    """Filas de la guía que corresponden a las piezas de la opción elegida, sin repetir."""
    salida: list[Solucion] = []
    for pieza in piezas:
        for s in soluciones(tipo):
            if any(k in s.solucion.lower() for k in CLAVES_PIEZA.get(pieza, ())) and s not in salida:
                salida.append(s)
    return salida


def para_familias(tipo: str) -> list[str]:
    """Frases de la sección «Para familias» de la guía de la amenaza (instrucciones seguras de autoprotección)."""
    md = _leer(f"02_soluciones/{ARCHIVO_TIPO.get(tipo, '')}")
    m = re.search(r"^##\s*Para familias\s*$(.*?)(?=^##\s|\Z)", md, flags=re.M | re.S)
    if not m:
        return []
    # Solo el primer párrafo: es el dirigido a las familias. Los siguientes son reglas para quien redacta el plan
    # («No indicar dimensiones de muros…», «No usar umbral de lluvia inexistente…»).
    parrafos = [p for p in m.group(1).strip().splitlines() if p.strip()]  # en esta guía, un párrafo por línea
    texto = " ".join(parrafos[0].split()) if parrafos else ""
    return [f.strip() + ("" if f.strip().endswith(".") else ".") for f in re.split(r"(?<=\.)\s+", texto) if f.strip()]


def texto_para_modelo(tipo: str, piezas: tuple[str, ...] | list[str]) -> str:
    """Fragmento corto para el prompt del plan: qué es cada acción y qué requiere antes de ejecutarse."""
    filas = soluciones_de(tipo, piezas)
    if not filas:
        return ""
    return "Guía para esta amenaza:\n" + "\n".join(
        f"- {s.solucion}: {_sin_seguro(s.explicacion).rstrip('.')}. "
        f"Antes requiere: {_sin_seguro(s.condicion).rstrip('.').lower()}." for s in filas)


def _sin_seguro(texto: str) -> str:
    """Quita «seguro/segura» de lo que recibe el modelo: la guía dice «registro seguro» o «trabajo seguro», el modelo lo
    convierte en «asegurando…» y el verificador quita la frase entera (el plan no promete seguridad)."""
    return re.sub(r"\s+segur[oa]s?\b", "", texto)


# Responsable y evidencia sugeridos por tipo de acción, tomados de la guía (01_metodo/03_diseno_acciones.md,
# «Responsables sugeridos», y la columna «Evidencia» de 03_ejemplos). Son sugerencias: la guía pide confirmar la
# competencia y la asignación localmente.
_ROLES = (
    (("estudio", "diagnóstico", "concepto", "permiso"), "Gestión del riesgo e infraestructura", "Concepto técnico o permiso"),
    (("mantener la limpieza", "mantener los drenajes", "mantener el cauce", "mantenimiento"),
     "Entidad operadora y gestión del riesgo", "Registros de mantenimiento y recálculo del riesgo"),
    (("reasent", "reubic", "traslad"), "Gestión social", "Concepto técnico y acuerdo con cada hogar"),
    (("canaliz", "muro", "contención", "drenaje", "obra"), "Infraestructura y especialistas", "Estudio aprobado y acta de recepción de la obra"),
    (("cauce", "desag", "limpi"), "Infraestructura", "Acta y comprobación de la intervención"),
    (("cortafuego", "vegetaci", "franja"), "Gestión del riesgo y ambiente", "Área intervenida verificada"),
    (("mejoramiento", "mejorar", "estructural"), "Infraestructura y gestión social", "Fichas técnicas y acta de recepción"),
    (("visita", "control urbano", "ocupaci", "construccion"), "Control urbano y gestión del riesgo", "Fichas de visita"),
    (("plan familiar", "alerta", "avis", "comunic", "evacuaci", "notific"), "Gestión social", "Material entregado y registro"),
)
FUENTE_ROLES = "01_metodo/03_diseno_acciones.md"


_RE_YA_APROBADO = re.compile(r"\bsi se aprueba|\baprobad|\bcon el estudio|\bsegún el estudio|\bdespués de(l| su| la| el)? (estudio|diagnóstico|evaluación|concepto)|\btras (el|su|la) ")


def rol_y_evidencia(frase: str) -> tuple[str, str] | None:
    """Responsable y evidencia de la acción. «Construir … si se aprueba el estudio» es la obra, no el estudio."""
    bajo = frase.lower()
    reglas = _ROLES[1:] if _RE_YA_APROBADO.search(bajo) else _ROLES
    return next(((r, e) for claves, r, e in reglas if any(k in bajo for k in claves)), None)
