# Guía rápida · motor de riesgo

**Qué hace:** lee los datos del territorio, los limpia, calcula el riesgo de cada inmueble (amenaza × vulnerabilidad × exposición, Ley 1523) y entrega resultados al backend.
**Qué no hace:** no arma el plan de prevención, no tiene API ni interfaz, no envía mensajes. Eso lo construye el backend.

## 1. Cómo entregar los datos al backend (recomendado)

**Por archivos con contrato versionado (CSV y GeoJSON), en una carpeta o almacenamiento compartido. El backend los carga a su base de datos y expone la API.**
- El motor es un cálculo por lotes: se ejecuta cuando cambia un dato y deja todo listo en segundos.
- Los archivos tienen esquema, tipos y rangos validados (`04_contrato/`) y cada corrida deja huellas (`MANIFIESTO.json`): el backend sabe qué recibe y si cambió.
- Separar quién ve qué es simple: una carpeta por nivel de acceso (público agregado, interno, restringido).
- Una API dentro del motor expondría datos de hogares (Ley 1581) y duplicaría lo que el backend ya debe hacer.

## 2. Cómo funciona

```
Entradas (CSV, GeoJSON, OSM)  →  Verificación  →  Limpieza  →  Motor de riesgo  →  Resultados
 10 conexiones            paso 0            D1–D14       paso 3–7           carpetas 02 y 03
```

## 3. Conexiones de entrada

Carpeta de entrada por defecto: `sample_datos_reto_prevencion/`. Para otro territorio: `python -I pipeline.py --entrada <carpeta>` (mismos nombres y columnas). El paso 0 las verifica y **detiene el motor** si falta un archivo, una columna o se rompe una relación (hogar sin inmueble, zona desconocida).

| Archivo | Origen | Estado |
|---|---|---|
| `inmuebles.csv` | Catastro y fichas de visita | AVISO |
| `hogares.csv` | SISBÉN / registro de hogares | OK |
| `eventos_historicos.csv` | Gestión del riesgo y emergencias | AVISO |
| `zonas_amenaza.geojson` | POT / mapa de amenaza | OK |
| `estaciones_lluvia.csv` | Estaciones de lluvia | OK |
| `lluvia_horaria_sep2026.csv` | Estaciones de lluvia (hora a hora) | OK |
| `costos_referencia.csv` | Costos de referencia (solo plan de referencia) | OK |
| `osm_vias.json` | OpenStreetMap: vías de salida | OK |
| `osm_salud.json` | OpenStreetMap: centros de salud | OK |
| `estado_vias.csv` | Reporte operativo de vías (opcional) | OK |

`OK` = listo. `AVISO` = trae problemas conocidos que la limpieza corrige (sección 4). `ERROR` = el motor no corre.
Los datos externos (relieve, cobertura del suelo y OpenStreetMap) van **incluidos** en `06_motor/capas_externas/`, con su fuente y licencia en `FUENTES_EXTERNAS.md`: la carpeta corre sin descargar nada.

## 4. Limpieza (errores del reto)

| Problema declarado en el reto | Qué se encontró | Cómo se trata |
|---|---|---|
| Inmuebles duplicados | 5 | Se elimina el duplicado (915 → 910 filas) |
| Latitud y longitud invertidas | 3 | Se intercambian |
| Barrios en mayúsculas | 6 | Se unifican con su nombre habitual |
| Vacíos en material o estado estructural | 37 | Se marcan `Sin dato` y el inmueble pasa a visita técnica |
| Construcciones de 2026 en zona de amenaza | 41 | Se marcan `construccion_nueva` para visita y control de ocupación |

Además: evento con fecha futura (1) marcado; nivel de amenaza que contradice el polígono (se marca; se corrige solo si polígono y variable física coinciden); adultos mayores de hogares corregidos con la edad del jefe; dirección frente a coordenada (la coordenada manda). Cada decisión queda en `01_entradas_limpias/log_limpieza.csv` y se comprueba con pruebas automáticas (910 inmuebles en resultados).

## 5. Resultados

| Carpeta | Contenido | Quién lo ve |
|---|---|---|
| `02_resultados_internos/` | Puntaje 0–100, nivel, posición, explicación y confianza por inmueble; alerta por zona | Funcionario |
| `03_resultados_agregados/` | Indicadores por nivel, riesgo por barrio (k ≥ 5), perfil por zona, lluvia por hora | Público |
| `01_entradas_limpias/hogares_restringido.csv` | Hogares | Solo notificaciones, con `acepta_notificaciones = True` |

Niveles: bajo < 25 · medio 25–50 · alto 50–75 · crítico ≥ 75 → 72 críticos, 181 altos, 388 medios, 269 bajos.

## 6. Cómo correrlo

```
python -m pip install -r requirements.txt
python -I pipeline.py              # 11 pasos; se detiene en el primer error
python -I empaquetar_entrega.py    # arma la carpeta y el ZIP para el backend
```
Todos los pesos y umbrales están en `modelo_config.py`. Detalle completo: `LEEME_ENTREGA.md`.

## 7. Límites

- Datos **sintéticos**: coordenadas y direcciones no coinciden con el terreno ni entre sí.
- Pesos por criterio experto, sin datos de daños para calibrarlos: mostrar `confianza_nivel`.
- Amenazas secundarias y distancias de OpenStreetMap: confianza baja.
- La alerta usa lluvia observada, sin pronóstico.
