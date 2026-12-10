# Modelo de riesgo y plan de prevención

Entregable 2 del reto. El código está en `backend/app/modelo.py` (puntaje), `backend/app/plan.py` (plan) y `backend/app/lluvia.py` (alertas). Los parámetros se pueden consultar en vivo en `GET /api/modelo`.

Todas las cifras de este documento salen de ejecutar el código sobre los datos de muestra del reto (910 inmuebles válidos, 1.220 hogares, 4.560 personas; **100 % sintéticos**). Para regenerarlas: `cd backend && python -m scripts.generar_entregables`.

## 1. Fórmula

```
Riesgo = 100 × A × E × (0,5 × Vf + 0,5 × Vs)
```

| Símbolo | Qué mide | Rango |
|---|---|---|
| **A** | Amenaza: qué tan probable y fuerte es el fenómeno en ese punto | 0 a 1 |
| **E** | Exposición: cuántas personas viven allí | 0 a 1 (0 si se reubica) |
| **Vf** | Vulnerabilidad física: qué tan frágil es la construcción ante *ese* tipo de amenaza | 0 a 1 |
| **Vs** | Vulnerabilidad social: qué tan difícil le es a la familia prepararse, evacuar y recuperarse | 0 a 1 |

Es la forma que sugiere el reto (`Amenaza × (w1·Vf + w2·Vs) × Exposición`), con w1 = w2 = 0,5: la casa y la familia pesan igual.

**Explicable al punto.** Cada factor de vulnerabilidad aporta una cantidad exacta de puntos:

```
aporte = 100 × A × E × 0,5 × peso × valor
```

La suma de los aportes es el puntaje, sin residuos; hay una prueba que lo verifica para los 910 inmuebles. A y E se muestran como multiplicadores con su propio desglose. Ejemplo real, posición 1 de la priorización (`INM-00291`):

> Riesgo crítico (74/100, posición 1). Amenaza alta de inundación (cercanía al cauce: 61 m; A = 0,95), 8 personas expuestas (E = 1,00). Lo que más suma: grupo sisbén: A, B (+14); menores de 5 y adultos mayores: 3 menores de 5 y 1 adulto mayor de 8 personas (+12); material predominante: Materiales recuperados (+9).

## 2. Variables

### Amenaza (A)

`A = 0,55 × nivel + 0,25 × cercanía + 0,20 × historial`

| Componente | Columna | Valores | Peso | Por qué |
|---|---|---|---|---|
| Nivel de la zona | `nivel_amenaza` | alta 1,0 · media 0,6 · baja 0,3 | 0,55 | Es el dato oficial del mapa de amenaza; manda |
| Cercanía (inundación) | `distancia_cauce_m` | lineal: 0 m = 1; 300 m o más = 0 | 0,25 | Dentro de la misma zona, la vivienda a la orilla del cauce se inunda primero |
| Cercanía (deslizamiento) | `pendiente_terreno_pct` | lineal: 5 % = 0; 45 % o más = 1 | 0,25 | La pendiente es el detonante físico de la remoción en masa |
| Cercanía (incendio forestal) | `distancia_vegetacion_m` | lineal: 0 m = 1; 200 m o más = 0 | 0,25 | El fuego alcanza primero lo que está junto a la cobertura vegetal |
| Historial de la zona | `eventos_historicos.csv` | eventos de la zona ÷ eventos de la zona con más eventos (15, ZI-05) | 0,20 | Donde ya pasó, vuelve a pasar. Los eventos con fecha posterior a la de corte no cuentan |

### Vulnerabilidad física (Vf): depende del tipo de amenaza

| Factor | Columna | Valores | Inundación | Deslizamiento | Incendio forestal |
|---|---|---|---:|---:|---:|
| Material | `material_predominante` | Materiales recuperados 1,0 · Madera 0,85 · Bahareque 0,7 · Mixto 0,5 · Bloque/concreto 0,15. Ante incendio: Madera y Materiales recuperados 1,0 · Bahareque 0,6 · Mixto 0,5 · Bloque/concreto 0,1 | 0,20 | 0,20 | 0,40 |
| Estado | `estado_estructural` | Malo 1,0 · Regular 0,55 · Bueno 0,1 | 0,20 | 0,20 | 0,15 |
| Ocupación | `tipo_ocupacion` | Informal 1,0 · Formal 0,2 | 0,10 | 0,15 | 0,20 |
| Alcantarillado | `tiene_alcantarillado` | no 1,0 · sí 0,2 | 0,15 | 0,05 | — |
| Muro de contención | `tiene_muro_contencion` | no 1,0 · sí 0,25 | — | 0,20 | — |
| Pisos (refugio en altura) | `num_pisos` | 1 piso 1,0 · 2 pisos 0,5 · 3 o más 0,2 | 0,15 | — | — |
| Eventos previos | `eventos_previos` | eventos ÷ 4 (máximo 1) | 0,20 | 0,20 | 0,25 |

Por qué cambian los pesos: ante una inundación, un segundo piso es un refugio; en una ladera lo decisivo es el muro y el drenaje; ante el fuego, lo que decide es si el material arde.

### Vulnerabilidad social (Vs)

| Factor | Columna | Valores | Peso | Por qué |
|---|---|---|---:|---|
| Dependientes | `menores_5`, `adultos_mayores`, `num_personas` | 2 × (menores de 5 + adultos mayores) ÷ personas (máximo 1: se satura cuando son la mitad del hogar) | 0,25 | Necesitan ayuda para evacuar |
| Discapacidad | `personas_discapacidad` | 1 si hay al menos una persona | 0,20 | Evacuación asistida |
| Grupo SISBÉN | `grupo_sisben` (hogares.csv) | A 1,0 · B 0,75 · C 0,45 · D 0,1 (promedio ponderado por personas de cada hogar) | 0,35 | Capacidad económica para prepararse y recuperarse |
| Tenencia | `tenencia` (hogares.csv) | Posesión sin título 1,0 · Arriendo 0,7 · Familiar/cedida 0,6 · Propia 0,2 | 0,20 | Sin título no hay acceso a subsidios ni seguros, y la reubicación es más difícil |

«Sin encuesta» en SISBÉN se trata como dato faltante. Los 23 inmuebles comerciales sin residentes tienen Vs = 0.

### Exposición (E)

`E = 0,5 + 0,5 × mín(1, personas ÷ 8)`. Un inmueble sin residentes conserva exposición 0,5 (bienes, trabajadores, transeúntes); con 8 personas o más, E = 1. La reubicación deja E = 0.

## 3. Niveles

| Nivel | Puntaje | Ancla (cómo se llega a ese puntaje) | Inmuebles | Personas |
|---|---|---|---:|---:|
| Crítico | ≥ 50 | Amenaza alta (A ≈ 0,9), 6 o más personas (E ≈ 0,9) y vulnerabilidad combinada ≥ 0,62: 100 × 0,9 × 0,9 × 0,62 ≈ 50 | 60 | 475 |
| Alto | 35 a 49,9 | Amenaza alta (A ≈ 0,9), unas 5 personas (E ≈ 0,85) y vulnerabilidad media (≈ 0,46) | 206 | 1.236 |
| Medio | 20 a 34,9 | Amenaza media (A ≈ 0,6), unas 4 personas (E = 0,75) y vulnerabilidad media (≈ 0,45) | 386 | 1.897 |
| Bajo | < 20 | | 258 | 952 |

Los umbrales no son cuartiles de los datos: cada uno corresponde a una combinación que se puede describir en palabras. Llegar a 100 exige que todo esté al máximo; el inmueble más alto de la muestra tiene 74.

**Población vulnerable en riesgo crítico hoy:** 92 menores de 5 años, 63 adultos mayores y 13 personas con discapacidad.

## 4. Datos vacíos

La limpieza no inventa datos (ver `entregables/reporte_limpieza.md`):
- un vacío se deja vacío y se marca (`material_faltante`, `estado_faltante`);
- el modelo usa un **valor intermedio de 0,5** para ese factor y la explicación lo dice («Sin dato (se usa 0,5 y se pide visita)»);
- el inmueble entra a la lista de **visitas técnicas** del plan. Cuando la persona de campo registra la visita desde el celular (vista `/campo`), el dato se completa y el riesgo se recalcula.

En la muestra hay 15 inmuebles sin material y 22 sin estado estructural.

## 5. Priorización y archivo de resultados

Orden: mayor puntaje primero; a igualdad, más personas vulnerables (menores de 5 + adultos mayores + personas con discapacidad); luego más personas; luego el id.

Archivo: `entregables/resultados_priorizacion.csv`, con las columnas que pide el reto (`id_inmueble, puntaje, nivel, posicion`) y columnas de contexto (zona, barrio, localidad, tipo y nivel de amenaza, personas y vulnerables, medida de la zona, puntaje y nivel con el plan). En la app, la misma lista se filtra por localidad, barrio, zona, tipo de amenaza y nivel, y se descarga con esos filtros (`GET /api/funcionario/priorizacion.csv`).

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

| Orden | Zona | Medida | Decidió | Críticos (antes → después) | Personas en críticos | Costo (COP) |
|---:|---|---|---|---|---:|---:|
| 1 | ZD-01 Ladera Alto Bonito | Mitigar | regla (una sola opción admisible) | 11 → 0 | 93 | 1.542.250.000 |
| 2 | ZI-01 San Isidro – La Esperanza | Mitigar | QVAC | 10 → 0 | 85 | 1.450.100.000 + 254.203.639/año |
| 3 | ZI-05 Villa Paraíso – El Porvenir | Mitigar | QVAC | 9 → 0 | 75 | 904.050.000 + 255.929.223/año |
| 4 | ZI-07 Ribereña Las Garzas | Mitigar | QVAC | 7 → 0 | 64 | 652.050.000 + 187.893.421/año |
| 5 | ZI-04 Los Almendros – Brisas del Sur | Mitigar | QVAC | 6 → 0 | 51 | 817.950.000 + 256.492.921/año |
| 6 | ZI-02 El Carmen – El Centro | Reubicar | QVAC | 5 → 0 | 30 | 1.443.200.000 |
| … | (14 zonas en total: `entregables/plan_por_zona.csv`) | | | | | |
| 13–14 | ZF-01 y ZF-02 (incendio forestal) | Vigilar y controlar la ocupación | QVAC | 0 | 0 | 4.200.000 y 2.800.000 |

Medidas principales: mitigar en 9 zonas, reubicar en 3 (ZI-02, ZI-03, ZI-06) y vigilar en 2.

### Meta de reducción

| Indicador | Hoy | Con el plan |
|---|---:|---:|
| Inmuebles en riesgo crítico | 60 | 0 |
| Personas en riesgo crítico | 475 | 0 |
| Menores de 5 en riesgo crítico | 92 | 0 |
| Adultos mayores en riesgo crítico | 63 | 0 |
| Personas con discapacidad en riesgo crítico | 13 | 0 |
| Inmuebles en riesgo alto | 206 | 72 |
| Riesgo medio de los 910 inmuebles | 28,5 | 23,7 |

- **Los 60 inmuebles críticos (475 personas) salen de riesgo crítico.**
- **252 inmuebles, con 1.485 personas, bajan al menos un nivel.**
- 9 inmuebles se reubican: 67 personas en 19 hogares, una vivienda VIP/VIS por hogar.

**Referencia, el plan solo con la regla** (`python -m scripts.generar_entregables --sin-qvac`):
- también saca de crítico a los 60 inmuebles;
- baja de nivel a más inmuebles: 275, con 1.614 personas;
- reubica 2 inmuebles;
- cuesta más: 10.217 millones más 1.685 millones al año, unos 27.070 millones en 10 años.

El plan de QVAC cuesta unos 21.450 millones en 10 años. Las reglas exigen las mismas personas fuera de crítico; dentro de eso, QVAC eligió las opciones más baratas a 10 años, que bajan de nivel a menos inmuebles.

### Costeo

Con `costos_referencia.csv` (valores del reto):

| Concepto | Cantidad | Costo |
|---|---|---:|
| Mejoramiento estructural ($28.000.000 por vivienda) | 223 viviendas | 6.244 millones |
| Muros y drenaje en ladera ($3.200.000 + $650.000 por metro) | 65 viviendas × 12 m | 3.003 millones |
| Reubicación VIP/VIS ($135.000.000 por vivienda) | 19 viviendas (9 inmuebles) | 2.565 millones |
| Visitas técnicas ($350.000) | 264 inmuebles | 92 millones |
| **Total de inversión** | | **≈ 11.904 millones** |
| Limpieza y mantenimiento de cauces ($120.000 por metro al año) | ≈ 7.954 m de cauce en 4 zonas | **≈ 955 millones al año** |

Supuestos declarados (en `plan.py`):
- 12 m de muro y drenaje por vivienda en ladera;
- la limpieza cubre todo el cauce de la zona;
- la reubicación cuesta una vivienda por hogar;
- comunicar no tiene costo en la tabla de referencia, porque es un costo operativo.

### Mitigar vs. reubicar

Para cada zona con críticos se comparan tres alternativas con el mismo modelo:

| Alternativa | Costo total (12 zonas) | Qué es |
|---|---:|---|
| Solo mitigar | ≈ 109.358 millones | En inundación incluye la **canalización** del tramo del cauce a menos de 100 m de los críticos ($18.000.000 por metro); en ladera, muros y mejoramiento |
| Reubicar a todos los hogares de los críticos | ≈ 15.255 millones | 60 inmuebles, una vivienda por hogar |
| **Propuesta del plan** | **≈ 11.897 millones** | Lo que eligieron QVAC y la regla: obra de bajo costo + mejoramiento + reubicar solo lo no mitigable |

**Ejemplo, ZI-01.** Las tres alternativas sacan de crítico a las 85 personas:
- canalizar 1.239 m y mejorar viviendas cuesta 23.374 millones;
- reubicar a los 19 hogares de sus 10 críticos cuesta 2.565 millones en viviendas, y deja a la gente fuera de su barrio;
- la propuesta cuesta 1.450 millones y traslada solo 3 hogares.

Por eso la canalización queda como alternativa de largo plazo, para gestionar cofinanciación, y no como primera fase.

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

- **Pesos y valores:** son supuestos de criterio técnico, no calibrados con pérdidas reales. Están declarados y se pueden cambiar en un solo archivo.
- **Efectos de las medidas** (A × 0,85, A × 0,7, mejoramiento a «Bueno»): son supuestos. Una obra real requiere estudios de detalle.
- **Datos sintéticos:** con datos reales, los resultados y el orden de las zonas cambiarán.
- **Validación de la lluvia:** se hizo con un solo mes y 5 eventos; muestra el método, no calibra umbrales.
- **SISBÉN:** pesa el 35 % de Vs. En producción depende de un convenio de intercambio de datos (ver `docs/integracion.md`).
- **Reubicación:** el modelo la trata como E = 0; no modela el costo social del traslado ni el riesgo en el sitio de llegada.
