"""Rutas de la API para puntos de ayuda cercanos y rutas de evacuación a pie (datos de OpenStreetMap).

Se arman con `crear_router(dep_funcionario, obtener_datos, registrar)` para no importar `app.main` (importación
circular): main.py entrega su dependencia de rol, una función que devuelve los `Datos` vigentes y, si quiere, la
función que escribe en la bitácora.

Privacidad: la API pública solo devuelve agregados por zona (conteos de 1 a 4 suprimidos) y nunca ids de inmuebles u
hogares. Las coordenadas que envía una persona no se guardan ni se registran.
"""
from __future__ import annotations

from typing import Callable, Literal

from fastapi import APIRouter, Depends, HTTPException

from . import ayuda as A
from . import carga as K
from .ciudadano import amenazas_en, en_area

TipoAmenaza = Literal["inundacion", "deslizamiento", "incendio_forestal"]
K_MIN = 5  # conteos públicos de 1 a 4 se suprimen (igual que en main.py)


def _suprimir(n: int) -> int | None:
    return n if n == 0 or n >= K_MIN else None


def _publica(z: dict) -> dict:
    """Resumen de una zona apto para la consulta pública: conteos de inmuebles y personas con supresión."""
    return {**z, "inmuebles_sin_punto_1500m": _suprimir(z["inmuebles_sin_punto_1500m"]),
            "personas_sin_punto_1500m": _suprimir(z["personas_sin_punto_1500m"])}


def _cerca(datos: K.Datos, lat: float, lon: float, tipo: str, zona_id: str | None) -> dict:
    cerca = A.puntos_seguros_cerca(lat, lon, tipo, poligonos=datos.poligonos)
    r = A.ruta(lat, lon, tipo, zona_id, poligonos=datos.poligonos)
    return {"disponible": cerca["disponible"], "tipo": tipo, "nombre_tipo": K.NOMBRE_TIPO[tipo],
            "puntos": cerca["puntos"], "ruta": {k: v for k, v in r.items() if k not in ("atribucion", "aviso_fuente", "fecha_datos_osm")},
            "atribucion": A.ATRIBUCION, "aviso": A.AVISO, "fecha_datos_osm": cerca.get("fecha_datos_osm")}


def crear_router(dep_funcionario: Callable[..., str], obtener_datos: Callable[[], K.Datos],
                 registrar: Callable[[str, str, str], None] | None = None) -> APIRouter:
    """Router de ayuda. `dep_funcionario` protege la ruta por inmueble; `obtener_datos` da los datos vigentes;
    `registrar(rol, accion, recurso)` deja en la bitácora la consulta de un inmueble."""
    router = APIRouter(tags=["ayuda"])
    cache: dict[str, object] = {}

    def resumen() -> dict:
        datos = obtener_datos()
        if cache.get("datos") is not datos:  # se recalcula solo si los datos se recargaron
            cache["resumen"] = A.resumen_por_zona(datos)
            cache["datos"] = datos
        return cache["resumen"]  # type: ignore[return-value]

    @router.get("/api/publico/ayuda/zonas")
    def api_ayuda_zonas() -> dict:
        """Por zona: puntos de ayuda seguros más cercanos y si falta alguno a menos de 1.500 m (agregado)."""
        r = resumen()
        return {**r, "zonas": [_publica(z) for z in r["zonas"]]}

    @router.get("/api/publico/ayuda/cerca")
    def api_ayuda_cerca(lat: float, lon: float, tipo: TipoAmenaza) -> dict:
        """Puntos seguros más cercanos a un punto y ruta a pie al más cercano. La ubicación no se guarda."""
        if not en_area(lat, lon):
            raise HTTPException(422, "La ubicación está fuera del área de Barranquilla")
        lat, lon = round(lat, 5), round(lon, 5)
        datos = obtener_datos()
        zona = next((p for p in amenazas_en(datos.poligonos, lat, lon) if p.tipo == tipo), None)
        out = _cerca(datos, lat, lon, tipo, zona.id if zona else None)
        out["en_zona"] = {"id": zona.id, "nombre": zona.nombre, "nivel": zona.nivel} if zona else None
        return out

    @router.get("/api/funcionario/ayuda/inmuebles/{inmueble_id}")
    def api_ayuda_inmueble(inmueble_id: str, rol: str = Depends(dep_funcionario)) -> dict:
        """Puntos seguros y ruta de evacuación a pie para un inmueble (queda en la bitácora)."""
        datos = obtener_datos()
        i = next((x for x in datos.inmuebles if x.id == inmueble_id), None)
        if i is None:
            raise HTTPException(404, "Inmueble no encontrado")
        if registrar is not None:
            registrar(rol, "ver_ruta_ayuda", inmueble_id)
        tipo = i.tipo_amenaza if i.tipo_amenaza in K.NOMBRE_TIPO else (datos.zonas[i.id_zona].tipo
                                                                       if i.id_zona in datos.zonas else "inundacion")
        return {"id": i.id, "id_zona": i.id_zona, **_cerca(datos, i.lat, i.lon, tipo, i.id_zona)}

    return router
