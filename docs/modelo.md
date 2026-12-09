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
- el inmueble entra a la lista de **visitas técnicas** del plan. Cuando el funcionario registra la visita desde el celular, el dato se completa y el riesgo se recalcula.

En la muestra hay 15 inmuebles sin material y 22 sin estado estructural.

## 5. Priorización y archivo de resultados

Orden: mayor puntaje primero; a igualdad, más personas vulnerables (menores de 5 + adultos mayores + personas con discapacidad); luego más personas; luego el id.

Archivo: `entregables/resultados_priorizacion.csv`, con las columnas que pide el reto (`id_inmueble, puntaje, nivel, posicion`) y columnas de contexto (zona, barrio, localidad, tipo y nivel de amenaza, personas y vulnerables, medida de la zona, puntaje y nivel con el plan). En la app, la misma lista se filtra por localidad, barrio, zona, tipo de amenaza y nivel, y se descarga con esos filtros (`GET /api/funcionario/priorizacion.csv`).

## 6. Plan por zona

### Medida principal (regla)

En la línea de la Ley 1523 de 2012: primero reducir el riesgo; reubicar solo lo que no se puede mitigar.

1. **Si la zona tiene inmuebles críticos**, se simula **mitigar**: obra contra la amenaza (baja A) y mejoramiento estructural de las viviendas en riesgo alto o crítico con estado malo o regular, material precario o sin dato (baja Vf).
   - Los críticos que siguen críticos después de mitigar, con amenaza alta de inundación o deslizamiento, son **riesgo no mitigable**: se propone **reubicar** a sus hogares (E = 0).
   - Si los no mitigables son la mitad o más de los críticos, la medida principal es **reubicar**; si no, **mitigar**.
2. **Si no hay críticos**, pero sí riesgo alto o construcciones nuevas: **vigilar y controlar la ocupación**.
3. **Si no:** **comunicar a las familias**.

### Componentes de cada zona

| Componente | A quién cubre | Efecto simulado en el índice |
|---|---|---|
| Obra: inundación | Toda la zona: limpieza y mantenimiento del cauce y sus desagües | A × 0,85 |
| Obra: deslizamiento | Viviendas en riesgo alto o crítico sin muro: muros de contención y drenaje | A × 0,7 |
| Obra: incendio forestal | Toda la zona: franja cortafuego y limpieza de vegetación | A × 0,5 |
| Mejoramiento estructural | Viviendas en riesgo alto o crítico con estado malo o regular, material precario o sin dato | Estado = Bueno; material precario → Bloque/concreto (baja Vf) |
| Reubicación | Críticos no mitigables con amenaza alta | E = 0 |
| Vigilar y controlar la ocupación | Construcciones nuevas, informales sin visita en 3 años, inmuebles con datos vacíos o con nivel distinto al del mapa | Ninguno en el índice: evita que el riesgo crezca y completa datos |
| Comunicar a las familias | Todos los hogares de la zona | Ninguno en el índice: reduce consecuencias, no el puntaje |

Vigilar y comunicar no cambian el puntaje a propósito: no hay evidencia en los datos para cuantificar cuánto lo bajan, y atribuirles un efecto inflaría la meta.

### Orden de las zonas

Primero la zona con más **personas vulnerables (menores de 5, adultos mayores, personas con discapacidad) en inmuebles críticos**; a igualdad, más inmuebles críticos, más personas en críticos, más inmuebles en riesgo alto y mayor riesgo medio. Así el plan llega primero a quien más le cuesta evacuar.

| Orden | Zona | Medida | Críticos (antes → después) | Personas en críticos | Costo (COP) |
|---:|---|---|---|---:|---:|
| 1 | ZD-01 Ladera Alto Bonito | Mitigar | 11 → 0 | 93 | 1.542.250.000 |
| 2 | ZI-01 San Isidro – La Esperanza | Mitigar | 10 → 0 | 85 | 1.450.100.000 + 254.203.639/año |
| 3 | ZI-05 Villa Paraíso – El Porvenir | Mitigar | 9 → 0 | 75 | 904.050.000 + 255.929.223/año |
| 4 | ZI-07 Ribereña Las Garzas | Mitigar | 7 → 0 | 64 | 652.050.000 + 187.893.421/año |
| 5 | ZI-04 Los Almendros – Brisas del Sur | Mitigar | 6 → 0 | 51 | 817.950.000 + 256.492.921/año |
| … | (14 zonas en total: `entregables/plan_por_zona.csv`) | | | | |
| 13–14 | ZF-01 y ZF-02 (incendio forestal) | Vigilar y controlar la ocupación | 0 | 0 | 4.200.000 y 2.800.000 |

### Meta de reducción

| Indicador | Hoy | Con el plan |
|---|---:|---:|
| Inmuebles en riesgo crítico | 60 | 0 |
| Personas en riesgo crítico | 475 | 0 |
| Menores de 5 en riesgo crítico | 92 | 0 |
| Adultos mayores en riesgo crítico | 63 | 0 |
| Personas con discapacidad en riesgo crítico | 13 | 0 |
| Inmuebles en riesgo alto | 206 | 69 |
| Riesgo medio de los 910 inmuebles | 28,5 | 23,4 |

- 275 inmuebles (1.614 personas) bajan al menos un nivel.
- 2 inmuebles se reubican (21 personas; 5 viviendas VIP/VIS, una por hogar): uno en ZD-01 y uno en ZI-01.

### Costeo

Con `costos_referencia.csv` (valores del reto):

| Concepto | Cantidad | Costo |
|---|---|---:|
| Mejoramiento estructural ($28.000.000 por vivienda) | 230 viviendas | 6.440 millones |
| Muros y drenaje en ladera ($3.200.000 + $650.000 por metro) | 65 viviendas × 12 m | 3.003 millones |
| Reubicación VIP/VIS ($135.000.000 por vivienda) | 5 viviendas (2 inmuebles) | 675 millones |
| Visitas técnicas ($350.000) | 284 inmuebles | 99 millones |
| **Total de inversión** | | **≈ 10.217 millones** |
| Limpieza y mantenimiento de cauces ($120.000 por metro al año) | 7 cauces, toda su longitud | **≈ 1.685 millones al año** |

Supuestos declarados (en `plan.py`): 12 m de muro y drenaje por vivienda en ladera; la limpieza cubre todo el cauce; la reubicación cuesta una vivienda por hogar; comunicar no tiene costo en la tabla de referencia (es costo operativo).

### Mitigar vs. reubicar

Para cada zona con críticos se comparan tres alternativas con el mismo modelo:

| Alternativa | Costo total (12 zonas) | Qué es |
|---|---:|---|
| Solo mitigar | ≈ 109.360 millones | En inundación incluye la **canalización** del tramo del cauce a menos de 100 m de los críticos ($18.000.000 por metro); en ladera, muros y mejoramiento |
| Reubicar a todos los críticos | ≈ 15.260 millones | 60 inmuebles, una vivienda por hogar |
| **Propuesta del plan** | **≈ 10.217 millones** | Obra de bajo costo + mejoramiento + reubicar solo lo no mitigable |

Ejemplo, ZI-01: canalizar 1.239 m y mejorar viviendas cuesta 23.374 millones; reubicar sus 10 críticos, 2.565 millones; la propuesta, 1.450 millones. Las tres sacan de crítico a las 85 personas. Por eso la canalización queda como alternativa de largo plazo, para gestionar cofinanciación, y no como primera fase.

## 7. Alertas por lluvia (bonus)

- **Regla, por zona y por hora:** ALERTA si la estación que cubre la zona registra lluvia ≥ `umbral_lluvia_mm_h` de la zona; PREAVISO si llega al 75 % del umbral. Las zonas de incendio forestal no tienen umbral (su amenaza es la sequía).
- **Reproducción de septiembre de 2026** con `lluvia_horaria_sep2026.csv`: 23 episodios de alerta en 10 zonas. Ejemplo: el 16 de septiembre a las 13:00 y 14:00, la estación EST-02 marcó 32,5 y 38 mm/h sobre ZI-01 (umbral 25).
- **Validación contra `eventos_historicos.csv`:** en septiembre hubo 5 eventos por lluvia en zonas con umbral. La regla avisó a tiempo en **1 de 5** (la inundación del 16 de septiembre en ZI-01, 20 personas afectadas).
- **Hallazgo:** los 4 eventos no detectados (deslizamientos y agrietamientos en ZD-03 y ZD-04) reportan entre 45 y 106 mm en 24 h en su propio registro, pero la estación EST-01, asignada a esas laderas, marcó entre 0 y 4 mm esos días. **La estación no representa las laderas.** Recomendación: un pluviómetro en cada zona de ladera y una regla de lluvia acumulada para deslizamientos, que responden a la lluvia de varios días.
- **Notificaciones (simuladas):** la alerta general de zona llega a todos, sin restricción, porque no identifica a nadie. El mensaje directo solo va a hogares con `acepta_notificaciones = True` (992 de 1.220), por su canal preferido y con teléfono enmascarado. Los demás reciben la alerta general y, si su inmueble es crítico, una visita.

## 8. Limitaciones

- **Pesos y valores:** son supuestos de criterio técnico, no calibrados con pérdidas reales. Están declarados y se pueden cambiar en un solo archivo.
- **Efectos de las medidas** (A × 0,85, A × 0,7, mejoramiento a «Bueno»): son supuestos. Una obra real requiere estudios de detalle.
- **Datos sintéticos:** con datos reales, los resultados y el orden de las zonas cambiarán.
- **Validación de la lluvia:** se hizo con un solo mes y 5 eventos; muestra el método, no calibra umbrales.
- **SISBÉN:** pesa el 35 % de Vs. En producción depende de un convenio de intercambio de datos (ver `docs/integracion.md`).
- **Reubicación:** el modelo la trata como E = 0; no modela el costo social del traslado ni el riesgo en el sitio de llegada.
