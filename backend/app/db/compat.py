"""Conexión a PostgreSQL con la interfaz de sqlite3 que usan los almacenes operativos.

Los almacenes (bitácora, visitas, reportes, seguimiento de campo, alertas, push) están escritos contra sqlite3:
`con.execute(sql, parámetros)`, `with con:` para una transacción, `cursor.lastrowid`, filas con `fila["col"]`.
Esta clase ofrece lo mismo sobre el pool de SQLAlchemy, así la lógica es una sola para los dos almacenes:

- los parámetros siempre van enlazados: los `?` se convierten en parámetros con nombre (`:p0`, `:p1`…);
- `with con:` abre una transacción por hilo (commit al salir, rollback si hay error). Cada sentencia dentro de
  ella corre en un SAVEPOINT, para que un error capturado (p. ej. un código de reporte repetido) no deje
  abortada la transacción, igual que en SQLite. Fuera de un `with`, cada sentencia se confirma sola;
- el esquema lo crea app.db.esquema: los CREATE/ALTER de los almacenes se ignoran y `PRAGMA table_info`
  responde con las columnas reales de PostgreSQL;
- `INSERT OR IGNORE` pasa a `ON CONFLICT DO NOTHING` y los INSERT en tablas con id devuelven el id (lastrowid);
- algunas tablas tienen otro nombre en PostgreSQL (NOMBRES).
"""
from __future__ import annotations

import re
import threading
from typing import Any, Iterable, Sequence

from sqlalchemy import Engine, text
from sqlalchemy.engine import Connection

# Nombre en los almacenes SQLite → nombre en PostgreSQL
NOMBRES = {"reportes": "reportes_ciudadanos", "historial_campo": "avance_campo", "despachos": "auditoria_alertas",
           "suscripciones": "suscripciones_push"}
_RE_NOMBRES = re.compile(r"\b(" + "|".join(NOMBRES) + r")\b")
TABLAS_CON_ID = {"bitacora", "visitas", "notificaciones", "tareas_campo", "avance_campo", "alertas",
                 "auditoria_alertas"}
_RE_INSERT = re.compile(r"^\s*INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+(\w+)", re.I)
_RE_PRAGMA = re.compile(r"^\s*PRAGMA\s+table_info\((\w+)\)\s*$", re.I)
COLUMNAS_INTERNAS = {"geom"}
_RE_DDL = re.compile(r"^\s*(CREATE|ALTER|DROP)\s", re.I)


class Fila(tuple):
    """Como sqlite3.Row: fila[0], fila["columna"], dict(fila) y fila.keys()."""

    def __new__(cls, valores: Sequence, claves: Sequence[str]):
        f = super().__new__(cls, valores)
        f._claves = tuple(claves)
        return f

    def __getitem__(self, k):  # type: ignore[override]
        if isinstance(k, str):
            return tuple.__getitem__(self, self._claves.index(k))
        return tuple.__getitem__(self, k)

    def keys(self) -> list[str]:
        return list(self._claves)


class Cursor:
    def __init__(self, filas: list[Fila] | None = None, rowcount: int = -1, lastrowid: int | None = None):
        self._filas = filas or []
        self.rowcount = rowcount
        self.lastrowid = lastrowid

    def fetchone(self) -> Fila | None:
        return self._filas.pop(0) if self._filas else None

    def fetchall(self) -> list[Fila]:
        f, self._filas = self._filas, []
        return f

    def __iter__(self):
        return iter(self.fetchall())


def traducir(sql: str, params: Any = None) -> tuple[str, dict, bool]:
    """SQL de SQLite → SQL de PostgreSQL con parámetros con nombre. Devuelve (sql, parámetros, ¿devuelve el id?)."""
    sql = _RE_NOMBRES.sub(lambda m: NOMBRES[m.group(1)], sql)
    ignorar = bool(re.match(r"^\s*INSERT\s+OR\s+IGNORE\s+INTO", sql, re.I))
    if ignorar:
        sql = re.sub(r"^\s*INSERT\s+OR\s+IGNORE\s+INTO", "INSERT INTO", sql, count=1, flags=re.I)
        sql = sql.rstrip().rstrip(";") + " ON CONFLICT DO NOTHING"
    if isinstance(params, dict):
        enlazados = dict(params)
    else:
        valores = list(params or ())
        partes = sql.split("?")
        if len(partes) - 1 != len(valores):
            raise ValueError(f"{len(partes) - 1} parámetros en el SQL y {len(valores)} valores")
        sql = "".join(p + (f":p{i}" if i < len(valores) else "") for i, p in enumerate(partes))
        enlazados = {f"p{i}": v for i, v in enumerate(valores)}
    enlazados = {k: _valor(v) for k, v in enlazados.items()}
    m = _RE_INSERT.match(sql)
    tabla = m.group(1) if m else None
    devuelve_id = tabla in TABLAS_CON_ID and not ignorar and " RETURNING " not in sql.upper()
    if devuelve_id:
        sql = sql.rstrip().rstrip(";") + " RETURNING id"
    return sql, enlazados, devuelve_id


class ConexionSQL:
    """Sustituto de sqlite3.Connection sobre un Engine de SQLAlchemy (ver el docstring del módulo)."""

    es_postgres = True

    def __init__(self, motor: Engine):
        self.motor = motor
        self._local = threading.local()

    # --- transacciones ---------------------------------------------------------------------------------------
    def __enter__(self) -> "ConexionSQL":
        prof = getattr(self._local, "profundidad", 0)
        if prof == 0:
            con = self.motor.connect()
            con.begin()
            self._local.con = con
        self._local.profundidad = prof + 1
        return self

    def __exit__(self, tipo, valor, traza) -> None:
        self._local.profundidad -= 1
        if self._local.profundidad == 0:
            con: Connection = self._local.con
            self._local.con = None
            try:
                if tipo is None:
                    con.commit()
                else:
                    con.rollback()
            finally:
                con.close()

    def commit(self) -> None:
        """Fuera de un `with`, cada sentencia ya quedó confirmada (compatibilidad con sqlite3)."""

    def close(self) -> None:
        """El pool administra las conexiones."""

    # --- ejecución -------------------------------------------------------------------------------------------
    def execute(self, sql: str, params: Any = None) -> Cursor:
        if m := _RE_PRAGMA.match(sql):
            return self._pragma(m.group(1))
        if _RE_DDL.match(sql):
            return Cursor()  # el esquema lo maneja app.db.esquema
        q, enlazados, devuelve_id = traducir(sql, params)
        return self._correr(lambda c: c.execute(text(q), enlazados), devuelve_id)

    def executemany(self, sql: str, filas: Iterable) -> Cursor:
        lista = list(filas)
        if not lista:
            return Cursor(rowcount=0)
        q, _, _ = traducir(sql, lista[0])
        q = q.removesuffix(" RETURNING id")
        enlazados = [traducir(sql, f)[1] for f in lista]
        return self._correr(lambda c: c.execute(text(q), enlazados))

    def executescript(self, script: str) -> Cursor:
        return Cursor()  # solo DDL en los almacenes: el esquema lo maneja app.db.esquema

    def _correr(self, fn, devuelve_id: bool = False) -> Cursor:
        con: Connection | None = getattr(self._local, "con", None)
        if con is not None:
            with con.begin_nested():  # SAVEPOINT: un error capturado no aborta la transacción
                return _cursor(fn(con), devuelve_id)
        with self.motor.begin() as c:
            return _cursor(fn(c), devuelve_id)

    def _pragma(self, tabla: str) -> Cursor:
        tabla = NOMBRES.get(tabla, tabla)
        q = ("SELECT ordinal_position - 1 AS cid, column_name AS name FROM information_schema.columns "
             "WHERE table_schema = 'public' AND table_name = :t AND column_name <> 'geom' ORDER BY ordinal_position")
        return self._correr(lambda c: c.execute(text(q), {"t": tabla}))


def _valor(v):
    """Tipos como los guarda sqlite3: banderas como entero y bytes para los BLOB."""
    if isinstance(v, bool):
        return int(v)
    if isinstance(v, (memoryview, bytearray)):
        return bytes(v)
    return v


def _cursor(res, devuelve_id: bool = False) -> Cursor:
    if devuelve_id:  # INSERT … RETURNING id: como cursor.lastrowid de sqlite3
        return Cursor(rowcount=res.rowcount, lastrowid=res.scalar_one())
    if res.returns_rows:
        claves = list(res.keys())
        # geom (PostGIS) es interna de la base: los almacenes ven las mismas columnas que en SQLite
        idx = [k for k, c in enumerate(claves) if c not in COLUMNAS_INTERNAS]
        claves = [claves[k] for k in idx]
        filas = [Fila(tuple(bytes(r[k]) if isinstance(r[k], memoryview) else r[k] for k in idx), claves)
                 for r in res.fetchall()]
        return Cursor(filas, rowcount=res.rowcount)
    return Cursor(rowcount=res.rowcount)
