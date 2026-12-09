# Metodología: riesgo explicable y plan por zona

## 1. Puntaje de riesgo (0–100) por inmueble

```
riesgo = 100 × A × (0,5 × Vf + 0,5 × Vs)
```

- **A (amenaza):** baja 0,3; media 0,6; alta 1,0.
- **Vf (vulnerabilidad física):** suma ponderada de factores de la vivienda. Los pesos cambian según la amenaza.
- **Vs (vulnerabilidad social):** suma ponderada de factores de los hogares que viven allí.

Todos los factores van de 0 a 1. Por eso cada uno aporta una cantidad exacta de puntos:

```
aporte = 100 × A × 0,5 × peso × valor
```

La suma de los aportes es el puntaje, sin residuos. La ficha de cada inmueble muestra esos aportes como barras: es la respuesta a «¿por qué este puntaje?». Si un inmueble está en dos amenazas, se calcula el riesgo de cada una y manda el mayor.

### Vulnerabilidad física: pesos por amenaza

| Factor | Inundación | Deslizamiento | Incendio | Valores |
|---|---|---|---|---|
| Material | 35 % | 30 % | 60 % | precario 1; bahareque 0,75; bloque o ladrillo sin confinar 0,5; confinado o concreto 0,2 |
| Estado | 30 % | 35 % | 20 % | malo 1; regular 0,5; bueno 0,1 |
| Pisos | 35 % | — | — | 1 piso 1; 2 pisos 0,5; 3 o más 0,2 |
| Ocupación informal | — | 35 % | 20 % | sí 1; no 0,2 |

Por qué cambian los pesos según la amenaza:
- **Inundación:** con un solo piso, la familia no tiene dónde refugiarse dentro de la casa.
- **Deslizamiento:** la ocupación informal suele ser construcción sin diseño para la ladera.
- **Incendio:** el material decide si la vivienda arde.

### Vulnerabilidad social

| Factor | Peso | Valor |
|---|---|---|
| Menores de 5 y mayores de 65 | 30 % | proporción sobre el total de personas |
| Discapacidad | 20 % | 1 si hay al menos una persona con discapacidad |
| Pobreza | 30 % | proporción de hogares en pobreza (Sisbén A o B) |
| Personas expuestas | 20 % | 1–2 personas 0,2; 3–4 0,4; 5–7 0,7; 8 o más 1 |

### Niveles

| Nivel | Puntaje |
|---|---|
| Bajo | menos de 25 |
| Medio | de 25 a menos de 50 |
| Alto | de 50 a menos de 75 |
| Crítico | 75 o más |

Un dato faltante vale 0,5 y queda marcado.

## 2. Plan por zona

Para cada zona se simulan las cuatro medidas sobre todos sus inmuebles:

| Medida | Efecto supuesto | Acción típica |
|---|---|---|
| Mitigar | A de la amenaza dominante × 0,6 (inundación), × 0,75 (deslizamiento), × 0,4 (incendio) | Canalizar cauces; muros y drenaje de laderas; limpiar lotes y abrir franjas cortafuego |
| Reubicar | Los inmuebles críticos con amenaza alta pasan a riesgo 0 | Reasentar a esos hogares en vivienda segura |
| Vigilar | Vs × 0,7 | Sensores, pluviómetros y alerta temprana |
| Comunicar | Vs × 0,85 | Plan familiar de emergencia, rutas y puntos de encuentro |

La amenaza dominante de la zona es la que más riesgo suma entre sus inmuebles.

### Regla de elección

Sigue la lógica de la Ley 1523 de 2012: primero reducir el riesgo, y reubicar solo cuando no es mitigable.

1. **Hay inmuebles críticos.** Se simula mitigar.
   - Si aun así más de la mitad de los críticos sigue en riesgo alto o crítico, el riesgo no es mitigable: **reubicar**. Solo aplica a inundación y deslizamiento; un incendio de cobertura vegetal siempre se puede mitigar.
   - Si no, **mitigar**.
2. **No hay críticos, pero sí inmuebles en riesgo alto:** **vigilar**.
3. **Solo hay riesgo medio o bajo:** **comunicar**.

### Orden de intervención

1. Primero las zonas con más inmuebles críticos.
2. A igualdad, las que tienen más inmuebles en riesgo alto.
3. Después, las de mayor riesgo medio.

Cada zona muestra su motivo («32 inmuebles críticos y 134 en riesgo alto…»).

### Cuánto bajaría el riesgo

Para cada zona y para toda la ciudad se informa:
- críticos antes y después;
- cuántos críticos bajan de nivel;
- cuántos inmuebles bajan de nivel;
- personas en riesgo crítico antes y después;
- riesgo medio antes y después.

La tabla de la zona compara las cuatro medidas. Así se ve por qué ganó una: por ejemplo, mitigar baja a todos los críticos un nivel, pero los deja en riesgo alto.

## 3. Límites (dichos en voz alta)

- **Los valores y pesos son supuestos razonados, no calibrados.** Para un uso real deben revisarse con la Oficina de Gestión del Riesgo y, si hay histórico de emergencias, calibrarse con él.
- **No hay costos.** El plan no optimiza presupuesto. Si los organizadores dan costos unitarios, el paso natural es ordenar por reducción de riesgo por peso invertido.
- **Una medida por zona,** como pide el reto. En la vida real se combinan: por ejemplo, reubicar a los críticos y vigilar al resto. El texto de la zona lo advierte cuando pasa.
- **El puntaje es relativo.** Sirve para priorizar, no es una probabilidad de daño.
