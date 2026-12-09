# Entrega de ingeniería de datos para el backend

Reto *Prevención del Riesgo* (Territorio Previene) · generado el 2026-12-09 · contrato de datos **v1.4.0**.

> Empiece por `GUIA_RAPIDA.md` (una página). Este documento es el detalle.

## 1. Alcance de esta entrega

**Ingeniería de datos entrega:** (1) los datos de entrada limpios, (2) el motor con sus criterios y variables y (3) sus resultados.
**El backend construye:** el plan de prevención, la API, la interfaz y las notificaciones, a partir de estos resultados.
El motor no envía mensajes ni arma el plan que se presenta: calcula el riesgo y la alerta, y los explica.
El plan que calcula el motor hoy está en `07_referencia_plan_no_contractual/` solo como ejemplo; no es parte del contrato y el backend puede ignorarlo.

## 2. Contenido

| Carpeta | Qué es | Acceso |
|---|---|---|
| `01_entradas_limpias/` | Inmuebles, eventos, hogares y zonas ya limpios; capas externas y distancias de respuesta; registro de correcciones (`log_limpieza.csv`) | `hogares_restringido.csv` restringido; el resto interno |
| `02_resultados_internos/` | Puntaje, nivel, posición y explicación por inmueble; confianza (sensibilidad); alerta por zona; GeoJSON de inmuebles | Funcionario |
| `03_resultados_agregados/` | Indicadores por nivel, riesgo por barrio (k ≥ 5), perfil por zona, lluvia por hora | Público agregado |
| `04_contrato/` | Esquema, tipos, rangos y diccionario de cada columna | Desarrollo |
| `05_documentos/` | Guía técnica del modelo, mapa del proceso, documento de integración | Todos |
| `06_motor/` | Código, entradas crudas y datos externos (DEM, WorldCover, OpenStreetMap; fuentes en `capas_externas/FUENTES_EXTERNAS.md`) para regenerar todo sin descargar nada | Ingeniería de datos |
| `07_referencia_plan_no_contractual/` | Plan del motor (medida por inmueble, orden de zonas, costos): ejemplo | No contractual |

## 3. Criterios y variables del motor

**Riesgo = Amenaza × (w·Vulnerabilidad física + (1−w)·Vulnerabilidad social) × Exposición** (Ley 1523 de 2012), con w = 0.45.
Puntaje = 100·A·V·E / REF × 100, acotado a 0–100 (REF = 45.5, calibración propia de este territorio). Niveles: bajo < 25, medio 25–50, alto 50–75, crítico ≥ 75.

| Componente | Variables y pesos |
|---|---|
| Amenaza (A) | nivel 0.45, fisica 0.315, eventos 0.135, zona 0.1: nivel de amenaza de la zona, variable física del sitio (distancia al cauce, pendiente o distancia a vegetación), eventos previos del inmueble y factor histórico de la zona (con vida media 5 años y encogimiento). Se mezcla con la sensibilidad al umbral de lluvia (5 %) |
| Vulnerabilidad física (VF) | material 0.3, estado 0.35, informal 0.1, especifica 0.25: material, estado estructural, ocupación informal y variable específica (alcantarillado en inundación, muro en deslizamiento) |
| Vulnerabilidad social (VS) | composicion 0.486, sisben 0.2025, tenencia 0.1215, hacinamiento 0.09, acceso_salud 0.05, acceso_via 0.05: composición del hogar, SISBÉN, tenencia, hacinamiento, distancia a centro de salud y a vía de salida |
| Exposición (E) | log(1 + personas) / log(1 + 14), con piso 0.1 |
| Multiamenaza | Se calcula el riesgo por cada amenaza que alcanza al inmueble y se toma la mayor; si domina una amenaza secundaria (capa externa, confianza baja) queda marcada (`es_secundaria_dominante`) |

Las reglas de cada limpieza (D1–D14: duplicados, coordenadas invertidas, barrios, vacíos, edad del adulto mayor, dirección frente a coordenada) están en `01_entradas_limpias/log_limpieza.csv` (16 decisiones registradas). Todos los parámetros están en `06_motor/modelo_config.py`.

## 4. Resultados

`02_resultados_internos/resultados_riesgo.csv`, una fila por inmueble (910): `id_inmueble, puntaje, nivel, posicion, id_zona, tipo_amenaza, amenaza, vuln_fisica, vuln_social, exposicion, puntaje_sin_tope, explicacion_top3, efecto_exposicion_pts`.
`posicion` ordena por `puntaje_sin_tope` (sin el tope de 100), luego vulnerables y personas. `explicacion_top3` lista las tres variables que más subieron el puntaje.
`sensibilidad_inmuebles.csv` agrega la confianza: probabilidad de cada nivel, nivel más probable y rango probable (2.000 simulaciones variando todos los pesos).
`alerta_lluvia_zonas.csv`: estado por zona (alerta, prealerta, normal, no aplica), umbral, `mensaje_zona` listo para enviar, y cuántos hogares son notificables.

**Inmuebles y personas por nivel** (`indicadores_nivel.csv`)

| Nivel | Inmuebles | Personas | Menores de 5 | Adultos mayores | Discapacidad |
|---|---|---|---|---|---|
| crítico | 72 | 595 | 124 | 84 | 12 |
| alto | 181 | 1.201 | 269 | 156 | 20 |
| medio | 388 | 1.856 | 333 | 234 | 39 |
| bajo | 269 | 908 | 139 | 101 | 14 |

## 5. Qué puede construir el backend con esto

| Necesidad del reto | Dato |
|---|---|
| Mapa de inmuebles por nivel | `inmuebles_riesgo.geojson` (nivel, puntaje, posición, explicación, confianza) |
| Mapa de zonas y cauces | `01_entradas_limpias/zonas_amenaza.geojson` (polígonos y cauces; `elemento`) |
| Lista priorizada con filtros por localidad, barrio, zona y amenaza | `resultados_riesgo.csv` + `inmuebles_limpio.csv` (`localidad`, `barrio`, llave `id_inmueble`) |
| Explicación por inmueble | `explicacion_top3` y los componentes `vuln_fisica`, `vuln_social`, `exposicion`, `amenaza` |
| Indicadores por nivel y población vulnerable | `indicadores_nivel.csv` |
| Plan, medidas, orden de zonas y meta de reducción | Lo define el backend; el motor entrega nivel, puntaje, variables físicas y vulnerables por inmueble. Ejemplo en `07_...` |
| Alerta por lluvia | `alerta_lluvia_zonas.csv`, `alerta_lluvia_horas.csv` |
| Notificaciones | `alerta_lluvia_zonas.csv` + `hogares_restringido.csv`, ver sección 6 |

## 6. Roles y privacidad (Ley 1581 de 2012)

- **Consulta pública:** solo `03_resultados_agregados/`. Nunca inmuebles individuales, predial, direcciones, avalúo ni hogares. La capa por barrio excluye barrios con menos de 5 inmuebles.
- **Funcionario:** además `01_entradas_limpias/` (menos hogares) y `02_resultados_internos/`. Tienen ubicación por inmueble y `codigo_predial`; requieren inicio de sesión.
- **Restringido:** `hogares_restringido.csv`. Para mensajes a un hogar, usar solo filas con `acepta_notificaciones = True`, el `canal_contacto_preferido` y el `telefono_enmascarado` (números de prueba o envío simulado). Notificables: 992 de 1.220. Registrar quién consulta esta capa.
- **Alerta general por zona:** no usa datos de hogares. Estado en la última hora de datos (un mes de lluvia de septiembre): NORMAL: 9, PREALERTA: 3, NO_APLICA: 2.

## 7. Llaves y formatos

`id_inmueble` (inmuebles, resultados, hogares, GeoJSON) · `id_zona` (zonas, alertas, perfil) · `barrio`/`localidad` (capa agregada) · `codigo_predial` (catastro; nulo en informales).
CSV en UTF-8 con BOM; GeoJSON en WGS84 (longitud, latitud). Cada columna está descrita en `04_contrato/DICCIONARIO.csv`.

## 8. Actualizar los datos

Reemplazar las entradas en `06_motor/sample_datos_reto_prevencion/` (o apuntar a otra carpeta con `--entrada <carpeta>`) y ejecutar:

```
python -m pip install -r requirements.txt
python -I pipeline.py
python -I empaquetar_entrega.py   # regenera esta carpeta
```
El flujo se detiene en el primer error y valida el contrato. Estado de vías opcional: `06_motor/entradas_operativas/estado_vias.csv` (hoy sin reportes). Con otro territorio hay que recalibrar `REF`; el pipeline se detiene y lo exige.

## 9. Límites que el backend debe conocer

- Los datos del sample son **sintéticos**: coordenadas y direcciones no coinciden con el terreno ni entre sí; la coordenada es la referencia.
- Los pesos son criterio experto, sin datos de daños para calibrarlos. El nivel más probable coincide con el publicado en el 94,8 % de los inmuebles; 31 de los 72 críticos tienen una estabilidad de nivel menor a 80 %: conviene mostrar `confianza_nivel`.
- Los niveles: 72 críticos, 181 altos, 388 medios y 269 bajos.
- Las amenazas secundarias salen de capas globales con confianza baja: no deberían activar obras ni reubicación sin verificar en campo.
- Las distancias a salud y a vías salen de OpenStreetMap en línea recta, con confianza baja porque las coordenadas del sample son sintéticas.
- La alerta usa lluvia observada, sin pronóstico, y no cambia el puntaje.
- `inmuebles_riesgo.geojson` incluye `medida` y `acciones` del plan de referencia; ignorarlas si el backend define su propio plan.
