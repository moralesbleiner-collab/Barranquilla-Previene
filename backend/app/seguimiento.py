"""Seguimiento en campo de los planes por zona.

La alcaldía envía a campo el plan de acción de una zona; el equipo de campo lo ejecuta y marca el estado de cada
acción. Lo que se envía es una copia: si después QVAC vuelve a crear el plan (por ejemplo, tras una visita que cambia
los datos), lo que está en campo no cambia hasta que la alcaldía lo vuelva a enviar. Al reenviarlo, las acciones con
el mismo texto conservan su estado y su historial.

Estados de una acción: pendiente, en curso, hecha (con una nota o una foto como evidencia) y bloqueada (con el motivo).
El estado del plan sale de sus acciones: por iniciar, en ejecución, con bloqueos o terminado.
Cada cambio queda en el historial con la fecha (hora de Barranquilla) y quién lo hizo.
"""
from __future__ import annotations

import json
import sqlite3
import threading

ESTADOS = {"pendiente": "Pendiente", "en_curso": "En curso", "hecha": "Hecha", "bloqueada": "Bloqueada"}
ESTADOS_PLAN = {"por_iniciar": "Por iniciar", "en_ejecucion": "En ejecución", "con_bloqueos": "Con bloqueos",
                "terminado": "Terminado"}
# Lo que se ejecuta en campo: las etapas con plazo y el trabajo con la comunidad. El objetivo y la medición van como
# contexto del plan.
SECCIONES_CAMPO = ("PRIMEROS 3 MESES", "DE 3 A 12 MESES", "DE 1 A 3 AÑOS", "CON LA COMUNIDAD")
MAX_FOTOS_TAREA = 6


def acciones_de(plan: dict) -> list[tuple[str, str]]:
    """(sección, texto) de las acciones que se mandarían a campo con este plan, en orden."""
    return [(s["titulo"], x["texto"]) for s in plan["secciones"] if s["titulo"] in SECCIONES_CAMPO for x in s["puntos"]]


class CambioNoValido(ValueError):
    """Un cambio de estado que no cumple las reglas (mensaje para la persona)."""


def estado_plan(estados: list[str]) -> str:
    if estados and all(e == "hecha" for e in estados):
        return "terminado"
    if "bloqueada" in estados:
        return "con_bloqueos"
    if any(e in ("en_curso", "hecha") for e in estados):
        return "en_ejecucion"
    return "por_iniciar"


class Seguimiento:
    def __init__(self, con: sqlite3.Connection, lock: threading.Lock):
        self._con, self._lock = con, lock
        with self._lock, self._con:
            self._con.executescript("""
                CREATE TABLE IF NOT EXISTS planes_campo (
                    zona TEXT PRIMARY KEY, version INTEGER, enviado_en TEXT, enviado_por TEXT, plan TEXT);
                CREATE TABLE IF NOT EXISTS tareas_campo (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, zona TEXT, version INTEGER, vigente INTEGER, orden INTEGER,
                    seccion TEXT, texto TEXT, responsable TEXT, evidencia TEXT, estado TEXT, nota TEXT,
                    actualizado_en TEXT, actualizado_por TEXT);
                CREATE TABLE IF NOT EXISTS historial_campo (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, tarea INTEGER, zona TEXT, fecha TEXT, estado TEXT,
                    nota TEXT, fotos INTEGER, por TEXT);
                CREATE TABLE IF NOT EXISTS fotos_tarea (
                    tarea INTEGER, n INTEGER, jpeg BLOB, ancho INTEGER, alto INTEGER, subida_en TEXT,
                    PRIMARY KEY (tarea, n));
                CREATE INDEX IF NOT EXISTS ix_tareas_zona ON tareas_campo (zona, vigente);
                CREATE INDEX IF NOT EXISTS ix_historial_zona ON historial_campo (zona);
            """)

    # --- La alcaldía envía el plan ------------------------------------------------------------------------------

    def enviar(self, zona: str, plan: dict, por: str, ahora: str) -> dict:
        """Copia el plan de acción a campo. `plan` trae el plan de la zona (secciones con puntos y lo de la guía)."""
        nuevas = [(s["titulo"], x) for s in plan["secciones"] if s["titulo"] in SECCIONES_CAMPO for x in s["puntos"]]
        # (mismo filtro que acciones_de: así «al día» compara exactamente lo que se enviaría)
        if not nuevas:
            raise CambioNoValido("El plan de esta zona no tiene acciones para ejecutar en campo.")
        with self._lock, self._con:
            fila = self._con.execute("SELECT version FROM planes_campo WHERE zona = ?", (zona,)).fetchone()
            version = (fila[0] if fila else 0) + 1
            previas = {r["texto"]: r["id"] for r in self._con.execute(
                "SELECT id, texto FROM tareas_campo WHERE zona = ? AND vigente = 1", (zona,))}
            self._con.execute("UPDATE tareas_campo SET vigente = 0 WHERE zona = ?", (zona,))
            for orden, (seccion, x) in enumerate(nuevas):
                datos = (version, orden, seccion, x.get("responsable"), x.get("evidencia"))
                if (tid := previas.pop(x["texto"], None)) is not None:  # misma acción: conserva estado e historial
                    self._con.execute("UPDATE tareas_campo SET version = ?, vigente = 1, orden = ?, seccion = ?, "
                                      "responsable = ?, evidencia = ? WHERE id = ?", (*datos, tid))
                else:
                    self._con.execute(
                        "INSERT INTO tareas_campo (zona, version, vigente, orden, seccion, texto, responsable, evidencia,"
                        " estado, nota, actualizado_en, actualizado_por) VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'pendiente', "
                        "'', ?, ?)", (zona, version, orden, seccion, x["texto"], x.get("responsable"),
                                      x.get("evidencia"), ahora, por))
            self._con.execute(
                "INSERT INTO planes_campo (zona, version, enviado_en, enviado_por, plan) VALUES (?, ?, ?, ?, ?) "
                "ON CONFLICT(zona) DO UPDATE SET version = excluded.version, enviado_en = excluded.enviado_en, "
                "enviado_por = excluded.enviado_por, plan = excluded.plan",
                (zona, version, ahora, por, json.dumps(plan, ensure_ascii=False)))
            self._con.execute("INSERT INTO historial_campo (tarea, zona, fecha, estado, nota, fotos, por) "
                              "VALUES (NULL, ?, ?, 'enviado', ?, 0, ?)",
                              (zona, ahora, f"Versión {version} enviada a campo", por))
        return self.plan(zona)

    # --- Consultas ----------------------------------------------------------------------------------------------

    def _tareas(self, zona: str | None = None) -> list[dict]:
        sql = ("SELECT t.*, (SELECT COUNT(*) FROM fotos_tarea f WHERE f.tarea = t.id) AS fotos FROM tareas_campo t "
               "WHERE vigente = 1" + (" AND zona = ?" if zona else "") + " ORDER BY zona, orden")
        with self._lock:
            return [dict(r) for r in self._con.execute(sql, (zona,) if zona else ())]

    def _resumen(self, fila: sqlite3.Row, tareas: list[dict]) -> dict:
        estados = [t["estado"] for t in tareas]
        plan = json.loads(fila["plan"])
        e = estado_plan(estados)
        return {"zona": fila["zona"], "nombre": plan.get("nombre_zona"), "tipo": plan.get("tipo"),
                "version": fila["version"], "enviado_en": fila["enviado_en"], "enviado_por": fila["enviado_por"],
                "opcion": plan.get("opcion"), "nombre_opcion": plan.get("nombre_opcion"),
                "estado": e, "estado_nombre": ESTADOS_PLAN[e], "total": len(estados),
                "conteo": {k: estados.count(k) for k in ESTADOS},
                "ultimo_cambio": max((t["actualizado_en"] for t in tareas), default=fila["enviado_en"])}

    def planes(self) -> list[dict]:
        with self._lock:
            filas = self._con.execute("SELECT * FROM planes_campo ORDER BY zona").fetchall()
        por_zona: dict[str, list[dict]] = {}
        for t in self._tareas():
            por_zona.setdefault(t["zona"], []).append(t)
        return [self._resumen(f, por_zona.get(f["zona"], [])) for f in filas]

    def acciones_vigentes(self) -> dict[str, list[tuple[str, str]]]:
        """(sección, texto) de las acciones que hoy tiene campo, por zona y en orden."""
        out: dict[str, list[tuple[str, str]]] = {}
        for t in self._tareas():
            out.setdefault(t["zona"], []).append((t["seccion"], t["texto"]))
        return out

    def plan(self, zona: str) -> dict | None:
        with self._lock:
            fila = self._con.execute("SELECT * FROM planes_campo WHERE zona = ?", (zona,)).fetchone()
            historial = [dict(r) for r in self._con.execute(
                "SELECT h.*, t.texto FROM historial_campo h LEFT JOIN tareas_campo t ON t.id = h.tarea "
                "WHERE h.zona = ? ORDER BY h.id DESC LIMIT 200", (zona,))]
        if fila is None:
            return None
        tareas = self._tareas(zona)
        return {**self._resumen(fila, tareas), "plan": json.loads(fila["plan"]), "tareas": tareas,
                "historial": historial}

    def tarea(self, tarea_id: int) -> dict | None:
        with self._lock:
            r = self._con.execute("SELECT * FROM tareas_campo WHERE id = ?", (tarea_id,)).fetchone()
        return dict(r) if r else None

    def foto(self, tarea_id: int, n: int) -> bytes | None:
        with self._lock:
            r = self._con.execute("SELECT jpeg FROM fotos_tarea WHERE tarea = ? AND n = ?", (tarea_id, n)).fetchone()
        return r[0] if r else None

    # --- Campo actualiza una acción -----------------------------------------------------------------------------

    def actualizar(self, tarea_id: int, estado: str, nota: str, fotos: list[tuple[bytes, int, int]], por: str,
                   ahora: str) -> dict:
        if estado not in ESTADOS:
            raise CambioNoValido("Estado desconocido.")
        t = self.tarea(tarea_id)
        if t is None or not t["vigente"]:
            raise LookupError("Acción no encontrada o reemplazada por una versión nueva del plan.")
        with self._lock:
            ya = self._con.execute("SELECT COUNT(*) FROM fotos_tarea WHERE tarea = ?", (tarea_id,)).fetchone()[0]
        if ya + len(fotos) > MAX_FOTOS_TAREA:
            raise CambioNoValido(f"Cada acción admite hasta {MAX_FOTOS_TAREA} fotos; ya tiene {ya}.")
        if estado == "bloqueada" and not nota:
            raise CambioNoValido("Para marcarla bloqueada, escribe qué la está frenando.")
        if estado == "hecha" and not nota and not fotos and not ya:
            pide = f" (la guía pide: {t['evidencia'].lower()})" if t["evidencia"] else ""
            raise CambioNoValido(f"Para marcarla hecha, agrega una nota o una foto como evidencia{pide}.")
        if estado == t["estado"] and not nota and not fotos:
            raise CambioNoValido("No hay cambios para guardar.")
        with self._lock, self._con:
            for k, (jpeg, ancho, alto) in enumerate(fotos, start=ya + 1):
                self._con.execute("INSERT INTO fotos_tarea (tarea, n, jpeg, ancho, alto, subida_en) VALUES (?,?,?,?,?,?)",
                                  (tarea_id, k, jpeg, ancho, alto, ahora))
            self._con.execute("UPDATE tareas_campo SET estado = ?, nota = ?, actualizado_en = ?, actualizado_por = ? "
                              "WHERE id = ?", (estado, nota or t["nota"], ahora, por, tarea_id))
            self._con.execute("INSERT INTO historial_campo (tarea, zona, fecha, estado, nota, fotos, por) "
                              "VALUES (?, ?, ?, ?, ?, ?, ?)", (tarea_id, t["zona"], ahora, estado, nota, len(fotos), por))
        return next(x for x in self._tareas(t["zona"]) if x["id"] == tarea_id)
