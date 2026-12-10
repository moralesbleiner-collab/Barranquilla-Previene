"""Asistente de campo: un chat dentro de la vista /campo para seguir y actualizar el plan con frases cortas.

Ejemplos: «¿qué me falta en ZI-01?», «¿qué hago primero?», «¿cuál es la siguiente acción?», «marca la 3 como hecha:
limpiamos el cauce», «la 2 está bloqueada porque no hay material», «resumen de mi avance».

Cómo entiende la frase:
1. Reglas y palabras clave (números de acción, estados, códigos de zona). Es lo primero y casi siempre basta.
2. Si las reglas no encuentran qué se pide y QVAC está listo, QVAC solo clasifica la frase en una lista cerrada
   (intención, número, estado, zona y el pedazo de la frase que es la nota). El programa valida cada campo: el número
   y la zona tienen que estar escritos en la frase, la nota tiene que ser un pedazo literal de la frase. QVAC nunca
   escribe números ni contenido del plan.
3. La respuesta la arma el programa con los datos del seguimiento (el plan enviado a campo, con el responsable y la
   evidencia que sugiere la guía), nunca el modelo.

Cambios de estado: el asistente nunca cambia nada por su cuenta. Propone el cambio y la persona lo confirma con un
botón; la confirmación vuelve con los datos de la propuesta (`confirmar`) y solo entonces pasa por
`Seguimiento.actualizar`, firmado con el nombre de la sesión y con las mismas reglas que la aplicación (hecha pide una
nota o una foto; bloqueada pide el motivo). Si falta algo, el asistente lo pide en vez de fallar (`espera`).

El número de una acción es su posición en el plan de la zona (1, 2, 3… en el orden en que se muestran).

Privacidad: el asistente solo trabaja con las acciones del plan (texto a nivel de zona). Nunca devuelve datos de hogares
ni de personas (ni SISBÉN, ni teléfonos, ni identificadores de hogares), ni los nombres de otras personas del equipo.
Las notas pasan por el filtro que borra datos personales al guardarlas y otra vez al mostrarlas. No se escribe en los
registros lo que la persona escribe.
"""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from typing import Any, Callable

from . import seguimiento as SG
from .ciudadano import retirar_datos_personales
from .operacion import Operacion

INTENCIONES = ("pendientes", "siguiente", "cambiar_estado", "detalle", "resumen", "bloqueadas", "planes", "ayuda")
MAX_NOTA = 600
MAX_LISTA = 6

AYUDA = ("Puedo ayudarte con el plan de tu zona:\n"
         "• Ver qué te falta: «¿qué me falta en ZI-01?»\n"
         "• Decirte por dónde seguir: «¿qué hago primero?»\n"
         "• Explicarte una acción: «¿qué es la 3?»\n"
         "• Cambiar el estado de una acción (te pido confirmar): «la 3 hecha: limpiamos el cauce», "
         "«la 2 bloqueada porque no hay material»\n"
         "• Darte un resumen: «resumen de mi avance»")


# --- Texto ------------------------------------------------------------------------------------------------------

def normalizar(s: str) -> str:
    """Minúsculas sin tildes, con la misma longitud que el texto original (para recortar la nota del original)."""
    return "".join(unicodedata.normalize("NFD", c.lower()[:1] or c)[0] for c in s)


def _limpio(texto: str | None) -> str:
    """Texto libre que sale del asistente: sin datos personales."""
    return retirar_datos_personales(" ".join((texto or "").split()))[0]


def _cita(texto: str | None) -> str:
    """El texto de una acción para citarlo entre comillas (sin el punto final, que pone la frase)."""
    return _limpio(texto).rstrip(".")


def _corto(texto: str, n: int = 110) -> str:
    return texto if len(texto) <= n else texto[: n - 1].rstrip() + "…"


def _seccion(s: str) -> str:
    return s[:1] + s[1:].lower()


_RE_ZONA = re.compile(r"(?<![\w-])([a-z]{1,4}-\d{1,3})(?![\w-])")
_RE_NUMERO = re.compile(r"(?<![\w-])(\d{1,3})(?![\w-])")
_NUMEROS = {"uno": 1, "una": 1, "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5, "seis": 6, "siete": 7, "ocho": 8,
            "nueve": 9, "diez": 10, "once": 11, "doce": 12, "trece": 13, "catorce": 14, "quince": 15,
            "dieciseis": 16, "diecisiete": 17, "dieciocho": 18, "diecinueve": 19, "veinte": 20,
            "primera": 1, "segunda": 2, "tercera": 3, "cuarta": 4, "quinta": 5, "sexta": 6}
_RE_NUMERO_PALABRA = re.compile(r"\b(?:la|el|accion|numero|n°)\s+(" + "|".join(_NUMEROS) + r")\b")
_SEPARADORES = re.compile(r"\s*:\s*|\s+(?:porque|por que|ya que|pues|debido a que|nota)\s+|\s+[-—]\s+")
_CONECTORES = re.compile(r"^(?:[\s,.;:!¡-]+|y\s+|que\s+|con\s+|como\s+|ya\s+)+")

# Palabras de estado (sobre el texto normalizado). El orden importa: «no se ha empezado» no es «en curso».
_PALABRAS_ESTADO = [
    ("pendiente", r"\bpendiente\b|\breabr|\bdeshac|\bvolver a pendiente|\bno se ha (?:empezado|iniciado)"),
    ("bloqueada", r"\bbloque|\bfrenad|\bdetenid|\bparad[ao]\b|\bno se puede\b|\bno podemos\b|\batascad|\bimpedid"),
    ("hecha", r"\bhech[ao]s?\b|\bterminad|\btermin(?:e|amos|aron|o)\b|\blist[ao]\b|\bcompletad|\bcomplet(?:e|amos)\b"
              r"|\bfinalizad|\bya quedo\b|\bcumplid"),
    ("en_curso", r"\ben curso\b|\ben_curso\b|\bempez|\bempec|\bcomenz|\bcomenc|\binici|\barranc|\ben proceso\b"
                 r"|\btrabajando en\b|\bestamos haciendo\b"),
]


def _estado_en(t: str) -> tuple[str, re.Match] | None:
    mejor = None
    for estado, patron in _PALABRAS_ESTADO:
        m = re.search(patron, t)
        if m and (mejor is None or m.start() < mejor[1].start()):
            mejor = (estado, m)
    return mejor


@dataclass
class Interpretacion:
    intencion: str
    numero: int | None = None
    estado: str | None = None
    zona: str | None = None
    nota: str = ""
    por: str = "reglas"


def _es_pregunta(t: str) -> bool:
    return "?" in t or "¿" in t or bool(re.match(r"\s*(?:que|cual|cuales|como|cuando|donde|quien|por que)\b", t))


def por_reglas(texto: str, zonas: set[str]) -> Interpretacion | None:
    """Intérprete principal. None si no se reconoce qué se pide."""
    t = normalizar(texto)
    zona = next((z.upper() for z in _RE_ZONA.findall(t) if z.upper() in zonas), None)
    sin_zona = _RE_ZONA.sub(lambda m: " " * len(m.group(0)), t)  # los dígitos de la zona no son números de acción
    sep = _SEPARADORES.search(sin_zona)
    cabeza = sin_zona[: sep.start()] if sep else sin_zona
    m_num = _RE_NUMERO.search(cabeza)
    m_pal = _RE_NUMERO_PALABRA.search(cabeza)
    numero, fin_num = None, -1
    if m_num and (not m_pal or m_num.start() <= m_pal.start()):
        numero, fin_num = int(m_num.group(1)), m_num.end()
    elif m_pal:
        numero, fin_num = _NUMEROS[m_pal.group(1)], m_pal.end()
    est = _estado_en(cabeza)
    pregunta = _es_pregunta(t)
    referente = numero is not None or bool(re.search(r"\b(?:esta|esa|marcala|ponla|pasala|la accion)\b", cabeza))

    if re.search(r"\b(?:ayuda|que puedes|que sabes|como funciona|como te uso)\b", t):
        return Interpretacion("ayuda", zona=zona)
    if est and referente and not pregunta:
        if sep:
            ini = sep.end()
        else:
            ini = max(fin_num, est[1].end())
            while ini < len(t) and t[ini].isalnum():  # hasta el final de la palabra de estado («bloque|ada»)
                ini += 1
        # La nota sale del texto original, sin la mención de la zona («la 2 en curso en ZI-01»).
        nota = texto[ini:]
        for z in {z.upper() for z in _RE_ZONA.findall(t)} & zonas:
            nota = re.sub(rf"(?:\b(?:en|de)\s+)?(?<![\w-]){re.escape(z)}(?![\w-])", "", nota, flags=re.I)
        nota = _CONECTORES.sub("", " ".join(nota.split())).strip()
        nota = (nota[:1].upper() + nota[1:]) if len(nota) >= 3 else ""
        return Interpretacion("cambiar_estado", numero, est[0], zona, nota)
    if numero is not None and (pregunta or re.search(r"\b(?:explica|detalle|responsable|evidencia|ver|muestra)", t)):
        return Interpretacion("detalle", numero, zona=zona)
    if re.search(r"\b(?:resumen|avance|como voy|como vamos|progreso|balance)\b", t):
        return Interpretacion("resumen", zona=zona)
    if re.search(r"\b(?:siguiente|primero|proxima|que hago|que sigue|por donde|ahora que|empiezo|arranco)\b", t):
        return Interpretacion("siguiente", zona=zona)
    if re.search(r"\bbloquead", t):
        return Interpretacion("bloqueadas", zona=zona)
    if re.search(r"\b(?:falta|faltan|pendiente|quedan?|por hacer|hay que hacer|que tengo que)\b", t):
        return Interpretacion("pendientes", zona=zona)
    if re.search(r"\b(?:planes|plan|zonas|zona|acciones)\b", t) and zona is None:
        return Interpretacion("planes")
    if zona is not None:
        return Interpretacion("pendientes", zona=zona)
    if numero is not None and len(t.split()) <= 3:
        return Interpretacion("detalle", numero, zona=zona)
    return None


# --- QVAC: solo clasifica en la lista cerrada -------------------------------------------------------------------

SISTEMA = (
    "Clasificas mensajes del equipo de campo sobre el plan de acción de una zona. No respondes el mensaje: solo "
    "escribes un JSON.\n"
    "intencion: pendientes (qué falta), siguiente (qué hacer ahora), cambiar_estado, detalle (explicar una acción), "
    "resumen (avance), bloqueadas, planes (zonas enviadas) o ayuda.\n"
    "numero: el número de acción escrito en el mensaje, o null. estado: pendiente, en_curso, hecha, bloqueada o null. "
    "zona: el código de zona escrito en el mensaje (como ZI-01) o null. nota: el pedazo exacto del mensaje que cuenta "
    "lo que se hizo o el motivo del bloqueo, o null.\n"
    "Formato: {\"intencion\": ..., \"numero\": ..., \"estado\": ..., \"zona\": ..., \"nota\": ...} en una línea."
)
EJEMPLOS = [
    ("ya acabamos con la 4, el canal quedó despejado",
     '{"intencion": "cambiar_estado", "numero": 4, "estado": "hecha", "zona": null, '
     '"nota": "el canal quedó despejado"}'),
    ("oiga y en ZI-02 cómo vamos", '{"intencion": "resumen", "numero": null, "estado": null, "zona": "ZI-02", '
                                   '"nota": null}'),
    ("no sé qué me toca hoy", '{"intencion": "siguiente", "numero": null, "estado": null, "zona": null, "nota": null}'),
]


def _json_de(texto: str | None) -> Any:
    m = re.search(r"\{.*\}", texto or "", re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except ValueError:
        return None


def validar_qvac(c: Any, texto: str, zonas: set[str]) -> Interpretacion | None:
    """Deja solo lo permitido y lo que está escrito en la frase. None si no sirve."""
    if not isinstance(c, dict) or c.get("intencion") not in INTENCIONES:
        return None
    t = normalizar(texto)
    numero = c.get("numero")
    if numero is not None:
        if isinstance(numero, bool) or not isinstance(numero, (int, str)) or not str(numero).isdigit():
            return None
        numero = int(numero)
        escritos = {int(n) for n in _RE_NUMERO.findall(_RE_ZONA.sub(" ", t))}
        escritos |= {_NUMEROS[p] for p in _RE_NUMERO_PALABRA.findall(t)}
        if numero not in escritos:  # QVAC no pone números que la persona no escribió
            return None
    estado = c.get("estado")
    if estado is not None and estado not in SG.ESTADOS:
        return None
    zona = c.get("zona")
    if zona is not None:
        zona = str(zona).strip().upper()
        if zona not in zonas or zona.lower() not in t:
            zona = None
    nota = c.get("nota") or ""
    if not isinstance(nota, str):
        nota = ""
    nota = " ".join(nota.split())
    if nota:
        i = normalizar(" ".join(texto.split())).find(normalizar(nota))
        nota = " ".join(texto.split())[i:i + len(nota)] if i >= 0 else ""  # solo un pedazo literal de la frase
    if c["intencion"] == "cambiar_estado" and estado is None:
        return None
    return Interpretacion(c["intencion"], numero, estado, zona, nota, "qvac")


async def por_qvac(motor: Any, texto: str, zonas: set[str]) -> Interpretacion | None:
    if motor is None:
        return None
    mensajes = [{"role": "system", "content": SISTEMA}]
    for q, a in EJEMPLOS:
        mensajes += [{"role": "user", "content": f"{q}\n/no_think"}, {"role": "assistant", "content": a}]
    mensajes.append({"role": "user", "content": f"{texto}\n/no_think"})
    try:
        respuesta, _fallo, _lat = await motor.completar(mensajes, 120)
    except Exception:  # noqa: BLE001 — si QVAC falla, quedan las reglas
        return None
    return validar_qvac(_json_de(respuesta), texto, zonas) if respuesta else None


# --- El asistente -----------------------------------------------------------------------------------------------

def _preguntar(etiqueta: str, texto: str) -> dict:
    return {"tipo": "preguntar", "etiqueta": etiqueta, "texto": texto}


class AsistenteCampo:
    def __init__(self, seguimiento: SG.Seguimiento, motor: Any = None,
                 registrar: Callable[..., None] | None = None, ahora: Callable[[], str] = Operacion.ahora):
        self.seg, self.motor, self._registrar, self._ahora = seguimiento, motor, registrar, ahora

    # --- Entrada ---

    async def responder(self, nombre: str, texto: str = "", zona: str | None = None, tarea_id: int | None = None,
                        espera: dict | None = None, confirmar: dict | None = None) -> dict:
        if confirmar is not None:
            return self._confirmar(nombre, confirmar)
        texto = " ".join(texto.split())[:500]
        planes = self.seg.planes()
        zonas = {p["zona"] for p in planes}
        zona = zona.upper() if zona and zona.upper() in zonas else None
        if not planes:
            return self._salida("La alcaldía todavía no ha enviado planes a campo. Cuando envíe uno, te ayudo a "
                                "seguirlo.", "planes", None)
        t = normalizar(texto)
        if re.fullmatch(r"\W*(?:no|cancela(?:r)?|olvidalo|dejalo|nada)\W*", t):
            return self._salida("Listo, no cambié nada.", "ayuda", zona, sugeridas=self._sugeridas_base(zona))
        i = por_reglas(texto, zonas)
        esperada = self._espera_valida(espera)
        if esperada and (i is None or i.intencion in ("planes", "pendientes", "bloqueadas") and i.zona is None):
            # La frase es la nota o el motivo que se pidió («falta cemento», «sigue bloqueada por la lluvia»).
            tid, estado = esperada
            return self._proponer(nombre, tid, estado, texto, "reglas")
        if i is None:
            i = await por_qvac(self.motor, texto, zonas)
        if i is None:
            return self._salida(f"No te entendí bien. {AYUDA}", "ayuda", zona, sugeridas=self._sugeridas_base(zona))
        return self._atender(i, nombre, zona, tarea_id, planes)

    def _espera_valida(self, espera: Any) -> tuple[int, str] | None:
        if not isinstance(espera, dict):
            return None
        tid, estado = espera.get("tarea_id"), espera.get("estado")
        if isinstance(tid, int) and not isinstance(tid, bool) and estado in ("hecha", "bloqueada"):
            return tid, estado
        return None

    def _atender(self, i: Interpretacion, nombre: str, zona_ctx: str | None, tarea_id: int | None,
                 planes: list[dict]) -> dict:
        zona = i.zona or zona_ctx
        if zona is None and tarea_id is not None and (t := self.seg.tarea(tarea_id)) and t["vigente"]:
            zona = t["zona"]
        if zona is None and len(planes) == 1:
            zona = planes[0]["zona"]
        if i.intencion == "ayuda":
            return self._salida(AYUDA, "ayuda", zona, por=i.por, sugeridas=self._sugeridas_base(zona))
        if i.intencion == "planes":
            return self._planes(planes, i.por)
        if i.intencion == "resumen":
            return self._resumen(planes, nombre, zona if i.zona else None, i.por)
        if zona is None:  # el resto necesita saber de qué zona se habla
            return self._salida("¿De qué zona? Tienes planes en " + ", ".join(p["zona"] for p in planes) + ".",
                                i.intencion, None, por=i.por,
                                sugeridas=[_preguntar(f"{p['zona']} · {p['nombre']}", f"¿Qué me falta en {p['zona']}?")
                                           for p in planes[:MAX_LISTA]])
        p = self.seg.plan(zona)
        if i.intencion == "pendientes":
            return self._pendientes(p, i.por)
        if i.intencion == "bloqueadas":
            return self._bloqueadas(p, i.por)
        if i.intencion == "siguiente":
            return self._siguiente(p, i.por)
        # detalle y cambiar_estado necesitan una acción
        tarea = self._tarea_de(p, i.numero, tarea_id)
        if tarea is None:
            n = len(p["tareas"])
            msg = (f"En {zona} no hay una acción {i.numero}: el plan tiene {n}." if i.numero is not None
                   else "¿Qué acción? Dime su número, por ejemplo «la 3».")
            return self._salida(msg, i.intencion, zona, por=i.por,
                                sugeridas=[_preguntar("¿Qué me falta?", f"¿Qué me falta en {zona}?")])
        if i.intencion == "detalle":
            return self._detalle(p, tarea, i.por)
        return self._proponer(nombre, tarea["id"], i.estado or tarea["estado"], i.nota, i.por)

    @staticmethod
    def _tarea_de(p: dict, numero: int | None, tarea_id: int | None) -> dict | None:
        if numero is not None:
            return p["tareas"][numero - 1] if 1 <= numero <= len(p["tareas"]) else None
        return next((t for t in p["tareas"] if t["id"] == tarea_id), None)

    # --- Salida ---

    def _salida(self, respuesta: str, intencion: str, zona: str | None, *, por: str = "reglas",
                sugeridas: list[dict] | None = None, cambio: dict | None = None, tarea_id: int | None = None,
                espera: dict | None = None) -> dict:
        return {"respuesta": respuesta, "acciones_sugeridas": sugeridas or [], "cambio_aplicado": cambio,
                "interpretado_por": por, "intencion": intencion, "zona": zona, "tarea_id": tarea_id, "espera": espera}

    @staticmethod
    def _sugeridas_base(zona: str | None) -> list[dict]:
        s = [_preguntar("¿Qué hago primero?", "¿Qué hago primero?"), _preguntar("Resumen", "Resumen de mi avance")]
        if zona:
            s.insert(0, _preguntar("¿Qué me falta?", f"¿Qué me falta en {zona}?"))
        return s

    @staticmethod
    def _linea(p: dict, t: dict) -> str:
        n = p["tareas"].index(t) + 1
        return f"{n}. [{SG.ESTADOS[t['estado']]}] {_corto(_cita(t['texto']))}"

    @staticmethod
    def _num(p: dict, t: dict) -> int:
        return next(k for k, x in enumerate(p["tareas"], 1) if x["id"] == t["id"])

    # --- Consultas ---

    def _planes(self, planes: list[dict], por: str) -> dict:
        lineas = ["Tus planes en campo:"]
        for p in planes:
            lineas.append(f"• {p['zona']} · {_limpio(p['nombre'])}: {p['conteo']['hecha']} de {p['total']} hechas "
                          f"({p['estado_nombre'].lower()})")
        return self._salida("\n".join(lineas), "planes", None, por=por,
                            sugeridas=[_preguntar(f"¿Qué me falta en {p['zona']}?", f"¿Qué me falta en {p['zona']}?")
                                       for p in planes[:MAX_LISTA]])

    def _pendientes(self, p: dict, por: str) -> dict:
        faltan = [t for t in p["tareas"] if t["estado"] != "hecha"]
        z = p["zona"]
        if not faltan:
            return self._salida(f"En {z} no te falta nada: las {p['total']} acciones están hechas.", "pendientes", z,
                                por=por, sugeridas=[_preguntar("Resumen", "Resumen de mi avance")])
        bloq = sum(1 for t in faltan if t["estado"] == "bloqueada")
        lineas = [f"En {z} te faltan {len(faltan)} de {p['total']} acciones"
                  + (f" ({bloq} bloqueada{'s' if bloq != 1 else ''})" if bloq else "") + ":"]
        lineas += [self._linea(p, t) for t in faltan[:MAX_LISTA]]
        if len(faltan) > MAX_LISTA:
            lineas.append(f"…y {len(faltan) - MAX_LISTA} más.")
        return self._salida("\n".join(lineas), "pendientes", z, por=por, sugeridas=[
            _preguntar("¿Qué hago primero?", f"¿Qué hago primero en {z}?"),
            _preguntar(f"Ver la {self._num(p, faltan[0])}", f"¿Qué es la {self._num(p, faltan[0])}?")])

    def _bloqueadas(self, p: dict, por: str) -> dict:
        z = p["zona"]
        bloq = [t for t in p["tareas"] if t["estado"] == "bloqueada"]
        if not bloq:
            return self._salida(f"En {z} no hay acciones bloqueadas.", "bloqueadas", z, por=por,
                                sugeridas=self._sugeridas_base(z))
        lineas = [f"En {z} hay {len(bloq)} bloqueada{'s' if len(bloq) != 1 else ''}:"]
        for t in bloq[:MAX_LISTA]:
            lineas.append(self._linea(p, t) + (f" — motivo: {_corto(_limpio(t['nota']), 90)}" if t["nota"] else ""))
        return self._salida("\n".join(lineas), "bloqueadas", z, por=por, sugeridas=[
            _preguntar(f"Retomar la {self._num(p, bloq[0])}", f"La {self._num(p, bloq[0])} en curso")])

    def _siguiente(self, p: dict, por: str) -> dict:
        """En curso primero (terminar lo empezado); si no, la primera pendiente en el orden del plan."""
        z = p["zona"]
        en_curso = [t for t in p["tareas"] if t["estado"] == "en_curso"]
        pendientes = [t for t in p["tareas"] if t["estado"] == "pendiente"]
        bloq = [t for t in p["tareas"] if t["estado"] == "bloqueada"]
        t = (en_curso or pendientes or [None])[0]
        if t is None:
            msg = (f"En {z} ya no quedan acciones por hacer." if not bloq else
                   f"En {z} solo quedan acciones bloqueadas: " + ", ".join(str(self._num(p, b)) for b in bloq) +
                   ". Hay que destrabarlas con la alcaldía.")
            return self._salida(msg, "siguiente", z, por=por, sugeridas=self._sugeridas_base(z))
        n = self._num(p, t)
        if t["estado"] == "en_curso":
            lineas = [f"Sigue con la {n}, que ya está en curso: «{_cita(t['texto'])}»."]
        else:
            lineas = [f"Empieza por la {n} ({_seccion(t['seccion']).lower()}): «{_cita(t['texto'])}»."]
        if t["responsable"]:
            lineas.append(f"Responsable sugerido: {_limpio(t['responsable'])}.")
        if t["evidencia"]:
            lineas.append(f"Evidencia que pide la guía: {_limpio(t['evidencia'])}.")
        if bloq:
            lineas.append(f"Ojo: {len(bloq)} acción{'es' if len(bloq) != 1 else ''} bloqueada"
                          f"{'s' if len(bloq) != 1 else ''} ({', '.join(str(self._num(p, b)) for b in bloq)}).")
        sug = ([_preguntar(f"Ya terminé la {n}", f"La {n} hecha")] if t["estado"] == "en_curso"
               else [_preguntar(f"Empecé la {n}", f"La {n} en curso")])
        sug.append(_preguntar("¿Qué me falta?", f"¿Qué me falta en {z}?"))
        return self._salida("\n".join(lineas), "siguiente", z, por=por, sugeridas=sug, tarea_id=t["id"])

    def _detalle(self, p: dict, t: dict, por: str) -> dict:
        n, z = self._num(p, t), p["zona"]
        lineas = [f"La {n} de {z} ({_seccion(t['seccion']).lower()}): «{_cita(t['texto'])}».",
                  f"Estado: {SG.ESTADOS[t['estado']]}."]
        if t["responsable"]:
            lineas.append(f"Responsable sugerido: {_limpio(t['responsable'])}.")
        if t["evidencia"]:
            lineas.append(f"Evidencia que pide la guía: {_limpio(t['evidencia'])}.")
        if t["nota"]:
            lineas.append(f"Última nota: {_limpio(t['nota'])}")
        if t["fotos"]:
            lineas.append(f"Fotos: {t['fotos']}.")
        sug = [_preguntar(f"Marcar {SG.ESTADOS[e].lower()}", f"La {n} {e.replace('_', ' ')}")
               for e in ("en_curso", "hecha", "bloqueada") if e != t["estado"]]
        return self._salida("\n".join(lineas), "detalle", z, por=por, sugeridas=sug, tarea_id=t["id"])

    def _resumen(self, planes: list[dict], nombre: str, zona: str | None, por: str) -> dict:
        elegidos = [p for p in planes if zona is None or p["zona"] == zona]
        lineas = ["Tu avance:" if zona is None else f"Avance en {zona}:"]
        mios = 0
        for r in elegidos:
            c = r["conteo"]
            partes = [f"{c['hecha']} de {r['total']} hechas"]
            partes += [f"{c[k]} {SG.ESTADOS[k].lower()}" for k in ("en_curso", "bloqueada") if c[k]]
            lineas.append(f"• {r['zona']} · {_limpio(r['nombre'])}: {', '.join(partes)} ({r['estado_nombre'].lower()})")
            mios += sum(1 for h in self.seg.plan(r["zona"])["historial"] if h["tarea"] and h["por"] == nombre)
        lineas.append(f"Tú registraste {mios} cambio{'s' if mios != 1 else ''} en {'estos planes' if zona is None else 'este plan'}.")
        return self._salida("\n".join(lineas), "resumen", zona, por=por,
                            sugeridas=[_preguntar("¿Qué hago primero?", "¿Qué hago primero?" if zona is None
                                                  else f"¿Qué hago primero en {zona}?")])

    # --- Cambios: proponer, confirmar ---

    def _proponer(self, nombre: str, tarea_id: int, estado: str, nota: str, por: str) -> dict:
        """Revisa las reglas antes de proponer: si falta la nota o el motivo, lo pide (`espera`)."""
        t = self.seg.tarea(tarea_id)
        if t is None or not t["vigente"]:
            return self._salida("Esa acción ya no está en un plan vigente. Pregúntame «¿qué me falta?» para ver las "
                                "acciones de ahora.", "cambiar_estado", None, por=por)
        p = self.seg.plan(t["zona"])
        t = next(x for x in p["tareas"] if x["id"] == tarea_id)
        n, z = self._num(p, t), t["zona"]
        nota, retirados = retirar_datos_personales(" ".join(nota.split())[:MAX_NOTA])
        cancelar = {"tipo": "cancelar", "etiqueta": "Cancelar"}
        if estado == t["estado"] and not nota:
            return self._salida(f"La {n} ya está {SG.ESTADOS[estado].lower()}.", "cambiar_estado", z, por=por,
                                sugeridas=self._sugeridas_base(z), tarea_id=tarea_id)
        if estado == "bloqueada" and not nota:
            return self._salida(f"¿Qué está frenando la {n} («{_corto(_cita(t['texto']), 80)}»)? Escríbeme el motivo "
                                "y la marco bloqueada.", "cambiar_estado", z, por=por, sugeridas=[cancelar],
                                tarea_id=tarea_id, espera={"tarea_id": tarea_id, "estado": "bloqueada"})
        if estado == "hecha" and not nota and not t["fotos"]:
            pide = f" La guía pide: {_limpio(t['evidencia']).lower()}." if t["evidencia"] else ""
            return self._salida(f"Para marcar hecha la {n} necesito una nota de lo que se hizo (o una foto en la "
                                f"acción).{pide} ¿Qué se hizo?", "cambiar_estado", z, por=por, sugeridas=[cancelar],
                                tarea_id=tarea_id, espera={"tarea_id": tarea_id, "estado": "hecha"})
        texto_nota = f", con la nota: «{nota}»" if nota else ""
        aviso = f" (Quité {retirados} dato{'s' if retirados != 1 else ''} personal{'es' if retirados != 1 else ''} " \
                "de la nota.)" if retirados else ""
        cambio = (f"pasa de {SG.ESTADOS[t['estado']]} a {SG.ESTADOS[estado]}" if estado != t["estado"]
                  else f"sigue {SG.ESTADOS[estado].lower()}")
        payload = {"tarea_id": tarea_id, "estado": estado, "nota": nota, "antes": t["estado"],
                   "actualizado_en": t["actualizado_en"]}
        return self._salida(f"¿Confirmas? La {n} de {z} («{_corto(_cita(t['texto']), 90)}») {cambio}{texto_nota}."
                            f"{aviso}", "cambiar_estado", z, por=por, tarea_id=tarea_id, sugeridas=[
                                {"tipo": "confirmar", "etiqueta": f"Sí, marcar {SG.ESTADOS[estado].lower()}",
                                 "confirmar": payload}, cancelar])

    def _confirmar(self, nombre: str, c: Any) -> dict:
        if not isinstance(c, dict) or not isinstance(c.get("tarea_id"), int) or isinstance(c.get("tarea_id"), bool) \
                or c.get("estado") not in SG.ESTADOS or not isinstance(c.get("nota", ""), str):
            return self._salida("No pude leer ese cambio. Vuelve a pedírmelo.", "cambiar_estado", None)
        tid, estado = c["tarea_id"], c["estado"]
        nota = retirar_datos_personales(" ".join(c.get("nota", "").split())[:MAX_NOTA])[0]
        t = self.seg.tarea(tid)
        if t is None or not t["vigente"]:
            return self._salida("Esa acción ya no está en un plan vigente; no cambié nada.", "cambiar_estado", None)
        if (c.get("antes") and c["antes"] != t["estado"]) or \
                (c.get("actualizado_en") and c["actualizado_en"] != t["actualizado_en"]):
            # Alguien la cambió mientras tanto: se vuelve a proponer con el estado de ahora.
            r = self._proponer(nombre, tid, estado, nota, "reglas")
            r["respuesta"] = (f"Ojo: esa acción cambió mientras tanto (ahora está {SG.ESTADOS[t['estado']].lower()}). "
                              + r["respuesta"])
            return r
        try:
            nueva = self.seg.actualizar(tid, estado, nota, [], nombre, self._ahora())
        except LookupError:
            return self._salida("Esa acción ya no está en un plan vigente; no cambié nada.", "cambiar_estado", None)
        except SG.CambioNoValido:
            return self._proponer(nombre, tid, estado, nota, "reglas")  # pide lo que falta
        if self._registrar:
            self._registrar("campo", "avance_plan_campo", f"{nueva['zona']} acción {tid}: {estado}", nombre)
        p = self.seg.plan(nueva["zona"])
        n = self._num(p, nueva)
        hechas = p["conteo"]["hecha"]
        return self._salida(f"Listo: la {n} de {nueva['zona']} quedó {SG.ESTADOS[estado].lower()}. "
                            f"Van {hechas} de {p['total']} hechas.", "cambiar_estado", nueva["zona"],
                            tarea_id=tid, sugeridas=[_preguntar("¿Qué sigue?", f"¿Qué hago primero en {nueva['zona']}?")],
                            cambio={"tarea_id": tid, "zona": nueva["zona"], "numero": n, "estado": estado,
                                    "estado_nombre": SG.ESTADOS[estado], "nota": nueva["nota"]})
