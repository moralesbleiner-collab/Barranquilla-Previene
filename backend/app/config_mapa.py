"""Configuración del mapa para el navegador: motor (Mapbox o Leaflet) y token público de Mapbox.

El token se lee de la variable de entorno MAPBOX_TOKEN (o de un archivo .env, que nunca se sube a git).
Solo se entregan tokens públicos de Mapbox («pk.»): un token secreto («sk.») jamás sale hacia el navegador.
Sin token válido el frontend usa Leaflet + OpenStreetMap.
"""
from __future__ import annotations

import logging
import os
from pathlib import Path

ESTILO_MAPBOX = "mapbox://styles/mapbox/light-v11"  # tema claro «Ciudad clara»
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


def _es_ejemplo(v: str) -> bool:
    """Valores de relleno de .env.example («tu_api_key_aqui», «pk.tu_token_aqui»): cuentan como vacíos."""
    return "tu_" in v.lower() or "aqui" in v.lower()


def token_publico() -> str | None:
    token = (os.environ.get("MAPBOX_TOKEN") or "").strip()
    if not token or _es_ejemplo(token):
        return None
    if not token.startswith("pk."):
        _log.warning("MAPBOX_TOKEN no es un token público (pk.); se ignora y el mapa usa Leaflet.")
        return None
    return token


def clave_google() -> str | None:
    """GOOGLE_MAPS_API_KEY, o None si falta o es el valor de ejemplo."""
    clave = (os.environ.get("GOOGLE_MAPS_API_KEY") or "").strip()
    return None if not clave or _es_ejemplo(clave) else clave


def proveedor() -> str:
    """MAP_PROVIDER efectivo: «google» solo si está pedido y hay clave; si no, «mapbox»."""
    pedido = (os.environ.get("MAP_PROVIDER") or "mapbox").strip().lower()
    return "google" if pedido == "google" and clave_google() else "mapbox"


def config_mapa() -> dict:
    """Configuración para el navegador. `motor` es lo que se dibuja: «google» (Maps JavaScript API), «mapbox» (Mapbox GL
    con token público) o «leaflet». Se entregan las dos credenciales públicas para que el navegador pase a Mapbox solo
    si Google falla (clave inválida, sin cuota o API no habilitada). La clave de Google de navegador es pública por
    diseño: debe estar restringida por HTTP referrer en la consola de Google Cloud."""
    token, clave = token_publico(), clave_google()
    prov = proveedor()
    motor = "google" if prov == "google" else "mapbox" if token else "leaflet"
    return {"motor": motor, "proveedor": prov, "mapbox_token": token, "google_maps_key": clave if prov == "google" else None,
            "estilo": ESTILO_MAPBOX if token else None}
