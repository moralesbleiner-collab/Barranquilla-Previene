"""Narrador local con QVAC: pone en palabras sencillas lo que el modelo de riesgo ya calculó.

QVAC no calcula riesgo ni elige medidas. Recibe líneas deterministas (escritas por el programa con los datos)
y las reescribe para un público concreto. Cinco tareas:

- plan:     resumen del plan para la alcaldía o el concejo;
- zona:     por qué se atiende esta zona con esta medida;
- inmueble: explicación para la familia que vive allí (de tú);
- sms/voz:  borradores de mensaje a la comunidad (SMS de 160 caracteres y texto para perifoneo o WhatsApp);
- columnas: sugerir a qué campo corresponde una columna desconocida de los datos de los organizadores.

Garantías (igual que en Smart Transit):
- todo corre en el equipo: los datos de hogares no salen a ningún servicio externo;
- si QVAC no está listo, tarda demasiado o su texto no pasa la validación, se devuelve el texto determinista;
- la validación rechaza números que no estén en los datos, nombres de zona o medidas omitidos,
  marcadores [entre corchetes] perdidos o inventados, promesas («garantiza», «sin riesgo») y textos largos.
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
import sys
import threading
import time
from contextlib import AsyncExitStack
from dataclasses import dataclass, field
from typing import Any

log = logging.getLogger("previene.narrador")

_RE_NUMERO = re.compile(r"\d+(?:[.,]\d+)?")
_RE_MARCADOR = re.compile(r"\[[^\[\]]{2,40}\]")
_RE_PROHIBIDO_BASE = re.compile(r"<think>|https?://|\bejemplo\b|garantiz|\bsin (ningún )?riesgo\b|100 ?%",
                                re.IGNORECASE)
# Palabras que exageran o prometen: solo se aceptan si ya estaban en el texto base.
VIGILADAS = ("segur", "evita", "elimina", "nunca", "siempre", "totalmente", "completamente", "inmediat",
             "salva", "proteg", "muy alto", "muy bajo")


def alternativas_nombre(nombre: str) -> tuple[str, ...]:
    """El nombre completo o sus partes largas: «Zona demo 01 · Ladera suroccidente A» también vale como
    «Ladera suroccidente A» o «Zona demo 01»."""
    partes = [p.strip() for p in re.split(r"\s+[·|-]\s+", nombre) if len(p.strip()) >= 8]
    return (nombre, *partes)


def _norm_num(n: str) -> str:
    n = n.replace(",", ".")
    if "." in n:
        n = n.rstrip("0").rstrip(".")
    return n.lstrip("0") or "0"


def numeros(texto: str) -> set[str]:
    return {_norm_num(n) for n in _RE_NUMERO.findall(texto)}


# --- Tareas -------------------------------------------------------------------------------------------------

REGLAS_COMUNES = (
    "Reglas obligatorias:\n"
    "- Conserva TODOS los números y nombres propios exactamente como aparecen.\n"
    "- Conserva sin cambios todo lo que está entre corchetes, por ejemplo [Entidad].\n"
    "- No agregues información nueva: ni cifras, ni fechas, ni costos, ni lugares, ni promesas.\n"
    "- Nunca digas que algo es seguro, garantizado o sin riesgo.\n"
    "- Sin viñetas, títulos, emojis ni comillas."
)


@dataclass(frozen=True)
class Tarea:
    clave: str
    sistema: str
    ejemplo_entrada: str
    ejemplo_salida: str
    max_absoluto: int | None = None   # límite duro de caracteres (SMS)
    factor_largo: float = 1.7         # si no, hasta factor × largo del texto base
    predict: int = 320


TAREAS: dict[str, Tarea] = {
    "plan": Tarea(
        "plan",
        "Eres redactor de una oficina de gestión del riesgo en Colombia. Reescribes un resumen técnico como un "
        "párrafo claro para un alcalde o un concejal, en español colombiano formal y sin tecnicismos.\n"
        + REGLAS_COMUNES,
        "Se evaluaron 900 inmuebles en 6 zonas de amenaza.\n"
        "Hoy 40 inmuebles están en riesgo crítico; en ellos viven 150 personas.\n"
        "Si se ejecuta el plan, 38 de esos 40 inmuebles críticos bajan de nivel y quedan 2 en riesgo crítico.\n"
        "La primera zona a atender es Sector Norte: se recomienda mitigar, porque tiene 25 inmuebles críticos.\n"
        "Siguen Sector Sur (reubicar) y Sector Este (vigilar).",
        "El análisis cubrió 900 inmuebles ubicados en 6 zonas de amenaza. Hoy 40 de ellos están en riesgo crítico "
        "y allí viven 150 personas. Con el plan, 38 de esos 40 inmuebles bajarían de nivel y solo 2 seguirían en "
        "riesgo crítico. La prioridad es Sector Norte, donde se recomienda mitigar porque concentra 25 inmuebles "
        "críticos; después vienen Sector Sur, con reubicación, y Sector Este, con vigilancia.",
    ),
    "zona": Tarea(
        "zona",
        "Eres redactor de una oficina de gestión del riesgo en Colombia. Explicas en un párrafo breve y claro, "
        "para un funcionario no técnico, por qué una zona tiene prioridad y qué medida se recomienda.\n"
        + REGLAS_COMUNES,
        "Sector Norte es la prioridad 1 de 6: tiene 25 inmuebles críticos y 60 en riesgo alto.\n"
        "Medida recomendada: mitigar (canalizar y limpiar el cauce).\n"
        "Mitigar bajaría de nivel a los 25 críticos sin trasladar a nadie: el riesgo es mitigable.\n"
        "Con esta medida, los inmuebles críticos pasan de 25 a 0 y el riesgo medio baja de 61,2 a 35,4.",
        "Sector Norte es la prioridad 1 de 6 porque reúne 25 inmuebles críticos y 60 en riesgo alto. La medida "
        "recomendada es mitigar, canalizando y limpiando el cauce: así los 25 inmuebles críticos bajan de nivel "
        "sin trasladar a ninguna familia, de modo que los críticos pasan de 25 a 0 y el riesgo medio de la zona "
        "baja de 61,2 a 35,4.",
    ),
    "inmueble": Tarea(
        "inmueble",
        "Eres un funcionario de gestión del riesgo que explica a una familia, con palabras sencillas y tratándola "
        "de tú, el riesgo de su vivienda. Tono respetuoso y calmado, sin alarmar y sin culpar.\n"
        + REGLAS_COMUNES,
        "Tu vivienda está en zona de amenaza alta de inundación por desbordamiento.\n"
        "Su riesgo es alto: 62 de 100.\n"
        "Lo que más lo aumenta: pisos (refugio en altura): 1 piso; estado de la estructura: regular; "
        "hogares en pobreza: 1 de 1 hogares.\n"
        "Para tu zona se recomienda mitigar: canalizar y limpiar el cauce.\n"
        "Con esa medida, el riesgo de tu vivienda bajaría a 37 de 100 (medio).",
        "Tu vivienda está en una zona donde el agua se puede desbordar con fuerza, y por eso su riesgo es alto: "
        "62 de 100. Lo que más pesa es que la casa tiene 1 piso, que su estructura está en estado regular y que "
        "tu hogar tiene una situación económica difícil. Para tu zona se recomienda mitigar, canalizando y "
        "limpiando el cauce; con eso, el riesgo de tu vivienda bajaría a 37 de 100, un nivel medio.",
    ),
    "sms": Tarea(
        "sms",
        "Reescribes un mensaje de texto (SMS) para vecinos de una zona en riesgo: claro, directo, en español "
        "colombiano, de tú. Máximo 160 caracteres en total.\n" + REGLAS_COMUNES,
        "[Entidad]: Sector Norte tiene amenaza alta de inundación. Si llueve fuerte no cruces arroyos y ve a "
        "[punto de encuentro].",
        "[Entidad]: en Sector Norte hay amenaza alta de inundación. Con lluvia fuerte, no cruces arroyos y "
        "dirígete a [punto de encuentro].",
        max_absoluto=160,
        predict=120,
    ),
    "voz": Tarea(
        "voz",
        "Reescribes un mensaje para perifoneo o nota de voz de WhatsApp dirigido a vecinos de una zona en riesgo. "
        "Frases cortas, fáciles de decir en voz alta, en español colombiano, de tú.\n" + REGLAS_COMUNES,
        "Atención, vecinos de Sector Norte. Esta zona tiene amenaza alta de inundación. Si llueve fuerte, no "
        "cruces arroyos ni dejes que los niños jueguen cerca. Si recibes una alerta, sigue las indicaciones y ve a "
        "[punto de encuentro]. Si tienes dudas, comunícate con [Entidad] al [teléfono].",
        "Atención, vecinos de Sector Norte. Escuchen bien: esta zona tiene amenaza alta de inundación. Cuando "
        "llueva fuerte, no crucen los arroyos y no dejen a los niños jugar cerca del agua. Si les llega una "
        "alerta, sigan las indicaciones y vayan a [punto de encuentro]. ¿Dudas? Comuníquense con [Entidad] al "
        "[teléfono].",
        predict=260,
    ),
    "ciudadano": Tarea(
        "ciudadano",
        "Eres un funcionario de gestión del riesgo que explica a un vecino, con palabras sencillas y tratándolo "
        "de tú, qué riesgo hay en el lugar que consultó y qué puede hacer. Tono calmado, sin alarmar. Deja claro "
        "que la propuesta es de análisis y no una decisión de la alcaldía. Sé breve: tres o cuatro frases.\n"
        + REGLAS_COMUNES,
        "El lugar que elegiste está en zona de amenaza alta de inundación.\n"
        "La construcción más cercana tiene riesgo alto: 62 de 100.\n"
        "Para tu sector, la herramienta propone mitigar: canalizar y limpiar el cauce.\n"
        "Es una propuesta de análisis, todavía no una decisión de la alcaldía.\n"
        "No cruces un arroyo a pie, en moto ni en carro, aunque parezca poco profundo.",
        "Donde consultaste hay amenaza alta de inundación, y la construcción más cercana tiene riesgo alto: 62 de "
        "100. Para tu sector, la herramienta propone mitigar canalizando y limpiando el cauce, aunque es una "
        "propuesta de análisis y todavía no una decisión de la alcaldía. Mientras tanto, no cruces un arroyo a pie, "
        "en moto ni en carro, aunque parezca poco profundo.",
        factor_largo=1.5,
        predict=200,
    ),
    "aviso": Tarea(
        "aviso",
        "Explicas a un ciudadano un aviso preventivo por arroyos, en dos o tres frases sencillas, de tú y con "
        "calma. No cambies el color del aviso, no declares emergencias, no inventes horas, lugares ni rutas, y no "
        "agregues acciones distintas a la indicada.\n" + REGLAS_COMUNES,
        "Naranja, prepárate, en Mi casa. Se prevé lluvia fuerte aguas arriba del Arroyo León, aunque no esté "
        "lloviendo donde estás. El agua puede bajar por el cauce y formar corrientes peligrosas. Según el "
        "pronóstico, entre las 2 p. m. y las 5 p. m. Prepara lo esencial y evita pasar por calles y tramos de "
        "arroyo.",
        "Aviso naranja para Mi casa: prepárate. Aunque donde estás no llueva, se prevé lluvia fuerte aguas arriba "
        "del Arroyo León entre las 2 p. m. y las 5 p. m., y el agua puede bajar por el cauce y formar corrientes "
        "peligrosas. Prepara lo esencial y evita pasar por calles y tramos de arroyo.",
        factor_largo=1.4,
        predict=180,
    ),
}


# --- Textos deterministas ------------------------------------------------------------------------------------

def _f(x: float, dec: int = 1) -> str:
    return f"{x:.{dec}f}".replace(".", ",") if dec else str(round(x))


def _mm(cop: float) -> str:
    """Pesos en millones o miles de millones, en palabras: «1.540 millones», «10,2 mil millones»."""
    if cop >= 1e9:
        return f"{_f(cop / 1e9)} mil millones de pesos"
    return f"{round(cop / 1e6):,} millones de pesos".replace(",", ".")


def _minuscula(texto: str) -> str:
    return texto[:1].lower() + texto[1:]


def lineas_plan(plan: dict) -> list[str]:
    r, zonas = plan["resumen"], plan["zonas"]
    m, crit = r["meta"], r["indicadores"]["antes"]["critico"]
    lineas = [
        f"Se evaluaron {r['inmuebles']} inmuebles en {r['zonas']} zonas de amenaza.",
        f"Hoy {m['criticos_antes']} inmuebles están en riesgo crítico; en ellos viven {m['personas_en_criticos_antes']} "
        f"personas: {crit['menores_5']} {'menor' if crit['menores_5'] == 1 else 'menores'} de 5 años, "
        f"{crit['adultos_mayores']} {'adulto mayor' if crit['adultos_mayores'] == 1 else 'adultos mayores'} y "
        f"{crit['personas_discapacidad']} {'persona' if crit['personas_discapacidad'] == 1 else 'personas'} con "
        f"discapacidad.",
        f"Con el plan, {m['criticos_que_bajan']} de esos {m['criticos_antes']} inmuebles salen de riesgo crítico.",
    ]
    if zonas:
        z = zonas[0]
        lineas.append(f"La primera zona a atender es {z['id']}: se recomienda {z['medida_nombre'].lower()}, porque "
                      f"tiene {_minuscula(z['por_que_orden'])}")
    siguientes = [f"{z['id']} ({z['medida_nombre'].lower()})" for z in zonas[1:3]]
    if siguientes:
        lineas.append("Siguen " + " y ".join(siguientes) + ".")
    lineas.append(f"El plan cuesta {_mm(r['costo_cop'])}, más {_mm(r['costo_anual_cop'])} al año de mantenimiento.")
    return lineas


def lineas_zona(z: dict, total_zonas: int) -> list[str]:
    antes, despues = z["conteo_antes"]["critico"], z["conteo_despues"]["critico"]
    return [
        f"{z['id']} es la prioridad {z['orden']} de {total_zonas} porque tiene {_minuscula(z['por_que_orden'])}",
        f"Medida principal: {z['medida_nombre'].lower()}. {z['por_que']}",
        f"Con el plan, los inmuebles críticos de la zona pasan de {antes} a {despues}. Cuesta {_mm(z['costo_cop'])}.",
    ]


NOMBRE_NIVEL = {"bajo": "bajo", "medio": "medio", "alto": "alto", "critico": "crítico"}


def lineas_inmueble(d: dict) -> list[str]:
    """Texto para la familia (ficha imprimible): sin datos del hogar, solo la vivienda y lo que propone el plan."""
    a, dsp = d["antes"], d["despues"]
    fisicos = [f for f in a["factores"] if f["grupo"] == "fisica" and not f["faltante"] and f["aporte"] >= 1]
    principales = sorted(fisicos, key=lambda f: f["aporte"], reverse=True)[:3]
    lineas = [
        f"Tu vivienda está en zona de amenaza {d['nivel_amenaza']} de {d['nombre_tipo'].lower()}.",
        f"Su riesgo es {NOMBRE_NIVEL[a['nivel']]}: {round(a['puntaje'])} de 100.",
    ]
    if principales:
        lineas.append("Lo que más lo aumenta en la construcción: "
                      + "; ".join(f"{f['nombre'].lower()}: {f['valor'].lower()}" for f in principales) + ".")
    acciones = [c["accion"].lower() for c in d["acciones_plan"] if c["medida"] != "comunicar"]
    if acciones:
        lineas.append(f"El plan propone para tu vivienda: {'; '.join(acciones)}.")
    if dsp["reubicado"]:
        lineas.append("Con esa medida, tu hogar sería reasentado fuera de la zona de amenaza.")
    elif dsp["puntaje"] < a["puntaje"]:
        lineas.append(f"Con esas medidas, el riesgo bajaría a {round(dsp['puntaje'])} de 100 "
                      f"({NOMBRE_NIVEL[dsp['nivel']]}).")
    return lineas


CONSEJO = {
    "inundacion": ("Si llueve fuerte no cruces arroyos y ve a [punto de encuentro].",
                   "Si llueve fuerte, no cruces arroyos ni dejes que los niños jueguen cerca del agua."),
    "deslizamiento": ("Si ves grietas nuevas en paredes o suelo, sal y llama a [línea de emergencias].",
                      "Si ves grietas nuevas en paredes o en el suelo, o puertas que se traban, sal de la casa."),
    "incendio_forestal": ("No quemes basura ni maleza; si ves humo llama a [línea de emergencias].",
                          "No quemes basura ni maleza, y no dejes vidrios o colillas en los lotes."),
}
NOMBRE_CORTO_TIPO = {"inundacion": "inundación", "deslizamiento": "deslizamiento",
                     "incendio_forestal": "incendio forestal"}
FRASE_MEDIDA = {
    "comunicar": "Participa en el taller de plan familiar de emergencia el [fecha] en [lugar].",
    "vigilar": "Si recibes una alerta, sigue las indicaciones y ve a [punto de encuentro].",
    "mitigar": "Se están evaluando obras para reducir la amenaza en la zona.",
    "reubicar": "Los hogares en mayor riesgo recibirán información sobre el proceso de reasentamiento.",
}


def texto_sms(z: dict, nivel_amenaza: str) -> str:
    return (f"[Entidad]: {z['id']} tiene amenaza {nivel_amenaza} de {NOMBRE_CORTO_TIPO[z['tipo']]}. "
            f"{CONSEJO[z['tipo']][0]}")


def texto_voz(z: dict, nivel_amenaza: str) -> str:
    return (f"Atención, vecinos de {z['id']}. Esta zona tiene amenaza {nivel_amenaza} de "
            f"{NOMBRE_CORTO_TIPO[z['tipo']]}. {CONSEJO[z['tipo']][1]} "
            f"{FRASE_MEDIDA[z['medida']]} Si tienes dudas, comunícate con [Entidad] al [teléfono].")


# --- Validación ----------------------------------------------------------------------------------------------

def validar(texto: str, base: str, tarea: Tarea, obligatorios: list[str | tuple[str, ...]],
            extra_numeros: str = "") -> str | None:
    """Devuelve None si el texto es aceptable, o el motivo del rechazo."""
    if not texto:
        return "texto vacío"
    limite = tarea.max_absoluto or max(400, int(tarea.factor_largo * len(base)))
    if len(texto) > limite:
        return f"texto demasiado largo ({len(texto)} > {limite})"
    if _RE_PROHIBIDO_BASE.search(texto):
        return "contenido no permitido (promesas, enlaces o razonamiento interno)"
    sobrantes = numeros(texto) - numeros(base + " " + extra_numeros)
    if sobrantes:
        return f"número no presente en los datos: {sorted(sobrantes)[0]}"
    marcadores_base = set(_RE_MARCADOR.findall(base))
    marcadores = set(_RE_MARCADOR.findall(texto))
    if marcadores_base - marcadores:
        return f"se perdió el marcador {sorted(marcadores_base - marcadores)[0]}"
    if marcadores - marcadores_base:
        return f"marcador inventado {sorted(marcadores - marcadores_base)[0]}"
    bajo, base_bajo = texto.lower(), base.lower()
    for palabra in VIGILADAS:
        if palabra in bajo and palabra not in base_bajo:
            return f"exageración o promesa no presente en los datos: «{palabra}»"
    for o in obligatorios:
        opciones = (o,) if isinstance(o, str) else o
        if not any(x and x.lower() in bajo for x in opciones):
            return f"falta «{opciones[0]}»"
    return None


# --- Motor QVAC ----------------------------------------------------------------------------------------------

@dataclass
class Resultado:
    texto: str
    generado_por: str            # qvac | determinista
    motivo: str | None = None
    latencia_s: float | None = None
    modelo: str | None = None

    def dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if v is not None}


# Whisper: búsqueda en haz (más precisa que la voraz con modelos pequeños), temperatura 0 y sin rótulos como
# «[música]». Español fijo: el modelo no adivina el idioma.
CONFIG_WHISPER = {"language": "es", "strategy": "beam_search", "beam_size": 5, "temperature": 0.0,
                  "suppress_nst": True}
# Parakeet (otro motor de QVAC): reconoce el idioma solo y no admite vocabulario de contexto.
CONFIG_PARAKEET: dict[str, Any] = {}


def es_parakeet(nombre_modelo: str) -> bool:
    return nombre_modelo.upper().startswith("PARAKEET")


@dataclass
class MotorQVAC:
    """Un modelo QVAC cargado durante la vida del servidor, en un hilo propio con su event loop.

    En Windows el loop debe ser Proactor: el cliente lanza su worker como subproceso y el
    SelectorEventLoop no lo soporta. Además aísla la inferencia del loop que atiende la API.
    """
    modelo: str = os.environ.get("PREVIENE_QVAC_MODELO", "QWEN3_1_7B_INST_Q4")
    habilitado: bool = os.environ.get("PREVIENE_QVAC", "1").strip().lower() not in ("0", "no", "false")
    timeout_s: float = float(os.environ.get("PREVIENE_QVAC_TIMEOUT_S", "25"))
    estado: str = "sin_iniciar"
    error: str | None = None
    progreso_descarga: float | None = None
    _cache: dict[str, Resultado] = field(default_factory=dict)
    _pila: AsyncExitStack = field(default_factory=AsyncExitStack)
    _transport: Any = None
    _model_id: str | None = None
    _lock: asyncio.Lock | None = None
    _loop: asyncio.AbstractEventLoop | None = None
    _hilo: threading.Thread | None = None
    # Voz: Whisper en español, también dentro de QVAC y en este equipo (el audio no sale a ningún servicio).
    modelo_voz: str = os.environ.get("PREVIENE_QVAC_VOZ", "WHISPER_SMALL_Q8_0")
    voz_habilitada: bool = os.environ.get("PREVIENE_QVAC_VOZ_ACTIVA", "1").strip().lower() not in ("0", "no", "false")
    estado_voz: str = "sin_cargar"   # sin_cargar | cargando | listo | error | deshabilitado
    error_voz: str | None = None
    _voz_id: str | None = None
    _lock_voz: asyncio.Lock | None = None

    def __post_init__(self) -> None:
        if not self.habilitado:
            self.estado = "deshabilitado"

    def iniciar_en_segundo_plano(self) -> None:
        if not self.habilitado or self._loop is not None:
            return
        self._loop = asyncio.ProactorEventLoop() if sys.platform == "win32" else asyncio.new_event_loop()
        self._hilo = threading.Thread(target=self._loop.run_forever, name="qvac", daemon=True)
        self._hilo.start()
        asyncio.run_coroutine_threadsafe(self._iniciar(), self._loop)

    async def _iniciar(self) -> None:
        self.estado = "cargando"
        self._lock = asyncio.Lock()
        try:
            from tetherto.qvac_sdk import Client, load_model
            import tetherto.qvac_sdk.models as modelos

            client = await self._pila.enter_async_context(Client())
            self._transport = client.transport

            def progreso(p: Any) -> None:
                self.progreso_descarga = float(p.percentage)

            t0 = time.perf_counter()
            self._model_id = await load_model(self._transport, model_src=getattr(modelos, self.modelo),
                                              model_config={"ctxSize": 4096}, on_progress=progreso)
            self.estado = "listo"
            log.info("QVAC listo: modelo=%s carga=%.1fs", self.modelo, time.perf_counter() - t0)
            if self.voz_habilitada:  # el modelo de voz se carga después, sin frenar al de texto
                asyncio.get_running_loop().create_task(self._cargar_voz())
            else:
                self.estado_voz = "deshabilitado"
        except Exception as exc:  # noqa: BLE001 - cualquier fallo deja el sistema en modo determinista
            self.estado = "error"
            self.error = f"{type(exc).__name__}: {exc}"
            log.warning("QVAC no disponible, se usará el texto determinista: %s", self.error)

    async def _completar(self, mensajes: list[dict[str, str]], predict: int,
                          timeout_s: float | None = None) -> tuple[str | None, str | None]:
        from tetherto.qvac_sdk import cancel, completion

        assert self._lock is not None
        async with self._lock:
            run = completion(self._transport, model_id=self._model_id, history=mensajes, stream=True,
                             generation_params={"temperature": 0.2, "seed": 7, "predict": predict},
                             capture_thinking=True)
            try:
                final = await asyncio.wait_for(asyncio.shield(run.final), timeout=timeout_s or self.timeout_s)
            except asyncio.TimeoutError:
                try:
                    await cancel(self._transport, request_id=run.request_id)
                except Exception:  # noqa: BLE001
                    pass
                return None, "QVAC excedió el tiempo límite"
            except Exception as exc:  # noqa: BLE001
                log.warning("fallo de QVAC: %s", type(exc).__name__)
                return None, "error de QVAC"
        texto = re.sub(r"<think>.*?</think>", "", final.content_text or "", flags=re.S).strip()
        return texto, None

    async def completar(self, mensajes: list[dict[str, str]], predict: int,
                        timeout_s: float | None = None) -> tuple[str | None, str | None, float]:
        """Llamable desde cualquier loop. Devuelve (texto, motivo_de_fallo, latencia)."""
        if self.estado != "listo" or self._loop is None:
            return None, f"QVAC {self.estado}", 0.0
        t0 = time.perf_counter()
        fut = asyncio.run_coroutine_threadsafe(self._completar(mensajes, predict, timeout_s), self._loop)
        texto, fallo = await asyncio.wrap_future(fut)
        return texto, fallo, round(time.perf_counter() - t0, 2)

    async def redactar(self, tarea: Tarea, base: str, obligatorios: list[str | tuple[str, ...]],
                       extra_numeros: str = "",
                       clave_cache: str | None = None) -> Resultado:
        if clave_cache and clave_cache in self._cache:
            return self._cache[clave_cache]
        mensajes = [
            {"role": "system", "content": tarea.sistema},
            {"role": "user", "content": f"Reescribe:\n{tarea.ejemplo_entrada}\n/no_think"},
            {"role": "assistant", "content": tarea.ejemplo_salida},
            {"role": "user", "content": f"Reescribe:\n{base}\n/no_think"},
        ]
        texto, fallo, latencia = await self.completar(mensajes, tarea.predict)
        if texto is None:
            return Resultado(base, "determinista", fallo)  # sin caché: puede que QVAC aún esté cargando
        texto = " ".join(texto.split())
        motivo = validar(texto, base, tarea, obligatorios, extra_numeros)
        if motivo:
            log.info("texto de QVAC rechazado en tarea %s: %s", tarea.clave, motivo)
            res = Resultado(base, "determinista", f"texto de QVAC rechazado: {motivo}", latencia)
        else:
            res = Resultado(texto, "qvac", None, latencia, self.modelo)
        if clave_cache:
            self._cache[clave_cache] = res
        return res

    def info(self) -> dict[str, Any]:
        return {"habilitado": self.habilitado, "modelo": self.modelo, "estado": self.estado,
                "progreso_descarga": self.progreso_descarga, "error": self.error,
                "voz": {"modelo": self.modelo_voz, "estado": self.estado_voz, "error": self.error_voz}}

    # --- Voz ---------------------------------------------------------------------------------------------
    async def _cargar_voz(self) -> None:
        if self._lock_voz is None:
            self._lock_voz = asyncio.Lock()
        async with self._lock_voz:
            if self.estado_voz in ("listo", "cargando"):
                return
            self.estado_voz, self.error_voz = "cargando", None
            try:
                from tetherto.qvac_sdk import load_model
                import tetherto.qvac_sdk.models as modelos

                t0 = time.perf_counter()
                self._voz_id = await load_model(self._transport, model_src=getattr(modelos, self.modelo_voz),
                                                model_config=CONFIG_PARAKEET if es_parakeet(self.modelo_voz)
                                                else CONFIG_WHISPER)
                self.estado_voz = "listo"
                log.info("QVAC voz lista: modelo=%s carga=%.1fs", self.modelo_voz, time.perf_counter() - t0)
            except Exception as exc:  # noqa: BLE001 - sin voz, el reporte se escribe a mano
                self.estado_voz, self.error_voz = "error", f"{type(exc).__name__}: {exc}"
                log.warning("modelo de voz no disponible: %s", self.error_voz)

    async def _transcribir(self, audio_b64: str, prompt: str | None = None) -> str:
        from tetherto.qvac_sdk import TranscribeRequest, transcribe

        if self.estado_voz != "listo":
            await self._cargar_voz()
        if self.estado_voz != "listo" or self._voz_id is None:
            raise RuntimeError(self.error_voz or "modelo de voz no disponible")
        pedido = {"type": "transcribe", "modelId": self._voz_id, "audioChunk": {"type": "base64", "value": audio_b64}}
        if prompt and not es_parakeet(self.modelo_voz):
            pedido["prompt"] = prompt
        req = TranscribeRequest.model_validate(pedido)
        partes: list[str] = []
        async for r in transcribe(self._transport, req):
            if r.error:
                raise RuntimeError(r.error)
            if r.text:
                partes.append(r.text)
            if r.done:
                break
        return " ".join(" ".join(partes).split())

    async def transcribir(self, audio_b64: str, prompt: str | None = None,
                          timeout_s: float = 90) -> tuple[str | None, str | None, float]:
        """Audio WAV en base64 → texto. Devuelve (texto, motivo_de_fallo, latencia). Llamable desde cualquier loop.
        «prompt» es un texto de contexto para Whisper (vocabulario esperado); no se transcribe."""
        if self.estado != "listo" or self._loop is None:
            return None, f"QVAC {self.estado}", 0.0
        t0 = time.perf_counter()
        fut = asyncio.run_coroutine_threadsafe(self._transcribir(audio_b64, prompt), self._loop)
        try:
            texto = await asyncio.wait_for(asyncio.wrap_future(fut), timeout=timeout_s)
        except asyncio.TimeoutError:
            fut.cancel()
            return None, "la transcripción tardó demasiado", round(time.perf_counter() - t0, 2)
        except Exception as exc:  # noqa: BLE001
            return None, f"no se pudo transcribir ({type(exc).__name__})", round(time.perf_counter() - t0, 2)
        return texto, None, round(time.perf_counter() - t0, 2)

    async def _cerrar_en_loop(self) -> None:
        try:
            if self._transport is not None:
                from tetherto.qvac_sdk import unload_model

                for mid in (self._model_id, self._voz_id):
                    if mid:
                        await unload_model(self._transport, mid)
        except Exception:  # noqa: BLE001
            pass
        await self._pila.aclose()

    async def cerrar(self) -> None:
        if self._loop is None:
            return
        try:
            fut = asyncio.run_coroutine_threadsafe(self._cerrar_en_loop(), self._loop)
            await asyncio.wait_for(asyncio.wrap_future(fut), timeout=10)
        except Exception:  # noqa: BLE001
            pass
        self._loop.call_soon_threadsafe(self._loop.stop)
        if self._hilo:
            self._hilo.join(timeout=5)
