"""Reportes dictados por voz: del audio transcrito a un reporte claro y bien categorizado.

1. Whisper (QVAC) pasa el audio a texto, con un vocabulario de reportes de riesgo como contexto. El audio no se
   guarda.
2. Se retiran los datos personales (teléfonos, correos, cédulas) ANTES de que el texto llegue al modelo.
3. Se descartan las frases que Whisper inventa con silencio o ruido («Subtítulos realizados por…», o repetir el
   contexto): la app pide repetir o escribir.
4. Se mejora la redacción para que el reporte sea coherente: QVAC corrige ortografía, puntuación y orden, y quita
   muletillas y repeticiones. El programa verifica que NO agregó nada: ni cifras, ni palabras que el vecino no dijo
   (se admiten correcciones de palabras mal transcritas que se parezcan), ni promesas. Si QVAC no está o su texto no
   pasa la verificación, se hace una limpieza por reglas.
5. La categoría sale SOLO de la lista cerrada TIPOS_REPORTE: palabras clave y, si no reconocen nada, QVAC eligiendo
   un número de esa lista, que además debe tener respaldo en el texto (ciudadano.PISTAS_REPORTE): si el dictado
   salió mal y QVAC elige al azar, no hay respaldo y queda «otro». Si nada encaja, la categoría es «otro».
   Nunca se crea una categoría nueva.
"""
from __future__ import annotations

import difflib
import re
from typing import Any

from . import ciudadano as C
from . import narrador as N

MARCADOR = "[dato personal retirado]"

SISTEMA_MEJORAR = (
    "Corriges reportes de vecinos de Barranquilla que fueron dictados por voz y pasados a texto automáticamente. "
    "Reescribe el reporte con buena ortografía, puntuación y mayúsculas, en frases claras y completas. Quita "
    "muletillas (eh, este, o sea, pues, bueno), repeticiones y palabras sueltas sin sentido. Si una palabra quedó "
    "mal escrita por el dictado, escribe la palabra correcta que más se le parezca.\n"
    "Reglas obligatorias:\n"
    "- No agregues hechos, lugares, cifras, causas, consecuencias ni detalles que el vecino no dijo.\n"
    "- Conserva los números, las direcciones y los nombres propios tal como aparecen.\n"
    f"- Conserva sin cambios {MARCADOR} si aparece.\n"
    "- No le respondas al vecino, no des consejos y no opines.\n"
    "- Máximo tres frases. Escribe solo el reporte corregido, sin comillas."
)
EJEMPLOS = [
    ("eh pues el caño de la diecisiete este está lleno de basura lleno de basura y cuando llueve o sea se rebosa",
     "El caño de la diecisiete está lleno de basura y, cuando llueve, se rebosa."),
    ("la casa de al lado tiene una rajadura grande grande en la pared desde ayer",
     "La casa de al lado tiene una rajadura grande en la pared desde ayer."),
]

_MULETILLAS = re.compile(r"\b(?:e+h+|e+m+|mm+|este|o sea|pues|bueno|ajá|aja)\b,?\s*", re.I)
_PALABRA = re.compile(r"[a-záéíóúüñ0-9]+", re.I)
# Palabras de enlace que el modelo puede usar al ordenar las frases sin agregar información.
ENLACE = {"tiene", "tienen", "cuando", "porque", "donde", "desde", "hasta", "entre", "sobre", "también", "tambien", "pero", "aunque",
          "además", "ademas", "mientras", "luego", "después", "despues", "hay", "esta", "está", "estan", "están",
          "muy", "que", "con", "para", "por", "una", "unos", "unas", "los", "las", "del", "este", "esta", "esto",
          "ese", "esa", "eso", "allí", "alli", "aquí", "aqui", "ahí", "ahi", "parte", "frente", "cerca", "lado"}


def _norm(p: str) -> str:
    return C.normalizar(p)


def _contenido(texto: str) -> list[str]:
    return [w for w in (_norm(x) for x in _PALABRA.findall(texto.replace(MARCADOR, " ")))
            if len(w) >= 4 and w not in {_norm(e) for e in ENLACE}]


def fonetica(w: str) -> str:
    """Cómo suena en el español de la costa: el dictado confunde c/s/z, b/v, ll/y y la h muda («bacera» ≈ «basura»)."""
    w = w.replace("qu", "k")
    w = re.sub(r"c([ei])", r"s\1", w)
    w = w.replace("c", "k").replace("z", "s").replace("v", "b").replace("ll", "y").replace("h", "")
    return re.sub(r"(.)\1+", r"\1", w)


def _parecida(w: str, originales: set[str]) -> bool:
    """La palabra estaba en el dictado, o corrige una palabra mal transcrita que suena parecido."""
    if w in originales or any(o.startswith(w[:5]) or w.startswith(o[:5]) for o in originales if len(o) >= 5):
        return True
    fw = fonetica(w)
    return any(difflib.SequenceMatcher(None, w, o).ratio() >= 0.75
               or difflib.SequenceMatcher(None, fw, fonetica(o)).ratio() >= 0.75 for o in originales)


def limpiar_basico(texto: str) -> str:
    """Respaldo sin modelo: quita muletillas y palabras repetidas seguidas, y pone mayúscula y punto final."""
    t = _MULETILLAS.sub("", " " + texto + " ")
    t = re.sub(r"\b(\w+(?:\s+\w+){0,3})(?:\s+\1\b)+", r"\1", t, flags=re.I)  # «lleno de basura lleno de basura»
    t = " ".join(t.split()).strip(" ,;")
    if not t:
        return ""
    t = t[0].upper() + t[1:]
    return t if t[-1] in ".!?" else t + "."


def verificar_mejora(nuevo: str, original: str) -> str | None:
    """None si la versión mejorada es fiel al dictado; si no, el motivo."""
    if not nuevo:
        return "texto vacío"
    if len(nuevo) > max(80, int(1.35 * len(original)) + 20):
        return "el texto creció demasiado"
    if len(nuevo) < 0.35 * len(original):
        return "se perdió parte de lo que dijo el vecino"
    if N._RE_PROHIBIDO_BASE.search(nuevo):
        return "contenido no permitido"
    sobrantes = N.numeros(nuevo) - N.numeros(original)
    if sobrantes:
        return f"cifra que el vecino no dijo: {sorted(sobrantes)[0]}"
    if nuevo.count(MARCADOR) != original.count(MARCADOR):
        return "se alteró un dato personal retirado"
    bajo, orig_bajo = nuevo.lower(), original.lower()
    for v in N.VIGILADAS:
        if v in bajo and v not in orig_bajo:
            return f"palabra que exagera o promete: «{v}»"
    originales = set(_contenido(original))
    nuevas = [w for w in _contenido(nuevo) if not _parecida(w, originales)]
    if nuevas:
        return f"palabra que el vecino no dijo: «{nuevas[0]}»"
    conservadas = [w for w in originales if _parecida(w, set(_contenido(nuevo)))]
    if originales and len(conservadas) < 0.6 * len(originales):
        return "se perdió parte de lo que dijo el vecino"
    return None


async def mejorar(motor, texto: str) -> dict[str, Any]:
    """Devuelve {"texto", "mejorado_por": "qvac"|"reglas", "motivo"}."""
    respaldo = limpiar_basico(texto)
    mensajes = [{"role": "system", "content": SISTEMA_MEJORAR}]
    for e, s in EJEMPLOS:
        mensajes += [{"role": "user", "content": f"Dictado: {e}\n/no_think"}, {"role": "assistant", "content": s}]
    mensajes.append({"role": "user", "content": f"Dictado: {texto}\n/no_think"})
    salida, fallo, _lat = await motor.completar(mensajes, 160)
    if salida is None:
        return {"texto": respaldo, "mejorado_por": "reglas", "motivo": fallo}
    nuevo = " ".join(re.sub(r"<think>.*?</think>", "", salida, flags=re.S).split()).strip("\"'«» ")
    nuevo = re.sub(r"^(reporte( corregido)?|dictado)\s*:\s*", "", nuevo, flags=re.I)
    motivo = verificar_mejora(nuevo, texto)
    if motivo:
        return {"texto": respaldo, "mejorado_por": "reglas", "motivo": f"texto de QVAC rechazado: {motivo}"}
    return {"texto": nuevo, "mejorado_por": "qvac", "motivo": None}


# --- Antes de mejorar: ¿el dictado se entiende? ------------------------------------------------------------------

# Vocabulario que se le da a Whisper como contexto: orienta la transcripción hacia las palabras de un reporte de
# riesgo en Barranquilla (el modelo pequeño, sin contexto, confunde «carrera» con «cabrera» o «arroyo» con «agonía»).
PROMPT_WHISPER = ("Reporte de un vecino de Barranquilla: el arroyo de la carrera 38 con calle 72 se desbordó; "
                  "el caño está tapado de basura; hay una grieta en la pared; el talud se está deslizando; "
                  "un árbol y un poste se cayeron; hay humo de una quema en el lote.")


def es_eco_del_prompt(texto: str) -> bool:
    """Whisper a veces repite el contexto cuando el audio es silencio o ruido: eso no es lo que dijo la persona."""
    t, p = C.normalizar(texto), C.normalizar(PROMPT_WHISPER)
    palabras = t.split()
    if len(palabras) < 4:
        return False
    tri = {" ".join(palabras[i:i + 4]) for i in range(len(palabras) - 3)}
    return sum(x in p for x in tri) >= max(2, len(tri) // 2)


# Frases que Whisper produce solo, con silencio o ruido (vienen de los subtítulos con que fue entrenado).
ALUCINACIONES = ("subtitulos realizados", "amara.org", "gracias por ver", "suscribete", "subtitulado por",
                 "gracias por su atencion", "musica de fondo")


def es_alucinacion(texto: str) -> bool:
    t = C.normalizar(texto)
    return es_eco_del_prompt(texto) or any(a in t for a in ALUCINACIONES)


async def categorizar(motor, texto: str) -> tuple[str, str]:
    """Solo categorías de TIPOS_REPORTE; si nada encaja, «otro»."""
    tipo, por = await C.clasificar_reporte(motor, texto)
    return (tipo if tipo in C.TIPOS_REPORTE else "otro"), por


async def procesar(motor, transcrito: str) -> dict[str, Any]:
    """Del texto de Whisper al reporte. «entendido» es False cuando no quedó nada que reportar (silencio, ruido o
    una frase que Whisper inventa sola): la app pide repetir o escribir."""
    crudo, retirados = C.retirar_datos_personales(" ".join(transcrito.split()))
    if crudo and es_alucinacion(crudo):
        crudo = ""
    base = {"texto_dictado": crudo, "datos_retirados": retirados}
    if not crudo:
        return {**base, "texto": "", "tipo": "otro", "nombre_tipo": C.TIPOS_REPORTE["otro"],
                "tipo_elegido_por": "palabras_clave", "mejorado_por": "reglas", "motivo_mejora": None,
                "entendido": False}
    m = await mejorar(motor, crudo)
    tipo, por = await categorizar(motor, m["texto"])
    return {**base, "texto": m["texto"], "tipo": tipo, "nombre_tipo": C.TIPOS_REPORTE[tipo],
            "tipo_elegido_por": por, "mejorado_por": m["mejorado_por"], "motivo_mejora": m["motivo"],
            "entendido": True}
