# Pitch: 5 minutos con demo en vivo, más 5 de preguntas

**Preparación, antes de empezar:**
- backend en el 8010, con QVAC ya cargado (`GET /api/qvac` → `listo`);
- pestaña 1: `/alcaldia`, con la sesión abierta (clave `previene-demo-2026`);
- pestaña 2: `/` en vista de celular, con un lugar guardado dentro de ZI-01 (por ejemplo, «Casa» en 10,962, −74,776);
- escenario de avisos en «pronóstico real».

Todas las cifras salen de los datos de muestra del reto, que son sintéticos. Dilo una vez al inicio.

## Guion

**0:00 – 0:30 · El problema**
> «En Barranquilla un aguacero de una hora convierte las calles en arroyos y en las laderas abre grietas. La alcaldía no tiene plata para todo: necesita saber a quién atender primero, con qué medida y cuánto riesgo baja con cada peso. Y la gente necesita saber antes de que llueva. Eso hace Barranquilla Previene.»

**0:30 – 1:00 · Datos y limpieza** (pestaña «Calidad de datos»)
- «Cargamos los 915 registros de la muestra y quedaron 910. Corregimos 5 duplicados, 3 coordenadas invertidas y 6 barrios en mayúsculas.»
- «Los 37 vacíos no se inventan: se marcan, valen 0,5 y van a la lista de visitas.»
- «Detectamos 41 construcciones de 2026: 30 sin ninguna visita y 21 en amenaza alta. Y un evento fechado en el futuro.»

**1:00 – 1:50 · Mapa y priorización** (pestaña «Mapa y priorización»)
- Mostrar las zonas (núcleo alto y anillo medio), los cauces y los puntos por color.
- Filtrar por tipo «inundación» y zona ZI-05. Abrir la posición 1, `INM-00291`:
  > «Riesgo 74 de 100: amenaza alta a 61 metros del cauce, 8 personas, hogares en SISBÉN A y B, 3 menores de 5 años y materiales recuperados. Cada factor muestra cuántos puntos suma; la suma da exactamente el puntaje.»
- Botón «Imprimir ficha para la familia»: «Esta hoja habla solo de la vivienda, sin datos del hogar.»
- Descargar el CSV: «Es el archivo de resultados que pide el reto, con los filtros aplicados.»

**1:50 – 2:50 · Plan y meta** (pestaña «Plan por zona»)
- «Hoy hay 60 inmuebles críticos con 475 personas: 92 menores de 5 años, 63 adultos mayores y 13 personas con discapacidad. Con el plan, los 60 salen de crítico. Además, 275 inmuebles, con 1.614 personas, bajan al menos un nivel.»
- «El orden no es por puntaje promedio: primero va la zona con más niños, adultos mayores y personas con discapacidad en riesgo crítico. Por eso la primera es la ladera ZD-01, con 33 personas vulnerables en 11 inmuebles críticos.»
- Abrir ZI-01 y mostrar las alternativas:
  > «Canalizar 1,2 km del cauce cuesta 23.374 millones; reubicar a los 10 críticos, 2.565 millones; nuestra propuesta, 1.450 millones. Las tres sacan de crítico a las mismas 85 personas. Primero mitigamos y solo reubicamos lo que no baja: aquí, un inmueble.»
- «Todo el plan cuesta unos 10.200 millones, más 1.700 millones al año de mantenimiento de cauces. La alternativa de solo obras grandes pasaría de 109.000 millones.»

**2:50 – 3:40 · Alerta por lluvia** (pestaña «Alertas por lluvia»)
- Mover el deslizador al **16 de septiembre de 2026, 13:00–14:00**: ZI-01 se pone roja con 32,5 y 38 mm/h, sobre un umbral de 25. «Ese día hubo una inundación en La Esperanza con 20 personas afectadas: la regla avisó a tiempo.»
- «Simular notificación»:
  > «Alerta general a toda la zona, sin restricción. Mensajes directos solo a los 106 hogares que aceptaron, por su canal: 61 por WhatsApp, 18 llamadas, 17 SMS y 10 visitas. Los 25 que no aceptaron reciben la alerta general, y si viven en un inmueble crítico, una visita. Todo simulado y con teléfonos enmascarados.»
- Honestidad: «La regla horaria detectó 1 de 5 eventos. Los otros 4 son de ladera, y la estación EST-01 casi no registró lluvia esos días aunque el evento reporta hasta 106 mm. Conclusión: hace falta un pluviómetro en cada ladera.»

**3:40 – 4:15 · App ciudadana** (pestaña 2)
- Activar el escenario «Aguacero sobre el umbral de la zona». El aviso de «Casa» pasa a **naranja**:
  > «La lluvia prevista supera el umbral de la zona ZI-01.»
- Tocar «Explícamelo fácil» (QVAC local) y mostrar «Mi zona»: solo totales por zona y barrio, nunca la casa del vecino.

**4:15 – 4:40 · Privacidad**
- «Dos roles. El público ve agregados, y los conteos menores de 5 se ocultan. El funcionario entra con clave y cada ficha que abre queda en la bitácora.»
- «No cargamos lo que no usamos: ni sexo ni edad del jefe de hogar. La IA corre en el servidor de la alcaldía: ningún dato de hogares sale a terceros.»

**4:40 – 5:00 · Viabilidad y cierre**
> «Software abierto, un solo servidor, sin licencias. Se alimenta del catastro, del SISBÉN por convenio y de las zonas de amenaza del estudio 2024, y lo que el funcionario ve en campo recalcula el riesgo al instante. Barranquilla Previene: saber a quién proteger primero y avisarle antes de que llueva.»

## Preguntas probables del jurado

**¿Por qué esos pesos?**
Son criterio técnico declarado, no estadística: con 140 eventos sintéticos no se puede ajustar un modelo sin sobreajustarlo.
- La casa y la familia pesan igual (0,5 y 0,5).
- En la amenaza manda el nivel oficial del mapa (0,55).
- Lo que pesa en Vf cambia según la amenaza: pisos ante inundación, muro en ladera, material ante fuego.

Todo está en `modelo.py` y en `GET /api/modelo`; cambiar un peso recalcula todo.

**¿Por qué crítico desde 50 y no desde 75?**
Porque el puntaje multiplica amenaza, exposición y vulnerabilidad, y llegar a 100 exige todo al máximo. Cada umbral es una combinación que se describe en palabras:
- **crítico (≥ 50):** amenaza alta (0,9), unas 6 personas (0,9) y vulnerabilidad combinada de 0,62;
- **alto (≥ 35)** y **medio (≥ 20):** se anclan igual.

No son cuartiles de los datos.

**¿Qué pasa con los datos faltantes?**
No se inventan:
1. el factor vale 0,5;
2. la explicación lo dice;
3. el inmueble va a visita técnica.

Cuando el funcionario registra la visita, el dato se completa y el riesgo se recalcula. En la demo se puede mostrar en vivo.

**¿Cómo usan el SISBÉN sin violar la Ley 1581?**
- Solo se usaría el grupo (A–D), por convenio con la oficina del SISBÉN, para los hogares de zonas de amenaza.
- El público nunca lo ve, ni siquiera agregado.
- El funcionario lo ve en la ficha, y queda en la bitácora.
- Además, no usamos la capa pública `Viviendas_Sisben` del ArcGIS de la Alcaldía, que expone datos personales. Recomendamos restringirla.

**¿Por qué la regla de lluvia solo detecta 1 de 5 eventos?**
Porque 4 eventos son de ladera y la estación que los cubre (EST-01) casi no registró lluvia esos días, aunque el evento reporta entre 45 y 106 mm. El sistema lo detecta y lo reporta: hacen falta pluviómetros en las laderas y una regla de lluvia acumulada. Preferimos mostrarlo a esconderlo.

**¿Cuánto cuesta mantenerlo?**
- Un servidor y un perfil técnico a tiempo parcial.
- Sin licencias: Python, FastAPI, React, SQLite y la IA local.
- Cargar y calcular todo toma unos 0,2 s.
- El costo grande es el plan (unos 10.200 millones) y el mantenimiento de cauces (unos 1.700 millones al año), no el software.

**¿No es peligroso decirle a una familia «reubicar»?**
- El plan solo propone reubicar lo que sigue crítico después de mitigar, y con amenaza alta: son 2 inmuebles de 910.
- La app ciudadana siempre aclara que es una propuesta de análisis, no una decisión de la alcaldía.
- Tiene una pregunta frecuente: «¿Me van a sacar de mi casa?».

**¿Qué hace la IA y qué no?**
- QVAC no calcula el riesgo ni elige medidas. Solo redacta en palabras sencillas un texto ya calculado.
- Un validador rechaza el texto si cambia números, omite la zona o promete seguridad.
- Corre en el mismo equipo. Si falla, se muestra el texto calculado.

**¿Cómo se integra con lo que ya tiene la alcaldía?**
- Por `codigo_predial` con el catastro (capa `Construcciones_0125`).
- Por `id_zona` con las zonas de amenaza del POT.
- GeoJSON y CSV UTF-8 de entrada, API REST con OpenAPI en `/docs` de salida.

Ver `docs/integracion.md`.

**¿Por qué vigilar y comunicar no bajan el puntaje?**
Porque no hay datos para medir cuánto lo bajan, y atribuirles un efecto inflaría la meta. Su resultado se mide en cobertura:
- 284 inmuebles a visitar;
- 887 inmuebles con hogares a los que se les comunica el plan.
