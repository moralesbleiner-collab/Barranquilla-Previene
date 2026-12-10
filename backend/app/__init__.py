"""Barranquilla Previene.

Al importar el paquete se leen las variables de `backend/.env`, si existe: una por línea, `NOMBRE=valor`; las líneas
que empiezan con # se ignoran. Sirve para claves como `PREVIENE_EARTHDATA_TOKEN` sin escribirlas en la consola.
Una variable que ya existe en el entorno no se pisa. El archivo está en .gitignore: nunca se sube al repositorio.
"""
import os
from pathlib import Path


def _cargar_env(ruta: Path = Path(__file__).resolve().parents[1] / ".env") -> None:
    if not ruta.is_file():
        return
    for linea in ruta.read_text(encoding="utf-8-sig").splitlines():
        linea = linea.strip()
        if not linea or linea.startswith("#") or "=" not in linea:
            continue
        nombre, valor = linea.split("=", 1)
        nombre, valor = nombre.strip(), valor.strip().strip('"').strip("'")
        if nombre and nombre not in os.environ:
            os.environ[nombre] = valor


_cargar_env()
