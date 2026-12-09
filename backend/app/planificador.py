"""El modelo QVAC crea el plan: para cada zona elige una de las opciones admisibles y explica por qué.

Reparto del trabajo (ver plan.py):
- el programa simula las opciones con el modelo de riesgo y descarta las que incumplen las reglas de seguridad;
- QVAC (Qwen3 1.7B, corre en este equipo) recibe el diagnóstico de la zona y la tabla de opciones admisibles,
  elige una letra y da su razón;
- el programa verifica la respuesta: la letra debe ser una opción admisible y la razón no puede traer cifras que
  no estén en la tabla, promesas ni exageraciones. Si la letra no vale, decide la regla. Si la razón no pasa, se
  conserva la elección de QVAC y se muestra una razón de plantilla, con el motivo a la vista.

Las decisiones se guardan en disco (reportes/plan_qvac.json) con una llave que depende del texto exacto que vio el
modelo: si los datos de la zona cambian (por ejemplo, tras una visita de campo), la llave cambia y QVAC vuelve a
decidir esa zona. La creación corre en segundo plano; mientras tanto el plan se sirve con la regla.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import threading
from datetime import datetime
from pathlib import Path
from typing import Any, Callable
from zoneinfo import ZoneInfo

from . import narrador as N
from .carga import NOMBRE_TIPO
from .plan import MEDIDAS, Decision, Opcion, Plan, PlanZona, plural, preferida, recomponer

log = logging.getLogger("previene.planificador")
VERSION_PROMPT = "plan-v4"
BOGOTA = ZoneInfo("America/Bogota")

SISTEMA = (
    "Eres el planificador de la oficina de gestión del riesgo de Barranquilla. Para una zona recibes un diagnóstico "
    "y varias opciones de intervención ya simuladas con el modelo de riesgo. Todas cumplen las reglas de seguridad y "
    "la Ley 1523 de 2012. Eliges UNA opción.\n"
    "Criterios, en este orden:\n"
    "1. Proteger la vida: la opción que saque de riesgo crítico a más personas, sobre todo vulnerables.\n"
    "2. Presupuesto limitado: compara el costo en 10 años; no elijas una opción que cueste más del doble que otra "
    "si no saca de riesgo crítico a más personas.\n"
    "3. Si sigue el empate, la que baje de nivel a más inmuebles en riesgo.\n"
    "Responde exactamente con dos líneas y nada más:\n"
    "OPCION: <letra>\n"
    "RAZON: <una o dos frases que comparen la opción elegida con las demás usando solo cifras de la tabla>"
)
EJEMPLO_ENTRADA = (
    "Zona ZX-09 (inundación). 300 inmuebles, 900 personas.\n"
    "Hoy: 4 inmuebles críticos (14 personas, 5 vulnerables) y 20 en riesgo alto. Construcciones nuevas: 3.\n"
    "Todas las opciones sacan de riesgo crítico a las mismas 14 personas.\n"
    "Opciones:\n"
    "A) Mitigar: limpieza del cauce y mejoramiento de viviendas. Críticos que quedan: 0. Personas que salen de riesgo "
    "crítico: 14 (5 vulnerables). Inmuebles que bajan de nivel: 22. Hogares trasladados: 0. Costo en 10 años: 1.220 "
    "millones (inversión 420 millones y 80 millones al año). Es la más barata en 10 años; no traslada hogares.\n"
    "B) Obra mayor: canalizar 500 m del cauce y mejorar viviendas. Críticos que quedan: 0. Personas que salen de "
    "riesgo crítico: 14 (5 vulnerables). Inmuebles que bajan de nivel: 40. Hogares trasladados: 0. Costo en 10 años: "
    "9.000 millones (inversión 9.000 millones y 0 millones al año). Es la que más inmuebles baja de nivel; no traslada "
    "hogares."
)
EJEMPLO_SALIDA = (
    "OPCION: A\n"
    "RAZON: Las dos sacan de riesgo crítico a las 14 personas; A cuesta 1.220 millones en 10 años y B 9.000, más del "
    "doble, aunque B baja de nivel a 40 inmuebles en vez de 22."
)
# Para validar la razón: límite de largo y palabras vigiladas (las del sistema también valen).
TAREA = N.Tarea("planificar", SISTEMA, EJEMPLO_ENTRADA, EJEMPLO_SALIDA, max_absoluto=480, predict=200)
_RE_OPCION = re.compile(r"OPCI[OÓ]N\s*:?\s*\**\s*\(?([A-H])\b", re.IGNORECASE)
_RE_RAZON = re.compile(r"RAZ[OÓ]N\s*:?\s*\**\s*(.+)", re.IGNORECASE | re.DOTALL)
_RE_MAS_BARATA = re.compile(r"m[aá]s (econ[oó]mic|barat)|menor costo|m[aá]s bajo costo|cuesta menos que (las|todas)",
                            re.IGNORECASE)


def _millones(cop: float) -> str:
    return f"{round(cop / 1e6):,}".replace(",", ".")


def _admisibles(z: PlanZona) -> list[Opcion]:
    return [o for o in z.opciones if not o.descartada_por]


def rotulos(o: Opcion, ops: list[Opcion]) -> list[str]:
    """Hechos comparativos verificados por el programa, para que el modelo no tenga que calcularlos."""
    if len(ops) < 2:
        return []
    r = []
    if o.costo_horizonte_cop == min(x.costo_horizonte_cop for x in ops):
        r.append("es la más barata en 10 años")
    if o.metricas["bajan_de_nivel"] == max(x.metricas["bajan_de_nivel"] for x in ops):
        r.append("es la que más inmuebles baja de nivel")
    if len({x.metricas["personas_que_salen"] for x in ops}) > 1 and \
            o.metricas["personas_que_salen"] == max(x.metricas["personas_que_salen"] for x in ops):
        r.append("es la que más personas saca de riesgo crítico")
    if o.metricas["hogares_reubicados"] == 0:
        r.append("no traslada hogares")
    return r


def texto_zona(z: PlanZona) -> str:
    """Lo que ve el modelo: diagnóstico y opciones admisibles, solo cifras calculadas por el programa."""
    g = z.diagnostico
    ops = _admisibles(z)
    lineas = [
        f"Zona {z.zona.id} ({NOMBRE_TIPO[z.zona.tipo].lower()}). {g['inmuebles']} inmuebles, {g['personas']} personas.",
        f"Hoy: {plural(g['criticos'], 'inmueble crítico', 'inmuebles críticos')} ({g['personas_en_criticos']} personas, "
        f"{g['vulnerables_en_criticos']} vulnerables) y {g['altos']} en riesgo alto. Construcciones nuevas: "
        f"{g['construcciones_nuevas']}.",
    ]
    personas = {o.metricas["personas_que_salen"] for o in ops}
    if len(ops) > 1 and len(personas) == 1:
        p = personas.pop()
        lineas.append(f"Todas las opciones sacan de riesgo crítico a las mismas {p} personas." if p
                      else "Ninguna opción cambia el riesgo crítico: la zona no tiene inmuebles críticos.")
    lineas.append("Opciones:")
    for o in ops:
        m = o.metricas
        r = rotulos(o, ops)
        lineas.append(
            f"{o.letra}) {o.nombre}. Críticos que quedan: {m['criticos_quedan']}. Personas que salen de riesgo crítico: "
            f"{m['personas_que_salen']} ({m['vulnerables_que_salen']} vulnerables). Inmuebles que bajan de nivel: "
            f"{m['bajan_de_nivel']}. Hogares trasladados: {m['hogares_reubicados']}. Costo en 10 años: "
            f"{_millones(o.costo_horizonte_cop)} millones (inversión {_millones(o.costo_cop)} millones y "
            f"{_millones(o.costo_anual_cop)} millones al año)." + (f" {'; '.join(r).capitalize()}." if r else ""))
    return "\n".join(lineas)


def afirmacion_falsa(razon: str, o: Opcion, ops: list[Opcion]) -> str | None:
    """Revisa lo que el programa puede comprobar de la razón. Devuelve la afirmación falsa o None."""
    if _RE_MAS_BARATA.search(razon):
        if o.costo_cop > min(x.costo_cop for x in ops) and \
                o.costo_horizonte_cop > min(x.costo_horizonte_cop for x in ops):
            return "dice que la opción elegida es la más económica y no lo es"
    return None


def parsear(texto: str) -> tuple[str | None, str]:
    """(letra, razón) de la respuesta del modelo; letra None si no se reconoce."""
    texto = re.sub(r"<think>.*?</think>", "", texto or "", flags=re.S).strip()
    m = _RE_OPCION.search(texto)
    r = _RE_RAZON.search(texto)
    razon = " ".join(r.group(1).split()).strip(' "*') if r else ""
    return (m.group(1).upper() if m else None), razon


def razon_plantilla(z: PlanZona, codigo: str) -> str:
    o = z.opcion(codigo)
    ops = _admisibles(z)
    texto = f"QVAC eligió la opción {o.letra}: {o.nombre[:1].lower() + o.nombre[1:]}."
    r = rotulos(o, ops)
    if r:
        texto += f" Frente a las otras {len(ops) - 1}, {', '.join(r)}."
    return texto


async def decidir(motor: N.MotorQVAC, z: PlanZona) -> tuple[Decision, str | None] | None:
    """Pide a QVAC la decisión de una zona: (decisión, código de la opción elegida o None si decide la regla).
    None si QVAC no respondió (se reintenta más tarde)."""
    ops = _admisibles(z)
    admisibles = {o.letra: o for o in ops}
    base = texto_zona(z)
    if len(admisibles) == 1:  # no hay nada que elegir: lo dice la regla, sin gastar al modelo
        unica = ops[0]
        return Decision("regla", unica.por_que, "regla", motivo="Solo una opción cumple las reglas de seguridad."), None
    mensajes = [
        {"role": "system", "content": SISTEMA},
        {"role": "user", "content": f"{EJEMPLO_ENTRADA}\n/no_think"},
        {"role": "assistant", "content": EJEMPLO_SALIDA},
        {"role": "user", "content": f"{base}\n/no_think"},
    ]
    texto, fallo, latencia = await motor.completar(mensajes, TAREA.predict)
    if texto is None:
        return None
    letra, razon = parsear(texto)
    if letra not in admisibles:
        log.info("QVAC eligió una opción no válida en %s: %r", z.zona.id, texto[:120])
        return Decision("regla", "", "regla", latencia_s=latencia,
                        motivo=f"QVAC respondió una opción no válida ({letra or 'sin letra'}); decidió la regla."), None
    o = admisibles[letra]
    falsa = afirmacion_falsa(razon, o, ops)
    if falsa:  # una justificación falsa delata una elección confundida: no se acepta
        log.info("QVAC justificó con una afirmación falsa en %s: %s", z.zona.id, razon[:160])
        return Decision("regla", "", "regla", latencia_s=latencia,
                        motivo=f"QVAC eligió la opción {letra}, pero {falsa}; decidió la regla."), None
    contexto = "\n".join([SISTEMA, base, *(x.por_que for x in ops)])  # palabras que ya usa el programa
    motivo = N.validar(razon, contexto, TAREA, obligatorios=[])
    if motivo:
        return Decision("qvac", razon_plantilla(z, o.codigo), "plantilla", motor.modelo, latencia,
                        motivo=f"La razón de QVAC no pasó la validación ({motivo}); se muestra una de plantilla."), o.codigo
    return Decision("qvac", razon, "qvac", motor.modelo, latencia), o.codigo


class CreadorPlan:
    """Corre en segundo plano: espera a QVAC y le pide decidir cada zona, en el orden del plan."""

    def __init__(self, motor: N.MotorQVAC, ruta: Path | str | None = None):
        self.motor = motor
        self.ruta = Path(ruta) if ruta else None
        self.estado = "esperando_qvac"
        self.zona_actual: str | None = None
        self.terminado: str | None = None
        self.error: str | None = None
        self._cache: dict[str, dict] = self._leer()
        self._lock = threading.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._evento: asyncio.Event | None = None
        self._forzar = False

    # --- caché en disco ---
    def _leer(self) -> dict[str, dict]:
        if self.ruta and self.ruta.exists():
            try:
                return json.loads(self.ruta.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                log.warning("no se pudo leer %s; se empieza de cero", self.ruta)
        return {}

    def _guardar(self) -> None:
        if not self.ruta:
            return
        self.ruta.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.ruta.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._cache, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.ruta)

    def llave(self, z: PlanZona) -> str:
        crudo = f"{VERSION_PROMPT}|{self.motor.modelo}|{texto_zona(z)}"
        return hashlib.sha256(crudo.encode("utf-8")).hexdigest()[:20]

    def aplicar_cache(self, plan: Plan) -> int:
        """Aplica las decisiones ya tomadas por QVAC (mismos datos, mismo modelo). Devuelve cuántas aplicó."""
        n = 0
        for z in plan.zonas:
            g = self._cache.get(self.llave(z))
            if g and g.get("por") == "regla":
                z.decision.motivo = g.get("motivo")
            if not g or g.get("por") != "qvac":
                continue
            o = z.opcion(g["codigo"])
            if o is None or o.descartada_por:
                continue
            z.elegir(o.codigo, Decision("qvac", g["razon"], g["razon_de"], g.get("modelo"), g.get("latencia_s"),
                                        g.get("motivo")))
            n += 1
        if n:
            recomponer(plan)
        return n

    # --- ciclo en segundo plano ---
    def despertar(self, forzar: bool = False) -> None:
        """Pide (re)crear el plan. Se puede llamar desde cualquier hilo."""
        if forzar:
            with self._lock:
                self._forzar = True
        if self._loop and self._evento:
            self._loop.call_soon_threadsafe(self._evento.set)

    async def bucle(self, obtener_plan: Callable[[], Plan]) -> None:
        self._loop = asyncio.get_running_loop()
        self._evento = asyncio.Event()
        self._evento.set()
        while True:
            await self._evento.wait()
            self._evento.clear()
            try:
                while self.motor.estado in ("sin_iniciar", "cargando"):
                    self.estado = "esperando_qvac"
                    await asyncio.sleep(2)
                if self.motor.estado != "listo":
                    self.estado = "sin_qvac"
                    continue
                await self._crear(obtener_plan)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - el plan de la regla sigue sirviéndose
                self.estado, self.error = "error", f"{type(exc).__name__}: {exc}"
                log.exception("fallo creando el plan con QVAC")

    async def _crear(self, obtener_plan: Callable[[], Plan]) -> None:
        with self._lock:
            forzar, self._forzar = self._forzar, False
        plan = await asyncio.to_thread(obtener_plan)
        self.estado, self.error = "creando", None
        cambio = False
        for z in plan.zonas:
            llave = self.llave(z)
            if not forzar and z.decision.por == "qvac":
                continue
            if not forzar and self._cache.get(llave, {}).get("por") == "regla":
                continue  # QVAC ya miró esta zona y no hubo nada que elegir (o eligió mal): no insistir
            self.zona_actual = z.zona.id
            r = await decidir(self.motor, z)
            if r is None:  # QVAC no respondió a tiempo: se deja la regla y se sigue
                continue
            if await asyncio.to_thread(obtener_plan) is not plan:
                self.despertar()  # los datos cambiaron mientras tanto (visita de campo): empezar de nuevo
                break
            cambio = self._aplicar(plan, z, *r) or cambio
        self.zona_actual = None
        self.estado = "listo"
        self.terminado = datetime.now(BOGOTA).isoformat(timespec="seconds")
        if cambio:
            log.info("plan creado con QVAC")

    def _aplicar(self, plan: Plan, z: PlanZona, dec: Decision, codigo: str | None) -> bool:
        """Aplica la decisión a la zona (o la regla, si QVAC no eligió bien) y la guarda. True si decidió QVAC."""
        if codigo:
            z.elegir(codigo, dec)
        else:
            o = preferida(z.opciones)
            z.elegir(o.codigo, Decision("regla", o.por_que, "regla", latencia_s=dec.latencia_s, motivo=dec.motivo))
        recomponer(plan)
        self._cache[self.llave(z)] = {
            "zona": z.zona.id, "por": dec.por, "codigo": z.elegida, "razon": z.decision.razon,
            "razon_de": z.decision.razon_de, "modelo": dec.modelo, "latencia_s": dec.latencia_s, "motivo": dec.motivo,
            "fecha": datetime.now(BOGOTA).isoformat(timespec="seconds")}
        self._guardar()
        return bool(codigo)

    async def decidir_zona(self, plan: Plan, z: PlanZona) -> bool:
        """Pide a QVAC, ahora, la decisión de una sola zona (botón «Decidir con QVAC»). False si no respondió."""
        r = await decidir(self.motor, z)
        if r is None:
            return False
        self._aplicar(plan, z, *r)
        return True

    def info(self, plan: Plan | None = None) -> dict:
        d: dict[str, Any] = {"estado": self.estado, "zona_actual": self.zona_actual, "terminado": self.terminado,
                             "error": self.error, "modelo": self.motor.modelo, "qvac": self.motor.estado}
        if plan is not None:
            d["zonas"] = len(plan.zonas)
            d["por_qvac"] = sum(1 for z in plan.zonas if z.decision.por == "qvac")
            d["por_regla"] = d["zonas"] - d["por_qvac"]
            d["medidas"] = {MEDIDAS[k]: sum(1 for z in plan.zonas if z.medida == k) for k in MEDIDAS}
        return d


def ruta_defecto(raiz: Path) -> Path:
    return Path(os.environ.get("PREVIENE_PLAN_QVAC") or raiz / "reportes" / "plan_qvac.json")
