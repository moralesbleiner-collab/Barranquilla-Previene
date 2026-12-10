"""Configuración común de las pruebas (se fija antes de importar la app; cargar_env no pisa variables que ya existen).

- Las pruebas no llaman a Google: el motor de mapas queda en Mapbox aunque backend/.env diga MAP_PROVIDER=google.
- Las pruebas nunca escriben en las bases de uso real (backend/reportes): operación, reportes, avisos push y
  decisiones de QVAC van a una carpeta temporal. Un módulo que cambie una de estas variables y la restaure con
  MonkeyPatch.undo() vuelve a esta carpeta, no a la real. Al terminar se comprueba que los archivos reales no cambiaron.
"""
import os
import shutil
import tempfile
from pathlib import Path

os.environ["MAP_PROVIDER"] = "mapbox"
os.environ["GOOGLE_MAPS_API_KEY"] = ""
# Alertas: nunca un SMS real desde las pruebas (sin credenciales ni número) y sin el vigía automático.
for _k in ("VONAGE_API_KEY", "VONAGE_API_SECRET", "VONAGE_TEST_PHONE"):
    os.environ[_k] = ""
os.environ["SMS_PROVIDER"] = "simulado"
os.environ["PREVIENE_ALERTAS_AUTO"] = "0"

REALES = Path(__file__).resolve().parent.parent / "reportes"
_TMP = Path(tempfile.mkdtemp(prefix="previene-pruebas-"))
if (REALES / "plan_qvac.json").exists():  # mismas decisiones de QVAC que la app, pero en una copia
    shutil.copy2(REALES / "plan_qvac.json", _TMP / "plan_qvac.json")
os.environ["PREVIENE_OPERACION"] = str(_TMP / "operacion.sqlite")
os.environ["PREVIENE_REPORTES"] = str(_TMP / "reportes.sqlite")
os.environ["PREVIENE_PUSH"] = str(_TMP)
os.environ["PREVIENE_PLAN_QVAC"] = str(_TMP / "plan_qvac.json")


def _huella() -> dict[str, tuple[int, int]]:
    return {p.name: (p.stat().st_size, p.stat().st_mtime_ns) for p in REALES.glob("*") if p.is_file()} if REALES.exists() else {}


_ANTES = _huella()


def pytest_sessionfinish(session, exitstatus):
    cambiados = sorted(k for k, v in _huella().items() if _ANTES.get(k) != v)
    shutil.rmtree(_TMP, ignore_errors=True)
    if cambiados:
        print(f"\nLas pruebas modificaron archivos de uso real en {REALES}: {', '.join(cambiados)}")
        session.exitstatus = 1
