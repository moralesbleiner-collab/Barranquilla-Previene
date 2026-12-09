# Documento de integración

Entregable 4 del reto. Describe cómo Barranquilla Previene se conecta con los sistemas del Distrito, cómo se actualiza y cómo protege los datos personales.

## 1. Arquitectura en una línea

Un servidor con FastAPI (Python) que lee archivos estándar, calcula el riesgo y el plan, y expone una API REST documentada. Sobre ella hay dos interfaces web (React):
- el panel del funcionario, en `/alcaldia`;
- la app ciudadana, en `/`.

No hay licencias de software, servicios en la nube obligatorios ni base de datos externa: la operación (visitas, bitácora, reportes) va en SQLite.

## 2. Conexión con los sistemas del Distrito

| Sistema | Qué aporta | Cómo se conecta | Llave |
|---|---|---|---|
| **Catastro** | Inventario de inmuebles: pisos, año, área, avalúo, destino | El ArcGIS Online de la Alcaldía ya publica la capa `Catastro25 → Construcciones_0125` (291.182 construcciones, con `numero_pis`, `anio_const`, `tipo_const`, `area_const`; revisada el 07/12/2026). Se consulta con su API REST (`/query?f=geojson&outSR=4326`) y se cruza por punto en polígono. Faltan material, estado y ocupación: se completan con las visitas de campo | `codigo_predial` |
| **SISBÉN IV** | Grupo (A–D) por hogar | **Solo por convenio** con la oficina del SISBÉN del Distrito, para los hogares de las zonas de amenaza, y solo el campo `grupo_sisben` (minimización). Sin convenio, se usan conteos agregados por barrio | `id_hogar` ↔ `codigo_predial` |
| **POT y gestión del riesgo** | Zonas de amenaza | Capas oficiales del estudio 2024: amenaza por inundación (Decretos 212 de 2014 y 0893 de 2024; 11.063 polígonos) y por remoción en masa (36.428 polígonos). Se cargan en GeoJSON como `zonas_amenaza.geojson`. No hay capa oficial de incendio de cobertura vegetal: hay que pedirla a la Oficina de Gestión del Riesgo o a la CRA | `id_zona` |
| **Emergencias** | Eventos y alertas | El registro de eventos (UNGRD, «Emergencias UNGRD» en datos.gov.co, CC BY-SA 4.0; Bomberos; Defensa Civil) alimenta `eventos_historicos.csv` y el factor de historial. Las alertas oficiales (IDEAM, Oficina de Gestión del Riesgo) se reciben como «alerta roja» y son lo único que pone un aviso ciudadano en rojo. La app recuerda siempre la línea **123** | `id_zona`, fecha |
| **Pluviómetros** | Lluvia horaria | Cada estación se asocia a las zonas que cubre (`estaciones_lluvia.csv`). Basta un CSV o una API con `id_estacion, fecha_hora, lluvia_mm` | `id_estacion` |

**Advertencia.** En el mismo ArcGIS de la Alcaldía aparece pública la capa `Viviendas_Sisben`, con dirección, coordenadas y datos de cada vivienda. **No se usa ni se descarga**. Recomendamos a la Alcaldía restringirla (Ley 1581 de 2012).

## 3. Formatos

| Dato | Formato |
|---|---|
| Geometrías (zonas, cauces, arroyos) | GeoJSON, EPSG:4326 (WGS84) |
| Tablas (inmuebles, hogares, eventos, lluvia, costos) | CSV UTF-8 separado por comas, con las columnas del diccionario de datos del reto |
| Resultados | CSV (`resultados_priorizacion.csv`, `plan_por_zona.csv`, `alertas_lluvia.csv`), JSON (`indicadores.json`) y Markdown (`reporte_limpieza.md`), en `entregables/` |
| Servicios | API REST con JSON. Documentación OpenAPI interactiva en `/docs` y contrato en `/openapi.json` |

### Endpoints

**Públicos (sin clave; solo agregados):**

| Ruta | Qué devuelve |
|---|---|
| `GET /api/estado` | Datos cargados y resumen de limpieza |
| `GET /api/amenazas` | GeoJSON de zonas y cauces |
| `GET /api/modelo` | Pesos, valores y umbrales del modelo |
| `GET /api/publico/plan`, `/zonas`, `/barrios`, `/indicadores`, `/limpieza` | Plan e indicadores agregados (conteos de 1 a 4 suprimidos) |
| `GET /api/lluvia`, `/api/lluvia/estado?hora=`, `/api/lluvia/serie?estacion=` | Estaciones, episodios, validación y estado por zona en una hora |
| `GET /api/ciudadano/consulta`, `/explicar`, `/sectores`, `/preguntas`; `POST /api/ciudadano/preguntar` | App ciudadana |
| `POST /api/reportes`; `GET /api/reportes/{codigo}` | Reportes ciudadanos y su seguimiento |
| `GET /api/arroyos`; `POST /api/avisos/evaluar`, `/api/avisos/explicar` | Avisos por colores para los lugares del ciudadano |

**Funcionario (sesión con clave: `POST /api/sesion` y cabecera `Authorization: Bearer`):**

| Ruta | Qué devuelve |
|---|---|
| `GET /api/funcionario/inmuebles`, `/inmuebles/{id}` | Lista priorizada y ficha con hogares minimizados |
| `GET /api/funcionario/priorizacion.csv?localidad=&barrio=&zona=&tipo=&nivel=` | CSV de resultados filtrado |
| `GET /api/funcionario/plan`, `/plan.csv` | Plan completo, con inmuebles cubiertos y alternativas |
| `GET /api/funcionario/limpieza`, `/construcciones-nuevas` | Calidad de datos y ocupación nueva |
| `POST`/`GET /api/funcionario/visitas` | Registro de visitas de campo |
| `POST`/`GET /api/funcionario/notificaciones` | Notificación simulada por zona |
| `GET /api/funcionario/bitacora` | Bitácora de accesos |
| `GET`/`PATCH /api/funcionario/reportes` | Bandeja de reportes ciudadanos |
| `GET /api/narrar/*` | Textos redactados con QVAC local |

## 4. Actualización de datos

| Qué | Cómo | Frecuencia sugerida |
|---|---|---|
| Inventario, hogares, zonas | Reemplazar los archivos en `backend/data/reto/`, o apuntar `PREVIENE_DATOS` a otra carpeta, y reiniciar. La limpieza se ejecuta sola en cada carga y deja su reporte | Catastro: anual. SISBÉN: semestral, por convenio. Zonas: cuando cambie el POT |
| Visitas de campo | El funcionario las registra desde el celular. El dato observado reemplaza al del archivo y el riesgo, la priorización y el plan **se recalculan al instante** | Continua |
| Lluvia | Archivo o API de las estaciones | Horaria |
| Eventos | Registro de emergencias | Mensual |
| Arroyos (OpenStreetMap) | `python -m scripts.importar_arroyos_osm` | Trimestral |
| Entregables | `python -m scripts.generar_entregables` | Con cada carga |

Si cambian las columnas, el cargador falla con un mensaje que dice cuáles faltan: no adivina.

## 5. Canales de notificación

| Mensaje | A quién | Regla |
|---|---|---|
| **Alerta general de zona** («lluvia sobre el umbral en la zona ZI-04») | Toda la zona: perifoneo, redes, app ciudadana | Sin restricción: no identifica a nadie |
| **Mensaje directo al hogar** | Hogares con `acepta_notificaciones = True` (992 de 1.220 en la muestra) | Por su canal preferido (WhatsApp, SMS, llamada o visita), con el teléfono enmascarado. Primero los inmuebles críticos y con más personas vulnerables |
| **Visita** | Hogares sin consentimiento en inmuebles críticos | La alerta general más una visita |
| **Aviso en la app ciudadana** | Quien registró sus lugares en su celular | Verde, amarillo, naranja, rojo o gris. Naranja si la lluvia prevista supera el umbral de su zona |

En el prototipo **todo envío es simulado**: no se manda ningún mensaje, y así lo dicen la pantalla y cada texto («[SIMULACIÓN]»). Para producción, el envío se conecta a la pasarela de SMS o WhatsApp Business del Distrito en un solo punto (`simular_notificaciones` en `backend/app/lluvia.py`).

## 6. Protección de datos personales (Ley 1581 de 2012)

| Principio | Cómo se cumple |
|---|---|
| **Minimización** | No se cargan `jefe_hogar_sexo` ni `jefe_hogar_rango_edad` (el modelo no los usa). La ficha del funcionario muestra de cada hogar solo conteos, grupo SISBÉN, tenencia, canal, consentimiento y teléfono enmascarado. Los teléfonos se verifican al cargar y se enmascaran si llegan completos |
| **Acceso restringido (roles)** | **Consulta pública:** solo agregados por zona o barrio; los conteos de 1 a 4 se ocultan («menos de 5»); nunca el puntaje de una casa. **Funcionario:** sesión con clave de 8 horas (`PREVIENE_CLAVE_FUNCIONARIO`). Hay pruebas automáticas de que ninguna ruta pública devuelve ids de inmuebles, de hogares ni teléfonos |
| **Trazabilidad** | Bitácora con fecha, rol y recurso de cada consulta de una ficha, exportación, visita y notificación |
| **Finalidad y consentimiento** | Los mensajes directos solo van a quien aceptó. La alerta general cubre a los demás |
| **Seguridad de lo que escriben las personas** | En los reportes ciudadanos y en las notas de visita se borran celulares, teléfonos fijos, correos y cédulas antes de guardar. Los reportes no piden nombre ni teléfono |
| **Sin terceros** | QVAC (IA de Tether) corre **en el mismo servidor**: ningún dato de hogares se envía a un servicio externo. Open-Meteo solo recibe celdas de unos 2 km, nunca la ubicación exacta de un ciudadano. Los lugares del ciudadano se guardan solo en su celular |

## 7. Costo y mantenimiento

- **Infraestructura:** un solo servidor; el prototipo corre en un portátil, incluido el modelo QVAC (Qwen3 de 1,7 mil millones de parámetros, cuantizado). Software abierto: Python, FastAPI, React, Leaflet y SQLite. Sin licencias.
- **Mantenimiento:** un perfil técnico a tiempo parcial. El modelo y el plan son reglas declaradas en dos archivos (`modelo.py`, `plan.py`), con 88 pruebas automáticas; cambiar un peso o un costo no exige reentrenar nada.
- **Escalabilidad:** cargar, limpiar, calcular el riesgo de los 910 inmuebles, el plan y las alertas toma unos 0,2 s. Para el catastro de la ciudad (unas 226.000 construcciones convencionales) basta calcular solo las que caen en zonas de amenaza, o mover los datos a PostGIS sin cambiar la API.

## 8. Fuentes externas

- **OpenStreetMap:** cauces de arroyos, © colaboradores de OpenStreetMap, licencia ODbL 1.0. La canalización se marca «sin verificar».
- **Open-Meteo:** pronóstico horario de lluvia, licencia CC BY 4.0.
- **Alcaldía Distrital de Barranquilla:** capas de ArcGIS Online. No declaran licencia; hay que confirmar su uso con la Alcaldía.
- **Datos del reto:** sintéticos, entregados por los organizadores.
