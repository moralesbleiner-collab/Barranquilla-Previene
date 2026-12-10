"""Lectura y escritura de los datos de referencia en PostgreSQL.

- guardar_datos: UPSERT (INSERT … ON CONFLICT DO UPDATE) de lo que produce app.carga (ya limpio). Lo usa el seed.
- cargar_datos: reconstruye exactamente el mismo objeto Datos que app.carga leía de los archivos, para que el
  modelo, la priorización, el plan y las rutas den los mismos resultados.
- capas de referencia: arroyos (cauces de OpenStreetMap), puntos de ayuda, red de calles y metadatos.
- guardar_riesgo: escribe el puntaje, el nivel y la posición calculados (los usa la vista pública).
- caché de QVAC: decisiones y planes ya producidos.
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import date, datetime
from typing import Iterable

from sqlalchemy import Engine, delete, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from .. import carga as K
from ..geo import caja
from . import modelos as T


# --- Escritura (seed) --------------------------------------------------------------------------------------------

def _upsert(con: Connection, modelo, filas: list[dict], lote: int = 500) -> int:
    """INSERT … ON CONFLICT (clave primaria) DO UPDATE: se puede repetir sin duplicar filas."""
    if not filas:
        return 0
    pk = [c.name for c in modelo.__table__.primary_key.columns]
    for k in range(0, len(filas), lote):
        parte = filas[k:k + lote]
        q = insert(modelo).values(parte)
        resto = {c: q.excluded[c] for c in parte[0] if c not in pk}
        q = q.on_conflict_do_update(index_elements=pk, set_=resto) if resto else q.on_conflict_do_nothing()
        con.execute(q)
    return len(filas)


def _sobrantes(con: Connection, modelo, columna: str, vigentes: Iterable) -> int:
    """Borra lo que ya no está en la fuente (p. ej. un inmueble que se descartó en una limpieza nueva)."""
    col = getattr(modelo, columna)
    return con.execute(delete(modelo).where(col.not_in(list(vigentes)))).rowcount


def filas_zonas(d: K.Datos) -> tuple[list[dict], list[dict], list[dict]]:
    zonas, poligonos, cauces = [], [], []
    for n, z in enumerate(d.zonas.values()):
        geoms = [p.geometria for p in z.poligonos]
        coords = [c for g in geoms for c in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"])]
        niveles = [p.nivel for p in z.poligonos]
        zonas.append(dict(id_zona=z.id, nombre=z.nombre, tipo_amenaza=z.tipo, localidad=z.localidad,
                          nivel_amenaza=max(niveles, key=K.NIVELES_AMENAZA.index) if niveles else "media",
                          umbral_mm_h=z.umbral_lluvia_mm_h, fuente=z.fuente, barrios=z.barrios,
                          geometria_geojson={"type": "MultiPolygon", "coordinates": coords} if coords else None,
                          orden=n))
        for k, p in enumerate(z.poligonos):
            poligonos.append(dict(id=n * 100 + k, id_zona=z.id, nivel=p.nivel, orden=k, geometria_geojson=p.geometria))
        if z.cauce:
            cauces.append(dict(id_cauce=f"cauce-{z.id}", nombre=f"Cauce {z.nombre}", canalizado=False, origen="zona",
                               id_zona=z.id, propiedades={"elemento": "cauce", "id_zona": z.id},
                               geometria_geojson={"type": "LineString", "coordinates": z.cauce}, orden=n))
    return zonas, poligonos, cauces


def filas_inmuebles(d: K.Datos) -> tuple[list[dict], list[dict]]:
    inmuebles, hogares = [], []
    for n, i in enumerate(d.inmuebles):
        inmuebles.append(dict(
            id_inmueble=i.id, id_zona=i.id_zona, localidad=i.localidad, barrio=i.barrio, direccion=i.direccion_aprox,
            lat=i.lat, lng=i.lon, distancia_cauce_m=i.distancia_cauce_m, pendiente=i.pendiente_pct,
            material=i.material, estado_estructural=i.estado_estructural, ocupacion=i.tipo_ocupacion,
            eventos_previos=i.eventos_previos, poblacion=i.num_personas, construccion_2026=i.construccion_nueva,
            sin_visita_tecnica=not i.visita_vigente, codigo_predial=i.codigo_predial, tipo_amenaza=i.tipo_amenaza,
            fuente_amenaza=i.fuente_amenaza, nivel_amenaza=i.nivel_amenaza,
            distancia_vegetacion_m=i.distancia_vegetacion_m, uso=i.uso, estrato=i.estrato, num_pisos=i.num_pisos,
            anio_construccion=i.anio_construccion, area_m2=i.area_m2, alcantarillado=i.alcantarillado,
            muro_contencion=i.muro_contencion, fecha_ultimo_evento=i.fecha_ultimo_evento, num_hogares=i.num_hogares,
            menores_5=i.menores_5, adultos_mayores=i.adultos_mayores, personas_discapacidad=i.personas_discapacidad,
            avaluo_cop=i.avaluo_cop, fecha_ultima_visita=i.fecha_ultima_visita, marcas=list(i.marcas),
            dist_salud_m=i.dist_salud_m, dist_via_salida_m=i.dist_via_salida_m, capas=dict(i.capas),
            confianza_nivel=i.confianza_nivel, direccion_original=i.direccion_original,
            lat_direccion=i.lat_direccion, lon_direccion=i.lon_direccion, ubicacion_direccion=i.ubicacion_direccion,
            orden=n))
        for k, h in enumerate(i.hogares):
            hogares.append(dict(id_hogar=h.id, id_inmueble=i.id, personas=h.num_personas, menores_5=h.menores_5,
                                adultos_mayores=h.adultos_mayores, discapacidad=h.personas_discapacidad,
                                grupo_sisben=h.grupo_sisben, tenencia=h.tenencia, canal_contacto=h.canal_contacto,
                                telefono_enmascarado=h.telefono_enmascarado,
                                acepta_notificaciones=bool(h.acepta_notificaciones), orden=k))
    return inmuebles, hogares


def guardar_datos(con: Connection, d: K.Datos, ejecucion: str) -> dict[str, int]:
    """Carga idempotente de los datos limpios. Devuelve cuántas filas quedaron por tabla."""
    zonas, poligonos, cauces_zona = filas_zonas(d)
    inmuebles, hogares = filas_inmuebles(d)
    _upsert(con, T.ZonaAmenaza, zonas)
    _upsert(con, T.PoligonoAmenaza, poligonos)
    _sobrantes(con, T.PoligonoAmenaza, "id", [p["id"] for p in poligonos])
    _upsert(con, T.Cauce, cauces_zona)
    _upsert(con, T.Inmueble, inmuebles)
    _upsert(con, T.Hogar, hogares)
    _sobrantes(con, T.Hogar, "id_hogar", [h["id_hogar"] for h in hogares])
    _sobrantes(con, T.Inmueble, "id_inmueble", [i["id_inmueble"] for i in inmuebles])
    _upsert(con, T.EventoHistorico, [dict(
        id_evento=e.id, fecha=e.fecha, tipo_evento=e.tipo_evento, id_zona=e.id_zona, barrio=e.barrio, lat=e.lat,
        lng=e.lon, lluvia_mm_24h=e.lluvia_mm_24h, viviendas_afectadas=e.viviendas_afectadas,
        viviendas_destruidas=e.viviendas_destruidas, personas_afectadas=e.personas_afectadas,
        personas_heridas=e.personas_heridas, atendido_por=e.atendido_por, orden=n) for n, e in enumerate(d.eventos)])
    _upsert(con, T.EstacionLluvia, [dict(id_estacion=e.id, nombre=e.nombre, lat=e.lat, lng=e.lon,
                                         zonas_cubiertas=e.zonas, orden=n) for n, e in enumerate(d.estaciones)])
    _upsert(con, T.LluviaHoraria, [dict(id_estacion=est, fecha_hora=t, lluvia_mm=mm)
                                    for est, serie in d.lluvia.items() for t, mm in serie], lote=1000)
    _upsert(con, T.CostoReferencia, [dict(clave=c.clave, intervencion=c.nombre, unidad=c.unidad,
                                          costo_referencia_cop=c.valor_cop, orden=n)
                                     for n, c in enumerate(d.costos.values())])
    _upsert(con, T.MetadatoCarga, [dict(clave="origen", valor=d.origen),
                                   dict(clave="resumen_limpieza", valor=_json(d.resumen_limpieza)),
                                   dict(clave="metadatos", valor=_json(d.metadatos))])
    con.execute(delete(T.LogLimpiezaDatos).where(T.LogLimpiezaDatos.ejecucion == ejecucion))
    con.execute(insert(T.LogLimpiezaDatos), [dict(
        ejecucion=ejecucion, clave=c.clave, titulo=c.titulo, accion=c.accion, cantidad=c.cantidad, ids=list(c.ids),
        detalle=list(c.detalle), orden=n) for n, c in enumerate(d.limpieza)])
    return conteos(con)


def guardar_arroyos(con: Connection, geo: dict, metadatos: dict) -> int:
    filas = []
    for n, f in enumerate(geo.get("features", [])):
        p = f.get("properties") or {}
        filas.append(dict(id_cauce=str(p["id"]), nombre=p.get("nombre"), origen="osm", id_zona=None,
                          canalizado=p.get("canalizacion_osm") == "subterraneo", propiedades=p,
                          geometria_geojson=f["geometry"], orden=n))
    _upsert(con, T.Cauce, filas)
    con.execute(delete(T.Cauce).where(T.Cauce.origen == "osm", T.Cauce.id_cauce.not_in([f["id_cauce"] for f in filas])))
    guardar_capa(con, "metadatos_arroyos", metadatos)
    return len(filas)


def guardar_ayuda(con: Connection, puntos: dict, calles: dict | None, metadatos: dict) -> int:
    filas = []
    for n, f in enumerate(puntos.get("features", [])):
        p, (lon, lat) = f["properties"], f["geometry"]["coordinates"][:2]
        filas.append(dict(id=p["id"], categoria=p["categoria"], nombre=p.get("nombre"),
                          posible_albergue=bool(p.get("posible_albergue")), lat=float(lat), lng=float(lon),
                          propiedades=p, orden=n))
    _upsert(con, T.PuntoAyuda, filas)
    _sobrantes(con, T.PuntoAyuda, "id", [f["id"] for f in filas])
    guardar_capa(con, "calles_ayuda", calles)
    guardar_capa(con, "metadatos_ayuda", metadatos)
    return len(filas)


def guardar_capa(con: Connection, clave: str, contenido) -> None:
    _upsert(con, T.CapaReferencia, [dict(clave=clave, contenido=contenido, actualizada_en=func.now())])


def conteos(con: Connection) -> dict[str, int]:
    tablas = ["zonas_amenaza", "poligonos_amenaza", "cauces", "inmuebles", "hogares", "eventos_historicos",
              "estaciones_lluvia", "lluvia_horaria", "costos_referencia", "puntos_ayuda", "capas_referencia",
              "log_limpieza_datos", "plan_qvac_cache"]
    return {t: con.execute(text(f"SELECT COUNT(*) FROM {t}")).scalar_one() for t in tablas}


def _json(v):
    """Fechas y otros tipos a algo que JSONB acepte (los metadatos traen fechas)."""
    return json.loads(json.dumps(v, ensure_ascii=False, default=lambda x: x.isoformat() if hasattr(x, "isoformat")
                                 else str(x)))


# --- Lectura (tiempo de ejecución) -------------------------------------------------------------------------------

def cargar_datos(motor: Engine) -> K.Datos:
    """Los mismos Datos que app.carga.cargar() producía desde los archivos, ahora desde PostgreSQL."""
    with Session(motor) as c:
        zonas: dict[str, K.Zona] = {}
        for z in c.execute(select(T.ZonaAmenaza).order_by(T.ZonaAmenaza.orden)).scalars():
            zonas[z.id_zona] = K.Zona(id=z.id_zona, nombre=z.nombre, tipo=z.tipo_amenaza, fuente=z.fuente,
                                      localidad=z.localidad, barrios=list(z.barrios or []),
                                      umbral_lluvia_mm_h=z.umbral_mm_h, poligonos=[], cauce=None)
        for p in c.execute(select(T.PoligonoAmenaza).order_by(T.PoligonoAmenaza.id_zona,
                                                              T.PoligonoAmenaza.orden)).scalars():
            z = zonas[p.id_zona]
            z.poligonos.append(K.Poligono(z.id, z.nombre, z.tipo, p.nivel, p.geometria_geojson,
                                          caja(p.geometria_geojson)))
        for cc in c.execute(select(T.Cauce).where(T.Cauce.origen == "zona")).scalars():
            zonas[cc.id_zona].cauce = cc.geometria_geojson["coordinates"]

        hogares: dict[str, list[K.Hogar]] = defaultdict(list)
        for h in c.execute(select(T.Hogar).order_by(T.Hogar.id_inmueble, T.Hogar.orden)).scalars():
            hogares[h.id_inmueble].append(K.Hogar(
                id=h.id_hogar, id_inmueble=h.id_inmueble, num_personas=h.personas, menores_5=h.menores_5,
                adultos_mayores=h.adultos_mayores, personas_discapacidad=h.discapacidad, grupo_sisben=h.grupo_sisben,
                tenencia=h.tenencia, canal_contacto=h.canal_contacto, telefono_enmascarado=h.telefono_enmascarado,
                acepta_notificaciones=h.acepta_notificaciones))
        inmuebles = [K.Inmueble(
            id=i.id_inmueble, codigo_predial=i.codigo_predial, direccion_aprox=i.direccion, barrio=i.barrio,
            localidad=i.localidad, lat=i.lat, lon=i.lng, id_zona=i.id_zona, tipo_amenaza=i.tipo_amenaza,
            fuente_amenaza=i.fuente_amenaza, nivel_amenaza=i.nivel_amenaza, distancia_cauce_m=i.distancia_cauce_m,
            distancia_vegetacion_m=i.distancia_vegetacion_m, pendiente_pct=i.pendiente, uso=i.uso, estrato=i.estrato,
            tipo_ocupacion=i.ocupacion, material=i.material, num_pisos=i.num_pisos,
            anio_construccion=i.anio_construccion, estado_estructural=i.estado_estructural, area_m2=i.area_m2,
            alcantarillado=i.alcantarillado, muro_contencion=i.muro_contencion, eventos_previos=i.eventos_previos,
            fecha_ultimo_evento=i.fecha_ultimo_evento, num_hogares=i.num_hogares, num_personas=i.poblacion,
            menores_5=i.menores_5, adultos_mayores=i.adultos_mayores, personas_discapacidad=i.personas_discapacidad,
            avaluo_cop=i.avaluo_cop, fecha_ultima_visita=i.fecha_ultima_visita, hogares=hogares.get(i.id_inmueble, []),
            marcas=list(i.marcas or []), dist_salud_m=i.dist_salud_m, dist_via_salida_m=i.dist_via_salida_m,
            capas=dict(i.capas or {}), confianza_nivel=i.confianza_nivel, direccion_original=i.direccion_original,
            lat_direccion=i.lat_direccion, lon_direccion=i.lon_direccion, ubicacion_direccion=i.ubicacion_direccion)
            for i in c.execute(select(T.Inmueble).order_by(T.Inmueble.orden)).scalars()]
        eventos = [K.Evento(id=e.id_evento, fecha=e.fecha, tipo_evento=e.tipo_evento, id_zona=e.id_zona,
                            barrio=e.barrio, lat=e.lat, lon=e.lng, lluvia_mm_24h=e.lluvia_mm_24h,
                            viviendas_afectadas=e.viviendas_afectadas, viviendas_destruidas=e.viviendas_destruidas,
                            personas_afectadas=e.personas_afectadas, personas_heridas=e.personas_heridas,
                            atendido_por=e.atendido_por)
                   for e in c.execute(select(T.EventoHistorico).order_by(T.EventoHistorico.orden)).scalars()]
        estaciones = [K.Estacion(e.id_estacion, e.nombre, e.lat, e.lng, list(e.zonas_cubiertas or []))
                      for e in c.execute(select(T.EstacionLluvia).order_by(T.EstacionLluvia.orden)).scalars()]
        lluvia: dict[str, list[tuple[datetime, float]]] = defaultdict(list)
        for est, t, mm in c.execute(select(T.LluviaHoraria.id_estacion, T.LluviaHoraria.fecha_hora,
                                           T.LluviaHoraria.lluvia_mm).order_by(T.LluviaHoraria.id_estacion,
                                                                               T.LluviaHoraria.fecha_hora)):
            lluvia[est].append((t, mm))
        costos = {k.clave: K.Costo(k.clave, k.intervencion, k.unidad, k.costo_referencia_cop)
                  for k in c.execute(select(T.CostoReferencia).order_by(T.CostoReferencia.orden)).scalars()}
        meta = {m.clave: m.valor for m in c.execute(select(T.MetadatoCarga)).scalars()}
        ultima = c.execute(select(func.max(T.LogLimpiezaDatos.ejecucion))).scalar_one()
        limpieza = [K.Correccion(l.clave, l.titulo, l.accion, l.cantidad, list(l.ids or []), list(l.detalle or []))
                    for l in c.execute(select(T.LogLimpiezaDatos).where(T.LogLimpiezaDatos.ejecucion == ultima)
                                       .order_by(T.LogLimpiezaDatos.orden)).scalars()]
    if not inmuebles:
        raise RuntimeError("La base no tiene datos: corra `python -m app.db.seed` (desde backend/).")
    return K.Datos(origen=meta.get("origen") or "postgresql", inmuebles=inmuebles, zonas=zonas, eventos=eventos,
                   estaciones=estaciones, lluvia=dict(lluvia), costos=costos, limpieza=limpieza,
                   resumen_limpieza=meta.get("resumen_limpieza") or {}, metadatos=meta.get("metadatos") or {})


def capa(motor: Engine, clave: str):
    with motor.connect() as c:
        return c.execute(select(T.CapaReferencia.contenido).where(T.CapaReferencia.clave == clave)).scalar_one_or_none()


def geojson_arroyos(motor: Engine) -> dict:
    """FeatureCollection de los arroyos de OpenStreetMap, con las propiedades originales."""
    with motor.connect() as c:
        filas = c.execute(select(T.Cauce.propiedades, T.Cauce.geometria_geojson)
                          .where(T.Cauce.origen == "osm").order_by(T.Cauce.orden)).all()
    return {"type": "FeatureCollection",
            "features": [{"type": "Feature", "geometry": g, "properties": p} for p, g in filas]}


def geojson_puntos_ayuda(motor: Engine) -> dict:
    with motor.connect() as c:
        filas = c.execute(select(T.PuntoAyuda.propiedades, T.PuntoAyuda.lng, T.PuntoAyuda.lat)
                          .order_by(T.PuntoAyuda.orden)).all()
    return {"type": "FeatureCollection",
            "features": [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": p}
                         for p, lon, lat in filas]}


def guardar_riesgo(motor: Engine, evaluaciones: dict) -> int:
    """Puntaje, nivel y posición de cada inmueble, tal como los calculó el modelo (con las visitas aplicadas)."""
    filas = [{"i": k, "p": e.puntaje, "n": e.nivel, "o": e.posicion} for k, e in evaluaciones.items()]
    if not filas:
        return 0
    with motor.begin() as c:
        c.execute(text("UPDATE inmuebles SET puntaje_riesgo = :p, nivel_riesgo = :n, posicion = :o "
                       "WHERE id_inmueble = :i AND (puntaje_riesgo IS DISTINCT FROM :p "
                       "OR nivel_riesgo IS DISTINCT FROM :n OR posicion IS DISTINCT FROM :o)"), filas)
    return len(filas)


def resumen_publico(motor: Engine) -> list[dict]:
    """Vista pública, leída con el rol que solo puede ver esa vista (nunca hogares)."""
    from .esquema import ROL_PUBLICO, VISTA_PUBLICA
    with motor.begin() as c:
        c.execute(text(f"SET LOCAL ROLE {ROL_PUBLICO}"))
        filas = c.execute(text(f"SELECT * FROM {VISTA_PUBLICA} ORDER BY id_zona, nivel_riesgo")).mappings().all()
    return [dict(f) for f in filas]


# --- Caché de QVAC -----------------------------------------------------------------------------------------------

def leer_cache_qvac(motor: Engine) -> dict[str, dict]:
    with motor.connect() as c:
        return {k: v for k, v in c.execute(select(T.PlanQVACCache.llave, T.PlanQVACCache.valor))}


def guardar_cache_qvac(motor: Engine, cache: dict[str, dict]) -> None:
    with motor.begin() as c:
        _upsert(c, T.PlanQVACCache, [{"llave": k, "valor": _json(v)} for k, v in cache.items()])
