# Contrato de datos del motor de riesgo — v1.4.0

Salidas del motor para interfaz e integraciones. Se generan con `pipeline.py` y se **validan automáticamente** (`contrato_datos.py`): si una salida no cumple el contrato, el flujo falla.

## Cómo usarlo

| Necesito… | Archivo | Acceso |
|---|---|---|
| Lista priorizada de inmuebles con puntaje, nivel, posición y explicación (entregable del reto) | `resultados_riesgo.csv` | interno |
| Medida, costo y efecto por inmueble | `plan_inmuebles.csv` | interno |
| Qué zonas atender primero, con qué medida y meta de reducción | `plan_zonas.csv`, `plan_indicadores.csv` | público agregado |
| Inmuebles, personas y poblacion vulnerable por nivel de riesgo | `indicadores_nivel.csv` | público agregado |
| Mapa de zonas con su plan | `zonas_riesgo.geojson` | público agregado |
| Mapa de inmuebles con riesgo y medida | `inmuebles_riesgo.geojson` | interno |
| Riesgo por amenaza y peso por zona | `perfil_zonas_amenaza.csv` | público agregado |
| Vista pública por barrio (≥ 5 inmuebles) | `riesgo_barrio_publico.csv` | público agregado |
| Qué tan estable es cada resultado | `sensibilidad_inmuebles.csv` | interno |
| Alertas por lluvia (horas en alerta o pre-alerta por zona) | `alerta_lluvia_horas.csv` | público agregado |
| Resumen de alertas por zona y a cuántos hogares avisar | `alerta_lluvia_zonas.csv` | interno |

## Privacidad (Ley 1581 de 2012)

- **Público agregado:** sin datos de hogares ni de inmuebles individuales; la vista por barrio omite barrios con menos de 5 inmuebles. **Interno:** puntajes por inmueble (uso institucional). **Restringido:** `hogares_restringido.csv` (no forma parte de este contrato; notificar solo con `acepta_notificaciones = True`).

## Integración

- **Catastro:** unir por `codigo_predial` (en `inmuebles_riesgo.geojson`; nulo en inmuebles informales) o por `id_inmueble`.
- **SISBÉN:** a nivel de hogar (`hogares_restringido.csv`, `grupo_sisben`), por `id_inmueble`; el motor lo usa en la vulnerabilidad social.
- **POT / mapas de amenaza:** `zonas_riesgo.geojson` por `id_zona`, `tipo_amenaza` y `nivel_amenaza` (WGS84, lon/lat).
- **Costos:** `costos_referencia.csv` del reto; las cifras del plan son estimaciones con supuestos documentados en el notebook (P1–P6).

## Advertencias de uso

- Datos del sample son sintéticos; las capas externas (relieve, cobertura) **no coinciden** con las variables físicas del sample y solo alimentan amenazas secundarias, con confianza baja.
- `REF` (calibración del puntaje) es propia de este conjunto: recalibrar con otro territorio.
- El puntaje es de **priorización**, no una probabilidad de pérdida.

## Versiones

Semver: columna nueva = *minor*; renombrar, borrar o cambiar tipo/significado/unidad = *major*; texto = *patch*.

- **1.0.0** — primera versión del contrato: 7 CSV, 2 GeoJSON.
- **1.4.0** — nuevo `indicadores_nivel.csv` (inmuebles, personas y poblacion vulnerable por nivel de riesgo).
- **1.3.0** — `resultados_riesgo.csv` suma `puntaje_sin_tope`; el ranking ordena por ese valor en vez del puntaje recortado a 100.
- **1.2.0** — `alerta_lluvia_zonas.csv` suma `estado_via` y `via_agrava_alerta` (estado de las vias de salida, entrada operativa); `vuln_social` incorpora hacinamiento y acceso a salud y a via de salida.
- **1.1.0** — se agrega la capa de alerta por lluvia: `alerta_lluvia_horas.csv` y `alerta_lluvia_zonas.csv` (archivos nuevos; sin cambios en los existentes).

## `resultados_riesgo.csv`

Entregable del reto: puntaje, nivel y posicion de priorizacion por inmueble, con componentes y explicacion.  
Acceso: **interno** · Clave: `id_inmueble` · Filas: 910

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `id_inmueble` | str | no |  | Identificador del inmueble (INM-#####). Llave para unir con catastro y con los demas archivos |
| `puntaje` | float | no | [0, 100] | Puntaje de riesgo 0-100 de la amenaza dominante del inmueble |
| `puntaje_sin_tope` | float | no | [0, ∞] | Puntaje antes del tope de 100 (>= puntaje). Ordena el ranking entre los inmuebles que llegan a 100 |
| `nivel` | str | no | bajo, medio, alto, crítico | Nivel de riesgo: bajo <25, medio 25-50, alto 50-75, critico >=75 |
| `posicion` | int | no | [1, 910] | Posicion en la priorizacion (1 = mas riesgo); se ordena por puntaje_sin_tope; desempate: vulnerables, luego personas |
| `id_zona` | str | no |  | Zona de amenaza del inmueble (ZI inundacion, ZD deslizamiento, ZF incendio forestal) |
| `tipo_amenaza` | str | no | inundacion, deslizamiento, incendio_forestal | Amenaza propia de la zona del inmueble |
| `amenaza` | float | no | [0, 1] | Componente de amenaza propia (0-1): nivel, variable fisica, eventos previos e historial de la zona |
| `vuln_fisica` | float | no | [0, 1] | Vulnerabilidad fisica (0-1): material, estado, informalidad y variable especifica |
| `vuln_social` | float | no | [0, 1] | Vulnerabilidad social (0-1): composicion del hogar, SISBEN, tenencia, hacinamiento (m2 por persona) y acceso a salud y via de salida |
| `exposicion` | float | no | [0, 1] | Exposicion (0-1): log(1+personas) normalizado con tope fijo de 14 personas, minimo 0,10 |
| `explicacion_top3` | str | no |  | Las 3 variables que mas puntos bajarian el puntaje si tomaran su mejor valor; indica si domina una amenaza secundaria |
| `efecto_exposicion_pts` | float | no | [0, ∞] | Puntos que bajaria el riesgo si se reubicara (exposicion al minimo) |

## `plan_inmuebles.csv`

Medida recomendada por inmueble y efecto estimado de ejecutarla.  
Acceso: **interno** · Clave: `id_inmueble` · Filas: 910

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `id_inmueble` | str | no |  | Identificador del inmueble |
| `id_zona` | str | no |  | Zona de amenaza |
| `orden_zona` | int | no | [1, 14] | Orden de intervencion de la zona (1 = primero) |
| `tipo_amenaza` | str | no | inundacion, deslizamiento, incendio_forestal | Amenaza propia de la zona |
| `puntaje_riesgo` | float | no | [0, 100] | Puntaje de riesgo antes del plan (amenaza dominante) |
| `nivel_riesgo` | str | no | bajo, medio, alto, crítico | Nivel antes del plan |
| `posicion_priorizacion` | int | no | [1, 910] | Posicion en la priorizacion general |
| `medida` | str | no | REUBICAR, MITIGAR, VIGILAR, COMUNICAR | Medida principal recomendada |
| `acciones` | str | no |  | Acciones concretas (obra, mejoramiento, visita tecnica, comunicacion) |
| `regla` | str | no |  | Regla que justifica la medida (trazabilidad) |
| `puntaje_despues` | float | no | [0, 100] | Puntaje estimado si se ejecuta el plan |
| `nivel_despues` | str | no | bajo, medio, alto, crítico | Nivel estimado si se ejecuta el plan |
| `baja_de_nivel` | bool | no |  | True si el nivel baja al ejecutar el plan |
| `costo_vivienda_cop` | float | no | [0, ∞] | Costo estimado de las medidas del inmueble, COP (costos_referencia.csv) |
| `num_personas` | int | no | [0, ∞] | Personas en el inmueble |
| `vulnerables` | int | no | [0, ∞] | Menores de 5, adultos mayores y personas con discapacidad (suma) |
| `requiere_visita` | bool | no |  | Requiere visita tecnica de evaluacion o verificacion |
| `construccion_nueva` | bool | no |  | Construccion posterior al ultimo evento/visita: solo marcada, no excluida |
| `bien_expuesto_sin_personas` | bool | no |  | Comercio sin personas registradas con amenaza alta o 3+ eventos: verificar ocupacion y valor expuesto |
| `amenaza_dominante` | str | no | inundacion, deslizamiento, incendio_forestal | Amenaza que determina el puntaje (la propia, salvo que una secundaria la supere) |
| `es_secundaria_dominante` | bool | no |  | True si domina una amenaza secundaria (capa externa, confianza baja): sin obra ni reubicacion automatica |

## `plan_zonas.csv`

Plan de prevencion por zona: orden de intervencion, medidas, meta de reduccion del riesgo y costos.  
Acceso: **publico_agregado** · Clave: `id_zona` · Filas: 14

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `orden_intervencion` | int | no | [1, 14] | Orden de atencion (1 = primero); prioridad = suma de puntaje x (1 + vulnerables/personas) en critico y alto |
| `id_zona` | str | no |  | Zona de amenaza |
| `tipo_amenaza` | str | no | inundacion, deslizamiento, incendio_forestal | Amenaza de la zona |
| `inmuebles` | int | no | [0, ∞] | Inmuebles de la zona |
| `personas` | int | no | [0, ∞] | Personas en la zona |
| `criticos` | int | no | [0, ∞] | Inmuebles en nivel critico |
| `altos` | int | no | [0, ∞] | Inmuebles en nivel alto |
| `vulnerables_en_critico_alto` | int | no | [0, ∞] | Personas vulnerables en inmuebles critico o alto |
| `prioridad` | float | no | [0, ∞] | Indice de prioridad usado para ordenar zonas |
| `n_reubicar` | int | no | [0, ∞] | Inmuebles con medida REUBICAR |
| `n_mitigar` | int | no | [0, ∞] | Inmuebles con medida MITIGAR |
| `n_vigilar` | int | no | [0, ∞] | Inmuebles con medida VIGILAR |
| `n_comunicar` | int | no | [0, ∞] | Inmuebles con medida COMUNICAR |
| `medida_principal` | str | no | REUBICAR, MITIGAR, VIGILAR, COMUNICAR | Medida que cubre mas personas en critico/alto |
| `personas_reubicar` | int | no | [0, ∞] | Personas a reubicar |
| `personas_mitigar` | int | no | [0, ∞] | Personas protegidas con mitigacion |
| `criticos_despues` | int | no | [0, ∞] | Criticos tras ejecutar el plan |
| `altos_despues` | int | no | [0, ∞] | Altos tras ejecutar el plan |
| `criticos_que_bajan` | int | no | [0, ∞] | Criticos que bajan de nivel con el plan |
| `personas_criticas_que_bajan` | int | no | [0, ∞] | Personas en criticos que bajan de nivel |
| `vulnerables_criticos_que_bajan` | int | no | [0, ∞] | Vulnerables en criticos que bajan de nivel |
| `puntos_riesgo_antes` | float | no | [0, ∞] | Suma de puntajes de critico y alto antes del plan |
| `puntos_riesgo_despues` | float | no | [0, ∞] | Suma de puntajes de critico y alto despues del plan |
| `costo_viviendas_cop` | float | no | [0, ∞] | Costo de medidas por vivienda, COP |
| `costo_obra_zona_cop` | float | no | [0, ∞] | Costo de obras de zona (p. ej. cortafuego), COP |
| `obra_zona` | str | sí |  | Descripcion de la obra de zona (nulo si no hay) |
| `costo_total_cop` | float | no | [0, ∞] | Inversion total de la zona, COP |
| `costo_anual_mantenimiento_cop` | float | no | [0, ∞] | Costo recurrente anual de mantenimiento de cauce, COP |
| `costo_comparativo_canalizacion_cop` | float | no | [0, ∞] | Comparativo: canalizacion completa del cauce (no incluida en el plan), COP |
| `costo_reubicar_mismos_mitigar_cop` | float | no | [0, ∞] | Comparativo: costo de reubicar a quienes se mitigan, COP |
| `plan` | str | no |  | Resumen textual del plan de la zona |

## `plan_indicadores.csv`

Indicadores globales del plan (formato largo: un indicador por fila).  
Acceso: **publico_agregado** · Clave: `indicador`

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `indicador` | str | no |  | Nombre del indicador (inmuebles, criticos_antes, criticos_que_bajan_de_nivel, costo_total_cop, ...) |
| `valor` | float | no |  | Valor del indicador (conteos, puntos o COP segun el nombre) |

## `indicadores_nivel.csv`

Indicadores del reto por nivel de riesgo: inmuebles, personas y poblacion vulnerable (menores de 5, adultos mayores, discapacidad). Agregado, sin datos personales.  
Acceso: **publico_agregado** · Clave: `nivel` · Filas: 4

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `nivel` | str | no | bajo, medio, alto, crítico | Nivel de riesgo |
| `inmuebles` | int | no | [0, ∞] | Inmuebles en ese nivel |
| `personas` | int | no | [0, ∞] | Personas en esos inmuebles |
| `menores_5` | int | no | [0, ∞] | Menores de 5 anos |
| `adultos_mayores` | int | no | [0, ∞] | Adultos mayores |
| `personas_discapacidad` | int | no | [0, ∞] | Personas con discapacidad |
| `pct_inmuebles` | float | no | [0, 100] | % de los inmuebles |
| `pct_personas` | float | no | [0, 100] | % de las personas |

## `perfil_zonas_amenaza.csv`

Perfil multi-amenaza por zona: riesgo medio por amenaza, participacion, eventos historicos y peso historico.  
Acceso: **publico_agregado** · Clave: `id_zona` · Filas: 14

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `id_zona` | str | no |  | Zona |
| `tipo_principal` | str | no | inundacion, deslizamiento, incendio_forestal | Amenaza propia de la zona |
| `inmuebles` | int | no | [0, ∞] | Inmuebles de la zona |
| `riesgo_medio_inundacion` | float | no | [0, 100] | Riesgo medio por inundacion (secundarias: capa externa, confianza baja) |
| `riesgo_medio_deslizamiento` | float | no | [0, 100] | Riesgo medio por deslizamiento (secundarias: capa externa, confianza baja) |
| `riesgo_medio_incendio_forestal` | float | no | [0, 100] | Riesgo medio por incendio_forestal (secundarias: capa externa, confianza baja) |
| `expuestos_multiple` | int | no | [0, ∞] | Inmuebles con una amenaza secundaria de riesgo medio o mayor |
| `participacion_inundacion_pct` | float | no | [0, 100] | Participacion de inundacion en el riesgo total de la zona, % |
| `participacion_deslizamiento_pct` | float | no | [0, 100] | Participacion de deslizamiento en el riesgo total de la zona, % |
| `participacion_incendio_forestal_pct` | float | no | [0, 100] | Participacion de incendio_forestal en el riesgo total de la zona, % |
| `eventos_inundacion` | int | no | [0, ∞] | Eventos historicos de inundacion en la zona (2015-2026, sin fecha futura) |
| `eventos_deslizamiento` | int | no | [0, ∞] | Eventos historicos de deslizamiento en la zona (2015-2026, sin fecha futura) |
| `eventos_incendio_forestal` | int | no | [0, ∞] | Eventos historicos de incendio_forestal en la zona (2015-2026, sin fecha futura) |
| `peso_historial_inundacion` | float | no | [0, 1] | Peso de inundacion en la zona segun el historial (1 = amenaza propia) |
| `peso_historial_deslizamiento` | float | no | [0, 1] | Peso de deslizamiento en la zona segun el historial (1 = amenaza propia) |
| `peso_historial_incendio_forestal` | float | no | [0, 1] | Peso de incendio_forestal en la zona segun el historial (1 = amenaza propia) |

## `sensibilidad_inmuebles.csv`

Robustez del resultado por inmueble (Monte Carlo, 2000 simulaciones variando todos los parametros).  
Acceso: **interno** · Clave: `id_inmueble` · Filas: 910

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `id_inmueble` | str | no |  | Identificador del inmueble |
| `id_zona` | str | no |  | Zona |
| `puntaje_base` | float | no | [0, 100] | Puntaje del modelo base |
| `nivel_base` | str | no | bajo, medio, alto, crítico | Nivel del modelo base |
| `puntaje_p5` | float | no | [0, 100] | Percentil 5 del puntaje en las simulaciones |
| `puntaje_p95` | float | no | [0, 100] | Percentil 95 del puntaje |
| `rango_base` | float | no | [1, 910] | Posicion base |
| `rango_p5` | float | no | [1, 910] | Mejor posicion (percentil 5) |
| `rango_p95` | float | no | [1, 910] | Peor posicion (percentil 95) |
| `prob_bajo` | float | no | [0, 1] | Probabilidad de nivel bajo |
| `prob_medio` | float | no | [0, 1] | Probabilidad de nivel medio |
| `prob_alto` | float | no | [0, 1] | Probabilidad de nivel alto |
| `prob_critico` | float | no | [0, 1] | Probabilidad de nivel critico |
| `nivel_modal` | str | no | bajo, medio, alto, crítico | Nivel mas probable |
| `estabilidad_nivel` | float | no | [0, 1] | Probabilidad del nivel mas probable |
| `prob_top50` | float | no | [0, 1] | Probabilidad de estar en el top 50 |
| `confianza_nivel` | str | no | alta, media, baja | alta >=0,9; media >=0,7; baja <0,7 (estabilidad del nivel) |
| `nivel_base_es_modal` | bool | no |  | True si el nivel base es el mas probable |

## `alerta_lluvia_horas.csv`

Horas en pre-alerta o alerta por lluvia por zona (lluvia observada de la estacion que cubre la zona frente al umbral de la zona). No cambia el puntaje estructural.  
Acceso: **publico_agregado** · Clave: `id_zona + fecha_hora`

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `id_zona` | str | no |  | Zona de amenaza |
| `estacion` | str | no |  | Estacion pluviometrica que cubre la zona |
| `fecha_hora` | str | no |  | Hora observada (YYYY-MM-DD HH:MM) |
| `lluvia_mm_h` | float | no | [0, ∞] | Lluvia de la hora, mm |
| `acum24_mm` | float | no | [0, ∞] | Lluvia acumulada en las ultimas 24 h, mm |
| `umbral_mm_h` | float | no | [0, ∞] | Umbral de lluvia horario oficial de la zona (zonas_amenaza.geojson), mm/h |
| `acum24_ref_mm` | float | no | [0, ∞] | Referencia acumulada: percentil 10 de la lluvia 24 h de los eventos historicos de la zona, mm |
| `estado` | str | no | PREALERTA, ALERTA | ALERTA: lluvia de la hora >= umbral. PREALERTA: >= 70 % del umbral o acumulado 24 h >= referencia |
| `motivo` | str | no |  | Que disparo el estado |

## `alerta_lluvia_zonas.csv`

Resumen de alertas por zona del periodo de lluvia observado y audiencia a avisar (conteos; sin datos personales). Incendio forestal no aplica (sin umbral).  
Acceso: **interno** · Clave: `id_zona` · Filas: 14

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `id_zona` | str | no |  | Zona |
| `tipo_amenaza` | str | no | inundacion, deslizamiento, incendio_forestal | Amenaza propia de la zona |
| `estacion` | str | no |  | Estacion que cubre la zona |
| `aplica` | bool | no |  | False si la zona no tiene umbral de lluvia (incendio) |
| `umbral_mm_h` | float | sí | [0, ∞] | Umbral horario de la zona, mm/h |
| `acum24_ref_mm` | float | sí | [0, ∞] | Referencia acumulada 24 h, mm |
| `horas_alerta` | int | no | [0, ∞] | Horas en ALERTA |
| `horas_prealerta` | int | no | [0, ∞] | Horas en PREALERTA |
| `episodios` | int | no | [0, ∞] | Episodios (horas en alerta o pre-alerta separadas por mas de 3 h) |
| `primera_alerta` | str | sí |  | Primera hora en ALERTA del periodo (vacio si no hubo) |
| `lluvia_max_mm_h` | float | sí | [0, ∞] | Lluvia maxima horaria, mm/h |
| `acum24_max_mm` | float | sí | [0, ∞] | Lluvia acumulada 24 h maxima, mm |
| `estado_ultima_hora` | str | no | NORMAL, PREALERTA, ALERTA, NO_APLICA | Estado en la ultima hora observada |
| `inmuebles_criticos_altos` | int | no | [0, ∞] | Inmuebles criticos o altos de la zona (a quienes avisar primero) |
| `personas_criticos_altos` | int | no | [0, ∞] | Personas en esos inmuebles |
| `hogares_notificables_prioritarios` | int | no | [0, ∞] | Hogares de esos inmuebles con acepta_notificaciones = True (Ley 1581) |
| `hogares_notificables_zona` | int | no | [0, ∞] | Hogares de toda la zona con acepta_notificaciones = True |
| `estado_via` | str | no | abierta, restringida, cerrada, sin_reporte | Estado de la via de salida de la zona (entrada operativa; sin_reporte si nadie la actualizo) |
| `via_agrava_alerta` | bool | no |  | True si hubo ALERTA y la via esta restringida o cerrada |
| `mensaje_zona` | str | no |  | Mensaje general de zona (sin datos personales; no requiere consentimiento) |

## `riesgo_barrio_publico.csv`

Capa publica agregada por barrio (sin datos de hogares ni de inmuebles individuales). Se omiten barrios con menos de 5 inmuebles.  
Acceso: **publico_agregado** · Clave: `barrio`

| Columna | Tipo | Nulo | Restricción | Descripción |
|---|---|---|---|---|
| `localidad` | str | no |  | Localidad |
| `barrio` | str | no |  | Barrio |
| `inmuebles` | int | no | [5, ∞] | Inmuebles del barrio en zonas de amenaza |
| `personas` | int | no | [0, ∞] | Personas en el barrio |
| `criticos` | int | no | [0, ∞] | Inmuebles criticos |
| `altos` | int | no | [0, ∞] | Inmuebles altos |
| `medios` | int | no | [0, ∞] | Inmuebles medios |
| `bajos` | int | no | [0, ∞] | Inmuebles bajos |
| `puntaje_medio` | float | no | [0, 100] | Puntaje medio de riesgo |
| `pct_critico_alto` | float | no | [0, 100] | % de inmuebles en critico o alto |
| `amenaza_predominante` | str | no | inundacion, deslizamiento, incendio_forestal | Amenaza mas frecuente en el barrio |

## `zonas_riesgo.geojson`

Poligonos de amenaza por zona (nivel media y alta) con el plan agregado de la zona. Une con plan_zonas.csv por id_zona.  
Acceso: **publico_agregado** · Geometría: Polygon

Propiedades: `id_zona`, `nombre_zona`, `tipo_amenaza`, `nivel_amenaza`, `localidad`, `orden_intervencion`, `medida_principal`, `inmuebles`, `personas`, `criticos`, `altos`, `criticos_que_bajan`, `costo_total_cop`, `plan`

## `inmuebles_riesgo.geojson`

Inmuebles con riesgo, medida y robustez. Une con resultados_riesgo.csv por id_inmueble. codigo_predial permite cruzar con catastro (nulo en informales).  
Acceso: **interno** · Geometría: Point

Propiedades: `id_inmueble`, `codigo_predial`, `id_zona`, `barrio`, `tipo_amenaza`, `amenaza_dominante`, `puntaje`, `nivel`, `posicion`, `medida`, `acciones`, `explicacion_top3`, `confianza_nivel`, `num_personas`, `vulnerables`
