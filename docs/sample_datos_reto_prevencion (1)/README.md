# Sample de datos — Reto "Territorio Previene"

Hackatón Territorios Inteligentes · Reto de prevención del riesgo en el territorio

> **Datos 100 % sintéticos.** Los barrios, las zonas de amenaza, los inmuebles, los hogares y los eventos son inventados con fines académicos. No representan ningún mapa oficial de amenaza ni información de ninguna entidad. No contienen nombres, documentos ni teléfonos reales.

## Archivos

| Archivo | Filas | Para qué sirve |
| --- | --- | --- |
| `inmuebles.csv` | 915 (910 + 5 duplicados) | Tabla principal: ubicación, amenaza, vulnerabilidad física y exposición de cada inmueble. |
| `hogares.csv` | 1.220 | Composición de cada hogar (vulnerabilidad social) y canal de contacto. Se une por `id_inmueble`. |
| `zonas_amenaza.geojson` | 35 elementos | 14 zonas (7 de inundación por desbordamiento, 5 de deslizamiento, 2 de incendio de cobertura vegetal) con polígonos de amenaza alta y media, y cauces de los cuerpos de agua. |
| `eventos_historicos.csv` | 140 | Emergencias 2015–2026 por zona, con lluvia del día y afectación. |
| `estaciones_lluvia.csv` | 4 | Estaciones pluviométricas y zonas que cubren. *Bonus.* |
| `lluvia_horaria_sep2026.csv` | 2.880 | Lluvia hora a hora, septiembre 2026. *Bonus alerta temprana.* |
| `costos_referencia.csv` | 8 | Costos ficticios de mitigación y reubicación. *Bonus.* |
| `diccionario_de_datos.csv` | — | Descripción de cada campo. |
| `sample_datos_reto_prevencion.xlsx` | — | Todo lo anterior (menos el GeoJSON) en un solo Excel. |

Coordenadas en WGS84 (EPSG:4326). Codificación UTF-8. Separador coma.

## Relaciones

```
zonas_amenaza.geojson (id_zona) ──< inmuebles.csv (id_inmueble) ──< hogares.csv
            │
            └──< eventos_historicos.csv (id_zona)
            └──< estaciones_lluvia.csv (zonas_cubiertas)
```

## Ojo: `nivel_amenaza` no es el riesgo

`nivel_amenaza` describe el sitio (qué tan cerca del cauce, de la vegetación o qué tan empinada la ladera). El **riesgo** que deben calcular combina:

- **Amenaza**: `nivel_amenaza`, `distancia_cauce_m`, `distancia_vegetacion_m`, `pendiente_terreno_pct`, eventos de la zona.
- **Vulnerabilidad física**: `material_predominante`, `estado_estructural`, `tipo_ocupacion`, `tiene_alcantarillado`, `tiene_muro_contencion`, `eventos_previos`.
- **Vulnerabilidad social y exposición**: `num_personas`, `menores_5`, `adultos_mayores`, `personas_discapacidad`, `grupo_sisben`, `tenencia`.

Cómo ponderar cada variable es decisión del equipo, y debe quedar explicada.

## Errores intencionales

Parte del reto es detectarlos y tratarlos:

- 5 filas duplicadas en `inmuebles.csv`
- 3 inmuebles con latitud y longitud invertidas
- 6 barrios escritos en MAYÚSCULAS
- Vacíos en `estado_estructural` (22) y `material_predominante` (15)
- 41 inmuebles con `anio_construccion_aprox = 2026`: construcciones nuevas en zona de amenaza, la mayoría sin visita técnica

## Carga rápida

```python
import pandas as pd, geopandas as gpd
inm = pd.read_csv("inmuebles.csv")
hog = pd.read_csv("hogares.csv")
zonas = gpd.read_file("zonas_amenaza.geojson")
```

```javascript
// Leaflet
fetch("zonas_amenaza.geojson").then(r => r.json()).then(g => L.geoJSON(g).addTo(map));
```
