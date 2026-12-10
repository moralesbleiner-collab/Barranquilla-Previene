"""Vista ciudadana: consulta por ubicación, preguntas frecuentes y reportes de la comunidad.

Privacidad. Cualquier persona puede consultar cualquier punto del mapa, así que la vista ciudadana:
- solo devuelve agregados por zona y por barrio: nunca el puntaje de un inmueble ni datos de un hogar;
- suprime los conteos pequeños (1 a 4) para que no se pueda señalar a una familia;
- guarda los reportes sin nombre ni teléfono, y borra de la descripción los datos personales que se escriban;
- guarda las fotos sin metadatos (ubicación GPS, modelo del celular, fecha: ver fotos.py); solo las ve la oficina.

QVAC aquí no escribe respuestas libres: elige entre opciones cerradas (qué pregunta frecuente corresponde,
qué tipo de reporte es). La respuesta que se muestra siempre es un texto fijo, revisado de antemano.
"""
from __future__ import annotations

import re
import secrets
import sqlite3
import threading
import unicodedata
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from sqlalchemy.exc import IntegrityError
from typing import Any
from zoneinfo import ZoneInfo

from .carga import NIVELES_AMENAZA, NOMBRE_TIPO, Poligono
from .geo import contiene, en_caja

ZONA_HORARIA = ZoneInfo("America/Bogota")
AREA_BARRANQUILLA = (-74.95, 10.85, -74.70, 11.12)  # lon_min, lat_min, lon_max, lat_max (área metropolitana)
LINEA_EMERGENCIAS = "123"      # línea única de emergencias en Colombia

AVISO_PROPUESTA = ("Es una propuesta de esta herramienta de análisis, no una decisión de la alcaldía. "
                   "Cualquier obra o traslado lo define la alcaldía con estudios detallados.")


def normalizar(texto: str) -> str:
    sin_tildes = unicodedata.normalize("NFD", texto.lower())
    return "".join(c for c in sin_tildes if unicodedata.category(c) != "Mn")


def en_area(lat: float, lon: float) -> bool:
    return en_caja(AREA_BARRANQUILLA, lon, lat)


def amenazas_en(amenazas: list[Poligono], lat: float, lon: float) -> list[Poligono]:
    """Zonas de amenaza que contienen el punto; si hay varias del mismo tipo, la de nivel más alto."""
    por_tipo: dict[str, Poligono] = {}
    for z in amenazas:
        if en_caja(z.caja, lon, lat) and contiene(z.geometria, lon, lat):
            actual = por_tipo.get(z.tipo)
            if actual is None or NIVELES_AMENAZA.index(z.nivel) > NIVELES_AMENAZA.index(actual.nivel):
                por_tipo[z.tipo] = z
    return sorted(por_tipo.values(), key=lambda z: -NIVELES_AMENAZA.index(z.nivel))


# --- Consejos por tipo de amenaza (texto fijo) ---------------------------------------------------------------

CONSEJOS: dict[str, dict[str, list[str]]] = {
    "inundacion": {
        "senales": [
            "Lluvia fuerte durante varios minutos seguidos.",
            "Agua que sube rápido en la calle o que arrastra basura y piedras.",
        ],
        "antes": [
            "Guarda documentos y medicamentos en una bolsa plástica cerrada, en un lugar alto.",
            "No arrojes basura a calles, canales ni caños: tapa los desagües.",
            "Acuerda con tu familia a dónde ir si el agua entra a la casa.",
        ],
        "durante": [
            "No cruces un arroyo a pie, en moto ni en carro, aunque parezca poco profundo.",
            "No dejes que niños ni mascotas se acerquen al agua.",
            "Si el agua entra a la casa, sube a un lugar alto y corta la luz solo si no estás tocando agua.",
        ],
    },
    "deslizamiento": {
        "senales": [
            "Grietas nuevas en paredes, pisos o en el terreno.",
            "Puertas o ventanas que de pronto se traban.",
            "Postes, árboles o muros que se inclinan; agua que brota del suelo.",
        ],
        "antes": [
            "No hagas cortes ni rellenos en la ladera sin asesoría técnica.",
            "Revisa y repara fugas de tuberías: el agua filtrada debilita el terreno.",
            "Lleva el agua de lluvia del techo a un desagüe, no a la ladera.",
        ],
        "durante": [
            "Si ves grietas nuevas o muros que se inclinan, sal de la vivienda con tu familia y aléjate de la ladera.",
            f"Avisa a tus vecinos y llama a la línea de emergencias {LINEA_EMERGENCIAS}.",
        ],
    },
    "incendio_forestal": {
        "senales": [
            "Humo u olor a quemado en lotes con maleza, sobre todo en temporada seca.",
        ],
        "antes": [
            "No quemes basura ni maleza.",
            "No dejes vidrios, colillas ni fogatas en los lotes.",
            "Mantén limpio de maleza seca el entorno de tu casa.",
        ],
        "durante": [
            f"Si ves humo o fuego, aléjate en dirección contraria al viento y llama al {LINEA_EMERGENCIAS}.",
            "No intentes apagar un incendio grande tú solo.",
        ],
    },
}

CONSEJOS_GENERALES = [
    "Ten un kit de emergencia: agua, linterna, radio de pilas, botiquín, medicamentos y copia de documentos.",
    "Haz un plan familiar: un punto de encuentro y un número de contacto que todos conozcan.",
    f"En una emergencia llama a la línea {LINEA_EMERGENCIAS}.",
]


# --- Consulta por ubicación ----------------------------------------------------------------------------------

def consultar(poligonos: list[Poligono], lat: float, lon: float, zona_publica, barrio_publico) -> dict[str, Any]:
    """Consulta pública de un punto: solo agregados (zona y barrio), nunca un inmueble ni un hogar.

    `zona_publica(id_zona)` y `barrio_publico(lat, lon)` devuelven resúmenes agregados, con conteos pequeños
    suprimidos (ver main.py).
    """
    zonas = amenazas_en(poligonos, lat, lon)
    resultado: dict[str, Any] = {
        "lat": lat, "lon": lon,
        "amenazas": [{"tipo": z.tipo, "nombre_tipo": NOMBRE_TIPO[z.tipo], "nivel": z.nivel, "zona": z.id,
                      "nombre_zona": z.nombre} for z in zonas],
        "sector": zona_publica(zonas[0].id) if zonas else None,
        "barrio": barrio_publico(lat, lon),
    }
    tipos = [z.tipo for z in zonas]
    resultado["consejos"] = [{"tipo": t, "nombre_tipo": NOMBRE_TIPO[t], **CONSEJOS[t]}
                             for t in tipos if t in CONSEJOS]
    resultado["consejos_generales"] = CONSEJOS_GENERALES
    return resultado


NOMBRE_NIVEL = {"bajo": "bajo", "medio": "medio", "alto": "alto", "critico": "crítico"}
FRASE_PROPUESTA = {
    "mitigar": "Para tu zona, el plan propone mitigar: {accion}.",
    "reubicar": "Para tu zona, el plan propone estudiar el reasentamiento de los hogares en mayor riesgo y mitigar el resto.",
    "vigilar": "Para tu zona, el plan propone vigilar y controlar la ocupación: {accion}.",
    "comunicar": "Para tu zona, el plan propone preparar a las familias: {accion}.",
}


def lineas_ciudadano(c: dict) -> list[str]:
    """Texto base, solo con datos agregados. QVAC solo lo redacta más claro."""
    lineas: list[str] = []
    sector = c["sector"]
    if c["amenazas"]:
        a = c["amenazas"][0]
        lineas.append(f"El lugar que elegiste está en zona de amenaza {a['nivel']} de {a['nombre_tipo'].lower()}.")
        for otra in c["amenazas"][1:]:
            lineas.append(f"También tiene amenaza {otra['nivel']} de {otra['nombre_tipo'].lower()}.")
    else:
        lineas.append("El lugar que elegiste no está dentro de las zonas de amenaza cargadas en la herramienta.")
    if sector:
        lineas.append(FRASE_PROPUESTA[sector["medida"]].format(accion=sector["accion"].rstrip(".").lower()))
        lineas.append("Es una propuesta de análisis, todavía no una decisión de la alcaldía.")
    if c["consejos"]:
        lineas.append(c["consejos"][0]["durante"][0])
    else:
        lineas.append(CONSEJOS_GENERALES[1])
    return lineas


# --- Preguntas frecuentes ------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Pregunta:
    clave: str
    pregunta: str
    respuesta: str
    claves: tuple[str, ...]  # palabras (sin tildes) para el respaldo sin QVAC


PREGUNTAS: list[Pregunta] = [
    Pregunta("nivel", "¿Qué significa el nivel de riesgo?",
             "El riesgo va de 0 a 100 y combina la amenaza del lugar (inundación, deslizamiento o incendio forestal), "
             "qué tan frágil es la construcción, qué tan vulnerables son las familias y cuántas personas viven allí. "
             "Bajo es menos de 20, medio de 20 a 34, alto de 35 a 49 y crítico de 50 en adelante. En la vista "
             "pública solo se muestran totales por zona y barrio, nunca el de una casa. Es una estimación para "
             "priorizar, no un dictamen técnico.",
             ("nivel", "significa", "puntaje", "critico", "que quiere decir")),
    Pregunta("sacar", "¿Me van a sacar de mi casa?",
             "Esta herramienta no decide traslados. Cuando propone «reubicar» es una recomendación de análisis "
             "para que la alcaldía estudie el caso. Cualquier proceso de reasentamiento requiere estudios "
             "detallados y la alcaldía debe informarte directamente y acompañarte.",
             ("sacar", "desalojo", "desalojar", "reubic", "reasent", "trasladar", "quitar", "tumbar", "mudar")),
    Pregunta("arroyo", "¿Qué hago si llueve fuerte y se forma un arroyo?",
             "No cruces el arroyo a pie, en moto ni en carro, aunque parezca poco profundo: el agua arrastra con "
             "mucha fuerza. Quédate en un lugar alto, aleja a niños y mascotas del agua y espera a que baje. "
             f"Si alguien está en peligro, llama al {LINEA_EMERGENCIAS}.",
             ("arroyo", "llueve", "lluvia", "aguacero", "agua", "inund", "corriente", "cruzar")),
    Pregunta("grietas", "¿Qué hago si veo grietas en mi casa o en el terreno?",
             "Las grietas nuevas, las puertas que se traban o los muros que se inclinan pueden indicar que el "
             "terreno se está moviendo. Si aparecen de repente o crecen, sal de la vivienda con tu familia, "
             f"aléjate de la ladera y llama al {LINEA_EMERGENCIAS}. Si son antiguas y no cambian, repórtalas en "
             "esta aplicación para que se revisen.",
             ("griet", "fisura", "rajadura", "raja", "pared", "muro", "se mueve", "terreno", "hundi", "derrumbe",
              "desliz")),
    Pregunta("incendio", "¿Qué hago si veo humo o fuego en un lote?",
             f"Aléjate en dirección contraria al viento y llama al {LINEA_EMERGENCIAS}. No intentes apagar un "
             "incendio grande tú solo. Para prevenir, no quemes basura ni maleza y no dejes vidrios ni colillas "
             "en los lotes.",
             ("humo", "fuego", "incendio", "quema", "quemando", "llamas", "maleza")),
    Pregunta("kit", "¿Qué debe tener un kit de emergencia?",
             "Agua potable, alimentos que no se dañen, linterna y radio con pilas de repuesto, botiquín, "
             "medicamentos que use tu familia, copia de documentos en bolsa plástica, algo de dinero en efectivo, "
             "pito y ropa de abrigo. Revísalo cada pocos meses.",
             ("kit", "maleta", "morral", "mochila", "que llevar", "botiquin", "preparar")),
    Pregunta("plan", "¿Cómo hago un plan familiar de emergencia?",
             "Reúnete con tu familia y acuerden: por dónde salir de la casa, un punto de encuentro cerca y otro "
             "lejos, un número de contacto que todos sepan de memoria, quién recoge a niños, adultos mayores o "
             "personas con discapacidad, y dónde está el kit de emergencia. Practíquenlo al menos una vez.",
             ("plan familiar", "plan de emergencia", "familia", "punto de encuentro", "organizar")),
    Pregunta("emergencia", "¿A dónde llamo en una emergencia?",
             f"A la línea única de emergencias {LINEA_EMERGENCIAS}, gratis desde cualquier celular o fijo. Los "
             "reportes de esta aplicación no son una línea de emergencias: se revisan después.",
             ("llamo", "llamar", "telefono", "numero de emergencia", "linea", "ayuda", "auxilio")),
    Pregunta("reporte", "¿Qué pasa con mi reporte?",
             "Tu reporte llega a la oficina de gestión del riesgo con la ubicación y la descripción, sin tu "
             "nombre. Con el código que recibes puedes ver si está recibido, en revisión o atendido. No es una "
             f"línea de emergencias: si hay personas en peligro, llama al {LINEA_EMERGENCIAS}.",
             ("reporte", "reportar", "denuncia", "denunciar", "codigo", "seguimiento", "queja", "avisar")),
    Pregunta("datos", "¿Quién ve mis datos?",
             "La aplicación no pide tu nombre ni tu teléfono. Si escribes alguno en la descripción, se borra "
             "antes de guardar el reporte. La ubicación del problema y la descripción solo las ve la oficina "
             "que atiende los reportes. Las condiciones de los hogares nunca se muestran en esta vista.",
             ("datos", "privacidad", "quien ve", "nombre", "anonimo", "informacion personal", "protegid")),
    Pregunta("nunca", "¿Por qué mi casa sale en riesgo si nunca le ha pasado nada?",
             "El mapa de amenaza se basa en estudios del terreno y del clima, no solo en lo que ha pasado antes. "
             "Que no haya ocurrido no significa que no pueda ocurrir, sobre todo con lluvias más fuertes de lo "
             "normal. Si crees que hay un error, repórtalo para que se revise.",
             ("nunca", "jamas", "por que mi casa", "error", "equivoc", "no es cierto")),
]

URGENTE = ("atrapad", "herid", "muert", "se esta cayendo", "se cayo", "se derrumb", "se lo llevo", "arrastr",
           "se esta inundando", "entrando agua", "hay fuego", "se esta quemando", "incendio ahora", "ahora mismo",
           "auxilio", "socorro", "urgente", "ayuda ya")


def es_urgente(texto: str) -> bool:
    """Determinista a propósito: detectar una emergencia no se deja a un modelo."""
    t = normalizar(texto)
    return any(u in t for u in URGENTE)


def pregunta_por_palabras(texto: str) -> Pregunta | None:
    t = normalizar(texto)
    puntajes = [(sum(len(c) for c in p.claves if c in t), i) for i, p in enumerate(PREGUNTAS)]
    mejor, idx = max(puntajes)
    return PREGUNTAS[idx] if mejor > 0 else None


def interpretar_opcion(texto: str, n: int) -> int | None:
    """Primer número de la respuesta; 0 = ninguna. Fuera de rango o sin número: None (no válida)."""
    m = re.search(r"\d+", texto or "")
    if not m:
        return None
    k = int(m.group())
    return k if 0 <= k <= n else None


SISTEMA_ELEGIR = ("Eres un clasificador. Te doy una lista numerada de opciones y el mensaje de un ciudadano. "
                  "Responde SOLO con el número de la opción que tiene el mismo tema que el mensaje, o 0 si ninguna "
                  "tiene ese tema. Sin explicaciones.")


async def elegir_con_qvac(motor, opciones: list[str], mensaje: str,
                          ejemplos: list[tuple[str, int]]) -> tuple[int | None, str | None, float]:
    """Pide a QVAC el número de la opción. Varios ejemplos con respuestas distintas (incluido un 0): con uno solo,
    el modelo pequeño tiende a copiar la respuesta del ejemplo."""
    lista = "\n".join(f"{i}. {o}" for i, o in enumerate(opciones, 1))
    mensajes = [{"role": "system", "content": f"{SISTEMA_ELEGIR}\nOpciones:\n{lista}"}]
    for ej, resp in ejemplos:
        mensajes += [{"role": "user", "content": f"Mensaje: {ej}\n/no_think"},
                     {"role": "assistant", "content": str(resp)}]
    mensajes.append({"role": "user", "content": f"Mensaje: {mensaje}\n/no_think"})
    texto, fallo, latencia = await motor.completar(mensajes, 8)
    if texto is None:
        return None, fallo, latencia
    k = interpretar_opcion(texto, len(opciones))
    return k, (None if k is not None else "respuesta de QVAC no válida"), latencia


def _n_pregunta(clave: str) -> int:
    return next(i for i, p in enumerate(PREGUNTAS, 1) if p.clave == clave)


EJEMPLOS_PREGUNTAS = [
    ("se me está agrietando la pared de la cocina", "grietas"),
    ("qué llevo en el morral si toca salir corriendo", "kit"),
    ("dónde puedo comprar cemento barato", None),
    ("¿me van a desalojar por estar en zona de riesgo?", "sacar"),
]


async def responder(motor, texto: str) -> dict[str, Any]:
    """Primero palabras clave (predecibles y auditables); QVAC solo cuando no reconocen nada, para cubrir
    formas de decir las cosas que no se previeron. Ver docs/vista_ciudadana.md (evaluación)."""
    texto = texto.strip()[:300]
    urgente = es_urgente(texto)
    p, origen, motivo, latencia = pregunta_por_palabras(texto), "palabras_clave", None, 0.0
    if p is None:
        k, motivo, latencia = await elegir_con_qvac(
            motor, [x.pregunta for x in PREGUNTAS], texto,
            [(e, _n_pregunta(c) if c else 0) for e, c in EJEMPLOS_PREGUNTAS])
        if k:
            p, origen = PREGUNTAS[k - 1], "qvac"
        elif k == 0:
            origen, motivo = "qvac", "QVAC no reconoció el tema"
    out: dict[str, Any] = {
        "urgente": urgente,
        "aviso_urgente": (f"Si hay personas en peligro ahora, llama ya al {LINEA_EMERGENCIAS}." if urgente else None),
        "elegida_por": origen,
        "motivo": motivo,
        "latencia_s": latencia or None,
    }
    if p:
        out.update({"clave": p.clave, "pregunta": p.pregunta, "respuesta": p.respuesta})
    else:
        out.update({"clave": None, "pregunta": None,
                    "respuesta": "No tengo una respuesta preparada para eso. Estas son las preguntas que sí puedo "
                                 "responder; si es algo de tu sector, puedes dejar un reporte."})
    return out


# --- Reportes ------------------------------------------------------------------------------------------------

TIPOS_REPORTE: dict[str, str] = {
    "grieta": "Grietas en la vivienda o en el terreno",
    "tierra": "Tierra, talud o muro que se mueve",
    "encharcamiento": "Calle que se inunda o arroyo peligroso",
    "canal": "Canal o caño con basura u obstruido",
    "arbol": "Árbol o poste a punto de caer",
    "humo": "Quema, humo o fuego en un lote",
    "otro": "Otro problema de riesgo",
}
CLAVES_REPORTE: dict[str, tuple[str, ...]] = {
    "grieta": ("grieta", "fisura", "rajad", "rajando", "raja", "agriet"),
    "tierra": ("talud", "derrumb", "desliz", "se mueve", "tierra", "muro", "hund", "loma"),
    "encharcamiento": ("arroyo", "inund", "encharc", "charco", "agua", "corriente"),
    "canal": ("canal", "cano", "basura", "tapad", "obstru", "alcantarill", "sumidero", "desague"),
    "arbol": ("arbol", "rama", "poste", "cable", "inclinad"),
    "humo": ("humo", "fuego", "quem", "incendio", "llamas", "candela"),
}
ESTADOS_REPORTE = ("recibido", "en_revision", "atendido", "descartado")
NOMBRE_ESTADO = {"recibido": "Recibido", "en_revision": "En revisión", "atendido": "Atendido",
                 "descartado": "Descartado"}

_RETIRADO = "[dato personal retirado]"
_RE_PERSONALES = [
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"),                                         # correos
    re.compile(r"\b(?:c\.?c\.?|c[ée]dula|documento|nit)\s*(?:n[°ºo.]?\s*)?[\d.\s]{5,15}\d", re.I),
    re.compile(r"(?<!\d)(?:\+?57[\s-]?)?3\d{2}[\s-]?\d{3}[\s-]?\d{4}(?!\d)"),       # celulares
    re.compile(r"(?<!\d)(?:60\d[\s-]?)?\d{3}[\s-]?\d{4}(?!\d)"),                    # fijos
]


def retirar_datos_personales(texto: str) -> tuple[str, int]:
    total = 0
    for patron in _RE_PERSONALES:
        texto, n = patron.subn(_RETIRADO, texto)
        total += n
    return texto, total


def tipo_por_palabras(texto: str) -> str:
    t = normalizar(texto)
    puntajes = {k: sum(len(c) for c in cs if c in t) for k, cs in CLAVES_REPORTE.items()}
    mejor = max(puntajes, key=puntajes.get)
    return mejor if puntajes[mejor] > 0 else "otro"


# Respaldo de la categoría que elige QVAC: el texto debe tener al menos una de estas pistas (más amplias que las
# palabras clave). Si QVAC elige una categoría sin ninguna pista en el texto, queda «otro»: el modelo pequeño a
# veces elige al azar cuando el dictado salió mal (p. ej. «quema» para una frase sin sentido).
PISTAS_REPORTE: dict[str, tuple[str, ...]] = {
    "grieta": CLAVES_REPORTE["grieta"] + ("pared", "columna", "viga", "piso", "techo", "placa", "partid", "abiert",
                                          "cuartea", "parti", "romp", "quebr"),
    "tierra": CLAVES_REPORTE["tierra"] + ("barranc", "ladera", "cerro", "lodo", "barro", "desplom", "se vino",
                                          "socav", "cayo", "caer", "rod", "piedra", "erosion"),
    "encharcamiento": CLAVES_REPORTE["encharcamiento"] + ("lluv", "llen", "desbord", "rebos", "crec", "corr",
                                                          "arrastr", "mojad", "empoz", "aguacer", "agua"),
    "canal": CLAVES_REPORTE["canal"] + ("escombr", "lodo", "taponad", "sucio", "desecho", "mugre", "bolsa",
                                        "plastico", "olor", "tubo", "tuberia", "colchon", "rebos"),
    "arbol": CLAVES_REPORTE["arbol"] + ("palo", "tronco", "cayo", "caid", "luz", "electric", "transformador",
                                        "torcid", "ladead", "guadua", "mata"),
    "humo": CLAVES_REPORTE["humo"] + ("quem", "candela", "ardi", "chispa", "lote", "monte", "basurero",
                                      "humare"),
}


def tiene_pista(texto: str, tipo: str) -> bool:
    t = normalizar(texto)
    return any(p in t for p in PISTAS_REPORTE.get(tipo, ()))


EJEMPLOS_REPORTES = [
    ("el caño de la esquina está lleno de basura y cuando llueve se rebosa", "canal"),
    ("la casa de al lado tiene una rajadura grande en la pared", "grieta"),
    ("el vecino tiene el equipo de sonido a todo volumen", None),
    ("están quemando monte en el lote de atrás", "humo"),
]


async def clasificar_reporte(motor, descripcion: str) -> tuple[str, str]:
    """Devuelve (tipo, elegido_por). Solo se usa cuando la persona no eligió el tipo.
    Primero palabras clave; si no reconocen nada, QVAC; si QVAC tampoco, «otro». La oficina puede corregirlo."""
    tipo = tipo_por_palabras(descripcion)
    if tipo != "otro":
        return tipo, "palabras_clave"
    claves = [k for k in TIPOS_REPORTE if k != "otro"]
    ejemplos = [(e, claves.index(c) + 1 if c else 0) for e, c in EJEMPLOS_REPORTES]
    k, motivo, _lat = await elegir_con_qvac(motor, [TIPOS_REPORTE[c] for c in claves], descripcion, ejemplos)
    if k is None:
        return "otro", "palabras_clave"  # QVAC no disponible o respuesta no válida
    if k and not tiene_pista(descripcion, claves[k - 1]):
        return "otro", "qvac"  # QVAC eligió una categoría que nada en el texto respalda: queda «otro»
    return (claves[k - 1] if k else "otro"), "qvac"


def ahora() -> str:
    return datetime.now(ZONA_HORARIA).isoformat(timespec="seconds")


class Reportes:
    """Almacén SQLite. Un solo archivo; seguro entre hilos con un candado."""

    def __init__(self, ruta):
        """ruta: archivo SQLite (o ":memory:") o una app.db.compat.ConexionSQL (PostgreSQL)."""
        if getattr(ruta, "es_postgres", False):
            self.ruta, self._con = "postgresql", ruta
        else:
            self.ruta = str(ruta)
            if self.ruta != ":memory:":
                Path(self.ruta).parent.mkdir(parents=True, exist_ok=True)
            self._con = sqlite3.connect(self.ruta, check_same_thread=False)
            self._con.row_factory = sqlite3.Row
        self._candado = threading.Lock()
        with self._candado:
            self._con.execute(
                "CREATE TABLE IF NOT EXISTS reportes ("
                " codigo TEXT PRIMARY KEY, creado_en TEXT NOT NULL, actualizado_en TEXT NOT NULL,"
                " lat REAL NOT NULL, lon REAL NOT NULL, tipo TEXT NOT NULL, tipo_elegido_por TEXT NOT NULL,"
                " urgente INTEGER NOT NULL, descripcion TEXT NOT NULL, datos_retirados INTEGER NOT NULL,"
                " sector TEXT, amenazas TEXT NOT NULL, estado TEXT NOT NULL, zona_vinculada TEXT)")
            columnas = {r[1] for r in self._con.execute("PRAGMA table_info(reportes)")}
            if "zona_vinculada" not in columnas:  # archivos creados antes de existir el vínculo
                self._con.execute("ALTER TABLE reportes ADD COLUMN zona_vinculada TEXT")
            if "fotos" not in columnas:  # bases creadas antes de que existieran las fotos
                self._con.execute("ALTER TABLE reportes ADD COLUMN fotos INTEGER NOT NULL DEFAULT 0")
            self._con.execute(
                "CREATE TABLE IF NOT EXISTS fotos_reporte ("
                " codigo TEXT NOT NULL, n INTEGER NOT NULL, jpeg BLOB NOT NULL, ancho INTEGER NOT NULL,"
                " alto INTEGER NOT NULL, PRIMARY KEY (codigo, n))")
            self._con.commit()

    def crear(self, *, lat: float, lon: float, tipo: str, tipo_elegido_por: str, urgente: bool,
              descripcion: str, datos_retirados: int, sector: str | None, amenazas: list[str],
              fotos: list[tuple[bytes, int, int]] | None = None) -> dict:
        """fotos: JPEG ya limpios de metadatos (fotos.decodificar), con ancho y alto."""
        fotos = fotos or []
        t = ahora()
        with self._candado:
            for _ in range(5):
                codigo = "R-" + "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(6))
                try:
                    self._con.execute(
                        "INSERT INTO reportes (codigo, creado_en, actualizado_en, lat, lon, tipo, tipo_elegido_por,"
                        " urgente, descripcion, datos_retirados, sector, amenazas, estado, fotos)"
                        " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (codigo, t, t, round(lat, 5), round(lon, 5), tipo, tipo_elegido_por, int(urgente),
                         descripcion, datos_retirados, sector, ",".join(amenazas), "recibido", len(fotos)))
                    self._con.executemany(
                        "INSERT INTO fotos_reporte (codigo, n, jpeg, ancho, alto) VALUES (?,?,?,?,?)",
                        [(codigo, k, sqlite3.Binary(j), w, h) for k, (j, w, h) in enumerate(fotos, 1)])
                    self._con.commit()
                    break
                except (sqlite3.IntegrityError, IntegrityError):  # código repetido: se intenta otro
                    continue
            else:
                raise RuntimeError("no se pudo generar un código único")
        return self.obtener(codigo)  # type: ignore[return-value]

    @staticmethod
    def _fila(r: sqlite3.Row) -> dict:
        d = dict(r)
        d["urgente"] = bool(d["urgente"])
        d["amenazas"] = [a for a in d["amenazas"].split(",") if a]
        d["nombre_tipo"] = TIPOS_REPORTE.get(d["tipo"], d["tipo"])
        d["nombre_estado"] = NOMBRE_ESTADO.get(d["estado"], d["estado"])
        return d

    def obtener(self, codigo: str) -> dict | None:
        with self._candado:
            r = self._con.execute("SELECT * FROM reportes WHERE codigo = ?", (codigo.strip().upper(),)).fetchone()
        return self._fila(r) if r else None

    def listar(self) -> list[dict]:
        with self._candado:
            filas = self._con.execute("SELECT * FROM reportes ORDER BY urgente DESC, creado_en DESC").fetchall()
        return [self._fila(r) for r in filas]

    def foto(self, codigo: str, n: int) -> bytes | None:
        with self._candado:
            r = self._con.execute("SELECT jpeg FROM fotos_reporte WHERE codigo = ? AND n = ?",
                                  (codigo.strip().upper(), n)).fetchone()
        return bytes(r[0]) if r else None

    def cambiar_estado(self, codigo: str, estado: str) -> dict | None:
        if estado not in ESTADOS_REPORTE:
            raise ValueError(estado)
        with self._candado:
            cur = self._con.execute("UPDATE reportes SET estado = ?, actualizado_en = ? WHERE codigo = ?",
                                    (estado, ahora(), codigo.strip().upper()))
            self._con.commit()
        return self.obtener(codigo) if cur.rowcount else None

    def vincular_zona(self, codigo: str, zona: str | None) -> dict | None:
        """La oficina asocia el reporte a una zona de amenaza (o quita el vínculo con None)."""
        with self._candado:
            cur = self._con.execute("UPDATE reportes SET zona_vinculada = ?, actualizado_en = ? WHERE codigo = ?",
                                    (zona, ahora(), codigo.strip().upper()))
            self._con.commit()
        return self.obtener(codigo) if cur.rowcount else None

    def cerrar(self) -> None:
        with self._candado:
            self._con.close()


def seguimiento_publico(r: dict) -> dict:
    """Lo que ve quien tiene el código: sin coordenadas exactas ni la descripción."""
    return {"codigo": r["codigo"], "tipo": r["tipo"], "nombre_tipo": r["nombre_tipo"], "estado": r["estado"],
            "nombre_estado": r["nombre_estado"], "creado_en": r["creado_en"], "actualizado_en": r["actualizado_en"],
            "sector": r["sector"], "fotos": r["fotos"]}
