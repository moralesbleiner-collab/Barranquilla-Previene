"""Crea (si no existen) las tablas, la extensión PostGIS, las columnas geométricas, los índices, la vista pública y el
rol de lectura pública. Se puede correr las veces que haga falta.

Privacidad (Ley 1581 de 2012):
- vw_resumen_publico_zonas solo usa zonas_amenaza e inmuebles y entrega conteos por zona y nivel de riesgo. Los
  conteos de 1 a 4 se ocultan (NULL), igual que en la API pública.
- El rol previene_publico (sin inicio de sesión) solo puede leer esa vista. La API pública consulta con
  SET LOCAL ROLE previene_publico: aunque un error de código intentara leer hogares, la base lo rechazaría.
"""
from __future__ import annotations

from sqlalchemy import Engine, text

from .modelos import Base

ROL_PUBLICO = "previene_publico"
VISTA_PUBLICA = "vw_resumen_publico_zonas"

# Columnas PostGIS generadas a partir de las coordenadas o del GeoJSON: siempre coinciden con el dato fuente.
_GEOM = {
    "zonas_amenaza": "geometry(MultiPolygon, 4326) GENERATED ALWAYS AS "
                     "(ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(geometria_geojson::text), 4326))) STORED",
    "poligonos_amenaza": "geometry(Geometry, 4326) GENERATED ALWAYS AS "
                         "(ST_SetSRID(ST_GeomFromGeoJSON(geometria_geojson::text), 4326)) STORED",
    "cauces": "geometry(Geometry, 4326) GENERATED ALWAYS AS "
              "(ST_SetSRID(ST_GeomFromGeoJSON(geometria_geojson::text), 4326)) STORED",
    "inmuebles": "geometry(Point, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lng, lat), 4326)) STORED",
    "eventos_historicos": "geometry(Point, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lng, lat), 4326)) STORED",
    "estaciones_lluvia": "geometry(Point, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lng, lat), 4326)) STORED",
    "puntos_ayuda": "geometry(Point, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lng, lat), 4326)) STORED",
    "reportes_ciudadanos": "geometry(Point, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)) STORED",
}


def _suprimir(expr: str) -> str:
    return f"CASE WHEN {expr} BETWEEN 1 AND 4 THEN NULL ELSE {expr} END"


VISTA_SQL = f"""
CREATE OR REPLACE VIEW {VISTA_PUBLICA} AS
SELECT z.id_zona,
       z.nombre AS nombre_zona,
       z.tipo_amenaza,
       z.localidad,
       z.umbral_mm_h,
       COALESCE(i.nivel_riesgo, 'sin_calcular') AS nivel_riesgo,
       {_suprimir('COUNT(*)')} AS inmuebles,
       {_suprimir('SUM(i.poblacion)')} AS personas,
       {_suprimir('SUM(i.menores_5)')} AS menores_5,
       {_suprimir('SUM(i.adultos_mayores)')} AS adultos_mayores,
       {_suprimir('SUM(i.personas_discapacidad)')} AS personas_discapacidad
FROM zonas_amenaza z
JOIN inmuebles i ON i.id_zona = z.id_zona
GROUP BY z.id_zona, z.nombre, z.tipo_amenaza, z.localidad, z.umbral_mm_h, COALESCE(i.nivel_riesgo, 'sin_calcular')
"""


def crear_esquema(motor: Engine) -> None:
    with motor.begin() as c:
        c.execute(text("CREATE EXTENSION IF NOT EXISTS postgis"))
    Base.metadata.create_all(motor)
    with motor.begin() as c:
        # Bases creadas con una versión anterior: columnas que pasaron de jsonb a json (el seed reescribe su contenido)
        for tabla, columna in c.execute(text(
                "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' "
                "AND data_type = 'jsonb'")).all():
            col = Base.metadata.tables.get(tabla).c.get(columna) if tabla in Base.metadata.tables else None
            if col is not None and type(col.type).__name__ == "JSON":
                c.execute(text(f'ALTER TABLE {tabla} ALTER COLUMN {columna} TYPE json USING {columna}::json'))
        for tabla, tipo in _GEOM.items():
            c.execute(text(f"ALTER TABLE {tabla} ADD COLUMN IF NOT EXISTS geom {tipo}"))
            c.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{tabla}_geom ON {tabla} USING GIST (geom)"))
        c.execute(text("CREATE INDEX IF NOT EXISTS ix_alertas_activas ON alertas (zona) WHERE estado = 'activa'"))
        c.execute(text(VISTA_SQL))
        c.execute(text(f"""
            DO $$ BEGIN
              IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{ROL_PUBLICO}') THEN
                CREATE ROLE {ROL_PUBLICO} NOLOGIN;
              END IF;
            END $$"""))
        c.execute(text(f"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, {ROL_PUBLICO}"))
        c.execute(text(f"GRANT USAGE ON SCHEMA public TO {ROL_PUBLICO}"))
        c.execute(text(f"GRANT SELECT ON {VISTA_PUBLICA} TO {ROL_PUBLICO}"))
