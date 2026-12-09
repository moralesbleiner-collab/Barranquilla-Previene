"""Roles, bitácora de accesos y visitas de campo (Ley 1581 de 2012: acceso restringido y trazable).

Roles:
- consulta pública: sin clave. Solo ve agregados por zona o barrio (nunca datos de un inmueble ni de un hogar).
- funcionario: entra con una clave y recibe una sesión de 8 horas. Ve inmuebles, la priorización y los hogares
  minimizados (conteos, grupo SISBÉN, tenencia, canal, consentimiento y teléfono enmascarado). Cada consulta a un
  inmueble o a datos de hogares queda en la bitácora.

La clave se define con PREVIENE_CLAVE_FUNCIONARIO. Si no está definida se usa la clave de demostración
CLAVE_DEMO (valor de prueba documentado en el README; no usar en producción).

Visitas de campo: un funcionario registra desde el celular lo que observó (estado estructural, material, muro,
señales de riesgo). La visita actualiza el inmueble y el riesgo se recalcula. Las notas pasan por el mismo filtro
que borra datos personales de los reportes ciudadanos.
"""
from __future__ import annotations

import os
import secrets
import sqlite3
import threading
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ZONA_HORARIA = ZoneInfo("America/Bogota")
CLAVE_DEMO = "previene-demo-2026"
DURACION_SESION_S = 8 * 3600
ROLES = {
    "publico": "Consulta pública: agregados por zona y barrio.",
    "funcionario": "Funcionario de gestión del riesgo: inmuebles, priorización, hogares minimizados, visitas.",
}
ESTADOS_ESTRUCTURALES = ("Bueno", "Regular", "Malo")
MATERIALES = ("Bloque/concreto", "Mixto", "Bahareque", "Madera", "Materiales recuperados")
SENALES = ("grietas", "humedad", "inclinacion", "socavacion", "construccion_nueva")


def clave_funcionario() -> str:
    return os.environ.get("PREVIENE_CLAVE_FUNCIONARIO") or CLAVE_DEMO


def clave_es_demo() -> bool:
    return not os.environ.get("PREVIENE_CLAVE_FUNCIONARIO")


class Sesiones:
    def __init__(self):
        self._sesiones: dict[str, tuple[str, float]] = {}
        self._lock = threading.Lock()

    def crear(self, clave: str) -> dict | None:
        if not secrets.compare_digest(clave.encode(), clave_funcionario().encode()):
            return None
        token = secrets.token_urlsafe(24)
        expira = time.time() + DURACION_SESION_S
        with self._lock:
            self._sesiones[token] = ("funcionario", expira)
        return {"token": token, "rol": "funcionario",
                "expira": datetime.fromtimestamp(expira, ZONA_HORARIA).isoformat(timespec="seconds")}

    def rol(self, token: str | None) -> str:
        if not token:
            return "publico"
        with self._lock:
            s = self._sesiones.get(token)
            if s is None:
                return "publico"
            if s[1] < time.time():
                del self._sesiones[token]
                return "publico"
            return s[0]

    def cerrar(self, token: str) -> None:
        with self._lock:
            self._sesiones.pop(token, None)


class Operacion:
    """SQLite con la bitácora de accesos, las visitas de campo y las notificaciones simuladas."""

    def __init__(self, ruta: str | Path):
        self.ruta = str(ruta)
        if self.ruta != ":memory:":
            Path(self.ruta).parent.mkdir(parents=True, exist_ok=True)
        self._con = sqlite3.connect(self.ruta, check_same_thread=False)
        self._con.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock, self._con:
            self._con.executescript("""
                CREATE TABLE IF NOT EXISTS bitacora (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT, rol TEXT, accion TEXT, recurso TEXT);
                CREATE TABLE IF NOT EXISTS visitas (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, id_inmueble TEXT, fecha TEXT, estado_estructural TEXT,
                    material TEXT, muro_contencion INTEGER, senales TEXT, notas TEXT, datos_retirados INTEGER,
                    puntaje_antes REAL, nivel_antes TEXT, creada_en TEXT);
                CREATE TABLE IF NOT EXISTS notificaciones (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT, zona TEXT, motivo TEXT, directos INTEGER,
                    sin_consentimiento INTEGER, por_canal TEXT);
            """)

    @staticmethod
    def ahora() -> str:
        return datetime.now(ZONA_HORARIA).isoformat(timespec="seconds")

    def registrar(self, rol: str, accion: str, recurso: str) -> None:
        with self._lock, self._con:
            self._con.execute("INSERT INTO bitacora (fecha, rol, accion, recurso) VALUES (?, ?, ?, ?)",
                              (self.ahora(), rol, accion, recurso))

    def bitacora(self, limite: int = 200) -> list[dict]:
        with self._lock:
            filas = self._con.execute("SELECT * FROM bitacora ORDER BY id DESC LIMIT ?", (limite,)).fetchall()
        return [dict(f) for f in filas]

    # Visitas
    def crear_visita(self, **v) -> dict:
        v = {**v, "creada_en": self.ahora()}
        with self._lock, self._con:
            cur = self._con.execute(
                "INSERT INTO visitas (id_inmueble, fecha, estado_estructural, material, muro_contencion, senales, "
                "notas, datos_retirados, puntaje_antes, nivel_antes, creada_en) VALUES (:id_inmueble, :fecha, "
                ":estado_estructural, :material, :muro_contencion, :senales, :notas, :datos_retirados, "
                ":puntaje_antes, :nivel_antes, :creada_en)", v)
        return {"id": cur.lastrowid, **v}

    def visitas(self, id_inmueble: str | None = None) -> list[dict]:
        with self._lock:
            if id_inmueble:
                filas = self._con.execute("SELECT * FROM visitas WHERE id_inmueble = ? ORDER BY id", (id_inmueble,))
            else:
                filas = self._con.execute("SELECT * FROM visitas ORDER BY id")
            out = [dict(f) for f in filas.fetchall()]
        for v in out:
            v["senales"] = [s for s in (v["senales"] or "").split(",") if s]
            v["muro_contencion"] = None if v["muro_contencion"] is None else bool(v["muro_contencion"])
        return out

    # Notificaciones simuladas
    def registrar_notificacion(self, zona: str, motivo: str, directos: int, sin_consentimiento: int,
                               por_canal: dict) -> None:
        with self._lock, self._con:
            self._con.execute(
                "INSERT INTO notificaciones (fecha, zona, motivo, directos, sin_consentimiento, por_canal) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (self.ahora(), zona, motivo, directos, sin_consentimiento,
                 ", ".join(f"{k}: {v}" for k, v in sorted(por_canal.items()))))

    def notificaciones(self, limite: int = 50) -> list[dict]:
        with self._lock:
            filas = self._con.execute("SELECT * FROM notificaciones ORDER BY id DESC LIMIT ?", (limite,)).fetchall()
        return [dict(f) for f in filas]


def aplicar_visitas(inmuebles: list, visitas: list[dict]) -> None:
    """La última visita de cada inmueble actualiza lo observado en campo."""
    from datetime import date
    por_id = {i.id: i for i in inmuebles}
    for v in visitas:  # en orden de creación: la última gana
        i = por_id.get(v["id_inmueble"])
        if i is None:
            continue
        if v["estado_estructural"]:
            i.estado_estructural = v["estado_estructural"]
            if "estado_faltante" in i.marcas:
                i.marcas.remove("estado_faltante")
        if v["material"]:
            i.material = v["material"]
            if "material_faltante" in i.marcas:
                i.marcas.remove("material_faltante")
        if v["muro_contencion"] is not None and i.tipo_amenaza == "deslizamiento":
            i.muro_contencion = v["muro_contencion"]
        i.fecha_ultima_visita = date.fromisoformat(v["fecha"][:10])
        if "sin_visita" in i.marcas:
            i.marcas.remove("sin_visita")
        if "actualizado_en_campo" not in i.marcas:
            i.marcas.append("actualizado_en_campo")
