# Barranquilla Previene
## Sistema ciudadano de avisos preventivos ante arroyos e inundaciones repentinas

**Versión:** 1.0 — propuesta para validación del equipo  
**Contexto:** Tether Caribe Hack — Smart Cities, reto Barranquilla Previene  
**Ciudad:** Barranquilla, Colombia  
**Duración del MVP:** 7 días  
**Equipo:** Director de proyecto, Ingeniero de datos, Ingeniero de desarrollo, Ingeniero de despliegue e IA  
**IA propuesta:** QVAC, con modelos preentrenados.

## 1. Contexto y problemática

Barranquilla presenta una problemática histórica de arroyos urbanos: durante lluvias intensas, la escorrentía puede concentrarse rápidamente en cauces y calles, generando corrientes peligrosas, desbordamientos e inundaciones. La urbanización, las superficies impermeables, las pendientes y las limitaciones del drenaje pueden agravar el fenómeno.

Los tramos sin canalizar o parcialmente intervenidos pueden presentar mayor exposición al flujo superficial. Sin embargo, la canalización no elimina el peligro: un canal puede saturarse, obstruirse o desbordarse. El estado de cada tramo debe verificarse con información actualizada.

Una característica fundamental es que puede llover aguas arriba sin que esté lloviendo en la ubicación del ciudadano. El agua puede desplazarse hacia sectores bajos y generar una amenaza en poco tiempo. Por eso el sistema debe monitorear cuencas y tramos conectados, no únicamente el pronóstico de una dirección.

El problema ciudadano tiene dos dimensiones:

- **Residencial:** viviendas y familias expuestas a inundaciones por desbordamiento.
- **Movilidad:** peatones, motociclistas, conductores y pasajeros expuestos a corrientes peligrosas en calles y cruces.

El reto de la hackathon pregunta dónde intervenir, con qué medida y en qué orden. El proyecto responde desde la prevención ciudadana: identificar ubicaciones expuestas, priorizar la comunicación preventiva según evidencia y recomendar acciones de preparación. No pretende sustituir la planificación de obras hidráulicas ni la gestión oficial de emergencias.

## 2. Objetivo general

Desarrollar una aplicación móvil de monitoreo continuo y avisos preventivos geolocalizados que integre información meteorológica, hidrológica y territorial de los arroyos de Barranquilla, considerando su canalización y las ubicaciones expuestas, para facilitar decisiones oportunas de autoprotección.

### Objetivos específicos

1. Identificar cuencas, cauces, tramos y zonas de amenaza de inundación mediante cartografía verificable.
2. Caracterizar el estado de canalización y las limitaciones de información de cada tramo.
3. Asociar las ubicaciones registradas por los ciudadanos con las zonas de amenaza y cuencas correspondientes.
4. Monitorear automáticamente pronósticos de lluvia, condiciones aguas arriba y alertas oficiales disponibles.
5. Clasificar condiciones preventivas mediante reglas trazables y emitir notificaciones personalizadas.
6. Explicar los avisos y las medidas preventivas con QVAC y contenidos validados, sin entrenar un modelo desde cero.
7. Medir la latencia de notificación, continuidad operativa y comprensión de los avisos; evaluar la anticipación real cuando existan eventos observados.

## 3. Propuesta de valor y público objetivo

**Propuesta de valor:** el ciudadano no tiene que consultar constantemente el clima ni esperar a ver un arroyo. El sistema monitorea las condiciones y le comunica cambios relevantes para sus ubicaciones registradas.

**Público objetivo:** residentes de zonas expuestas, familias, trabajadores y ciudadanos que se desplazan por Barranquilla.

**Principio rector:** máxima inteligencia tecnológica, mínima complejidad para el ciudadano.

**Promesa de diseño:** anticipar, notificar y facilitar la preparación. No se promete protección absoluta ni un tiempo de anticipación garantizado.

## 4. Preguntas que debe resolver la aplicación

| Pregunta ciudadana | Respuesta |
|---|---|
| ¿Estoy cerca de un arroyo? | Cauce y tramo asociados, cuando la cartografía lo permita. |
| ¿El arroyo cercano está canalizado? | Estado verificado del tramo o información desconocida. |
| ¿Mi vivienda está expuesta a inundaciones? | Exposición según cartografía disponible, con fuente y fecha. |
| ¿Podría formarse una corriente peligrosa? | Aviso preventivo basado en condiciones meteorológicas y territoriales. |
| ¿Cuándo podría aumentar la amenaza? | Ventana de pronóstico, no hora exacta de inundación. |
| ¿Qué tan peligrosa podría ser la corriente? | Evidencia disponible y nivel preventivo; sin inventar caudal o velocidad. |
| ¿Qué calles o sectores debería evitar? | Tramos con afectación reportada o exposición identificada; no rutas seguras garantizadas. |
| ¿Qué medidas preventivas debo tomar? | Acciones breves basadas en protocolos validados. |
| ¿Cómo está evolucionando la situación? | Cambios de estado, última actualización y vigencia. |

## 5. Experiencia ciudadana: un único ambiente

1. Registrar una ubicación (GPS puntual, dirección o selección en mapa).
2. Nombrarla, por ejemplo, Mi casa, Mi trabajo o Casa de mis padres.
3. Autorizar notificaciones y comprobar su funcionamiento.
4. El servidor asocia la ubicación con la cuenca y los tramos relevantes.
5. El monitoreo continúa aunque la aplicación esté cerrada.
6. Ante un cambio relevante, recibir una notificación con ubicación, nivel, motivo, ventana temporal si existe y acción recomendada.
7. Al abrir el aviso, consultar en una pantalla el estado, mapa, exposición, canalización, fuentes y recomendaciones.
8. Recibir actualizaciones, correcciones o finalización del aviso cuando corresponda.

### Modalidades

- **Protección de ubicaciones registradas (MVP):** no requiere GPS continuo. Permite monitorear lugares aunque el ciudadano esté en otro sitio.
- **Protección en movimiento (fase posterior):** avisos por ubicación actual, con consentimiento y permisos de segundo plano. Requiere pruebas de batería, privacidad, precisión y restricciones del sistema operativo.

### Diseño de pantalla principal

- Selector de ubicación registrada.
- Estado preventivo destacado mediante color, texto e icono.
- Motivo del aviso y ventana de pronóstico, si está disponible.
- Acción prioritaria y acceso a recomendaciones adicionales.
- Mapa del arroyo, tramo y zona de amenaza.
- Estado de canalización y exposición territorial.
- Fuente, hora de actualización y estado del monitoreo.

Diseño mobile first, alto contraste, lenguaje cotidiano, sin depender exclusivamente del color, sin gráficos técnicos innecesarios y sin exigir que el ciudadano interprete milímetros de lluvia o caudales.

## 6. Sistema de avisos por colores

Separar **exposición territorial permanente** de **amenaza dinámica**. Una vivienda expuesta puede no tener una amenaza detectada en un momento determinado. El color comunica un estado preventivo, no una certificación de seguridad.

| Estado | Significado | Acción ciudadana |
|---|---|---|
| Verde — Sin amenaza detectada | Fuentes requeridas vigentes y sin señales relevantes según reglas aprobadas. | Mantenerse informado; no equivale a ausencia de riesgo. |
| Amarillo — Infórmate | Condiciones previstas que podrían favorecer la formación de arroyos. | Revisar el plan familiar y consultar actualizaciones. |
| Naranja — Prepárate | Evidencia de incremento significativo de amenaza según criterios validados. | Preparar elementos esenciales, evitar desplazamientos por tramos expuestos y consultar instrucciones oficiales. |
| Rojo — Actúa | Emergencia confirmada por fuente competente o alerta oficial crítica aplicable. | Seguir instrucciones oficiales; no cruzar corrientes de agua a pie ni en vehículo. |
| Gris — Información insuficiente | Datos faltantes, vencidos, cobertura insuficiente o falla del sistema. | Consultar canales oficiales; no interpretar como seguridad. |

Los avisos propios deben identificarse como preventivos y distinguirse de alertas oficiales, conservando emisor, texto, vigencia y alcance de estas últimas. Una falla de datos no debe cancelar silenciosamente una alerta oficial vigente; mostrar ambos estados. No establecer umbrales universales de lluvia ni tiempos de llegada de crecientes sin calibración local. Las reglas no validadas solo se utilizarán en modo demostración, claramente identificado.

### Ejemplo de notificación (simulado)

> **Naranja — Prepárate | Mi casa**  
> Se prevén lluvias en la cuenca asociada a tu ubicación. Las condiciones podrían incrementar la amenaza de corrientes peligrosas. Evita cruzar arroyos y consulta las indicaciones oficiales.  
> Fuente y hora de actualización: visibles al abrir el aviso.

## 7. Módulos internos

| Módulo | Utilidad |
|---|---|
| Geolocalización | Registro y asociación espacial de ubicaciones. |
| Inventario de arroyos | Cuencas, afluentes, tramos y canalización. |
| Inteligencia geoespacial | Cruce con mapas de amenaza y exposición. |
| Monitoreo meteorológico | Pronósticos de lluvia local y aguas arriba. |
| Monitoreo hidrológico | Niveles, caudales y alertas oficiales si hay cobertura. |
| Motor de evaluación | Reglas deterministas, versionadas y auditables. |
| Motor de notificaciones | Selección de destinatarios, envío, deduplicación y reintentos. |
| QVAC | Explicación de evidencia y recomendaciones fundamentadas. |
| Historial y observabilidad | Registro de eventos, fuentes, cambios y fallas. |

## 8. Inventario geoespacial y datos

### Clasificación de canalización

| Estado del tramo | Consideración |
|---|---|
| Sin canalizar | Posible exposición directa al flujo superficial. |
| Canal abierto | Posible desbordamiento, obstrucción o caída al cauce. |
| Canal subterráneo | Posible saturación, obstrucción o inundación superficial. |
| Parcialmente canalizado | Atención a transiciones y discontinuidades. |
| Desconocido | No inferir estado ni reducir la exposición por falta de datos. |

Registrar identificador, nombre, geometría, cuenca, conectividad aguas arriba/abajo, estado de canalización, fuente, fecha de verificación y calidad. No inferir conectividad únicamente por cercanía geométrica.

### Variables del motor

| Variable | Uso | Alcance |
|---|---|---|
| Precipitación prevista e intensidad | Identificar condiciones meteorológicas favorables a crecientes. | MVP |
| Lluvia acumulada y aguas arriba | Contextualizar escorrentía potencial. | MVP si hay cobertura |
| Cartografía de amenaza | Asociar exposición territorial. | MVP |
| Canalización | Caracterizar infraestructura y exposición. | MVP, tramos verificados |
| Pendiente y elevación | Contexto topográfico. | Según disponibilidad |
| Antecedentes de inundación | Validación y puntos críticos. | Según disponibilidad |
| Niveles y caudal observados | Detectar cambios hidrológicos. | Según estaciones representativas |
| Velocidad, capacidad hidráulica y caudal previsto | Evaluación cuantitativa del peligro. | Fase posterior, con calibración |
| Obstrucciones | Condición agravante. | Si existen reportes verificables |

### Fuentes candidatas y referencias

- [GeoOpenData Barranquilla — capa POT de amenaza de inundación](https://geopendata.barranquilla.gov.co/arcgis/rest/services/SDP_Plan_Ordenamiento_Territorial/POT_Componente_Urbano/MapServer/77): verificar metadatos, vigencia, cobertura y consulta GeoJSON.
- [Alcaldía — Sistema de arroyos](https://barranquilla.gov.co/participa-2/arroyos/sistema-de-arroyos): contexto e infraestructura; contrastar estado actual de cada tramo.
- [FEWS Colombia — IDEAM](https://fews.ideam.gov.co/index.html): verificar estaciones, resolución, frecuencia y acceso.
- [IDEAM — servicio geográfico de alertas hidrológicas](https://visualizador.ideam.gov.co/gisserver/rest/services/StoryMaps_IDA/Alertas_Hidrologicas/MapServer/layers): verificar vigencia y correspondencia espacial con la cuenca piloto.
- [Open-Meteo — documentación](https://open-meteo.com/en/docs): pronósticos por coordenadas; la resolución puede ser insuficiente para lluvias urbanas localizadas.
- [Investigación hidrológica local — DOI](https://doi.org/10.1061/9780784480632.030): antecedente científico para estudiar métodos y tiempos de anticipación; verificar resultados y condiciones antes de citarlos en la presentación.
- [OpenStreetMap](https://www.openstreetmap.org/): cartografía complementaria, no certificación de infraestructura.
- IDEAM, UNGRD y gestión del riesgo distrital: protocolos preventivos y alertas oficiales.

Estas referencias proceden de la investigación discutida previamente; este documento no certifica que sus servicios estén operativos ni que sus datos tengan granularidad suficiente. El día 1 se debe comprobar acceso, licencia, vigencia, cobertura y calidad, y guardar evidencia.

### Zona piloto propuesta

Cuenca del arroyo León, por sus antecedentes de desbordamientos y potencial para analizar afluentes y sectores residenciales. Seleccionar uno a tres tramos conectados con cartografía y datos verificables. Si no hay cobertura suficiente, escoger otra cuenca con evidencia disponible. No clasificar barrios como inundables o sin canalizar sin respaldo.

## 9. Arquitectura y operación continua

```mermaid
flowchart TD
 A[Pronosticos y observaciones] --> D[Ingestion automatizada]
 B[Cuencas, tramos y cartografia] --> D
 C[Alertas oficiales] --> D
 D --> E[PostgreSQL y PostGIS]
 E --> F[Motor de evaluacion y vigencia]
 F --> G[Asociacion de ubicaciones y eventos]
 G --> H[Cola de notificaciones y plantillas validadas]
 H --> I[Expo Push / FCM]
 I --> J[Aplicacion ciudadana]
 G --> K[QVAC: explicacion opcional]
 K --> J
 F --> L[Auditoria y monitoreo]
```

| Componente | Tecnología propuesta |
|---|---|
| App Android | React Native + Expo (build de desarrollo o APK) |
| API | FastAPI |
| Datos | PostgreSQL + PostGIS |
| Ingestión programada | n8n |
| Mapas | MapLibre / cartografía OSM con atribución |
| IA | QVAC con modelo preentrenado compatible |
| Push | Expo Push Notifications / FCM |
| Infraestructura | DigitalOcean, Docker, Nginx, HTTPS |
| Monitoreo | Uptime Kuma, logs y comprobaciones de salud |

### Flujo del servidor

1. Consultar fuentes de forma programada, inicialmente cada 5–15 minutos, ajustando a frecuencia real y límites de cada proveedor.
2. Validar tiempos de emisión, vigencia, cobertura y unidades; guardar observaciones y pronósticos separados.
3. Evaluar condiciones por cuenca y tramo mediante reglas versionadas.
4. Asociar ubicaciones registradas a los eventos relevantes.
5. Crear un evento de aviso idempotente y encolarlo antes de enviar.
6. Enviar notificaciones mediante plantillas aprobadas, sin esperar a QVAC.
7. Registrar respuesta del proveedor, reintentar fallas transitorias y desactivar tokens inválidos.
8. Mostrar estado de entrega cuando sea verificable; aceptación por el proveedor no equivale a lectura por el ciudadano.
9. Actualizar el estado ante cambios y vencimientos; evitar duplicados sin suprimir escaladas críticas.

### Continuidad, privacidad y seguridad

- Reinicio automático de contenedores, comprobaciones de salud, alertas al equipo ante fallas, respaldos y procedimiento de recuperación.
- No depender de que el teléfono mantenga abierta la aplicación. La recepción depende de conectividad, permisos y restricciones del dispositivo.
- Datos vencidos o incompletos generan estado gris; no reutilizar indefinidamente un estado verde.
- Proteger coordenadas y tokens push mediante HTTPS, acceso restringido y retención mínima. Permitir borrar ubicaciones y revocar notificaciones.
- No enviar direcciones precisas a QVAC si basta con un identificador de sector y evidencia no personal.
- El MVP no garantiza disponibilidad ni entrega del 100% y no reemplaza canales oficiales de emergencia.

## 10. Uso de QVAC

QVAC será la capa de explicación y comunicación. El ingeniero de despliegue e IA debe verificar el SDK, modelos compatibles, requisitos de hardware y licencia mediante una prueba de concepto el día 1.

**Entrada:** estado preventivo calculado, factores observados, fuentes, vigencia y recomendaciones autorizadas.  
**Salida:** explicación breve en español y acciones derivadas de un catálogo validado.

Restricciones:

- No entrenar un modelo generativo desde cero.
- No permitir que la IA cambie niveles, invente mediciones, declare emergencias o genere rutas de evacuación no verificadas.
- Validar la salida contra un esquema y catálogo de acciones permitidas.
- Si QVAC falla, usar plantillas deterministas; el envío crítico continúa.
- No presentar QVAC como modelo hidrológico ni como predictor validado de inundaciones.

## 11. Alcance del MVP de siete días

**Incluido:** app Android, registro de ubicaciones, mapa de cuenca piloto, canalización verificada, cartografía de amenaza, pronósticos, ingestión programada, estados por colores, historial, notificaciones con app cerrada, explicaciones QVAC si supera la prueba técnica y monitoreo de fallas.

**Excluido:** cobertura completa de Barranquilla, sensores propios, seguimiento GPS continuo, predicción exacta de caudal o velocidad, simulación hidrodinámica, rutas de evacuación automáticas y certificación como sistema oficial de alerta temprana.

**Condición de seguridad:** si no existen criterios locales aprobados, demostrar el flujo de avisos mediante escenarios históricos o sintéticos rotulados como simulación, sin enviar avisos experimentales a población general. Las alertas oficiales verificadas pueden retransmitirse fielmente cuando exista cobertura aplicable.

## 12. Plan de trabajo y compromisos

| Día | Director de proyecto | Ingeniero de datos | Ingeniero de desarrollo | Ingeniero de despliegue e IA |
|---|---|---|---|---|
| 1 | Aprobar alcance, cuenca y criterios de éxito; gestionar validación técnica. | Verificar fuentes, licencias, geometrías y cobertura meteorológica/hidrológica. | Definir interfaz única, flujo de registro y contrato API. | Probar QVAC, preparar repositorio, infraestructura y prueba push Android. |
| 2 | Aprobar diseño y protocolo de mensajes. | Entregar cuenca, tramos y zonas de amenaza con metadatos. | Construir registro de ubicaciones y mapa. | Desplegar base de datos, API inicial y monitoreo. |
| 3 | Revisar calidad y resolver bloqueos. | Implementar ingestión y validación de vigencia; preparar casos de prueba. | Integrar consultas espaciales y pantalla de estado. | Implementar programación, cola y notificaciones de prueba. |
| 4 | Validar primer flujo integral y congelar alcance. | Entregar evidencia para reglas y casos de datos faltantes. | Integrar motor de estados, historial y notificaciones. | Desplegar flujo integral, deduplicación y reintentos. |
| 5 | Coordinar pruebas ciudadanas controladas. | Revisar asociaciones espaciales y falsos positivos de los casos. | Probar interfaz y corregir comprensión de avisos. | Integrar QVAC con salida validada y fallback; probar app cerrada. |
| 6 | Ejecutar aceptación y revisar límites de uso. | Documentar datos y reproducibilidad. | Corregir errores y accesibilidad. | Probar fallas, recuperación, privacidad y latencia. |
| 7 | Aprobar demostración y presentar resultados y limitaciones. | Entregar datasets y diccionario. | Entregar código, APK y manual. | Entregar servicios desplegados, logs, guía de operación y evidencia QVAC. |

### Entregables por rol

- **Director:** alcance firmado, tablero de compromisos, catálogo de mensajes, registro de decisiones, casos de aceptación y presentación del MVP.
- **Datos:** inventario de fuentes, GeoJSON o tablas PostGIS, inventario de tramos, pipeline, diccionario y reporte de calidad.
- **Desarrollo:** APK, código fuente, contrato API, pantalla única, registro de ubicaciones, mapa, historial y pruebas.
- **Despliegue e IA:** servicios Docker, automatización n8n, integración push, prueba QVAC, plantillas de respaldo, monitoreo, documentación de operación y recuperación.

Hitos: día 1 viabilidad; día 4 flujo integral; día 5 notificación con app cerrada; día 7 demostración documentada. Reunión diaria de 15 minutos para revisar entregables y bloqueos. Cada compromiso debe tener responsable, fecha, evidencia y criterio de aceptación.

## 13. Pruebas y criterios de aceptación

- Una ubicación registrada queda asociada a la cuenca correcta, o muestra cobertura desconocida.
- El mapa identifica los tramos y su estado de canalización con fuente verificable.
- Un escenario de lluvia aguas arriba produce el estado esperado bajo reglas de prueba, incluso sin lluvia local.
- Un cambio de estado genera un evento y una notificación solo a los destinatarios correspondientes.
- Una notificación de prueba se recibe con la app cerrada en un dispositivo Android real.
- La repetición del mismo evento no genera duplicados; una escalada sí genera actualización.
- Datos vencidos muestran estado gris sin cancelar alertas oficiales vigentes.
- Si QVAC no responde, la notificación determinista sigue funcionando.
- Tras reiniciar el servidor, se recupera el monitoreo y la cola sin duplicar eventos.
- El ciudadano puede identificar el estado, motivo y acción principal sin interpretar datos técnicos.
- Todos los escenarios simulados se distinguen de eventos reales.

## 14. Indicadores de éxito

| Indicador | Definición |
|---|---|
| Anticipación útil | Inicio observado del evento menos hora de recepción del aviso. Solo calculable con evidencia de ambos tiempos. |
| Latencia | Tiempo desde detección hasta envío y, si es medible, recepción. |
| Disponibilidad | Proporción de tiempo en que el servicio supera comprobaciones de salud. |
| Frescura | Proporción de evaluaciones con fuentes vigentes. |
| Falsas alarmas | Avisos evaluables sin evento observado en la ventana definida. |
| Eventos omitidos | Eventos observados sin aviso previo aplicable. |
| Comprensión | Proporción de participantes que identifican correctamente la acción recomendada. |

Meta del sprint: demostrar el flujo integral y registrar métricas de prueba. No afirmar precisión, anticipación garantizada o disponibilidad anual con siete días de evidencia.

## 15. Riesgos, decisiones y siguientes pasos

| Riesgo | Respuesta |
|---|---|
| Canalización desactualizada | Verificar por tramo; usar estado desconocido si falta evidencia. |
| Pronóstico demasiado grueso | Limitar conclusiones a condiciones meteorológicas y mostrar incertidumbre. |
| Sin mediciones hidrológicas locales | No predecir caudal, velocidad ni llegada de crecientes. |
| Sin umbrales validados | Modo demostración; buscar apoyo de especialistas y autoridades. |
| QVAC incompatible | Documentar bloqueo y usar plantillas; no declarar integración exitosa. |
| Falla de conectividad o push | Reintentos, estado visible y canales oficiales alternativos. |
| Exceso de alcance | Congelar funciones el día 4 y priorizar el flujo ciudadano. |

**Pendientes de aprobación:** cuenca y tramos piloto, fuentes efectivamente disponibles, criterios técnicos de avisos, protocolos, modelo QVAC y stack definitivo. Revisar las bases completas de la hackathon: la información compartida corresponde a una de sus páginas.

**Evolución posterior:** incorporar estaciones de lluvia y niveles, modelos hidrológicos calibrados, protección en movimiento, reportes ciudadanos verificados y coordinación con gestión del riesgo distrital.

---

**Barranquilla Previene: anticipar, notificar y facilitar decisiones de autoprotección.**
