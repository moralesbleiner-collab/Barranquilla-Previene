"""Roles, bitácora de accesos y visitas de campo (Ley 1581 de 2012: acceso restringido y trazable).

Roles:
- consulta pública: sin clave. Solo ve agregados por zona o barrio (nunca datos de un inmueble ni de un hogar).
- funcionario: entra con una clave y recibe una sesión de 8 horas. Ve inmuebles, la priorización y los hogares
  minimizados (conteos, grupo SISBÉN, tenencia, canal, consentimiento y teléfono enmascarado). Cada consulta a un
  inmueble o a datos de hogares queda en la bitácora.
- campo: el equipo de campo entra con su propia clave y su nombre. Ve los planes que la alcaldía le envió, marca el
  estado de cada acción y registra visitas. De los inmuebles ve lo necesario para ubicarlos y visitarlos (sin datos
  de hogares: ni SISBÉN, ni tenencia, ni teléfono).

Las claves se definen con PREVIENE_CLAVE_FUNCIONARIO y PREVIENE_CLAVE_CAMPO. Si ninguna está definida se usan las
claves de demostración CLAVE_DEMO y CLAVE_DEMO_CAMPO (valores de prueba documentados en el README; no usar en
producción). Si solo se define la del funcionario, la de campo de demostración no sirve.

Visitas de campo: el equipo de campo registra desde el celular lo que observó (estado estructural, material, muro,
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

from .alertas_notificaciones import Almacen as AlmacenAlertas
from .seguimiento import Seguimiento

ZONA_HORARIA = ZoneInfo("America/Bogota")
CLAVE_DEMO = "previene-demo-2026"
CLAVE_DEMO_CAMPO = "campo-demo-2026"
DURACION_SESION_S = 8 * 3600
ROLES = {
    "publico": "Consulta pública: agregados por zona y barrio.",
    "funcionario": "Alcaldía (gestión del riesgo): inmuebles, priorización, hogares minimizados, planes por zona.",
    "campo": "Equipo de campo: ejecuta los planes enviados por la alcaldía, marca el avance y registra visitas.",
}
ESTADOS_ESTRUCTURALES = ("Bueno", "Regular", "Malo")
MATERIALES = ("Bloque/concreto", "Mixto", "Bahareque", "Madera", "Materiales recuperados")
SENALES = ("grietas", "humedad", "inclinacion", "socavacion", "construccion_nueva")


def clave_funcionario() -> str:
    return os.environ.get("PREVIENE_CLAVE_FUNCIONARIO") or CLAVE_DEMO


def clave_es_demo() -> bool:
    return not os.environ.get("PREVIENE_CLAVE_FUNCIONARIO")


def clave_campo() -> str | None:
    """Clave del equipo de campo; la de demostración solo vale si tampoco hay clave de funcionario definida."""
    return os.environ.get("PREVIENE_CLAVE_CAMPO") or (CLAVE_DEMO_CAMPO if clave_es_demo() else None)


def _igual(a: str, b: str | None) -> bool:
    return b is not None and secrets.compare_digest(a.encode(), b.encode())


class Sesiones:
    def __init__(self):
        self._sesiones: dict[str, tuple[str, float, str]] = {}
        self._lock = threading.Lock()

    def crear(self, clave: str, nombre: str = "") -> dict | None:
        """Sesión según la clave: funcionario (alcaldía) o campo. Campo firma sus cambios con el nombre."""
        if _igual(clave, clave_funcionario()):
            rol, nombre = "funcionario", "Alcaldía"
        elif _igual(clave, clave_campo()):
            rol, nombre = "campo", " ".join(nombre.split())[:60]
            if len(nombre) < 2:
                raise ValueError("Escribe tu nombre o código de funcionario de campo.")
        else:
            return None
        token = secrets.token_urlsafe(24)
        expira = time.time() + DURACION_SESION_S
        with self._lock:
            self._sesiones[token] = (rol, expira, nombre)
        return {"token": token, "rol": rol, "nombre": nombre,
                "expira": datetime.fromtimestamp(expira, ZONA_HORARIA).isoformat(timespec="seconds")}

    def nombre(self, token: str | None) -> str:
        with self._lock:
            s = self._sesiones.get(token or "")
        return s[2] if s else ""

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
            if "persona" not in {r[1] for r in self._con.execute("PRAGMA table_info(bitacora)")}:
                self._con.execute("ALTER TABLE bitacora ADD COLUMN persona TEXT")  # quién, en el rol de campo
            if "por" not in {r[1] for r in self._con.execute("PRAGMA table_info(visitas)")}:
                self._con.execute("ALTER TABLE visitas ADD COLUMN por TEXT")  # quién hizo la visita (campo)
        self.seguimiento = Seguimiento(self._con, self._lock)
        self.alertas = AlmacenAlertas(self._con, self._lock)  # alertas, despachos (SMS/push) y enfriamiento

    @staticmethod
    def ahora() -> str:
        return datetime.now(ZONA_HORARIA).isoformat(timespec="seconds")

    def registrar(self, rol: str, accion: str, recurso: str, persona: str = "") -> None:
        with self._lock, self._con:
            self._con.execute("INSERT INTO bitacora (fecha, rol, accion, recurso, persona) VALUES (?, ?, ?, ?, ?)",
                              (self.ahora(), rol, accion, recurso, persona or None))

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
                "notas, datos_retirados, puntaje_antes, nivel_antes, creada_en, por) VALUES (:id_inmueble, :fecha, "
                ":estado_estructural, :material, :muro_contencion, :senales, :notas, :datos_retirados, "
                ":puntaje_antes, :nivel_antes, :creada_en, :por)", {"por": None, **v})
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
