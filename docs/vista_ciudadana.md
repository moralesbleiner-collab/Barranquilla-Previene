# Vista ciudadana: diseño, privacidad y evaluación de QVAC

Revisión del 09/12/2026.

## Para qué sirve

La vista de la alcaldía responde «dónde intervenir». La ciudadana responde lo que pregunta un vecino:
- ¿Qué riesgo hay donde vivo?
- ¿Qué hago?
- ¿Me van a sacar?
- ¿A quién le aviso de lo que veo?

Los reportes llegan a la bandeja de la alcaldía, con su sector y las amenazas del punto. Así la oficina sabe dónde la comunidad está viendo problemas.

## Decisiones de privacidad

| Riesgo | Decisión |
|---|---|
| Cualquiera puede consultar la casa de otra persona | La vista pública no devuelve datos de hogares (SISBÉN, discapacidad, edades, teléfonos) ni el puntaje de ningún inmueble. Hay una prueba que lo verifica recorriendo todas las claves de la respuesta (`test_consulta_publica_solo_agregados`) |
| Señalar a un barrio o a una vivienda | La consulta solo devuelve agregados de la zona de amenaza y del barrio: inmuebles por nivel, con los conteos de 1 a 4 ocultos («menos de 5») |
| «Reubicar» leído como orden de desalojo | El texto dice «la herramienta propone que la alcaldía estudie el reasentamiento» y siempre aclara que es una propuesta de análisis, no una decisión. La pregunta frecuente «¿Me van a sacar de mi casa?» lo explica |
| Datos personales en los reportes | No se pide nombre ni teléfono. Antes de guardar, se borran de la descripción los correos, celulares (3XX…), fijos (60X…) y números de cédula |
| Rastreo de reportes ajenos | El código es aleatorio (6 caracteres sin ambigüedad), no consecutivo. El seguimiento público no muestra ni la ubicación ni la descripción |
| Registro de ubicaciones y preguntas | La consulta por punto y las preguntas no se guardan |

## Emergencias

La app **no** es una línea de emergencias, y lo dice en una franja fija. Si el texto de una pregunta o de un reporte contiene frases de emergencia en curso («atrapado», «se derrumbó», «se está inundando», «hay fuego»…), la app responde de inmediato «llama ya al 123». En la bandeja, ese reporte aparece primero, marcado como «Posible emergencia».

Esta detección es **una lista fija de palabras, a propósito**: decidir si algo es una emergencia no se deja a un modelo. El costo es que hay falsas alarmas: «un arroyo que arrastra carros» se marca como posible emergencia aunque describa algo habitual. Se prefiere marcar de más que de menos.

## Cómo se usa QVAC y por qué así

1. **«Explícamelo fácil».** QVAC redacta un texto calculado por la herramienta, que no incluye datos de hogares. Su versión pasa por el mismo validador del narrador: no puede cambiar ni inventar números ni omitir el nivel, la medida o la palabra «propuesta». Los 10 sectores de la demo pasaron el validador, con una media de 6,7 s por texto. Antes, el texto también repetía las características de la construcción y la nota de privacidad, y tardaba unos 10 s. Como eso ya está en la tarjeta de la pantalla, se quitó del texto.

2. **Preguntas frecuentes y clasificación de reportes.** QVAC no escribe: elige un número de una lista cerrada, o 0 si nada corresponde. La respuesta mostrada es siempre un texto fijo.

### Evaluación (09/12/2026, modelo Qwen3 1,7B)

**Primera ronda.** 16 preguntas coloquiales y 12 descripciones de reportes, escritas por el equipo:

| Variante | Preguntas | Reportes |
|---|---|---|
| QVAC con un solo ejemplo | 6/16: copiaba casi siempre la respuesta del ejemplo | — |
| QVAC con 4 ejemplos (uno con respuesta 0) | 10/16 (las 6 fallas fueron «ninguna», ningún error) | — |
| QVAC primero y palabras clave como respaldo | 15/16 | 9/12 |
| Solo palabras clave (ajustadas con esta misma ronda) | 16/16 | 10/12 |

QVAC sí cometió errores reales:
- «hay un señor atrapado en el arroyo» → kit de emergencia;
- «se cayó un pedazo de muro de contención» → encharcamiento.

Las palabras clave tienen ventaja en esta ronda porque se ajustaron mirando esos mismos casos.

**Decisión:** primero las palabras clave, que son predecibles y fáciles de revisar. QVAC solo actúa cuando las palabras clave no reconocen nada: cubre las formas de decir las cosas que nadie previó.

**Segunda ronda, con frases nuevas.** 14 preguntas y 12 reportes escritos antes de ver resultados. No se ajustó nada después:

| Variante | Preguntas | Reportes |
|---|---|---|
| Solo palabras clave | 9/14 | 9/12 |
| **Diseño final: palabras clave y luego QVAC** | **11/14** | **10/12** |

QVAC resolvió casos como:
- «se abrió el piso de la cocina» → grietas;
- «qué cosas debo tener listas» → kit;
- «la avenida se convierte en un río» → calle que se inunda.

En esta ronda, QVAC no eligió ninguna respuesta equivocada; sus fallos fueron abstenciones, y la app responde «no tengo una respuesta preparada». El único error de tipo fue de las palabras clave: «arroyo canalizado lleno de llantas» quedó como encharcamiento en vez de canal. La oficina puede corregir el tipo en la bandeja.

Son muestras pequeñas: sirven para comparar variantes, no para prometer una tasa de acierto.

## Limitaciones conocidas

- **Velocidad.** QVAC atiende una solicitud a la vez. Con muchas personas al mismo tiempo, la espera de «Explícamelo fácil» crece. Para producción haría falta una cola con límite o un modelo en un servidor con GPU.
- **Ubicación.** «Usar mi ubicación» necesita HTTPS (o `localhost`). En la demo desde un celular por la red local, se usa «elige tu sector» o se toca el mapa.
- **Bandeja.** Exige la sesión de funcionario (`PREVIENE_CLAVE_FUNCIONARIO`), pero no hay límite de reportes por minuto.
- **Consejos.** Son recomendaciones generales de preparación ante inundación, deslizamiento e incendio de vegetación. La Oficina de Gestión del Riesgo debería revisarlos y ajustarlos (puntos de encuentro reales, líneas locales).
