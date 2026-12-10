# Documento de integración — Barranquilla Previene

**Herramienta de planeación de la prevención del riesgo por zona** · Entregable 4, Hackatón Territorios Inteligentes · Diciembre de 2026. Las cifras corresponden a los datos sintéticos del reto.

Este documento explica cómo se conectaría la herramienta con los sistemas del Distrito, qué formatos usa, cómo se mantienen los datos al día, cómo funcionan los canales de notificación y cómo se protegen los datos personales.

## 1. Arquitectura y roles

Un servidor en Python (FastAPI) carga los datos, calcula el riesgo y el plan por zona, y publica una **API REST documentada con OpenAPI 3** (`/docs`, `/openapi.json`). La operación diaria (visitas, seguimiento del plan, reportes, alertas y bitácora) se guarda en SQLite. El asistente de IA (QVAC, modelo Qwen3 de 1,7B) corre **en el mismo servidor**. No hay licencias de software ni nube obligatoria.

| Rol | Acceso | Qué ve |
|---|---|---|
| **Consulta pública** | `/`, sin clave | Avisos por lugar, totales por zona o barrio, rutas a puntos seguros y alertas de zona. Nunca datos de hogares ni de inmuebles |
| **Alcaldía** | `/alcaldia`, con clave | Inmuebles, priorización, plan por zona, alertas y auditoría. De los hogares solo ve conteos, grupo SISBÉN, canal, consentimiento y teléfono enmascarado |
| **Campo** | `/campo`, con clave y nombre de quien entra | Planes asignados y registro de visitas. No ve datos de hogares, solo cuántas personas viven |

## 2. Conexión con los sistemas del Distrito

| Sistema | Qué aporta | Cómo se conecta | Llave |
|---|---|---|---|
| **Catastro** | Inmuebles: pisos, año, área y destino | Capa `Catastro25 → Construcciones_0125` del ArcGIS Online de la Alcaldía, consultada por API REST (`/query?f=geojson&outSR=4326`) y cruzada por punto en polígono. Material, estado y ocupación se completan con las visitas de campo | `codigo_predial` |
| **SISBÉN IV** | Grupo A–D por hogar | **Solo por convenio**, solo para hogares en zonas de amenaza y solo el campo `grupo_sisben`. Sin convenio se usan conteos agregados por barrio | `id_hogar` ↔ `codigo_predial` |
| **POT y gestión del riesgo** | Zonas de amenaza | Capas oficiales de inundación (Decretos 212 de 2014 y 0893 de 2024) y de remoción en masa, cargadas como GeoJSON. La capa de incendio de cobertura vegetal se solicita a la Oficina de Gestión del Riesgo o a la CRA | `id_zona` |
| **Atención de emergencias** | Eventos y alertas oficiales | El registro de eventos (UNGRD, Bomberos, Defensa Civil) alimenta el historial del modelo. Una alerta oficial del IDEAM o de la Oficina de Gestión del Riesgo eleva el aviso ciudadano. Cada alerta despachada queda disponible por API (`/api/funcionario/alertas/despachos`) para el CMGRD o la línea 123, y todos los mensajes remiten al **123** | `id_zona`, fecha |
| **Lluvia y fuentes en vivo** | Lluvia horaria, pronóstico y focos de calor | Estaciones con `id_estacion, fecha_hora, lluvia_mm` en CSV o API; IDEAM (3 estaciones de Barranquilla y alertas oficiales), Open-Meteo y NASA (FIRMS, POWER y GPM IMERG) | `id_estacion`, `id_zona` |

En el mismo ArcGIS aparece pública la capa `Viviendas_Sisben`, con datos por vivienda. **La herramienta no la usa ni la descarga**, y recomendamos restringir su acceso.

## 3. Formatos y estándares

- **Geometrías:** GeoJSON en EPSG:4326 (WGS84).
- **Tablas de entrada:** CSV en UTF-8 con las columnas del diccionario de datos. Si falta una columna, la carga se detiene e indica cuál.
- **Resultados** (carpeta `entregables/`): `resultados_priorizacion.csv` (`id_inmueble, puntaje, nivel, posicion`), `plan_por_zona.csv`, `alertas_lluvia.csv`, `indicadores.json` y `reporte_limpieza.md`.
- **Servicios:** API REST con JSON, agrupada por rol:
  - **pública, solo agregados:** `/api/publico/*`, `/api/ciudadano/*`, `/api/avisos/*`, `/api/lluvia/*`, `/api/amenazas`;
  - **alcaldía:** `/api/funcionario/*` (priorización y plan en CSV, envío de planes a campo, bitácora) y `/api/alertas/*` (vista previa y despacho);
  - **campo:** `/api/campo/*` (planes asignados, avance de acciones y visitas).
- **Autenticación:** `POST /api/sesion` con la clave del rol. Devuelve un token que viaja en la cabecera `Authorization: Bearer`, nunca en la URL. La sesión dura 8 horas. Los permisos se verifican en el servidor en cada consulta.

## 4. Actualización de datos

| Qué | Cómo | Frecuencia |
|---|---|---|
| Inventario, hogares y zonas | Se reemplazan los archivos, o se apunta `PREVIENE_DATOS` a otra carpeta, y se reinicia. La limpieza corre en cada carga y deja su reporte | Catastro anual; SISBÉN semestral (convenio); zonas cuando cambie el POT |
| Visitas de campo | Se registran desde el celular. El dato observado reemplaza al del archivo, y el riesgo, la priorización y el plan **se recalculan al instante** | Continua |
| Avance del plan | Campo marca cada acción como pendiente, en curso, hecha (con evidencia) o bloqueada | Continua |
| Lluvia en vivo | Estaciones IDEAM cada 10 minutos, más Open-Meteo. El servidor revisa cada zona cada 5 minutos para las alertas automáticas | Continua |
| Eventos de emergencia | Registro de emergencias del Distrito | Mensual |
| Arroyos y puntos de ayuda (OpenStreetMap) | `python -m scripts.importar_arroyos_osm` y `python -m scripts.importar_ayuda_osm` | Trimestral |
| Entregables | `python -m scripts.generar_entregables` | Con cada carga |

## 5. Canales de notificación

Las alertas tienen tres niveles. Cada uno define cuándo se activa y por qué canal sale:

| Nivel | Se activa cuando | Canal |
|---|---|---|
| **1. Preventiva** | La lluvia llega al 75–99 % del umbral de la zona, o se valida un reporte ciudadano | App ciudadana y notificación push |
| **2. Emergencia** | La lluvia iguala o supera el umbral, campo confirma un evento crítico, o la alcaldía la envía | SMS a hogares que autorizaron, push y app |
| **3. Normalización** | La lluvia lleva 30 minutos bajo el umbral, o el reporte que la originó se marca como atendido | App y push |

**Reglas de envío:**
- **Consentimiento:** el SMS solo va a hogares con `acepta_notificaciones = True`, filtrados en el servidor. Se envía primero a los inmuebles en riesgo crítico, luego alto, medio y bajo. Los hogares sin autorización reciben la alerta general de zona (app, push por área, perifoneo y redes) y, si su inmueble es crítico, una visita.
- **Confirmación previa:** antes de enviar, la alcaldía ve el texto exacto del SMS (sin tildes, máximo 145 caracteres, con el refugio sugerido y la línea 123) y cuántos hogares lo recibirían.
- **Control de repetición:** las alertas automáticas no repiten un SMS al mismo número para la misma zona antes de 120 minutos. Los envíos manuales de la alcaldía no tienen esa espera.
- **Trazabilidad:** cada despacho queda en la pestaña «Auditoría» con fecha, zona, motivo, canal, número de destinatarios, teléfonos enmascarados (`57300***1234`) e identificador del proveedor.
- **Push:** el servidor solo guarda celdas de unos 2 km por suscripción, nunca la ubicación exacta ni el teléfono. Es el celular el que decide si una alerta afecta a uno de sus lugares guardados. Al tocarla, abre la ruta a pie hasta el refugio.

**Conexión con el proveedor:** el SMS se envía por la API REST de Vonage, configurada con variables de entorno (`SMS_PROVIDER`, `VONAGE_API_KEY`, `VONAGE_API_SECRET`, `VONAGE_TEST_PHONE`). Como el reto prohíbe usar números reales de hogares, el prototipo envía **un SMS real a un número de prueba** y registra el resto como envíos simulados. Si faltan credenciales, falla la red o se agota el saldo, el envío pasa a modo simulado sin interrumpir la alerta. Para producción, el proveedor se cambia en un solo módulo (`backend/app/alertas_notificaciones.py`): la pasarela de mensajería del Distrito, un operador nacional o WhatsApp Business. Además, los números deben salir del registro de consentimientos.

## 6. Protección de datos personales (Ley 1581 de 2012)

| Principio | Cómo se cumple |
|---|---|
| **Minimización** | No se cargan nombres, documentos, sexo ni edad del jefe de hogar. Los teléfonos llegan y se muestran enmascarados |
| **Acceso por roles** | La vista pública solo muestra agregados por zona o barrio, y oculta los conteos de 1 a 4. La alcaldía y campo entran con claves distintas. Pruebas automáticas verifican que ninguna ruta pública devuelva ids de inmuebles u hogares ni teléfonos |
| **Finalidad y consentimiento** | Los mensajes dirigidos solo van a quien aceptó. La marca `acepta_notificaciones` no basta por sí sola: en producción debe respaldarse con la autorización registrada (fecha, medio y finalidad) y con un aviso de privacidad |
| **Encargados del tratamiento** | El proveedor de SMS recibe el número y el texto del mensaje. En producción requiere un contrato de transmisión de datos personales. Al push no se le entrega ningún dato personal |
| **Trazabilidad** | Bitácora de fichas abiertas, exportaciones, visitas, envíos a campo, cambios de estado y despachos de alertas, con fecha, rol y, en campo, el nombre de quien actuó |
| **Datos que escriben las personas** | Antes de guardar reportes y notas se borran celulares, correos y cédulas. A las fotos se les quitan el GPS, el modelo del equipo y la fecha |
| **Sin terceros innecesarios** | La IA corre en el servidor de la alcaldía. Las fuentes de clima solo reciben el centro de cada zona o el recuadro de la ciudad. Los lugares del ciudadano quedan en su celular |

## 7. Costo, mantenimiento y escala

- **Infraestructura:** un servidor (el prototipo corre en un portátil, con la IA incluida) y un perfil técnico a tiempo parcial. Las fuentes de clima usadas son gratuitas. El SMS se paga por mensaje, y el volumen lo limitan el consentimiento y el control de repetición.
- **Mantenimiento:** los pesos del modelo, los costos y las reglas del plan están declarados en el código (`modelo.py`, `plan.py`, `alertas_notificaciones.py`) y se ajustan sin reentrenar. Hay más de 300 pruebas automáticas.
- **Escala:** cargar y calcular los 910 inmuebles toma unos 0,2 segundos. Para toda la ciudad basta con calcular las construcciones dentro de zonas de amenaza, o pasar a PostGIS sin cambiar la API. Para otra amenaza se agregan su capa GeoJSON y sus reglas.
- **Fuentes y licencias:** OpenStreetMap (ODbL 1.0), Open-Meteo (CC BY 4.0), IDEAM y NASA (datos abiertos). Las capas ArcGIS de la Alcaldía no declaran licencia, así que hay que confirmar su uso. Los datos del reto son sintéticos.
