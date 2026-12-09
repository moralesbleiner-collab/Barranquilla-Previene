# Formato de los datos

La herramienta lee una carpeta con tres archivos. Por defecto usa `backend/data/demo/`, que son **datos sintéticos**. Para usar otros datos:

```bash
PREVIENE_DATOS=/ruta/a/la/carpeta uvicorn app.main:app --port 8010
```

En PowerShell: `$env:PREVIENE_DATOS="C:\ruta\carpeta"` antes de arrancar.

Antes de cargar datos nuevos, revísalos con:

```bash
python scripts/validar_datos.py /ruta/a/la/carpeta
```

El script indica:
- qué columnas reconoce, cuáles no usa y cuáles faltan;
- cuántos inmuebles quedan fuera de las zonas de amenaza;
- qué datos faltan en cada campo;
- cómo queda el plan.

## 1. `amenazas.geojson` (obligatorio)

Es un FeatureCollection de polígonos (`Polygon` o `MultiPolygon`), en coordenadas WGS84 (longitud, latitud).

| Propiedad | Alias reconocidos | Valores |
|---|---|---|
| `id` | codigo, id_zona, objectid, fid | Texto. Si falta, se numera |
| `nombre` | zona, sector, descripcion | Texto |
| `tipo` | amenaza, tipo_amenaza, fenomeno, evento | Contiene «inund» o «desbord» → inundación; «desliz», «remoción» o «movimiento en masa» → deslizamiento; «incend», «forestal» o «vegetal» → incendio |
| `nivel` | nivel_amenaza, categoria, grado, calificacion | alta/alto/3, media/medio/moderada/2, baja/bajo/1 |

Las zonas con tipo o nivel no reconocido se descartan y quedan anotadas en los avisos. Las zonas pueden superponerse: un inmueble puede estar en amenaza de inundación y de incendio a la vez.

## 2. `inmuebles.csv` (obligatorio)

El separador puede ser coma o punto y coma, y el decimal puede ir con coma. El archivo debe estar en UTF-8.

| Columna | Alias reconocidos | Valores |
|---|---|---|
| `id` | id_inmueble, codigo, cod_predio, predio, referencia_catastral, chip | Texto (une con hogares) |
| `lat`, `lon` | latitud/longitud, y/x | Grados decimales. Si vienen invertidas, se corrigen |
| `zona` | sector, barrio, zona_intervencion, comuna | Unidad del plan. Si falta, se usa el nombre de la zona de amenaza |
| `material` | material_muros, material_paredes, material_predominante, tipo_construccion | Madera, zinc o desechos → precario; bahareque, tapia o adobe; bloque o ladrillo → sin confinar; confinada o concreto |
| `estado` | estado_conservacion, estado_estructura, condicion | malo/deficiente, regular/aceptable, bueno |
| `pisos` | num_pisos, n_pisos, niveles | Entero |
| `ocupacion_informal` | informal, asentamiento_informal, sin_licencia | sí/no, 1/0 |
| `uso` | uso_predio, destino | Texto (solo informativo) |

Los inmuebles que no caen en ninguna zona de amenaza no entran en el plan, y se cuentan en los avisos.

## 3. `hogares.csv` (recomendado)

Un inmueble puede tener varios hogares.

| Columna | Alias reconocidos | Valores |
|---|---|---|
| `inmueble_id` | id_inmueble, predio, cod_predio, id_vivienda | Igual al `id` del inmueble |
| `personas` | num_personas, integrantes, total_personas | Entero |
| `menores_5` | menores_de_5, menores | Entero |
| `mayores_65` | mayores_de_65, adultos_mayores, mayores | Entero |
| `personas_discapacidad` | discapacidad, con_discapacidad | Entero |
| `pobreza` | pobre, sisben, grupo_sisben, pobreza_multidimensional | sí/no, o grupo Sisbén IV: A y B cuentan como pobreza; C y D no |

Sin este archivo la herramienta funciona, pero la vulnerabilidad social de todos los inmuebles queda como dato faltante.

## 4. `metadatos.json` y `medidas.json` (opcionales)

- `metadatos.json`:
  - `{"demo": true, "nota": "...", "fuentes": [...]}`;
  - con `"demo": true` la aplicación muestra el aviso de datos de demostración;
  - si el archivo no existe, se asume que los datos son reales.
- `medidas.json` cambia los efectos supuestos de las medidas sin tocar código. Por ejemplo:

  ```json
  { "mitigar": { "factor_amenaza": { "inundacion": 0.5, "deslizamiento": 0.8, "incendio": 0.4 } },
    "vigilar": { "factor_social": 0.75 } }
  ```

## Datos faltantes

Nunca se inventa un valor:
- si falta un factor, el cálculo usa 0,5 (el punto medio);
- la ficha del inmueble lo muestra como «sin dato»;
- los avisos dicen cuántos faltan.
