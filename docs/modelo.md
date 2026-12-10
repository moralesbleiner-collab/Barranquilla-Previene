# Modelo de riesgo y plan de prevención

Entregable 2 del reto. El código está en `backend/app/modelo.py` (puntaje), `backend/app/plan.py` (plan) y `backend/app/lluvia.py` (alertas). Los parámetros se pueden consultar en vivo en `GET /api/modelo`.

**Datos y motor: entrega del equipo de datos.** El backend carga las entradas limpias de `backend/data/entrega/` (contrato de datos v1.4.0: inmuebles, hogares y eventos limpios, capas externas de terreno y cobertura, y accesos a salud y vías) y calcula el riesgo con el motor de ese equipo, portado a `modelo.py`. La prueba `backend/tests/test_entrega.py` comprueba que el backend reproduce **exactamente** su archivo `02_resultados_internos/resultados_riesgo.csv` (puntaje, nivel, posición y puntaje sin tope de los 910 inmuebles). La limpieza (decisiones D1 a D14) está documentada en `backend/data/entrega/LEEME_ENTREGA.md` y `01_entradas_limpias/log_limpieza.csv`.

Todas las cifras de este documento salen de ejecutar el código sobre esos datos (910 inmuebles válidos, 1.220 hogares, 4.560 personas; **100 % sintéticos**). Para regenerarlas: `cd backend && python -m scripts.generar_entregables`.

## 1. Fórmula

```
Riesgo  = A × (0,45 × VF + 0,55 × VS) × E
Puntaje = mín(100, 100 × Riesgo ÷ 45,5 × 100)
```

| Símbolo | Qué mide | Rango |
|---|---|---|
| **A** | Amenaza: qué tan probable y fuerte es el fenómeno en ese punto | 0 a 1 |
| **VF** | Vulnerabilidad física: qué tan frágil es la construcción | 0 a 1 |
| **VS** | Vulnerabilidad social: qué tan difícil le es a la familia prepararse, evacuar y recuperarse | 0 a 1 |
| **E** | Exposición: cuántas personas viven allí | 0,1 a 1 (0 si se reubica) |

Es la forma que sugiere el reto (`Amenaza × (w1·Vf + w2·Vs) × Exposición`), con w1 = 0,45 y w2 = 0,55: así la casa y la familia tienen la misma influencia efectiva en el puntaje (decisión V1 del equipo de datos). **45,5** es el percentil 99 de `100 × A × V × E` en los datos: el 1 % más alto llega al tope de 100. Para que esos inmuebles no empaten, la priorización ordena por el **puntaje sin tope** (el más alto, `INM-00473`, tiene 125,4).

**Multiamenaza.** Cada inmueble tiene la amenaza de su zona, pero puede estar expuesto a otra (una casa en zona de incendio junto a un drenaje). Las otras dos amenazas se calculan con capas externas (modelo de elevación y cobertura vegetal) y con el peso que esa amenaza tiene en el historial de eventos de la zona. El puntaje es el de la **amenaza dominante**. En 8 inmuebles domina una amenaza secundaria; la ficha y la explicación lo dicen («domina la amenaza de inundación, capa externa, confianza baja»).

**Explicable al punto.** Cada factor de vulnerabilidad aporta una cantidad exacta de puntos:

```
aporte = 100 × 100 ÷ 45,5 × A × E × (0,45 o 0,55) × peso × valor     (× 100 ÷ puntaje sin tope, si pasa de 100)
```

La suma de los aportes es el puntaje, sin residuos; hay una prueba que lo verifica para los 910 inmuebles. A y E se muestran como multiplicadores con su propio desglose. Ejemplo real, posición 1 de la priorización (`INM-00473`):

> Riesgo crítico (100/100, posición 1). Amenaza alta de inundación (cercanía al cauce: 12 m; A = 0,74), 12 personas expuestas (E = 0,95). Lo que más suma: menores de 5, mayores y personas con discapacidad: 6 de 12 personas (+27); estado estructural: Malo (+19); sin alcantarillado: no tiene (+14).

**Confianza del nivel.** El análisis de sensibilidad del equipo de datos (`02_resultados_internos/sensibilidad_inmuebles.csv`) mueve los pesos dentro de rangos razonables y mide qué tan estable es el nivel de cada inmueble: confianza alta en 440, media en 261 y baja en 209. La ficha la muestra junto al nivel.

## 2. Variables

### Amenaza (A)

`A = 0,45 × nivel + 0,315 × física + 0,135 × eventos previos + 0,10 × historial de la zona`; donde la zona tiene umbral de lluvia, `A = 0,95 × lo anterior + 0,05 × sensibilidad a la lluvia`.

| Componente | Variable | Valor | Peso | Por qué |
|---|---|---|---:|---|
| Nivel de amenaza | `nivel_amenaza` | alta 1 · media 0,6 · baja 0,2 | 0,45 | Es el dato oficial del mapa de amenaza |
| Física (inundación) | `distancia_cauce_m` | 1 − distancia ÷ 300 (0 a 1) | 0,315 | Junto al cauce el agua llega primero y con más fuerza |
| Física (deslizamiento) | `pendiente_terreno_pct` | pendiente ÷ 50 (0 a 1) | 0,315 | A más pendiente, más inestable la ladera |
| Física (incendio forestal) | `distancia_vegetacion_m` | 1 − distancia ÷ 250 (0 a 1) | 0,315 | El fuego alcanza primero lo que está junto a la vegetación |
| Eventos previos | `eventos_previos` | eventos ÷ 6 (máximo 1) | 0,135 | Donde ya pasó, vuelve a pasar |
| Historial de la zona | `eventos_limpio.csv` | eventos por 100 inmuebles; cada evento pierde la mitad de su peso cada 5 años; encogido hacia el promedio del tipo de zona (20 inmuebles ficticios); escalado 0-1 entre zonas | 0,10 | Una zona pequeña con un solo evento no queda como la más peligrosa. El evento con fecha futura (D8) no cuenta |
| Sensibilidad a la lluvia | `umbral_lluvia_mm_h` | (40 − umbral) ÷ 20 (0 a 1) | 0,05 | Una zona que se inunda con poca lluvia es más amenazada |

### Vulnerabilidad física (VF)

| Componente | Variable | Valor | Peso |
|---|---|---|---:|
| Material | `material_predominante` | Materiales recuperados 1 · Madera 0,8 · Bahareque 0,7 · Mixto 0,5 · Bloque/concreto 0,2 · Sin dato 0,65 | 0,30 |
| Estado | `estado_estructural` | Malo 1 · Regular 0,5 · Bueno 0 · Sin dato 0,7 | 0,35 |
| Ocupación informal | `tipo_ocupacion` | Informal 1 · Formal 0 | 0,10 |
| Específica de la amenaza | `tiene_alcantarillado` (inundación) · `tiene_muro_contencion` (deslizamiento) | no tiene 1 · sí tiene 0. En incendio no aplica: los otros pesos se reparten | 0,25 |

### Vulnerabilidad social (VS)

| Componente | Variable | Valor | Peso |
|---|---|---|---:|
| Composición del hogar | `menores_5`, `adultos_mayores`, `personas_discapacidad` | (menores de 5 + mayores + discapacidad) ÷ personas ÷ 0,6 (máximo 1) | 0,486 |
| Grupo SISBÉN | `grupo_sisben` (hogares) | A 1 · B 0,75 · C 0,4 · D 0,1 · Sin encuesta 0,6 (promedio por personas) | 0,2025 |
| Tenencia | `tenencia` (hogares) | Posesión sin título 1 · Familiar/cedida 0,6 · Arriendo 0,5 · Propia 0,1 | 0,1215 |
| Hacinamiento | `area_construida_m2` ÷ personas | 6 m² o menos 1 · 12 m² o más 0 | 0,09 |
| Acceso a salud | distancia al centro de salud (capa de la entrega) | 500 m 0 · 2.500 m 1 | 0,05 |
| Acceso a vía de salida | distancia a la vía de salida | 100 m 0 · 700 m 1 | 0,05 |

Un inmueble sin hogares registrados (23) o sin personas recibe la **mediana** de VS de la ciudad: no se le inventa una familia ni se le pone cero.

### Exposición (E)

`E = máx(0,1; mín(1; log(1 + personas) ÷ log(1 + 14)))`. Crece rápido con las primeras personas y se satura en 14 (el percentil 99). Un inmueble sin residentes conserva 0,1. La reubicación deja E = 0.

## 3. Niveles

| Nivel | Puntaje | Inmuebles | Personas |
|---|---|---:|---:|
| Crítico | ≥ 75 | 72 | 595 |
| Alto | 50 a 74,9 | 181 | 1.201 |
| Medio | 25 a 49,9 | 388 | 1.856 |
| Bajo | < 25 | 269 | 908 |

Los umbrales son cuartos de la escala 0-100, que a su vez está anclada al percentil 99 (45,5): crítico es estar a tres cuartas partes o más del 1 % más alto de la ciudad.

**Población vulnerable en riesgo crítico hoy:** 124 menores de 5 años, 84 adultos mayores y 12 personas con discapacidad.

## 4. Datos vacíos y correcciones

La limpieza la hizo el equipo de datos y no inventa datos (ver `entregables/reporte_limpieza.md` y `backend/data/entrega/01_entradas_limpias/log_limpieza.csv`):
- 5 filas duplicadas eliminadas (D1), 3 coordenadas con latitud y longitud invertidas (D2) y 6 barrios escritos en mayúsculas (D3);
- un vacío queda como «Sin dato» y se marca (D4): 15 inmuebles sin material y 22 sin estado estructural. El modelo usa el valor declarado para «Sin dato» (0,65 en material, 0,7 en estado) y la ficha lo dice; el inmueble entra a la lista de **visitas técnicas** del plan. Cuando el funcionario registra la visita desde el celular, el dato se completa y el riesgo se recalcula;
- 2 inmuebles con nivel de amenaza que contradicen el polígono y la variable física se corrigieron (D10: `INM-00844` media → alta, `INM-00860` media → baja); otros 7 con nivel distinto al del mapa solo se marcan;
- 144 hogares con jefe de hogar de 60 años o más y cero adultos mayores se corrigieron a uno (D11);
- direcciones (D14): la app muestra y dibuja en el mapa la columna `direccion_aprox` de `inmuebles_limpio.csv`. El equipo de datos la derivó de la coordenada: es el cruce de la calle y la carrera numeradas más cercanas («Calle 91 # 1G»), o «Sin nomenclatura cercana (lat, lon)» cuando no hay ninguna a 300 m. `backend/scripts/geocodificar_direcciones.py` ubica cada dirección con las calles y carreras de OpenStreetMap, sin servicios externos: 573 van al cruce de la calle y la carrera, 62 a donde las dos vías pasan más cerca (no se cruzan en el mapa) y 275 a la coordenada escrita en el texto. Como Barranquilla y Soledad repiten la numeración, se toma el cruce cercano al inmueble. El resultado (`data/entrega/direcciones_geocodificadas.csv`) queda a una mediana de 47 m de la coordenada, así que los puntos caen sobre sus zonas de amenaza.
- la dirección del registro original (`direccion_original`) no sirve para ubicar: solo 4 de 910 quedan a 300 m o menos de su calle y carrera, y dentro de una misma zona quedan tan dispersas como en toda la ciudad (unos 4 km del centro). La ficha la muestra como referencia. El cálculo del riesgo usa la coordenada. La ficha dice cómo se ubicó el punto.

## 5. Priorización y archivo de resultados

Orden: mayor puntaje sin tope primero; a igualdad, más personas vulnerables (menores de 5 + adultos mayores + personas con discapacidad); luego más personas; luego el id.

Archivo: `entregables/resultados_priorizacion.csv`, con las columnas que pide el reto (`id_inmueble, puntaje, nivel, posicion`) y columnas de contexto (zona, barrio, localidad, tipo y nivel de amenaza, personas y vulnerables, medida de la zona, puntaje y nivel con el plan, puntaje sin tope, amenaza dominante y confianza del nivel). En la app, la misma lista se filtra por localidad, barrio, zona, tipo de amenaza y nivel, y se descarga con esos filtros (`GET /api/funcionario/priorizacion.csv`).

## 6. Plan por zona

Archivo: `entregables/plan_por_zona.csv`, una fila por zona con la medida, los inmuebles, hogares y personas que cubre, el orden, la justificación de la medida y del orden, la meta (críticos que bajan, personas que salen de crítico, inmuebles y personas que bajan de nivel), el costo, quién decidió (QVAC o la regla) y el plan de acción por plazos. En la app: pestaña «Plan por zona».

### Cómo se arma el plan de cada zona

En la línea de la Ley 1523 de 2012: primero reducir el riesgo; trasladar solo lo que no se puede mitigar.

1. **El programa calcula el diagnóstico** de la zona (críticos, personas, vulnerables, riesgo alto, construcciones nuevas) y un **menú de piezas**: obra contra la amenaza, canalización, mejoramiento de viviendas, reubicar los no mitigables, reubicar a los críticos en amenaza alta, vigilar la ocupación.
2. **QVAC diseña hasta 3 opciones** combinando piezas del menú. Además están las opciones fijas del programa (mitigar, reubicar a los críticos, solo vigilar y comunicar). Cada opción se **simula con el mismo modelo** y se **costea** con `costos_referencia.csv`.
3. **Reglas duras** (en `plan.py`): descartan las opciones que no cumplen, digan lo que digan los textos.
   - **Regla 1, primero la vida:** se descarta la que deja más críticos en amenaza alta que otra opción.
   - **Regla 2:** se descarta la que deja críticos que otra opción sí saca.
   - **Regla 3:** si hay riesgo alto o construcciones nuevas, no basta con comunicar.
   - **Regla 4 (Ley 1523):** se descarta la que traslada más hogares, si otra saca a las mismas personas por hasta el doble del costo en 10 años.
   - **Regla 5:** se descarta la que es peor en todo que otra.
4. **QVAC elige** entre las opciones admisibles y justifica su elección. El programa comprueba la justificación: si dice que la opción es «la más barata» y no lo es, o cambia una cifra, se cambia por un texto calculado. Si queda una sola opción admisible, o QVAC no responde, decide la regla.
5. **QVAC redacta el plan de acción** por plazos: primeros 3 meses, de 3 a 12 meses, de 1 a 3 años y con la comunidad. Usa la guía de soluciones (`data/conocimiento/`).
   - Cada frase se verifica: sin cifras inventadas, sin acciones de otra zona, sin prometer seguridad. Si falla, va la plantilla.
   - El programa añade a cada acción un responsable sugerido y la evidencia de cumplimiento. También añade lo que falta confirmar y qué decirles a las familias, citando el archivo de la guía.

**Resultado con los datos del reto:** QVAC diseñó 41 opciones, de las cuales 26 pasaron las reglas. QVAC eligió en 9 de las 14 zonas; en las otras 5 decidió la regla. Escribió los 14 planes de acción. El costo de cada opción se compara a 10 años: inversión más 10 años de mantenimiento.

**Ejemplo, ZI-01 San Isidro – La Esperanza:**
- **A**, limpiar el cauce, mejorar viviendas y reubicar 1 inmueble no mitigable: 1.450 millones más 254 millones al año, es decir, 3.992 millones en 10 años.
- **B**, canalizar el tramo crítico y mejorar: 23.383 millones.
- **Descartadas:**
  - reubicar a los 10 críticos (19 hogares) y otra diseñada por QVAC que también trasladaba 19 hogares, por la regla 4;
  - otra opción de QVAC, que dejaba 1 crítico en amenaza alta, por la regla 1;
  - solo vigilar y comunicar, por la regla 1.
- **QVAC eligió A:** es la más barata y saca de riesgo crítico a las mismas 85 personas.

### Componentes de cada zona

| Componente | A quién cubre | Efecto simulado en el índice |
|---|---|---|
| Obra: inundación | Toda la zona: limpieza y mantenimiento del cauce y sus desagües | A × 0,85 |
| Canalización (inundación) | Tramo del cauce a menos de 100 m de los críticos | Reemplaza la limpieza; se compara como alternativa |
| Obra: deslizamiento | Viviendas en riesgo alto o crítico sin muro: muros de contención y drenaje | A × 0,7 |
| Obra: incendio forestal | Toda la zona: franja cortafuego y limpieza de vegetación | A × 0,5 |
| Mejoramiento estructural | Viviendas en riesgo alto o crítico con estado malo o regular, material precario o sin dato | Estado = Bueno; material precario → Bloque/concreto (baja Vf) |
| Reubicación | Críticos que siguen críticos después de mitigar, con amenaza alta (no mitigables) | E = 0 |
| Vigilar y controlar la ocupación | Construcciones nuevas, informales sin visita en 3 años, inmuebles con datos vacíos o con nivel distinto al del mapa | Ninguno en el índice: evita que el riesgo crezca y completa datos |
| Comunicar a las familias | Todos los hogares de la zona | Ninguno en el índice: reduce consecuencias, no el puntaje |

Vigilar y comunicar no cambian el puntaje a propósito: no hay evidencia en los datos para cuantificar cuánto lo bajan, y atribuirles un efecto inflaría la meta.

### Orden de las zonas

Primero la zona con más **personas vulnerables (menores de 5, adultos mayores, personas con discapacidad) en inmuebles críticos**. A igualdad, se ordena por más inmuebles críticos, después por más personas en críticos, más inmuebles en riesgo alto y mayor riesgo medio. Así el plan llega primero a quien más le cuesta evacuar.

| Orden | Zona | Medida | Críticos (antes → después) | Personas en críticos | Costo (COP) |
|---:|---|---|---|---:|---:|
| 1 | ZI-01 San Isidro – La Esperanza | Mitigar | 12 → 0 | 114 | 849.100.000 + 254.203.639/año |
| 2 | ZD-01 Ladera Alto Bonito | Mitigar | 11 → 0 | 94 | 1.254.050.000 |
| 3 | ZI-04 Los Almendros – Brisas del Sur | Mitigar | 7 → 0 | 70 | 677.950.000 + 256.492.921/año |
| 4 | ZI-05 Villa Paraíso – El Porvenir | Mitigar | 7 → 0 | 63 | 932.050.000 + 255.929.223/año |
| 5 | ZI-07 Ribereña Las Garzas | Mitigar | 5 → 0 | 48 | 809.700.000 + 187.893.421/año |
| … | (14 zonas en total: `entregables/plan_por_zona.csv`) | | | | |
| 9 | ZF-01 Cobertura vegetal Villa Linda | Mitigar (franja cortafuego) | 4 → 0 | 28 | 446.004.475 |
| 14 | ZF-02 Cobertura vegetal Humedal Norte | Vigilar y controlar la ocupación | 0 | 0 | 2.800.000 |

Estas son las medidas de la regla. Con el servidor encendido, QVAC elige entre las opciones admisibles de cada zona y puede cambiar algunas (ver «Opciones evaluadas» en la app).

### Meta de reducción

| Indicador | Hoy | Con el plan |
|---|---:|---:|
| Inmuebles en riesgo crítico | 72 | 0 |
| Personas en riesgo crítico | 595 | 0 |
| Menores de 5 en riesgo crítico | 124 | 0 |
| Adultos mayores en riesgo crítico | 84 | 0 |
| Personas con discapacidad en riesgo crítico | 12 | 0 |
| Inmuebles en riesgo alto | 181 | 48 |
| Riesgo medio de los 910 inmuebles | 39,0 | 29,5 |

- 299 inmuebles (1.926 personas) bajan al menos un nivel.
- 1 inmueble se reubica (12 personas; 2 viviendas VIP/VIS, una por hogar).

### Costeo

Con `costos_referencia.csv` (valores del reto):

| Concepto | Cantidad | Costo |
|---|---|---:|
| Mejoramiento estructural ($28.000.000 por vivienda) | 225 viviendas | 6.300 millones |
| Muros y drenaje en ladera ($3.200.000 + $650.000 por metro) | 66 viviendas × 12 m | 3.049 millones |
| Reubicación VIP/VIS ($135.000.000 por vivienda) | 2 viviendas (1 inmueble) | 270 millones |
| Visitas técnicas ($350.000) | 283 inmuebles | 99 millones |
| Franja cortafuego (ZF-01) | 1 franja | 78 millones |
| **Total de inversión** | | **≈ 9.796 millones** |
| Limpieza y mantenimiento de cauces ($120.000 por metro al año) | 7 cauces, toda su longitud | **≈ 1.685 millones al año** |

Supuestos declarados (en `plan.py`):
- 12 m de muro y drenaje por vivienda en ladera;
- la limpieza cubre todo el cauce de la zona;
- la reubicación cuesta una vivienda por hogar;
- comunicar no tiene costo en la tabla de referencia, porque es un costo operativo.

### Mitigar vs. reubicar

Para cada zona con críticos se comparan tres alternativas con el mismo modelo:

| Alternativa | Costo total (12 zonas) | Qué es |
|---|---:|---|
| Solo mitigar | ≈ 119.889 millones | En inundación incluye la **canalización** del tramo del cauce a menos de 100 m de los críticos ($18.000.000 por metro); en ladera, muros y mejoramiento |
| Reubicar a todos los críticos | ≈ 17.820 millones | 72 inmuebles, una vivienda por hogar |
| **Propuesta del plan** | **≈ 9.347 millones** | Obra de bajo costo + mejoramiento + reubicar solo lo no mitigable |

Ejemplo, ZI-01: canalizar el tramo crítico y mejorar viviendas cuesta 27.668 millones; reubicar sus 12 críticos, 3.240 millones; la propuesta, 849 millones. Las tres sacan de crítico a las 114 personas. Por eso la canalización queda como alternativa de largo plazo, para gestionar cofinanciación, y no como primera fase.

## 7. Alertas por lluvia (bonus)

- **Regla, por zona y por hora:** ALERTA si la estación que cubre la zona registra lluvia ≥ `umbral_lluvia_mm_h` de la zona; PREAVISO si llega al 75 % del umbral. Las zonas de incendio forestal no tienen umbral (su amenaza es la sequía).
- **Reproducción de septiembre de 2026** con `lluvia_horaria_sep2026.csv`: 23 episodios de alerta en 10 zonas. Ejemplo: el 16 de septiembre a las 13:00 y 14:00, la estación EST-02 marcó 32,5 y 38 mm/h sobre ZI-01 (umbral 25).
- **Validación contra `eventos_historicos.csv`:** en septiembre hubo 5 eventos por lluvia en zonas con umbral. La regla avisó a tiempo en **1 de 5** (la inundación del 16 de septiembre en ZI-01, 20 personas afectadas).
- **Hallazgo:** los 4 eventos no detectados (deslizamientos y agrietamientos en ZD-03 y ZD-04) reportan entre 45 y 106 mm en 24 h en su propio registro, pero la estación EST-01, asignada a esas laderas, marcó entre 0 y 4 mm esos días. **La estación no representa las laderas.** Recomendación: un pluviómetro en cada zona de ladera y una regla de lluvia acumulada para deslizamientos, que responden a la lluvia de varios días.
- **Notificaciones (simuladas):** la alerta general de zona llega a todos, sin restricción, porque no identifica a nadie. El mensaje directo solo va a hogares con `acepta_notificaciones = True` (992 de 1.220), por su canal preferido y con teléfono enmascarado. Los demás reciben la alerta general y, si su inmueble es crítico, una visita.

### Umbral propio de cada inmueble y riesgo en vivo

El umbral de la zona vale para toda la zona, pero no todas las casas aguantan lo mismo. Una vivienda frágil a 20 m del arroyo se inunda, o se la lleva la corriente, con menos lluvia que una casa de bloque a 250 m. Código: `backend/app/umbral.py`.

```
umbral_inmueble = umbral_zona × (1 − 0,5 × (susceptibilidad − susceptibilidad típica de la zona))
susceptibilidad = 0,50 × cercanía (al cauce; pendiente en ladera) + 0,35 × Vf + 0,15 × eventos previos
```

- **El umbral de la zona es el de la casa típica.** La casa más susceptible que el promedio alerta antes y la más firme después. El promedio de la zona no cambia, así que los avisos se reparten según cada casa en vez de multiplicarse.
- **Límites:** el umbral queda entre el 50 % y el 150 % del de la zona.
- **En ladera** también cuenta la lluvia de 72 h. El umbral acumulado es 4 veces el horario.
- **Riesgo en vivo:** `A_en_vivo = A + (1 − A) × mín(1, lluvia ÷ umbral_inmueble)`. Con la misma fórmula del modelo, el puntaje sube a medida que la lluvia se acerca al umbral de esa casa, y pesa más donde la vivienda es más frágil.
- **Otras señales en vivo:**
  - la alerta oficial del IDEAM para el municipio (deslizamiento en ladera, incendio en zona forestal): alta = alerta, moderada = preaviso;
  - un foco de fuego visto por satélite (FIRMS) a 1 km o menos de una casa en zona de incendio = alerta, bajando hasta 0 a 5 km.

Ejemplo, `INM-00291` en ZI-05, umbral de zona 20 mm/h: su umbral propio es 17,7 mm/h. Le quitan 0,7 por estar a 61 m del cauce, 1,1 por la fragilidad de la vivienda y 0,5 por sus 3 eventos previos.

**Validación con septiembre de 2026, contada honestamente:**
- Con el umbral por inmueble, la regla avisa en 30 días-zona, contra 19 con la regla de zona.
- Detecta el mismo evento: **1 de 5**.
- Los 4 eventos de ladera siguen sin detectarse, porque la estación casi no registró lluvia esos días: ningún umbral detecta lluvia que el sensor no ve. Por eso se conectó la lluvia por satélite.
- El valor del umbral propio está en **a quién avisar primero y cuánto sube el riesgo de cada casa**, no en detectar más eventos.
- En la hora más lluviosa del mes (12 de septiembre, 13:00), 316 casas quedan en alerta propia y 83 suben a riesgo crítico.

## 8. Limitaciones

- **Pesos y valores:** son supuestos de criterio técnico del equipo de datos, no calibrados con pérdidas reales. Están declarados en `modelo.py` (y en `data/entrega/04_contrato/`); el análisis de sensibilidad dice en qué inmuebles el nivel depende de ellos (confianza baja en 209).
- **Amenazas secundarias:** salen de capas externas (DEM y cobertura) con resolución gruesa; por eso se muestran con confianza baja.
- **Efectos de las medidas** (A × 0,85, A × 0,7, mejoramiento a «Bueno»): son supuestos. Una obra real requiere estudios de detalle.
- **Datos sintéticos:** con datos reales, los resultados y el orden de las zonas cambiarán.
- **Validación de la lluvia:** se hizo con un solo mes y 5 eventos; muestra el método, no calibra umbrales.
- **SISBÉN:** pesa el 20 % de VS. En producción depende de un convenio de intercambio de datos (ver `docs/integracion.md`).
- **Reubicación:** el modelo la trata como E = 0; no modela el costo social del traslado ni el riesgo en el sitio de llegada.
