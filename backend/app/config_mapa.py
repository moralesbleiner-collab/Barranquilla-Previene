"""Configuración del mapa para el navegador: motor (Mapbox o Leaflet) y token público de Mapbox.

El token se lee de la variable de entorno MAPBOX_TOKEN (o de un archivo .env, que nunca se sube a git).
Solo se entregan tokens públicos de Mapbox («pk.»): un token secreto («sk.») jamás sale hacia el navegador.
Sin token válido el frontend usa Leaflet + OpenStreetMap.
"""
from __future__ import annotations

import logging
import os
from pathlib import Path

ESTILO_MAPBOX = "mapbox://styles/mapbox/dark-v11"
_log = logging.getLogger(__name__)


def cargar_env(*rutas: Path) -> None:
    """Lee archivos .env sencillos (CLAVE=valor). No pisa variables que ya existan en el entorno."""
    for ruta in rutas:
        if not ruta.is_file():
            continue
        for linea in ruta.read_text(encoding="utf-8").splitlines():
            linea = linea.strip()
            if not linea or linea.startswith("#") or "=" not in linea:
                continue
            clave, valor = linea.split("=", 1)
            clave = clave.strip().removeprefix("export ").strip()
            valor = valor.strip().strip('"').strip("'")
            if clave and clave not in os.environ:
                os.environ[clave] = valor


def token_publico() -> str | None:
    token = (os.environ.get("MAPBOX_TOKEN") or "").strip()
    if not token:
        return None
    if not token.startswith("pk."):
        _log.warning("MAPBOX_TOKEN no es un token público (pk.); se ignora y el mapa usa Leaflet.")
        return None
    return token


def config_mapa() -> dict:
    token = token_publico()
    return {"motor": "mapbox" if token else "leaflet", "mapbox_token": token, "estilo": ESTILO_MAPBOX if token else None}
