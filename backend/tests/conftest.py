"""Configuración común de las pruebas (se fija antes de importar la app; cargar_env no pisa variables que ya existen).

- Las pruebas no llaman a Google: el motor de mapas queda en Mapbox aunque backend/.env diga MAP_PROVIDER=google.
- Las pruebas nunca escriben en las bases de uso real (backend/reportes): operación, reportes, avisos push y
  decisiones de QVAC van a una carpeta temporal. Un módulo que cambie una de estas variables y la restaure con
  MonkeyPatch.undo() vuelve a esta carpeta, no a la real. Al terminar se comprueba que los archivos reales no cambiaron.
- PostgreSQL: si backend/.env trae DATABASE_URL, las pruebas corren contra una base aislada, <base>_test, en el mismo
  servidor: se borra, se crea y se siembra al empezar, y sus tablas operativas se vacían antes de cada módulo. La
  base real nunca se toca. Si el servidor no responde, las pruebas siguen con archivos y SQLite (con un aviso).
  PREVIENE_PRUEBAS_PG=0 fuerza ese modo.
"""
import os
import shutil
import tempfile
import warnings
from pathlib import Path

import pytest

os.environ["MAP_PROVIDER"] = "mapbox"
os.environ["GOOGLE_MAPS_API_KEY"] = ""
# Alertas: nunca un SMS real desde las pruebas (sin credenciales ni número) y sin el vigía automático.
for _k in ("VONAGE_API_KEY", "VONAGE_API_SECRET", "VONAGE_TEST_PHONE"):
    os.environ[_k] = ""
os.environ["SMS_PROVIDER"] = "simulado"
os.environ["PREVIENE_ALERTAS_AUTO"] = "0"



def _url_env() -> str | None:
    """DATABASE_URL del entorno o de backend/.env, sin importar la app (que cargaría el resto de variables)."""
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    env = Path(__file__).resolve().parent.parent / ".env"
    for linea in (env.read_text(encoding="utf-8").splitlines() if env.exists() else []):
        nombre, _, valor = linea.strip().partition("=")
        if nombre.strip() == "DATABASE_URL" and valor.strip():
            return valor.strip().strip('"').strip("'")
    return None


def _preparar_postgres() -> str | None:
    """Crea y siembra la base de pruebas. Devuelve su URL, o None si no hay PostgreSQL disponible."""
    base_url = _url_env()
    if not base_url or os.environ.get("PREVIENE_PRUEBAS_PG", "1") == "0":
        # Sin base de pruebas, la app no debe usar la DATABASE_URL de backend/.env (sería la base real).
        os.environ["PREVIENE_ALMACEN"] = "archivos"
        os.environ.pop("DATABASE_URL", None)
        return None
    from sqlalchemy import create_engine, text
    from sqlalchemy.engine import make_url
    real = make_url(base_url)
    prueba = real.set(database=f"{real.database}_test")
    assert prueba.database.endswith("_test") and prueba.database != real.database
    try:
        admin = create_engine(real.set(database="postgres"), isolation_level="AUTOCOMMIT",
                              connect_args={"connect_timeout": 3})
        with admin.connect() as c:
            c.execute(text(f'DROP DATABASE IF EXISTS "{prueba.database}" WITH (FORCE)'))
            c.execute(text(f'CREATE DATABASE "{prueba.database}"'))
        admin.dispose()
    except Exception as e:  # sin Docker/servidor: las pruebas siguen con archivos
        warnings.warn(f"PostgreSQL no disponible ({type(e).__name__}); pruebas con archivos y SQLite")
        os.environ["PREVIENE_ALMACEN"] = "archivos"
        return None
    url = prueba.render_as_string(hide_password=False)
    os.environ["DATABASE_URL"] = url  # antes de importar la app: backend/.env no la pisa
    from app import db
    from app.db.seed import sembrar
    sembrar(db.motor())
    return url


REALES = Path(__file__).resolve().parent.parent / "reportes"
_TMP = Path(tempfile.mkdtemp(prefix="previene-pruebas-"))
if (REALES / "plan_qvac.json").exists():  # mismas decisiones de QVAC que la app, pero en una copia
    shutil.copy2(REALES / "plan_qvac.json", _TMP / "plan_qvac.json")
URL_PRUEBAS = _preparar_postgres()
os.environ["PREVIENE_OPERACION"] = str(_TMP / "operacion.sqlite")
os.environ["PREVIENE_REPORTES"] = str(_TMP / "reportes.sqlite")
os.environ["PREVIENE_PUSH"] = str(_TMP)
if not URL_PRUEBAS:  # con PostgreSQL, la caché de QVAC va a la tabla plan_qvac_cache de la base de pruebas
    os.environ["PREVIENE_PLAN_QVAC"] = str(_TMP / "plan_qvac.json")


@pytest.fixture(autouse=True, scope="module")
def _base_operativa_limpia():
    """Con PostgreSQL, cada módulo empieza con las tablas operativas vacías (como el «:memory:» de SQLite)."""
    if URL_PRUEBAS:
        from sqlalchemy import text
        from app import db
        from app.db.modelos import TABLAS_OPERATIVAS
        with db.motor().begin() as c:
            c.execute(text(f"TRUNCATE {', '.join(TABLAS_OPERATIVAS)} RESTART IDENTITY CASCADE"))
    yield


def _huella() -> dict[str, tuple[int, int]]:
    return {p.name: (p.stat().st_size, p.stat().st_mtime_ns) for p in REALES.glob("*") if p.is_file()} if REALES.exists() else {}


_ANTES = _huella()


def pytest_sessionfinish(session, exitstatus):
    cambiados = sorted(k for k, v in _huella().items() if _ANTES.get(k) != v)
    shutil.rmtree(_TMP, ignore_errors=True)
    if URL_PRUEBAS:
        from app import db
        db.descartar_motores()
    if cambiados:
        print(f"\nLas pruebas modificaron archivos de uso real en {REALES}: {', '.join(cambiados)}")
        session.exitstatus = 1
