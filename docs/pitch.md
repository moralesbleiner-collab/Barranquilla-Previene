# Pitch: 5 minutos con demo en vivo, más 5 de preguntas

**Preparación, antes de empezar:**
- Backend en el puerto 8010, con QVAC ya cargado: `GET /api/qvac` debe responder `"estado":"listo"`. El plan creado por QVAC queda guardado en `backend/reportes/plan_qvac.json`, así que no hay que esperar al modelo.
- **Pestaña 1, alcaldía:** `/alcaldia`, con la sesión abierta (clave `previene-demo-2026`).
- **Pestaña 2, campo:** `/campo` en vista de celular, con la sesión abierta (nombre «Equipo 1», clave `campo-demo-2026`).
- **Pestaña 3, ciudadanía:** `/` en vista de celular, con un lugar guardado dentro de ZI-01 (por ejemplo, «Casa» en 10,965, −74,777). En «Alertas» → «Notificaciones del celular», el escenario en «Pronóstico real».
- **Celular del número de prueba** (`VONAGE_TEST_PHONE`) a la vista y con sonido: ahí llega el SMS real.
- **Base de operación limpia:** sin visitas ni alertas de ensayo. Con visitas de prueba las cifras cambian (por ejemplo, 71 críticos en vez de 72).
- Si ZI-01 ya se envió a campo en un ensayo, el botón dirá «Actualizar en campo»; funciona igual.

Todas las cifras salen de los datos de muestra del reto, que son sintéticos. Dilo una vez al inicio.

## Guion

**0:00 – 0:25 · El problema**
> «En Barranquilla un aguacero de una hora convierte las calles en arroyos y en las laderas abre grietas. La alcaldía no tiene plata para todo: necesita saber a quién atender primero, con qué medida y cuánto riesgo baja con cada peso. Y la gente necesita saber antes de que llueva. Barranquilla Previene tiene tres vistas: la alcaldía planea, el equipo de campo ejecuta y la ciudadanía recibe el aviso.»

**0:25 – 0:50 · Datos limpios** (pestaña 1, «Auditoría» → «Limpieza de datos»)
- «Cargamos los 915 registros de la muestra y quedaron 910. Hicimos 14 correcciones: 5 duplicados, 3 coordenadas invertidas y 6 barrios mal escritos.»
- «Los 37 vacíos no se inventan: se marcan, valen 0,5 y el inmueble va a la lista de visitas.»

**0:50 – 1:35 · Riesgo y priorización** (pestaña «Mapa y priorización»)
- Mostrar las zonas, los cauces y los puntos por color. Abrir la posición 1, `INM-00473`:
  > «Riesgo 100 de 100, crítico: amenaza alta de inundación a 12 metros del cauce, 12 personas, y 6 de ellas son menores de 5 o adultos mayores. Casa de madera en mal estado y sin alcantarillado. Cada factor dice cuántos puntos suma: lo que más pesa son las personas vulnerables, 27 puntos.»
- Descargar el CSV: «Es el archivo de resultados que pide el reto: inmueble, puntaje, nivel y posición.»

**1:50 – 2:50 · Plan y meta** (pestaña «Plan por zona»)
- «Hoy hay 72 inmuebles críticos con 595 personas: 124 menores de 5 años, 84 adultos mayores y 12 personas con discapacidad. Con el plan, los 72 salen de crítico. Además, 273 inmuebles, con 1.783 personas, bajan al menos un nivel.»
- «El orden no es por puntaje promedio: primero va la zona con más niños, adultos mayores y personas con discapacidad en riesgo crítico. Por eso la primera es ZI-01, San Isidro – La Esperanza, con 43 personas vulnerables en 12 inmuebles críticos.»
- Abrir ZI-01 y mostrar las alternativas:
  > «Canalizar el tramo crítico del cauce cuesta 27.668 millones; reubicar a los 12 críticos, 3.240 millones; nuestra propuesta, 849 millones. Las tres sacan de crítico a las mismas 114 personas. Primero mitigamos y solo reubicamos lo que no baja: aquí, con limpieza del cauce y mejoramiento de 30 viviendas, no hace falta trasladar a nadie.»
- «Todo el plan cuesta unos 11.500 millones, más 955 millones al año de mantenimiento de cauces. La alternativa de solo obras grandes pasaría de 119.000 millones.»
- Abrir «Opciones evaluadas»: QVAC diseña opciones con las piezas del menú, las reglas duras descartan las inseguras, y QVAC elige y redacta el plan de acción. Si la IA falla, queda el plan de la regla.

**2:40 – 3:15 · Vista de campo** (pestaña 2)
- «El equipo de campo entra con su nombre y su clave y ve el plan que acaba de llegar.» Abrir ZI-01.
- Marcar la primera acción **«En curso»**. Marcar otra **«Hecha»**, con una nota. Si no hay nota ni foto, no deja marcarla.
- Volver a la pestaña 1: la zona dice **«En ejecución»**, con el avance. «La alcaldía sigue el plan sin llamar a nadie.»

**3:15 – 4:00 · Alerta por lluvia** (pestaña «Alertas por lluvia»)
- Ir al **16 de septiembre de 2026, 13:00–14:00**. ZI-01 se pone roja con 32,5 y 38 mm/h, sobre un umbral de 25.
  > «Ese día hubo una inundación en La Esperanza con 20 personas afectadas: la regla avisó a tiempo.»
- En el recuadro «Enviar alerta», junto a ZI-01, tocar «Enviar alerta…». Mostrar la vista previa:
  > «Este es el SMS exacto: zona, refugio más cercano y la línea 123. Va solo a los 106 hogares que autorizaron; los 25 que no autorizaron reciben la alerta general de zona.»
- Confirmar. Suena el celular de prueba:
  > «Ese SMS es real, por Vonage, a nuestro número de prueba; el reto no permite números reales. Los otros 106 quedan simulados, con teléfono enmascarado y registrados en Auditoría.»
- Honestidad: «La regla detectó 1 de 5 eventos. Los otros 4 son de ladera, y la estación que las cubre casi no registró lluvia. Conclusión: hace falta un pluviómetro en cada ladera.»

**4:00 – 4:30 · Ciudadanía** (pestaña 3)
- La campana «Alertas» ya muestra la emergencia de ZI-01 y aparece un banner en Inicio. Tocarlo:
  > «La app abre el mapa con la ruta a pie desde su casa hasta el refugio, evaluada contra arroyos, zonas de amenaza y reportes; si cruza un arroyo, lo advierte. El servidor no sabe dónde vive la persona: eso lo calcula el celular.»
- Tocar «Explícamelo fácil»: «QVAC lo explica en palabras sencillas. La persona solo ve totales por zona, nunca la casa del vecino.»

**4:30 – 4:45 · Privacidad** (pestaña 1, «Auditoría» → «Bitácora»)
- «Hay tres roles con claves distintas. La bitácora registra quién abrió cada ficha, quién cambió cada acción y cada alerta enviada. Los mensajes directos solo van a quien autorizó, y la IA corre en el servidor de la alcaldía.»

**4:45 – 5:00 · Cierre**
> «Software abierto, un solo servidor, sin licencias. Se alimenta del catastro, del SISBÉN por convenio y del mapa de amenazas del POT. Barranquilla Previene: saber a quién proteger primero, hacer el plan, seguirlo en terreno y avisar antes de que llueva.»

## Preguntas probables del jurado

**¿Qué hace la IA y qué no?**
- **No calcula el riesgo.** El puntaje es una fórmula declarada, igual siempre.
- **Diseña opciones.** QVAC combina piezas de un menú: obra, canalización, mejoramiento, reubicación, vigilancia. El programa simula y costea cada opción con el mismo modelo.
- **Elige, dentro de reglas duras.** Cinco reglas descartan antes cualquier opción que deje críticos que otra saca o que traslade familias sin necesidad. QVAC elige entre las que quedan, y se verifica su justificación: si dice «la más barata» y no lo es, se reemplaza.
- **Redacta el plan.** Cada frase se verifica: sin cifras inventadas, sin acciones de otra zona, sin prometer seguridad. Si falla, se usa la plantilla.
- **Con los datos del reto:** diseñó 39 opciones (24 pasaron las reglas), eligió en 9 de 14 zonas y redactó los 14 planes. Si QVAC no responde, decide la regla y el plan sale de la plantilla.

**¿El plan de la IA es mejor que el de la regla?**
Los dos sacan de crítico a los 72 inmuebles y a las 595 personas. El de QVAC cuesta unos 21.070 millones en 10 años y el de la regla unos 26.645, porque QVAC reubica 12 inmuebles en ZI-02 y ZI-03 en vez de pagar limpieza de cauces cada año. A cambio, el de la regla baja de nivel a más gente: 1.926 personas contra 1.783. Es una decisión de política: los dos están en `entregables/` (`plan_por_zona.csv` y `plan_por_zona_qvac.csv`) y la alcaldía decide. Las reglas no dejan que la IA sacrifique a nadie en riesgo crítico para ahorrar.

**¿Por qué en ZD-01 decidió la regla y no la IA?**
Porque solo una opción cumplió las cinco reglas: no había nada que elegir. La opción la diseñó QVAC.

**¿Por qué esos pesos?**
Son criterio técnico declarado por el equipo de datos, no estadística: con 140 eventos sintéticos no se puede ajustar un modelo sin sobreajustarlo.
- La casa y la familia tienen la misma influencia efectiva (0,45 y 0,55).
- En la amenaza manda el nivel oficial del mapa (0,45), seguido de la variable física (cauce, pendiente o vegetación).
- La vulnerabilidad física incluye lo específico de cada amenaza: alcantarillado ante inundación, muro en ladera.
- Un análisis de sensibilidad dice en qué inmuebles el nivel depende de los pesos: la ficha muestra la confianza del nivel.

Todo está en `modelo.py` y en `GET /api/modelo`; cambiar un peso recalcula todo. El backend reproduce exactamente los resultados del equipo de datos (hay una prueba que lo verifica).

**¿Por qué crítico desde 75?**
El puntaje se escala con el percentil 99 de la ciudad: 100 es el 1 % más alto. Los niveles son cuartos de esa escala: crítico es estar a tres cuartas partes o más de los inmuebles más expuestos. Los que superan el tope no empatan: se ordenan por su puntaje sin tope.

**¿Qué pasa con los datos faltantes?**
No se inventan:
1. el factor toma el valor declarado para «Sin dato» (0,65 en material, 0,7 en estado);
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
- El costo grande es el plan (11.526 millones) y la limpieza de cauces (955 millones al año), no el software. Los SMS se pagan por mensaje y solo van a quien autorizó.

**¿No es peligroso decirle a una familia «reubicar»?**
- La regla 4 descarta trasladar si mitigar saca de crítico a las mismas personas por hasta el doble del costo en 10 años. Resultado: el plan de la regla reubica 1 inmueble de 910 y el de QVAC, 12.
- La app ciudadana siempre aclara que es una propuesta de análisis, no una decisión de la alcaldía.
- Tiene una pregunta frecuente: «¿Me van a sacar de mi casa?».

**¿Cómo se integra con lo que ya tiene la alcaldía?**
- Por `codigo_predial` con el catastro (capa `Construcciones_0125`).
- Por `id_zona` con las zonas de amenaza del POT.
- Entra por GeoJSON y CSV UTF-8. Sale por una API REST, documentada con OpenAPI en `/docs`.

Ver `docs/integracion.pdf`.

**¿Por qué vigilar y comunicar no bajan el puntaje?**
Porque no hay datos para medir cuánto lo bajan, y atribuirles un efecto inflaría la meta. Su resultado se mide en cobertura:
- 283 inmuebles a visitar (construcciones nuevas, informales sin visita o con datos vacíos);
- los 1.220 hogares de las zonas reciben la comunicación del plan.

**¿El SMS es real?**
- Sí: sale por la API de Vonage, pero solo a un número de prueba, porque el reto prohíbe usar números reales.
- Los hogares del dataset quedan como envíos simulados, con el mismo filtro de consentimiento y el mismo orden (primero los críticos).
- Si Vonage falla o no hay saldo, el envío pasa a simulado y la alerta sigue en la app y por push.
- En producción, el proveedor se cambia en un solo módulo, y los números salen del registro de consentimientos.
