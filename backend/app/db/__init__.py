"""Persistencia en PostgreSQL + PostGIS (docker-compose.yml en la raíz del proyecto).

Se activa cuando existe DATABASE_URL (backend/.env). Sin ella, o con PREVIENE_ALMACEN=archivos, la app sigue con los
archivos CSV/GeoJSON y SQLite de siempre: así nadie del equipo queda sin poder correrla.

- app.db.modelos: tablas (SQLAlchemy 2.0).
- app.db.esquema: crea tablas, índices, columnas PostGIS, la vista pública y el rol de solo lectura pública.
- app.db.seed: `python -m app.db.seed` carga los datos del proyecto (idempotente, con UPSERT).
- app.db.repositorio: reconstruye los datos del análisis desde la base y guarda el riesgo calculado.
- app.db.compat: conexión con la interfaz de sqlite3 para los almacenes operativos (reportes, campo, alertas,
  bitácora, push), con todas las consultas parametrizadas.

Las consultas siempre van con parámetros enlazados (nunca texto del usuario dentro del SQL).
"""
from __future__ import annotations

import os
import threading

from sqlalchemy import Engine, create_engine
from sqlalchemy.engine import make_url

_MOTORES: dict[str, Engine] = {}
_LOCK = threading.Lock()


def url() -> str | None:
    return os.environ.get("DATABASE_URL") or None


def activo() -> bool:
    """¿La app guarda y lee en PostgreSQL? (DATABASE_URL definida y PREVIENE_ALMACEN distinto de «archivos»)."""
    return bool(url()) and os.environ.get("PREVIENE_ALMACEN", "").strip().lower() != "archivos"


def motor(direccion: str | None = None) -> Engine:
    """Motor con pool de conexiones (uno por URL, reutilizado en todo el proceso)."""
    u = direccion or url()
    if not u:
        raise RuntimeError("Falta DATABASE_URL (ver backend/.env.example)")
    m = _MOTORES.get(u)
    if m is None:
        with _LOCK:
            m = _MOTORES.get(u)
            if m is None:
                m = _MOTORES[u] = create_engine(
                    u, pool_size=5, max_overflow=5, pool_pre_ping=True, pool_recycle=1800,
                    connect_args={"application_name": "barranquilla-previene", "connect_timeout": 5})
    return m


def descartar_motores() -> None:
    """Cierra los pools (pruebas, o al cambiar DATABASE_URL)."""
    with _LOCK:
        for m in _MOTORES.values():
            m.dispose()
        _MOTORES.clear()
        _CONEXIONES.clear()


def describir(direccion: str | None = None) -> str:
    """URL sin la clave, para mensajes y registros."""
    return make_url(direccion or url() or "").render_as_string(hide_password=True)


_CONEXIONES: dict[str, object] = {}


def conexion():
    """ConexionSQL (interfaz sqlite3) compartida por los almacenes operativos, sobre el pool de DATABASE_URL."""
    from .compat import ConexionSQL
    u = url() or ""
    c = _CONEXIONES.get(u)
    if c is None:
        with _LOCK:
            c = _CONEXIONES.get(u)
            if c is None:
                c = _CONEXIONES[u] = ConexionSQL(motor())
    return c
