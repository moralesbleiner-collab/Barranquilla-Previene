"""Tablas de Barranquilla Previene en PostgreSQL (SQLAlchemy 2.0).

Datos de referencia (los carga `python -m app.db.seed`): zonas de amenaza y sus polígonos, cauces, inmuebles,
hogares (restringida, Ley 1581), eventos, estaciones, lluvia horaria, costos, puntos de ayuda, capas de referencia,
registro de limpieza y metadatos de la carga.

Tablas operativas (las escribe la app): bitácora, visitas, notificaciones, reportes ciudadanos y sus fotos, planes,
tareas y avance de campo, alertas, auditoría de alertas, envíos SMS, lecturas, suscripciones push y la caché de
decisiones de QVAC. Sus columnas replican las del almacén SQLite (fechas ISO como texto, banderas como entero) para
que la app se comporte igual con los dos almacenes.

Columnas JSON: JSONB donde se consulta (geometrías, listas); json donde la app devuelve el contenido tal cual,
porque json conserva el orden de las claves y así las respuestas de la API son idénticas a las de los archivos.

Las columnas `geom` (PostGIS) se agregan en app.db.esquema: así este módulo no depende de GeoAlchemy.
"""
from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import (JSON, BigInteger, Boolean, Date, DateTime, Double, ForeignKey, Index, Integer, LargeBinary,
                        PrimaryKeyConstraint, Text, func)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


# --- Referencia: territorio ------------------------------------------------------------------------------------

class ZonaAmenaza(Base):
    __tablename__ = "zonas_amenaza"
    id_zona: Mapped[str] = mapped_column(Text, primary_key=True)
    nombre: Mapped[str] = mapped_column(Text)
    tipo_amenaza: Mapped[str] = mapped_column(Text)
    localidad: Mapped[str] = mapped_column(Text)
    nivel_amenaza: Mapped[str] = mapped_column(Text)          # el más alto de sus polígonos
    umbral_mm_h: Mapped[float | None] = mapped_column(Double)
    fuente: Mapped[str] = mapped_column(Text, default="")
    barrios: Mapped[list] = mapped_column(JSONB, default=list)
    geometria_geojson: Mapped[dict | None] = mapped_column(JSONB)  # MultiPolygon con todos sus polígonos
    orden: Mapped[int] = mapped_column(Integer)


class PoligonoAmenaza(Base):
    """Cada zona tiene un núcleo de amenaza alta y un anillo de amenaza media."""
    __tablename__ = "poligonos_amenaza"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)  # id_zona + orden, estable entre cargas
    id_zona: Mapped[str] = mapped_column(ForeignKey("zonas_amenaza.id_zona", ondelete="CASCADE"), index=True)
    nivel: Mapped[str] = mapped_column(Text)
    orden: Mapped[int] = mapped_column(Integer)
    geometria_geojson: Mapped[dict] = mapped_column(JSONB)


class Cauce(Base):
    """Cauces de las zonas del reto y arroyos de OpenStreetMap (ODbL)."""
    __tablename__ = "cauces"
    id_cauce: Mapped[str] = mapped_column(Text, primary_key=True)
    nombre: Mapped[str | None] = mapped_column(Text)
    canalizado: Mapped[bool] = mapped_column(Boolean, default=False)
    origen: Mapped[str] = mapped_column(Text)                  # «zona» (reto) u «osm»
    id_zona: Mapped[str | None] = mapped_column(ForeignKey("zonas_amenaza.id_zona", ondelete="CASCADE"))
    propiedades: Mapped[dict] = mapped_column(JSON, default=dict)  # tal como vienen de la fuente (json: conserva el orden)
    geometria_geojson: Mapped[dict] = mapped_column(JSONB)
    orden: Mapped[int] = mapped_column(Integer)


class Inmueble(Base):
    __tablename__ = "inmuebles"
    id_inmueble: Mapped[str] = mapped_column(Text, primary_key=True)
    id_zona: Mapped[str] = mapped_column(ForeignKey("zonas_amenaza.id_zona"), index=True)
    localidad: Mapped[str] = mapped_column(Text, index=True)
    barrio: Mapped[str] = mapped_column(Text, index=True)
    direccion: Mapped[str] = mapped_column(Text)
    lat: Mapped[float] = mapped_column(Double)
    lng: Mapped[float] = mapped_column(Double)
    distancia_cauce_m: Mapped[float | None] = mapped_column(Double)
    pendiente: Mapped[float | None] = mapped_column(Double)     # %
    material: Mapped[str | None] = mapped_column(Text)
    estado_estructural: Mapped[str | None] = mapped_column(Text)
    ocupacion: Mapped[str | None] = mapped_column(Text)        # formal / informal
    eventos_previos: Mapped[int] = mapped_column(Integer)
    poblacion: Mapped[int] = mapped_column(Integer)
    puntaje_riesgo: Mapped[float | None] = mapped_column(Double)   # lo escribe la app al calcular
    nivel_riesgo: Mapped[str | None] = mapped_column(Text, index=True)
    posicion: Mapped[int | None] = mapped_column(Integer)
    construccion_2026: Mapped[bool] = mapped_column(Boolean)
    sin_visita_tecnica: Mapped[bool] = mapped_column(Boolean)
    # Resto de campos del análisis (para reconstruir exactamente lo que usa el modelo)
    codigo_predial: Mapped[str] = mapped_column(Text)
    tipo_amenaza: Mapped[str] = mapped_column(Text, index=True)
    fuente_amenaza: Mapped[str] = mapped_column(Text)
    nivel_amenaza: Mapped[str] = mapped_column(Text)
    distancia_vegetacion_m: Mapped[float | None] = mapped_column(Double)
    uso: Mapped[str] = mapped_column(Text)
    estrato: Mapped[int | None] = mapped_column(Integer)
    num_pisos: Mapped[int | None] = mapped_column(Integer)
    anio_construccion: Mapped[int | None] = mapped_column(Integer)
    area_m2: Mapped[float | None] = mapped_column(Double)
    alcantarillado: Mapped[bool | None] = mapped_column(Boolean)
    muro_contencion: Mapped[bool | None] = mapped_column(Boolean)
    fecha_ultimo_evento: Mapped[date | None] = mapped_column(Date)
    num_hogares: Mapped[int] = mapped_column(Integer)
    menores_5: Mapped[int] = mapped_column(Integer)
    adultos_mayores: Mapped[int] = mapped_column(Integer)
    personas_discapacidad: Mapped[int] = mapped_column(Integer)
    avaluo_cop: Mapped[float | None] = mapped_column(Double)
    fecha_ultima_visita: Mapped[date | None] = mapped_column(Date)
    marcas: Mapped[list] = mapped_column(JSONB, default=list)
    dist_salud_m: Mapped[float | None] = mapped_column(Double)
    dist_via_salida_m: Mapped[float | None] = mapped_column(Double)
    capas: Mapped[dict] = mapped_column(JSON, default=dict)
    confianza_nivel: Mapped[str | None] = mapped_column(Text)
    direccion_original: Mapped[str | None] = mapped_column(Text)
    lat_direccion: Mapped[float | None] = mapped_column(Double)
    lon_direccion: Mapped[float | None] = mapped_column(Double)
    ubicacion_direccion: Mapped[str | None] = mapped_column(Text)
    orden: Mapped[int] = mapped_column(Integer)


class Hogar(Base):
    """Restringida (Ley 1581 de 2012): sin nombres ni documentos; teléfono enmascarado. La vista pública no la usa
    y el rol de lectura pública no tiene permiso sobre ella."""
    __tablename__ = "hogares"
    id_hogar: Mapped[str] = mapped_column(Text, primary_key=True)
    id_inmueble: Mapped[str] = mapped_column(ForeignKey("inmuebles.id_inmueble", ondelete="CASCADE"), index=True)
    personas: Mapped[int] = mapped_column(Integer)
    menores_5: Mapped[int] = mapped_column(Integer)
    adultos_mayores: Mapped[int] = mapped_column(Integer)
    discapacidad: Mapped[int] = mapped_column(Integer)
    grupo_sisben: Mapped[str | None] = mapped_column(Text)
    tenencia: Mapped[str | None] = mapped_column(Text)
    canal_contacto: Mapped[str | None] = mapped_column(Text)
    telefono_enmascarado: Mapped[str | None] = mapped_column(Text)
    acepta_notificaciones: Mapped[bool] = mapped_column(Boolean, index=True)
    orden: Mapped[int] = mapped_column(Integer)


class EventoHistorico(Base):
    __tablename__ = "eventos_historicos"
    id_evento: Mapped[str] = mapped_column(Text, primary_key=True)
    fecha: Mapped[date] = mapped_column(Date)
    tipo_evento: Mapped[str] = mapped_column(Text)
    id_zona: Mapped[str] = mapped_column(Text, index=True)
    barrio: Mapped[str] = mapped_column(Text)
    lat: Mapped[float] = mapped_column(Double)
    lng: Mapped[float] = mapped_column(Double)
    lluvia_mm_24h: Mapped[float | None] = mapped_column(Double)
    viviendas_afectadas: Mapped[int] = mapped_column(Integer)
    viviendas_destruidas: Mapped[int] = mapped_column(Integer)
    personas_afectadas: Mapped[int] = mapped_column(Integer)
    personas_heridas: Mapped[int] = mapped_column(Integer)
    atendido_por: Mapped[str] = mapped_column(Text)
    orden: Mapped[int] = mapped_column(Integer)


class EstacionLluvia(Base):
    __tablename__ = "estaciones_lluvia"
    id_estacion: Mapped[str] = mapped_column(Text, primary_key=True)
    nombre: Mapped[str] = mapped_column(Text)
    lat: Mapped[float] = mapped_column(Double)
    lng: Mapped[float] = mapped_column(Double)
    zonas_cubiertas: Mapped[list] = mapped_column(JSONB, default=list)
    orden: Mapped[int] = mapped_column(Integer)


class LluviaHoraria(Base):
    __tablename__ = "lluvia_horaria"
    __table_args__ = (PrimaryKeyConstraint("id_estacion", "fecha_hora"),)  # índice por estación y hora
    id_estacion: Mapped[str] = mapped_column(ForeignKey("estaciones_lluvia.id_estacion", ondelete="CASCADE"))
    fecha_hora: Mapped[datetime] = mapped_column(DateTime(timezone=False))
    lluvia_mm: Mapped[float] = mapped_column(Double)


class CostoReferencia(Base):
    __tablename__ = "costos_referencia"
    clave: Mapped[str] = mapped_column(Text, primary_key=True)
    intervencion: Mapped[str] = mapped_column(Text)
    unidad: Mapped[str] = mapped_column(Text)
    costo_referencia_cop: Mapped[float] = mapped_column(Double)
    orden: Mapped[int] = mapped_column(Integer)


class PuntoAyuda(Base):
    """Hospitales, policía, bomberos, colegios y centros comunitarios (OpenStreetMap, ODbL)."""
    __tablename__ = "puntos_ayuda"
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    categoria: Mapped[str] = mapped_column(Text, index=True)
    nombre: Mapped[str | None] = mapped_column(Text)
    posible_albergue: Mapped[bool] = mapped_column(Boolean, default=False)
    lat: Mapped[float] = mapped_column(Double)
    lng: Mapped[float] = mapped_column(Double)
    propiedades: Mapped[dict] = mapped_column(JSON, default=dict)
    orden: Mapped[int] = mapped_column(Integer)


class CapaReferencia(Base):
    """Capas que la app usa enteras: la red de calles para rutas a pie y los metadatos de cada fuente."""
    __tablename__ = "capas_referencia"
    clave: Mapped[str] = mapped_column(Text, primary_key=True)
    contenido: Mapped[dict | list | None] = mapped_column(JSON)
    actualizada_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class LogLimpiezaDatos(Base):
    __tablename__ = "log_limpieza_datos"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ejecucion: Mapped[str] = mapped_column(Text, index=True)    # una por corrida del seed
    registrado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    clave: Mapped[str] = mapped_column(Text)
    titulo: Mapped[str] = mapped_column(Text)
    accion: Mapped[str] = mapped_column(Text)
    cantidad: Mapped[int] = mapped_column(Integer)
    ids: Mapped[list] = mapped_column(JSONB, default=list)
    detalle: Mapped[list] = mapped_column(JSON, default=list)
    orden: Mapped[int] = mapped_column(Integer)


class MetadatoCarga(Base):
    """origen, resumen de la limpieza y metadatos de la carga vigente."""
    __tablename__ = "metadatos_carga"
    clave: Mapped[str] = mapped_column(Text, primary_key=True)
    valor: Mapped[dict | list | str | None] = mapped_column(JSON)


# --- Operación (escritas por la app) ----------------------------------------------------------------------------

class Bitacora(Base):
    __tablename__ = "bitacora"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    fecha: Mapped[str | None] = mapped_column(Text)
    rol: Mapped[str | None] = mapped_column(Text)
    accion: Mapped[str | None] = mapped_column(Text)
    recurso: Mapped[str | None] = mapped_column(Text)
    persona: Mapped[str | None] = mapped_column(Text)


class Visita(Base):
    __tablename__ = "visitas"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    id_inmueble: Mapped[str | None] = mapped_column(Text, index=True)
    fecha: Mapped[str | None] = mapped_column(Text)
    estado_estructural: Mapped[str | None] = mapped_column(Text)
    material: Mapped[str | None] = mapped_column(Text)
    muro_contencion: Mapped[int | None] = mapped_column(Integer)
    senales: Mapped[str | None] = mapped_column(Text)
    notas: Mapped[str | None] = mapped_column(Text)
    datos_retirados: Mapped[int | None] = mapped_column(Integer)
    puntaje_antes: Mapped[float | None] = mapped_column(Double)
    nivel_antes: Mapped[str | None] = mapped_column(Text)
    creada_en: Mapped[str | None] = mapped_column(Text)
    por: Mapped[str | None] = mapped_column(Text)


class Notificacion(Base):
    __tablename__ = "notificaciones"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    fecha: Mapped[str | None] = mapped_column(Text)
    zona: Mapped[str | None] = mapped_column(Text)
    motivo: Mapped[str | None] = mapped_column(Text)
    directos: Mapped[int | None] = mapped_column(Integer)
    sin_consentimiento: Mapped[int | None] = mapped_column(Integer)
    por_canal: Mapped[str | None] = mapped_column(Text)


class ReporteCiudadano(Base):
    __tablename__ = "reportes_ciudadanos"
    codigo: Mapped[str] = mapped_column(Text, primary_key=True)
    creado_en: Mapped[str] = mapped_column(Text)
    actualizado_en: Mapped[str] = mapped_column(Text)
    lat: Mapped[float] = mapped_column(Double)
    lon: Mapped[float] = mapped_column(Double)
    tipo: Mapped[str] = mapped_column(Text)
    tipo_elegido_por: Mapped[str] = mapped_column(Text)
    urgente: Mapped[int] = mapped_column(Integer)
    descripcion: Mapped[str] = mapped_column(Text)
    datos_retirados: Mapped[int] = mapped_column(Integer)
    sector: Mapped[str | None] = mapped_column(Text)
    amenazas: Mapped[str] = mapped_column(Text)
    estado: Mapped[str] = mapped_column(Text, index=True)
    zona_vinculada: Mapped[str | None] = mapped_column(Text)
    fotos: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class FotoReporte(Base):
    __tablename__ = "fotos_reporte"
    __table_args__ = (PrimaryKeyConstraint("codigo", "n"),)
    codigo: Mapped[str] = mapped_column(ForeignKey("reportes_ciudadanos.codigo", ondelete="CASCADE"))
    n: Mapped[int] = mapped_column(Integer)
    jpeg: Mapped[bytes] = mapped_column(LargeBinary)
    ancho: Mapped[int] = mapped_column(Integer)
    alto: Mapped[int] = mapped_column(Integer)


class PlanCampo(Base):
    __tablename__ = "planes_campo"
    zona: Mapped[str] = mapped_column(Text, primary_key=True)
    version: Mapped[int | None] = mapped_column(Integer)
    enviado_en: Mapped[str | None] = mapped_column(Text)
    enviado_por: Mapped[str | None] = mapped_column(Text)
    plan: Mapped[str | None] = mapped_column(Text)


class TareaCampo(Base):
    __tablename__ = "tareas_campo"
    __table_args__ = (Index("ix_tareas_zona", "zona", "vigente"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    zona: Mapped[str | None] = mapped_column(Text)
    version: Mapped[int | None] = mapped_column(Integer)
    vigente: Mapped[int | None] = mapped_column(Integer)
    orden: Mapped[int | None] = mapped_column(Integer)
    seccion: Mapped[str | None] = mapped_column(Text)
    texto: Mapped[str | None] = mapped_column(Text)
    responsable: Mapped[str | None] = mapped_column(Text)
    evidencia: Mapped[str | None] = mapped_column(Text)
    estado: Mapped[str | None] = mapped_column(Text)
    nota: Mapped[str | None] = mapped_column(Text)
    actualizado_en: Mapped[str | None] = mapped_column(Text)
    actualizado_por: Mapped[str | None] = mapped_column(Text)


class AvanceCampo(Base):
    """Historial de cada cambio de estado de una acción del plan en campo."""
    __tablename__ = "avance_campo"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    tarea: Mapped[int | None] = mapped_column(Integer)
    zona: Mapped[str | None] = mapped_column(Text, index=True)
    fecha: Mapped[str | None] = mapped_column(Text)
    estado: Mapped[str | None] = mapped_column(Text)
    nota: Mapped[str | None] = mapped_column(Text)
    fotos: Mapped[int | None] = mapped_column(Integer)
    por: Mapped[str | None] = mapped_column(Text)


class FotoTarea(Base):
    __tablename__ = "fotos_tarea"
    __table_args__ = (PrimaryKeyConstraint("tarea", "n"),)
    tarea: Mapped[int] = mapped_column(Integer)
    n: Mapped[int] = mapped_column(Integer)
    jpeg: Mapped[bytes | None] = mapped_column(LargeBinary)
    ancho: Mapped[int | None] = mapped_column(Integer)
    alto: Mapped[int | None] = mapped_column(Integer)
    subida_en: Mapped[str | None] = mapped_column(Text)


class Alerta(Base):
    __tablename__ = "alertas"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    creada_en: Mapped[str | None] = mapped_column(Text)
    zona: Mapped[str | None] = mapped_column(Text, index=True)
    nivel: Mapped[int | None] = mapped_column(Integer)
    estado: Mapped[str | None] = mapped_column(Text, index=True)
    origen: Mapped[str | None] = mapped_column(Text)
    ref: Mapped[str | None] = mapped_column(Text)
    titulo: Mapped[str | None] = mapped_column(Text)
    texto: Mapped[str | None] = mapped_column(Text)
    sms: Mapped[str | None] = mapped_column(Text)
    refugio: Mapped[str | None] = mapped_column(Text)
    lat: Mapped[float | None] = mapped_column(Double)
    lon: Mapped[float | None] = mapped_column(Double)
    cerrada_en: Mapped[str | None] = mapped_column(Text)
    cierra: Mapped[str | None] = mapped_column(Text)


class AuditoriaAlerta(Base):
    """Cada despacho de una alerta (SMS Vonage o push): destinatarios, teléfonos enmascarados e ids del proveedor."""
    __tablename__ = "auditoria_alertas"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    fecha: Mapped[str | None] = mapped_column(Text)
    zona: Mapped[str | None] = mapped_column(Text)
    nivel: Mapped[int | None] = mapped_column(Integer)
    disparo: Mapped[str | None] = mapped_column(Text)
    canal: Mapped[str | None] = mapped_column(Text)
    destinatarios: Mapped[int | None] = mapped_column(Integer)
    reales: Mapped[int | None] = mapped_column(Integer)
    simulados: Mapped[int | None] = mapped_column(Integer)
    excluidos: Mapped[int | None] = mapped_column(Integer)
    omitidos: Mapped[int | None] = mapped_column(Integer)
    telefonos: Mapped[str | None] = mapped_column(Text)
    message_ids: Mapped[str | None] = mapped_column(Text)
    modo: Mapped[str | None] = mapped_column(Text)
    texto: Mapped[str | None] = mapped_column(Text)
    alerta: Mapped[int | None] = mapped_column(Integer)
    rol: Mapped[str | None] = mapped_column(Text)
    nota: Mapped[str | None] = mapped_column(Text)


class EnvioSMS(Base):
    """Para la espera de 120 min: guarda un hash del número, nunca el número."""
    __tablename__ = "envios_sms"
    __table_args__ = (Index("envios_sms_clave", "clave", "zona"),)
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    clave: Mapped[str | None] = mapped_column(Text)
    zona: Mapped[str | None] = mapped_column(Text)
    fecha: Mapped[str | None] = mapped_column(Text)


class LecturaAlerta(Base):
    __tablename__ = "lecturas_alertas"
    __table_args__ = (PrimaryKeyConstraint("dispositivo", "alerta"),)
    dispositivo: Mapped[str] = mapped_column(Text)
    alerta: Mapped[int] = mapped_column(Integer)


class SuscripcionPush(Base):
    """Solo celdas de ~2 km por suscripción: nunca la ubicación exacta ni el teléfono."""
    __tablename__ = "suscripciones_push"
    endpoint: Mapped[str] = mapped_column(Text, primary_key=True)
    p256dh: Mapped[str] = mapped_column(Text)
    auth: Mapped[str] = mapped_column(Text)
    celdas: Mapped[str] = mapped_column(Text)
    creada_en: Mapped[str] = mapped_column(Text)
    ultimo_envio: Mapped[str | None] = mapped_column(Text)
    ultimo_episodio: Mapped[str | None] = mapped_column(Text)
    envios: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class PlanQVACCache(Base):
    """Decisiones y planes que QVAC ya produjo (antes backend/reportes/plan_qvac.json)."""
    __tablename__ = "plan_qvac_cache"
    llave: Mapped[str] = mapped_column(Text, primary_key=True)
    valor: Mapped[dict] = mapped_column(JSON)


TABLAS_OPERATIVAS = ("bitacora", "visitas", "notificaciones", "fotos_reporte", "reportes_ciudadanos", "planes_campo",
                     "tareas_campo", "avance_campo", "fotos_tarea", "alertas", "auditoria_alertas", "envios_sms",
                     "lecturas_alertas", "suscripciones_push")
