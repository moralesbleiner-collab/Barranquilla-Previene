# Pitch: 5 minutos con demo en vivo, más 5 de preguntas

**Preparación, antes de empezar:**
- Backend en el puerto 8010, con QVAC ya cargado: `GET /api/qvac` debe responder `"estado":"listo"`. El plan creado por QVAC queda guardado en `backend/reportes/plan_qvac.json`, así que no hay que esperar al modelo.
- **Pestaña 1, alcaldía:** `/alcaldia`, con la sesión abierta (clave `previene-demo-2026`).
- **Pestaña 2, campo:** `/campo` en vista de celular, con la sesión abierta (nombre «Equipo 1», clave `campo-demo-2026`).
- **Pestaña 3, ciudadanía:** `/` en vista de celular, con un lugar guardado dentro de ZI-01 (por ejemplo, «Casa» en 10,962, −74,776). En «Notificaciones», el escenario en «Pronóstico real».
- Si ZI-01 ya se envió a campo en un ensayo, el botón dirá «Actualizar en campo»; funciona igual.

Todas las cifras salen de los datos de muestra del reto, que son sintéticos. Dilo una vez al inicio.

## Guion

**0:00 – 0:25 · El problema**
> «En Barranquilla un aguacero de una hora convierte las calles en arroyos y en las laderas abre grietas. La alcaldía no tiene plata para todo: necesita saber a quién atender primero, con qué medida y cuánto riesgo baja con cada peso. Y la gente necesita saber antes de que llueva. Barranquilla Previene tiene tres vistas: la alcaldía planea, el equipo de campo ejecuta y la ciudadanía recibe el aviso.»

**0:25 – 0:50 · Datos limpios** (pestaña 1, «Auditoría» → «Limpieza de datos»)
- «Cargamos los 915 registros de la muestra y quedaron 910. Hicimos 14 correcciones: 5 duplicados, 3 coordenadas invertidas y 6 barrios mal escritos.»
- «Los 37 vacíos no se inventan: se marcan, valen 0,5 y el inmueble va a la lista de visitas.»

**0:50 – 1:35 · Riesgo y priorización** (pestaña «Mapa y priorización»)
- Mostrar las zonas, los cauces y los puntos por color. Abrir la posición 1, `INM-00291`:
  > «Riesgo 74 de 100, crítico: amenaza alta a 61 metros del cauce, 8 personas, hogares en SISBÉN A y B, 3 menores de 5 años y materiales recuperados. Cada factor dice cuántos puntos suma, y la suma da exactamente el puntaje.»
- Descargar el CSV: «Es el archivo de resultados que pide el reto: inmueble, puntaje, nivel y posición.»

**1:35 – 2:40 · El plan, creado por la IA con reglas duras** (pestaña «Plan por zona»)
- Señalar las cifras de arriba:
  > «Hoy hay 60 inmuebles críticos con 475 personas: 92 niños menores de 5, 63 adultos mayores y 13 personas con discapacidad. Con el plan, los 60 salen de crítico, y 252 inmuebles, con 1.485 personas, bajan al menos un nivel. Cuesta 11.904 millones, más 955 al año de limpieza de cauces.»
- «El orden pone primero a quien más le cuesta evacuar: la ladera ZD-01, con 33 personas vulnerables en 11 inmuebles críticos.»
- Abrir ZI-01 y mostrar las opciones:
  > «Aquí la IA, QVAC, que corre en el servidor de la alcaldía, diseñó opciones. El programa simuló y costeó cada una, y cinco reglas duras descartaron las que dejan gente en riesgo o trasladan familias sin necesidad. Entre las que quedaron, QVAC eligió limpiar el cauce y mejorar viviendas: 3.992 millones en 10 años, contra 23.383 de canalizar. Las dos sacan de crítico a las mismas 85 personas.»
- Mostrar el plan de acción por plazos: «QVAC lo redactó; cada acción trae responsable y evidencia, y cada frase se verificó.»
- Tocar **«Enviar a campo»**.

**2:40 – 3:15 · Vista de campo** (pestaña 2)
- «El equipo de campo entra con su nombre y su clave y ve el plan que acaba de llegar.» Abrir ZI-01.
- Marcar la primera acción **«En curso»**. Marcar otra **«Hecha»**, con una nota. Si no hay nota ni foto, no deja marcarla.
- Volver a la pestaña 1: la zona dice **«En ejecución»**, con el avance. «La alcaldía sigue el plan sin llamar a nadie.»

**3:15 – 4:00 · Alerta por lluvia** (pestaña «Alertas por lluvia»)
- Ir al **16 de septiembre de 2026, 13:00–14:00**. ZI-01 se pone roja con 32,5 y 38 mm/h, sobre un umbral de 25.
  > «Ese día hubo una inundación en La Esperanza con 20 personas afectadas: la regla avisó a tiempo.»
- Tocar «Notificar a la zona (simulación)»:
  > «Alerta general a toda la zona. Mensajes directos solo a los 106 hogares que aceptaron, por su canal preferido. Todo simulado y con teléfonos enmascarados.»
- Honestidad: «La regla detectó 1 de 5 eventos. Los otros 4 son de ladera, y la estación que las cubre casi no registró lluvia. Conclusión: hace falta un pluviómetro en cada ladera.»

**4:00 – 4:30 · Ciudadanía** (pestaña 3)
- En «Notificaciones», elegir «Aguacero sobre el umbral de la zona». El aviso de «Casa» cambia de color.
- Tocar «Explícamelo fácil»: «QVAC lo explica en palabras sencillas. La persona solo ve totales por zona, nunca la casa del vecino.»

**4:30 – 4:45 · Privacidad** (pestaña 1, «Auditoría» → «Bitácora»)
- «Hay tres roles con claves distintas. La bitácora registra quién abrió cada ficha y quién cambió cada acción. Ningún dato de hogares sale a terceros: la IA corre en el servidor de la alcaldía.»

**4:45 – 5:00 · Cierre**
> «Software abierto, un solo servidor, sin licencias. Se alimenta del catastro, del SISBÉN por convenio y del mapa de amenazas del POT. Barranquilla Previene: saber a quién proteger primero, hacer el plan, seguirlo en terreno y avisar antes de que llueva.»

## Preguntas probables del jurado

**¿Qué hace la IA y qué no?**
- **No calcula el riesgo.** El puntaje es una fórmula declarada, igual siempre.
- **Diseña opciones.** QVAC combina piezas de un menú: obra, canalización, mejoramiento, reubicación, vigilancia. El programa simula y costea cada opción con el mismo modelo.
- **Elige, dentro de reglas duras.** Cinco reglas descartan antes cualquier opción que deje críticos que otra saca o que traslade familias sin necesidad. QVAC elige entre las que quedan, y se verifica su justificación: si dice «la más barata» y no lo es, se reemplaza.
- **Redacta el plan.** Cada frase se verifica: sin cifras inventadas, sin acciones de otra zona, sin prometer seguridad. Si falla, se usa la plantilla.
- **Con los datos del reto:** diseñó 41 opciones (26 pasaron las reglas), eligió en 9 de 14 zonas y redactó los 14 planes. Si QVAC no responde, decide la regla y el plan sale de la plantilla.

**¿El plan de la IA es mejor que el de la regla?**
Los dos sacan de crítico a los 60 inmuebles y a las 475 personas. El de QVAC cuesta unos 21.450 millones en 10 años y el de la regla unos 27.070. A cambio, el de la regla baja de nivel a más gente: 1.614 personas contra 1.485. Es una decisión de política: los dos están calculados (el de la regla, con `generar_entregables --sin-qvac`) y la alcaldía decide. Las reglas no dejan que la IA sacrifique a nadie en riesgo crítico para ahorrar.

**¿Por qué en ZD-01 decidió la regla y no la IA?**
Porque solo una opción cumplió las cinco reglas: no había nada que elegir. La opción la diseñó QVAC.

**¿Por qué esos pesos?**
Son criterio técnico declarado, no estadística: con 140 eventos sintéticos no se puede ajustar un modelo sin sobreajustarlo.
- La casa y la familia pesan igual (0,5 y 0,5).
- En la amenaza manda el nivel oficial del mapa (0,55).
- Lo que pesa en la vulnerabilidad física cambia según la amenaza: pisos ante inundación, muro en ladera, material ante fuego.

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

Cuando la persona de campo registra la visita desde `/campo`, el dato se completa y el riesgo se recalcula.

**¿Cómo se hace el seguimiento del plan?**
- La alcaldía envía el plan de una zona al equipo de campo.
- Cada acción pasa por «Pendiente», «En curso», «Hecha» o «Bloqueada».
  - «Hecha» exige una nota o una foto como evidencia.
  - «Bloqueada» exige decir por qué.
- La alcaldía ve el avance de cada zona y el historial con quién hizo cada cambio.

**¿Cómo usan el SISBÉN sin violar la Ley 1581?**
- Solo se usaría el grupo (A–D), por convenio con la oficina del SISBÉN, para los hogares de zonas de amenaza.
- El público nunca lo ve, ni siquiera agregado.
- La alcaldía lo ve en la ficha, y queda en la bitácora. El equipo de campo no ve datos de hogares.
- No usamos la capa pública `Viviendas_Sisben` del ArcGIS de la Alcaldía, que expone datos personales. Recomendamos restringirla.

**¿Por qué la regla de lluvia solo detecta 1 de 5 eventos?**
Porque 4 eventos son de ladera y la estación que los cubre (EST-01) casi no registró lluvia esos días, aunque el evento reporta entre 45 y 106 mm. El sistema lo detecta y lo reporta: hacen falta pluviómetros en las laderas y una regla de lluvia acumulada. Preferimos mostrarlo a esconderlo.

**¿Cuánto cuesta mantenerlo?**
- Un servidor y un perfil técnico a tiempo parcial.
- Sin licencias: Python, FastAPI, React, SQLite y la IA local.
- El costo grande es el plan (11.904 millones) y la limpieza de cauces (955 millones al año), no el software.

**¿No es peligroso decirle a una familia «reubicar»?**
- La regla 4 descarta trasladar si mitigar saca de crítico a las mismas personas por hasta el doble del costo en 10 años. Resultado: 9 inmuebles de 910, con 19 hogares.
- La app ciudadana siempre aclara que es una propuesta de análisis, no una decisión de la alcaldía.
- Tiene una pregunta frecuente: «¿Me van a sacar de mi casa?».

**¿Cómo se integra con lo que ya tiene la alcaldía?**
- Por `codigo_predial` con el catastro (capa `Construcciones_0125`).
- Por `id_zona` con las zonas de amenaza del POT.
- Entra por GeoJSON y CSV UTF-8. Sale por una API REST, documentada con OpenAPI en `/docs`.

Ver `docs/integracion.pdf`.

**¿Por qué vigilar y comunicar no bajan el puntaje?**
Porque no hay datos para medir cuánto lo bajan, y atribuirles un efecto inflaría la meta. Su resultado se mide en cobertura:
- 264 inmuebles a visitar;
- 887 inmuebles con hogares a los que se les comunica el plan.
