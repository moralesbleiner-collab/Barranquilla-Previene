"""Rutas de la API para puntos de ayuda cercanos y rutas de evacuación a pie (datos de OpenStreetMap).

Se arman con `crear_router(dep_funcionario, obtener_datos, registrar)` para no importar `app.main` (importación
circular): main.py entrega su dependencia de rol, una función que devuelve los `Datos` vigentes y, si quiere, la
función que escribe en la bitácora.

Privacidad: la API pública solo devuelve agregados por zona (conteos de 1 a 4 suprimidos) y nunca ids de inmuebles u
hogares. Las coordenadas que envía una persona no se guardan ni se registran.
"""
from __future__ import annotations

import re

from concurrent.futures import ThreadPoolExecutor
from typing import Awaitable, Callable, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from . import ayuda as A
from . import carga as K
from . import lugares_mapa as LM
from . import ruta_segura as RS
from .ciudadano import amenazas_en, en_area

TipoAmenaza = Literal["inundacion", "deslizamiento", "incendio_forestal"]
K_MIN = 5  # conteos públicos de 1 a 4 se suprimen (igual que en main.py)


def _suprimir(n: int) -> int | None:
    return n if n == 0 or n >= K_MIN else None


def _publica(z: dict) -> dict:
    """Resumen de una zona apto para la consulta pública: conteos de inmuebles y personas con supresión."""
    return {**z, "inmuebles_sin_punto_1500m": _suprimir(z["inmuebles_sin_punto_1500m"]),
            "personas_sin_punto_1500m": _suprimir(z["personas_sin_punto_1500m"])}


class PuntoMapa(BaseModel):
    lat: float
    lon: float


class PedidoRutaSegura(BaseModel):
    origen: PuntoMapa
    destino: PuntoMapa
    perfil: Literal["walking", "driving"] = "walking"


def crear_router(dep_funcionario: Callable[..., str], obtener_datos: Callable[[], K.Datos],
                 registrar: Callable[[str, str, str], None] | None = None,
                 obtener_reportes: Callable[[], list[dict]] | None = None,
                 motor: RS.MotorRutaSegura | None = None,
                 obtener_modo: Callable[[float, float], Awaitable[str]] | None = None,
                 lugares: LM.ServicioLugares | None = None) -> APIRouter:
    """Router de ayuda. `dep_funcionario` protege la ruta por inmueble; `obtener_datos` da los datos vigentes;
    `registrar(rol, accion, recurso)` deja en la bitácora la consulta de un inmueble; `motor` es el SafeRoutingEngine
    (proveedor de rutas activo con respaldo local); `obtener_modo(lat, lon)` dice si en ese punto rige el modo
    «emergencia» (lluvia sobre el umbral o alerta, real o simulada) o el «preventivo»."""
    motor = motor or RS.MOTOR
    lugares = lugares or LM.SERVICIO
    router = APIRouter(tags=["ayuda"])
    cache: dict[str, object] = {}

    async def modo_en(lat: float, lon: float) -> str:
        if obtener_modo is None:
            return "preventivo"
        try:
            return await obtener_modo(lat, lon)
        except Exception:  # sin pronóstico: no se bloquea la ruta, se calcula en modo preventivo
            return "preventivo"

    def contexto() -> tuple[K.Datos, list, list[dict]]:
        datos = obtener_datos()
        cauces = [z.cauce for z in datos.zonas.values() if z.cauce]
        return datos, cauces, (obtener_reportes() if obtener_reportes else [])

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

    async def rutas_a_pie(lat: float, lon: float, puntos: list[dict]) -> tuple[dict[str, dict], str]:
        """Ruta a pie del SafeRoutingEngine (proveedor activo con respaldo local) hasta cada punto, en paralelo. Deja en
        cada punto `ruta_m` y `ruta_min`: la distancia y el tiempo caminados, los mismos que mostrará el mapa."""
        datos, cauces, reportes = contexto()
        modo = await modo_en(lat, lon)

        def una(p: dict) -> tuple[str, dict]:
            res = motor.calcular((lat, lon), (p["lat"], p["lon"]), "walking", datos.poligonos, cauces, reportes, modo)
            return p["id"], RS.como_ruta_ayuda(res, p)

        rutas: dict[str, dict] = {}
        if puntos:
            with ThreadPoolExecutor(max_workers=len(puntos)) as ex:
                rutas = dict(await run_in_threadpool(lambda: list(ex.map(una, puntos))))
        for p in puntos:
            r = rutas.get(p["id"])
            if r and r.get("disponible"):
                p["ruta_m"], p["ruta_min"] = r["longitud_m"], r["minutos_a_pie"]
        return rutas, modo

    def ruta_local(lat: float, lon: float, tipo: str, zona_id: str | None, destino: str | None, poligonos: list) -> dict:
        """Sin ruta del motor para ningún punto: el motor local (valida que el destino sea seguro)."""
        r = A.ruta(lat, lon, tipo, zona_id, poligonos=poligonos, destino=destino)
        return {**{k: v for k, v in r.items() if k not in ("atribucion", "aviso_fuente", "fecha_datos_osm")}, "fuente": "local"}

    @router.get("/api/publico/ayuda/cerca")
    async def api_ayuda_cerca(lat: float, lon: float, tipo: TipoAmenaza, destino: str | None = None) -> dict:
        """«¿A dónde ir?»: los 3 puntos seguros con la misma regla que «Refugios seguros» de la Ruta segura (fuera de
        toda zona de amenaza y del mismo lado de las vías rápidas si hay uno así), ordenados por la distancia caminada
        real. La ruta es la del más cercano a pie o la del `destino` elegido. La ubicación no se guarda."""
        if not en_area(lat, lon):
            raise HTTPException(422, "La ubicación está fuera del área de Barranquilla")
        lat, lon = round(lat, 5), round(lon, 5)
        datos = obtener_datos()
        zona = next((p for p in amenazas_en(datos.poligonos, lat, lon) if p.tipo == tipo), None)
        a = A.ayuda()
        puntos = RS.refugios_cercanos(lat, lon, list(datos.poligonos), 3, RS.CATEGORIAS_REFUGIO) if a.disponible else []
        rutas, modo = await rutas_a_pie(lat, lon, puntos)
        puntos.sort(key=lambda p: (p.get("ruta_m") is None, p.get("ruta_m") or p["distancia_m"]))
        validas = [p["id"] for p in puntos if rutas.get(p["id"], {}).get("disponible")]
        elegido = destino if destino in validas else (validas[0] if validas else None)
        ruta = rutas[elegido] if elegido else ruta_local(lat, lon, tipo, zona.id if zona else None, destino, datos.poligonos)
        return {"disponible": a.disponible, "tipo": tipo, "nombre_tipo": K.NOMBRE_TIPO[tipo], "modo": modo,
                "puntos": puntos, "ruta": ruta, "rutas": rutas, "distancia": "a pie por las calles",
                "en_zona": {"id": zona.id, "nombre": zona.nombre, "nivel": zona.nivel} if zona else None,
                "atribucion": A.ATRIBUCION, "aviso": A.AVISO,
                "fecha_datos_osm": A._fuente(a).get("fecha_datos_osm") if a.disponible else None}

    def _validar(p: PuntoMapa) -> None:
        if not en_area(p.lat, p.lon):
            raise HTTPException(422, "La ubicación está fuera del área de Barranquilla")

    @router.post("/api/publico/ruta-segura/lugares")
    def api_lugares_seguros(p: PuntoMapa) -> dict:
        """Los 3 lugares de ayuda más cercanos fuera de toda zona de amenaza. La ubicación no se guarda."""
        _validar(p)
        datos = obtener_datos()
        return {**RS.lugares_seguros(round(p.lat, 5), round(p.lon, 5), datos.poligonos),
                "origen_en_zona": RS.zona_en(p.lat, p.lon, datos.poligonos),
                "atribucion": A.ATRIBUCION}

    @router.get("/api/publico/ruta-segura/buscar")
    def api_buscar_destino(q: str) -> dict:
        """Lugares de ayuda (OpenStreetMap) por nombre, para el buscador de destino. El texto no se guarda."""
        return {"resultados": RS.buscar_lugares(q[:80])}

    def _sesion(s: str | None) -> str | None:
        return s if s and re.fullmatch(r"[A-Za-z0-9_-]{8,64}", s) else None

    @router.get("/api/publico/lugares/autocompletar")
    async def api_autocompletar(q: str, sesion: str | None = None, lat: float | None = None,
                                lon: float | None = None) -> dict:
        """Sugerencias de lugares en Barranquilla (Google Places con respaldo de Mapbox). Nada se guarda."""
        sesgo = (lat, lon) if lat is not None and lon is not None and en_area(lat, lon) else None
        return await run_in_threadpool(lugares.autocompletar, q[:80], _sesion(sesion), sesgo)

    @router.get("/api/publico/lugares/detalle")
    async def api_detalle_lugar(id: str, sesion: str | None = None) -> dict:
        """Ubicación de una sugerencia de Google (cierra la sesión de autocompletado)."""
        if not re.fullmatch(r"[A-Za-z0-9_-]{10,300}", id):
            raise HTTPException(422, "Identificador de lugar no válido")
        d = await run_in_threadpool(lugares.detalle, id, _sesion(sesion))
        if d is None:
            raise HTTPException(503, "No se pudo consultar el lugar. Prueba con el pin del mapa.")
        if not en_area(d["lat"], d["lon"]):
            raise HTTPException(422, "Ese lugar está fuera de Barranquilla")
        return d

    @router.get("/api/publico/lugares/direccion")
    async def api_direccion(lat: float, lon: float) -> dict:
        """Dirección corta de un punto («Cra. 10 # 35-14»). El punto no se guarda."""
        _validar(PuntoMapa(lat=lat, lon=lon))
        return await run_in_threadpool(lugares.direccion, lat, lon)

    @router.post("/api/publico/ruta-segura")
    async def api_ruta_segura(r: PedidoRutaSegura) -> dict:
        """Hasta 3 rutas reales del origen al destino, la primera la más segura (arroyos, reportes ciudadanos activos
        y zonas de amenaza). El origen y el destino se envían al proveedor de rutas; no se guardan."""
        _validar(r.origen)
        _validar(r.destino)
        datos, cauces, reportes = contexto()
        modo = await modo_en(r.origen.lat, r.origen.lon)
        return await run_in_threadpool(motor.calcular, (r.origen.lat, r.origen.lon), (r.destino.lat, r.destino.lon),
                                       r.perfil, datos.poligonos, cauces, reportes, modo, True)

    @router.get("/api/funcionario/ayuda/inmuebles/{inmueble_id}")
    async def api_ayuda_inmueble(inmueble_id: str, destino: str | None = None,
                                 rol: str = Depends(dep_funcionario)) -> dict:
        """Puntos seguros y ruta de evacuación a pie para un inmueble. El origen es el pin del mapa (la dirección
        ubicada, `lat_mapa`/`lon_mapa`). La recomendada es la de menos puntos de riesgo, salvo un `destino` elegido."""
        datos, cauces, reportes = contexto()
        i = next((x for x in datos.inmuebles if x.id == inmueble_id), None)
        if i is None:
            raise HTTPException(404, "Inmueble no encontrado")
        if registrar is not None:
            registrar(rol, "ver_ruta_ayuda", inmueble_id)
        tipo = i.tipo_amenaza if i.tipo_amenaza in K.NOMBRE_TIPO else (datos.zonas[i.id_zona].tipo
                                                                       if i.id_zona in datos.zonas else "inundacion")
        lat, lon = getattr(i, "lat_mapa", i.lat), getattr(i, "lon_mapa", i.lon)
        disponible = A.ayuda().disponible
        puntos = RS.refugios_cercanos(lat, lon, A._del_tipo(datos.poligonos, tipo), 3) if disponible else []
        rutas, modo = await rutas_a_pie(lat, lon, puntos)
        validas = {k: v for k, v in rutas.items() if v.get("disponible")}
        elegido = destino if destino in rutas else (min(validas, key=lambda k: validas[k]["puntos"]) if validas else None)
        if elegido:
            ruta = rutas[elegido]
        else:  # sin puntos en la lista, o un destino que no está en ella
            ruta = ruta_local(lat, lon, tipo, i.id_zona, destino, datos.poligonos)
        return {"id": i.id, "id_zona": i.id_zona, "disponible": disponible, "tipo": tipo, "modo": modo,
                "nombre_tipo": K.NOMBRE_TIPO[tipo], "origen": {"lat": lat, "lon": lon}, "puntos": puntos,
                "ruta": ruta, "rutas": rutas, "atribucion": A.ATRIBUCION, "aviso": A.AVISO,
                "fecha_datos_osm": A._fuente(A.ayuda()).get("fecha_datos_osm") if disponible else None}

    return router
