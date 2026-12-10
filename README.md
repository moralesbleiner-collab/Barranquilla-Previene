# Barranquilla Previene

Propuesta para el **Reto de Prevención del Riesgo** del Hackatón Territorios Inteligentes (Tether Caribe Hack 2026, 9 y 10 de diciembre).

Responde las dos preguntas del reto con los datos oficiales de muestra:
1. **¿Qué inmuebles y zonas atiendo primero, con qué medida y por qué?**
2. **¿Cuántos inmuebles críticos, y cuántas personas, bajarían de nivel si se ejecuta el plan?**

Con los datos limpios del equipo de datos, el plan de la regla saca de riesgo crítico a los 72 inmuebles críticos. En ellos viven 595 personas: 124 menores de 5 años, 84 adultos mayores y 12 personas con discapacidad. Cuesta unos 9.796 millones de pesos, más unos 1.685 millones al año de mantenimiento de cauces.

> **Datos sintéticos.** Los datos de muestra del reto (`backend/data/reto/`) y su versión limpia (`backend/data/entrega/`) son 100 % inventados: no corresponden a personas ni predios reales. Las notificaciones son **simuladas**: no se envía ningún mensaje.

## Vistas

| Vista | Dirección | Para quién | Qué hace |
|---|---|---|---|
| **Panel de la alcaldía** | `/alcaldia` | Oficina de Gestión del Riesgo (con clave) | Mapa y priorización, plan por zona, envío de planes a campo y su seguimiento, alertas por lluvia, reportes ciudadanos y auditoría (limpieza de datos, bitácora y privacidad) |
| **Vista de campo** | `/campo` | Equipo de campo, desde el celular (con su propia clave y su nombre) | Planes que envió la alcaldía, estado de cada acción con notas y fotos de evidencia, y visitas a inmuebles |
| **App ciudadana** | `/` | Cualquier vecino, desde el celular (consulta pública) | Avisos por colores al estilo de una app del clima para sus lugares, agregados de su zona y barrio, qué hacer, preguntas y reportes |
| **API** | `/docs` | Otros sistemas del Distrito | API REST con documentación OpenAPI interactiva |

### Panel de la alcaldía (`/alcaldia`)

Se ingresa con clave. Pestañas:
- **Mapa y priorización.** Zonas de amenaza (núcleo alto y anillo medio), cauces e inmuebles coloreados por nivel. Lista priorizada con filtros por localidad, barrio, zona, tipo de amenaza y nivel, y descarga en CSV. Cada ficha tiene:
  - la explicación del puntaje, factor por factor;
  - los hogares, con datos minimizados;
  - lo que propone el plan;
  - el botón **«Imprimir ficha para la familia»** y las visitas que registró el equipo de campo (con quién la hizo).
- **Plan por zona (creado por QVAC).** Meta de reducción, indicadores antes y después, curva de inversión y detalle de cada zona: medida, por qué, componentes con costo, **plan de acción** por etapas redactado por QVAC (primeros 3 meses, de 3 a 12 meses, de 1 a 3 años, trabajo con la comunidad y cómo se mide), **opciones evaluadas** (las diseñadas por QVAC y las de la regla, la elegida con su razón y las descartadas con la regla que incumplen), alternativas «mitigar vs. reubicar» y simulación de notificación. El botón «Crear con QVAC», en la cabecera de cada zona, le pide al modelo que vuelva a diseñar, elegir y redactar esa zona en vivo (queda en la bitácora). El botón **«Enviar a campo»** le pasa el plan de acción de la zona al equipo de campo; desde ese momento la pestaña **«En campo»** muestra el estado de cada acción, las notas y fotos de evidencia, quién hizo cada cambio y el historial, y la lista de zonas muestra si el plan está por iniciar, en ejecución, con bloqueos o terminado. Además:
  - **Preguntar al plan.** Preguntas en lenguaje natural («¿qué zonas tienen más niños en riesgo crítico y cuestan menos de 500 millones?»). QVAC **no responde**: traduce la pregunta a una consulta (filtros, orden y límite sobre una lista fija de campos). El programa la valida, la ejecuta sobre los datos y muestra cómo la entendió. Si QVAC no está listo o su consulta no es válida, un intérprete de palabras clave hace lo mismo.
  - **Informe para el concejo (PDF).** Un clic arma una página imprimible con KPIs, resumen de QVAC (verificado), mapa de zonas por medida, curva de impacto y tabla del plan; se guarda con «Guardar como PDF» del navegador. Solo agregados por zona.
- **Alertas por lluvia.** Reproducción hora a hora de septiembre de 2026, con un deslizador: cada zona se pinta según su lluvia frente a su umbral.
- **Reportes ciudadanos.** Bandeja con lo que la comunidad reporta desde la app, con sus fotos (se cargan al abrir el reporte).
- **Auditoría.** Solo lectura, en tres partes: **limpieza de datos** (qué se encontró, qué se hizo con cada problema, descarga del reporte, construcciones nuevas sin visita, visitas de campo con quién las hizo y supuestos del modelo); **bitácora** (quién hizo qué, filtrable por rol; en campo, con el nombre de la persona) y notificaciones simuladas; y **privacidad** (qué ve cada rol y las medidas de la Ley 1581).

### Vista de campo (`/campo`)

Para el equipo que ejecuta los planes en la calle. Se entra con la clave de campo y el nombre o código de la persona, que queda junto a cada cambio. Una columna, pensada para el celular:
- **Planes para ejecutar.** Los que envió la alcaldía, primero los que tienen bloqueos, con su avance (acciones hechas sobre el total).
- **Acciones.** Las de cada etapa (primeros 3 meses, de 3 a 12 meses, de 1 a 3 años y con la comunidad), con el responsable y la evidencia que sugiere la guía. Cada acción pasa por **Pendiente → En curso → Hecha**, o queda **Bloqueada**. «Hecha» pide una nota o una foto como evidencia; «Bloqueada» pide el motivo. Las fotos se limpian igual que las de los reportes (sin GPS ni datos del celular) y las notas pasan por el filtro de datos personales.
- **Inmuebles.** Los de la zona en orden de prioridad, con lo que el plan propone para cada uno, la última visita y el botón **«Registrar visita»**: lo observado actualiza el inmueble y el riesgo se recalcula. Campo no ve datos de los hogares (ni SISBÉN, ni tenencia, ni teléfonos); solo cuántas personas viven.
- **Plan e historial.** Objetivo, cómo se mide, qué falta confirmar, consejos para las familias y cada cambio con fecha y autor.

Lo que se envía a campo es una copia: si QVAC vuelve a crear el plan de la zona, en campo no cambia hasta que la alcaldía lo actualice. Al actualizarlo, las acciones con el mismo texto conservan su estado.

### App ciudadana (`/`)

- **Mis lugares** (casa, trabajo, colegio): se guardan solo en el celular.
- **Aviso por colores:**
  - **verde:** sin amenaza detectada;
  - **amarillo:** infórmate;
  - **naranja:** prepárate. Sale con lluvia fuerte en un lugar expuesto, o cuando la lluvia prevista **supera el umbral de la zona del reto**;
  - **rojo:** actúa. Solo con una alerta oficial;
  - **gris:** datos insuficientes.
- **De dónde sale el aviso:**
  - lluvia prevista por Open-Meteo, en el lugar y **aguas arriba** del arroyo cercano;
  - arroyos tomados de OpenStreetMap, con canalización «sin verificar».
- **Mi zona y mi barrio:** solo agregados, nunca el puntaje de una casa.
- **Qué hacer:** consejos por tipo de amenaza.
- **Explícamelo fácil (QVAC).**
- **Preguntas frecuentes.**
- **Reportes de la comunidad**, con código de seguimiento y **hasta 3 fotos**. Las fotos se redibujan en el celular (JPEG de hasta 1.600 px, unos 200-400 KB) y el servidor les vuelve a quitar todos los metadatos: ubicación GPS, modelo del celular, fecha, miniaturas y lo que venga después del fin de la imagen (`backend/app/fotos.py`, sin librerías externas). Se rechaza lo que no sea un JPEG bien formado. Solo la oficina las ve, desde la bandeja de reportes, y cada vista queda en la bitácora; quien tiene el código solo ve cuántas fotos tiene su reporte. **Se pueden dictar:** el celular graba hasta 30 s, el audio va al servidor de la app, Whisper de QVAC (`WHISPER_SMALL_Q8_0`) lo pasa a texto. El audio no se guarda. Para que entienda mejor: el celular graba sin la supresión de ruido ni la cancelación de eco del navegador (deforman la voz), recorta el silencio, sube el volumen y cambia a 16 kHz con el remuestreador del navegador; las vías y los nombres de barrios y arroyos mal transcritos se corrigen con los datos de la ciudad («cabrera 38» → «carrera 38», «via paraiso» → «Villa Paraíso») y la persona ve qué se corrigió; Whisper decodifica con búsqueda en haz y recibe como contexto un vocabulario de reportes de riesgo (arroyo, caño, carrera, grieta…). Las frases que Whisper inventa con silencio («Subtítulos realizados por…») se descartan y la app pide repetir. Luego:
  - se retiran los datos personales **antes** de que el texto llegue al modelo;
  - QVAC mejora la redacción (ortografía, puntuación, muletillas y repeticiones) y el programa verifica que no agregó nada: ni cifras, ni palabras que la persona no dijo (se aceptan correcciones de palabras mal transcritas que suenan parecido, como «bacera» → «basura»), ni promesas. Si no pasa, se hace una limpieza por reglas. La persona ve el texto mejorado y puede abrir lo que dictó;
  - la categoría sale **solo** de la lista cerrada de tipos de reporte (palabras clave y, si no reconocen nada, QVAC eligiendo un número de esa lista). La elección de QVAC necesita **respaldo en el texto** (alguna pista de esa categoría, como «pared» para grietas): si el dictado salió mal y QVAC elige al azar, queda «Otro» y la app sugiere volver a dictar. Si nada encaja, queda como **«Otro»**; nunca se crea una categoría nueva. Al enviar, el servidor vuelve a asignar la categoría con la misma lista y rechaza cualquier tipo que no exista.
- **Notificaciones con la app cerrada (Web Push), sin teléfono:** ver «Privacidad».
- **Escenarios de demostración:** «Aguacero sobre el umbral de la zona», lluvia aguas arriba, alerta oficial simulada, pronóstico vencido.
- Detalles en [docs/vista_ciudadana.md](docs/vista_ciudadana.md).

## Cumplimiento del reto

| Exigencia | Dónde está |
|---|---|
| Cargar y limpiar la muestra: duplicados, coordenadas invertidas, vacíos, barrios en MAYÚSCULAS | Limpieza del equipo de datos en `backend/data/entrega/` (contrato v1.4.0, decisiones D1–D14 en `01_entradas_limpias/log_limpieza.csv`): 5 duplicados, 3 coordenadas invertidas y 6 barrios en mayúsculas corregidos; 15 materiales y 22 estados vacíos marcados como «Sin dato»; 41 construcciones de 2026, 7 niveles distintos al polígono (2 corregidos), 144 hogares con adulto mayor corregido y 1 evento con fecha futura. `backend/app/carga.py` la carga y conserva su propia limpieza para datos crudos nuevos. Reporte: `entregables/reporte_limpieza.md` |
| Mapa interactivo con zonas de amenaza (polígonos y cauces) e inmuebles por nivel | Panel, pestaña «Mapa y priorización» |
| Puntaje explicable 0–100 y nivel por inmueble (amenaza, vulnerabilidad física y social) | `backend/app/modelo.py`, el motor del equipo de datos: `Riesgo = A × (0,45·VF + 0,55·VS) × E`, escalado a 0–100 con el percentil 99, y multiamenaza con capas externas. Reproduce exactamente `data/entrega/02_resultados_internos/resultados_riesgo.csv` (`tests/test_entrega.py`). Los aportes suman exactamente el puntaje |
| Lista priorizada con filtros por localidad, barrio, zona y tipo | Panel y `GET /api/funcionario/priorizacion.csv` |
| Plan por zona: medida (mitigar, reubicar, vigilar y controlar la ocupación, comunicar), inmuebles y personas cubiertos, orden; la medida la elige QVAC entre opciones simuladas y verificadas | `backend/app/plan.py` · `backend/app/planificador.py` · `entregables/plan_por_zona.csv` |
| Indicadores: inmuebles y personas por nivel; menores de 5, adultos mayores y personas con discapacidad en crítico; meta de reducción | Pestaña «Plan por zona» · `entregables/indicadores.json` |
| **Entregable 1:** prototipo funcional | Este repositorio; instrucciones abajo |
| **Entregable 2:** modelo, con archivo de resultados `id_inmueble, puntaje, nivel, posicion` | [docs/modelo.md](docs/modelo.md) · `entregables/resultados_priorizacion.csv` |
| **Entregable 3:** plan por zona, con meta de críticos y personas que bajan | [docs/modelo.md](docs/modelo.md) §6 · `entregables/plan_por_zona.csv` |
| **Entregable 4:** documento de integración (máximo 3 páginas) | [docs/integracion.pdf](docs/integracion.pdf) (3 páginas) · fuente: [docs/integracion.md](docs/integracion.md) |
| **Entregable 5:** pitch | [docs/pitch.md](docs/pitch.md) |
| Privacidad: dos roles, vista pública agregada, mensajes solo con `acepta_notificaciones` | Ver «Privacidad» |

**Bonus implementados:**

| Bonus | Dónde |
|---|---|
| Alerta cuando la lluvia supera el umbral de una zona | `backend/app/lluvia.py`, con las estaciones y la lluvia horaria de septiembre de 2026, validada contra los eventos históricos. También en los avisos de la app ciudadana |
| Notificaciones y alertas por zona (SMS real con número de prueba, push y app) | «Alertas por lluvia» o «Plan por zona» → «Enviar alerta…». Vista previa del SMS, 1 SMS real por Vonage al número de prueba y el resto simulado, solo a hogares que aceptaron; push y campana «Alertas» en la app ciudadana. Cada despacho queda en «Auditoría» (`backend/app/alertas_notificaciones.py`) |
| Costeo del plan y comparación mitigar vs. reubicar | Con `costos_referencia.csv`. Tres alternativas por zona: solo mitigar (con canalización), reubicar a todos los críticos y la propuesta |
| Ficha imprimible para la familia | Ficha del inmueble → «Imprimir ficha para la familia». Habla solo de la vivienda, sin datos del hogar |
| Registro de visitas de campo desde el celular | Vista de campo (`/campo`) → Inmuebles → «Registrar visita». El riesgo se recalcula al instante, la visita queda con el nombre de quien la hizo y las notas pasan por el filtro de datos personales |
| Detección de construcciones nuevas | 41 construcciones de 2026; 30 sin visita y 21 en amenaza alta. Entran a «vigilar y controlar la ocupación» |
| Interfaz estética | App ciudadana al estilo de una app del clima; panel con pestañas |

## Cómo correrlo

Requisitos: Python 3.12 o superior y Node 20 o superior. Los comandos se escriben desde la carpeta del proyecto, en este orden.

```bash
# 1. Frontend: se compila una vez; después lo sirve el backend
cd frontend
npm install
npm run build

# 2. Backend
cd ../backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt    # en Linux o macOS: .venv/bin/python
# QVAC (opcional): el SDK se publica en los releases de GitHub de tetherto/qvac
.venv/Scripts/python -m pip install tetherto-qvac-sdk==0.26.0 --find-links https://github.com/tetherto/qvac/releases/expanded_assets/sdk-v0.26.0
.venv/Scripts/python -m pytest -q                           # pruebas (opcional)

# 3. Arrancar (se queda corriendo; sin --reload en Windows: QVAC necesita el loop Proactor)
.venv/Scripts/python -m uvicorn app.main:app --port 8010
```

Abrir en el navegador:
- <http://127.0.0.1:8010>: ciudadanía;
- <http://127.0.0.1:8010/alcaldia>: alcaldía;
- <http://127.0.0.1:8010/campo>: equipo de campo.

**Sin QVAC también funciona.** El repositorio trae el plan que QVAC ya creó (`backend/reportes/plan_qvac.json`) y se reaplica al arrancar mientras los datos no cambien. Sin el SDK, «Explícamelo fácil» muestra el texto calculado y el dictado por voz no está disponible.

Otros comandos, desde `backend/`:
- `.venv/Scripts/python -m scripts.generar_entregables` regenera `entregables/`;
- `.venv/Scripts/python -m scripts.documento_pdf ../docs/integracion.md ../docs/integracion.pdf` regenera el PDF de integración con Chrome;
- `npm run dev`, desde `frontend/`, abre el modo de desarrollo en <http://127.0.0.1:5180>, que reenvía `/api` al 8010.

**Claves de demostración:** alcaldía `previene-demo-2026`, campo `campo-demo-2026`. Son valores de prueba documentados. En producción se definen con `PREVIENE_CLAVE_FUNCIONARIO` y `PREVIENE_CLAVE_CAMPO`; mientras no existan, `/api/estado` avisa que se están usando las de demostración. Si solo se define la de la alcaldía, la de campo de demostración deja de servir.

**Desde un celular en la misma red:** arranca uvicorn con `--host 0.0.0.0` y abre `http://<IP del equipo>:8010`. «Usar mi ubicación» solo funciona con HTTPS o en `localhost`; en la red local, elige la zona o toca el mapa.

### Variables de entorno

| Variable | Para qué | Valor por defecto |
|---|---|---|
| `PREVIENE_DATOS` | Carpeta de datos: la entrega del equipo de datos (con `01_entradas_limpias/`) o una carpeta con el formato crudo del reto, que se limpia al cargar | `backend/data/entrega` |
| `PREVIENE_CLAVE_FUNCIONARIO` | Clave de la alcaldía (rol funcionario) | `previene-demo-2026` (solo demo) |
| `PREVIENE_CLAVE_CAMPO` | Clave del equipo de campo | `campo-demo-2026` (solo demo, y solo si tampoco hay clave de alcaldía) |
| `PREVIENE_OPERACION` | SQLite de visitas, bitácora, notificaciones simuladas y seguimiento en campo (planes enviados, acciones, historial y fotos de evidencia) | `backend/reportes/operacion.sqlite` |
| `PREVIENE_REPORTES` | SQLite de reportes ciudadanos | `backend/reportes/reportes.sqlite` |
| `PREVIENE_ARROYOS` | Inventario de arroyos (OSM) | `backend/data/arroyos` |
| `PREVIENE_QVAC` · `PREVIENE_QVAC_MODELO` · `PREVIENE_QVAC_TIMEOUT_S` | Apagar QVAC (`0`), cambiar el modelo, tiempo límite | encendido, Qwen3 1,7B |
| `PREVIENE_CONOCIMIENTO` | Carpeta de la guía de planes | `backend/data/conocimiento` |
| `PREVIENE_PLAN_QVAC` | Opciones, decisiones y planes de QVAC ya creados (se reaplican al reiniciar si los datos no cambiaron) | `backend/reportes/plan_qvac.json` |
| `PREVIENE_QVAC_VOZ` · `PREVIENE_QVAC_VOZ_ACTIVA` | Modelo de voz (Whisper) y apagarlo (`0`) | `WHISPER_SMALL_Q8_0` (264,5 MB; el anterior, `WHISPER_SPANISH_TINY_Q8_0` de 43,5 MB, transcribía mal con audio real) |
| `PREVIENE_VOZ_MUESTRAS` | Solo desarrollo: `1` guarda cada dictado (WAV y texto) en `backend/reportes/muestras_voz/`, fuera del repositorio, para comparar modelos con `scripts/comparar_voz.py`. También se puede usar `PARAKEET_TDT_0_6B_V3_Q4_0` en `PREVIENE_QVAC_VOZ` | apagado |
| `PREVIENE_PUSH` | Carpeta de `push.sqlite` (suscripciones) y `vapid_privada.pem` (se crea sola) | `backend/reportes` |
| `PREVIENE_VAPID_CONTACTO` | Contacto del operador que exige Web Push (`mailto:` o `https://`) | `mailto:demo@previene.invalid` |
| `MAPBOX_TOKEN` | Token **público** de Mapbox (`pk.…`) para el mapa vectorial 3D | sin token: Leaflet + OpenStreetMap |

Web Push necesita HTTPS en producción (en `localhost` funciona sin él). En iPhone, la app debe estar agregada a la pantalla de inicio.

**Mapa vectorial (opcional):** copia `backend/.env.example` como `backend/.env` y pon tu token público de Mapbox (`.env` no se sube a git). El servidor lo entrega al navegador en `/api/config` y nunca entrega un token secreto (`sk.…`). Sin token, o si Mapbox no carga (token inválido, sin WebGL, sin red), el mapa vuelve solo a Leaflet + OpenStreetMap. En la vista ciudadana el mapa vectorial no carga datos de inmuebles.

## Privacidad (Ley 1581 de 2012)

- **Tres roles:**
  - **consulta pública:** sin clave. Solo agregados por zona y barrio; los conteos de 1 a 4 se muestran como «menos de 5»;
  - **alcaldía (funcionario):** sesión de 8 horas. Ve inmuebles y hogares minimizados;
  - **campo:** sesión de 8 horas, con su propia clave y el nombre de la persona. Ve los planes enviados y los inmuebles de esas zonas (ubicación, dirección aproximada, nivel y cuántas personas viven), sin datos de hogares. No entra al panel de la alcaldía.
- **Minimización:**
  - no se cargan el sexo ni la edad del jefe de hogar;
  - los teléfonos llegan y se muestran enmascarados.
- **Bitácora:** registra cada consulta de una ficha, exportación, visita, notificación, envío de un plan a campo y cambio de estado de una acción.
- **Consentimiento:** los mensajes directos solo van a hogares con `acepta_notificaciones = True`. La alerta general de zona no tiene restricción porque no identifica a nadie.
- **Filtro de datos personales:** en reportes y notas de visita se borran celulares, fijos, correos y cédulas.
- **Fotos de los reportes sin metadatos:** se les quita la ubicación GPS, el modelo del celular y la fecha (en el celular y otra vez en el servidor). Solo las ve el rol funcionario y cada vista queda en la bitácora. La app pide evitar caras, placas y documentos; no hay difuminado automático.
- **Sin terceros:**
  - QVAC corre en el mismo equipo (también la transcripción de voz; el audio no se guarda);
  - Open-Meteo solo recibe celdas de unos 2 km;
  - los lugares del ciudadano viven solo en su celular.
- **Notificaciones push sin datos personales:** no se pide teléfono ni correo. El navegador da una dirección anónima de notificación; el servidor recibe los lugares una vez para calcular sus celdas de ~2 km y **guarda solo esas celdas**. Cada 10 minutos (y al cambiar el escenario) revisa el pronóstico de las celdas: si hay lluvia fuerte o alerta oficial, manda un aviso sin contenido («revisa tus lugares»). El service worker del celular evalúa los lugares que viven en el celular y solo muestra la notificación si alguno **pasó a naranja o rojo**. Las suscripciones vencidas se borran.
- **No se usa** la capa pública `Viviendas_Sisben` del ArcGIS de la Alcaldía: contiene datos personales.

Hay pruebas automáticas de que ninguna ruta pública devuelve ids de inmuebles, de hogares ni teléfonos, y de que todas las rutas de funcionario exigen sesión.

## QVAC: IA local

QVAC (de Tether) corre **en el mismo equipo** con Qwen3 1,7B. **No calcula riesgo**: eso lo hace el modelo explicable.

### QVAC crea el plan

Para cada zona, QVAC hace tres pasos y el programa verifica cada uno:

1. **QVAC diseña las opciones.** Recibe el diagnóstico de la zona y un menú de acciones que el programa sabe simular y costear: obra de mitigación (limpieza del cauce, muros y drenaje, franja cortafuego, según la amenaza), canalización del tramo crítico, mejoramiento de viviendas, reasentar lo no mitigable, reasentar los críticos en amenaza alta y vigilancia con control urbano. Propone tres combinaciones con nombre y enfoque; la comunicación con las familias va siempre incluida. QVAC no escribe cifras: **el programa simula cada opción con el modelo de riesgo** (críticos que quedan, personas y vulnerables que salen de riesgo crítico, inmuebles que bajan de nivel, hogares trasladados) y la costea (inversión, mantenimiento y costo a 10 años). Si el nombre o el enfoque traen cifras, promesas («proteger», «seguridad», «evitar»…) o nombran una acción que la opción no tiene («reasentar» sin reasentamiento), se reemplazan por un nombre de plantilla. Si el enfoque trae una palabra que no se reconoce (el modelo de 1,7B a veces las deforma), se descarta y queda la descripción calculada.
2. **Las reglas de seguridad** se aplican por igual a las opciones de QVAC y a las de la regla (mitigar, obra mayor, reubicar los críticos, vigilar, comunicar), que quedan como referencia: (1) primero la vida, (2) no dejar críticos que otra opción saca, (3) con riesgo alto o construcciones nuevas no basta con comunicar, (4) Ley 1523: no trasladar hogares si mitigar logra lo mismo por hasta el doble del costo a 10 años, (5) no elegir una opción peor en todo que otra. Si una opción de QVAC tiene el mismo efecto y costo que una de la regla, queda la de QVAC. Las admisibles se ordenan de la más barata a la más cara en 10 años.
3. **QVAC elige** entre las admisibles (con rótulos verificados como «es la más barata en 10 años») y responde `OPCION` y `RAZON`, con criterios en orden: vida, presupuesto y bajar de nivel. El programa verifica: la letra debe ser admisible; la razón no puede decir que es «la más económica» si no lo es; no se acepta una opción que cueste más del doble en 10 años que otra que saca a las mismas personas de riesgo crítico; la razón no puede traer cifras que no estén en la tabla ni promesas. Si algo falla, decide la regla y la pantalla lo dice.
4. **QVAC redacta el plan de acción** de la opción elegida: objetivo, primeros 3 meses, de 3 a 12 meses, de 1 a 3 años, con la comunidad y cómo se mide. Se verifica **frase por frase**: solo cifras de los datos de la zona, sin promesas, sin obras que la opción no trae (el modelo de 1,7B tiende a copiar las del ejemplo) y sin frases repetidas. Las que no pasan se quitan y quedan a la vista con su motivo; si falta una etapa o una acción de la opción, se completa con la plantilla y el punto se marca como tal. Si quedan menos de 4 frases de QVAC, se muestra el plan de plantilla.

**Base de conocimiento.** Los planes siguen la guía de planes de prevención FirstSignal, en Markdown, en `backend/data/conocimiento/` (método, soluciones por amenaza, ejemplos, reglas y lista de calidad). La guía completa no cabe en el contexto del modelo de 1,7B, así que se usa por partes (`backend/app/conocimiento.py`):
- **QVAC recibe** solo las filas de la tabla de soluciones de su amenaza que corresponden a las acciones de la opción elegida: qué es cada acción y qué requiere antes de hacerse. Los ejemplos que se le dan siguen la guía: primero el estudio y la aprobación, después la obra; verbos directos; nada de promesas.
- **El programa agrega**, sin pasar por el modelo, lo que la guía dice de forma fija: un responsable y una evidencia sugeridos para cada acción con plazo, «Qué falta confirmar antes de ejecutar» (estudios, permisos) y «Para las familias». La pantalla y `plan_por_zona.csv` citan el archivo de la guía de donde sale.
- Los archivos se leen al usarse: si la guía cambia, el plan cambia. Sin la carpeta, el plan funciona igual, sin esas partes.

Si solo una opción cumple las reglas, QVAC no elige, pero sí diseña y redacta. La creación corre en segundo plano al arrancar (unos 4 s por zona); mientras tanto se sirve el plan de la regla. Diseños, decisiones y planes se guardan con llaves que dependen del texto exacto que vio el modelo: una visita de campo que cambie los datos de una zona hace que QVAC la vuelva a crear.

Las decisiones de QVAC se guardan en `backend/reportes/plan_qvac.json` con una llave que depende de los datos: con los datos limpios del equipo de datos, QVAC vuelve a diseñar, elegir y redactar cada zona la primera vez que arranca el servidor. Las cifras de este README y de `entregables/` son las del plan de la regla; lo que eligió QVAC en cada zona se ve en «Plan por zona → Opciones evaluadas».

### QVAC también redacta

| Uso | Para quién |
|---|---|
| Elegir la medida de cada zona (ver arriba) | Oficina de gestión del riesgo |
| Resumen del plan y de cada zona | Alcalde, concejo, funcionario no técnico |
| Ficha para la familia | Hogar: solo datos de la vivienda |
| Mensajes a la comunidad | SMS de 160 caracteres y perifoneo, con marcadores como `[punto de encuentro]` |
| «Explícamelo fácil» | Vecino, solo con datos agregados |
| Explicación del aviso por colores | Vecino |
| Preguntas frecuentes y tipo de reporte | QVAC solo elige de una lista cerrada, después de las palabras clave |

Cada texto pasa por un validador: se rechaza si trae números que no están en los datos, omite la zona, la medida o el nivel, pierde marcadores, promete («garantiza», «sin riesgo») o se pasa de largo. Si QVAC falla o su texto se rechaza, se muestra el texto calculado y la app lo indica. La detección de emergencias («atrapado», «se derrumbó» → «llama al 123») es una lista fija de palabras, no QVAC.

## Estructura

```
backend/
  app/carga.py        carga la entrega del equipo de datos (o limpia el formato crudo), con reporte de correcciones
  app/modelo.py       motor de riesgo del equipo de datos: A × (VF, VS) × E, multiamenaza; priorización
  app/plan.py         plan por zona: opciones simuladas, reglas de seguridad, costos, alternativas, meta
  app/planificador.py QVAC diseña las opciones, elige y redacta el plan de acción; verificación y caché
  app/conocimiento.py guía de planes: lo que recibe QVAC y lo que agrega el programa (responsables, pendientes)
  app/consultas.py    preguntar al plan: QVAC traduce la pregunta a una consulta validada
  app/lluvia.py       umbral de lluvia por zona, episodios, validación, notificaciones simuladas
  app/operacion.py    roles (alcaldía y campo), bitácora y visitas de campo (SQLite)
  app/seguimiento.py  planes enviados a campo: acciones, estados, historial y fotos de evidencia
  app/push.py         notificaciones Web Push (VAPID) que guardan solo celdas de ~2 km
  app/entregables.py  CSV de resultados, plan, indicadores y reporte de limpieza
  app/avisos.py       avisos por colores de la app ciudadana (Open-Meteo, arroyos OSM)
  app/ciudadano.py    consulta pública agregada, consejos, preguntas, reportes
  app/fotos.py        fotos de reportes: validación de JPEG y limpieza de metadatos (GPS, celular)
  app/narrador.py     QVAC local con validador y respaldo determinista; voz con Whisper
  app/main.py         API (FastAPI); sirve también el frontend compilado
  data/entrega/       entrega del equipo de datos: entradas limpias, resultados de referencia, contrato y documentos
  data/reto/          datos de muestra del reto (sin modificar; de aquí salen lluvia, estaciones y costos)
  data/arroyos/       arroyos de OpenStreetMap
  data/conocimiento/  guía FirstSignal para crear planes de prevención (Markdown)
  scripts/            generar_entregables.py, importar_arroyos_osm.py, comparar_voz.py (modelos de voz sobre las mismas grabaciones)
  tests/              pruebas (pytest)
frontend/             React + Vite + Leaflet: app ciudadana (/), panel de la alcaldía (/alcaldia) y vista de campo (/campo)
entregables/         archivos de resultados del reto
docs/                modelo, integración, pitch, vista ciudadana
```

## Fuentes y licencias

- **Datos del reto:** sintéticos, entregados por los organizadores (`backend/data/reto/README.md`). Limpieza, capas externas y motor de riesgo: equipo de datos del proyecto (`backend/data/entrega/LEEME_ENTREGA.md`).
- **Calles y carreras para ubicar las direcciones** (`backend/data/osm/calles_carreras.json`): © colaboradores de OpenStreetMap, licencia ODbL 1.0 (extraídas de la capa de vías de la entrega del equipo de datos).
- **Arroyos:** © colaboradores de OpenStreetMap, licencia ODbL 1.0. La canalización se marca «sin verificar».
- **Pronóstico de lluvia:** Open-Meteo, licencia CC BY 4.0.
- **Mapa base:** teselas de OpenStreetMap.

## Novedades: datos en vivo, umbral por inmueble, puntos de ayuda y asistente de campo

- **Umbral propio de cada inmueble** (`backend/app/umbral.py`): parte del umbral de la zona y lo ajusta por cercanía al arroyo o ladera (peso 0,50), estado de la vivienda (0,35) y eventos previos (0,15), centrado en la casa típica de la zona. En ladera también cuenta la lluvia de 72 h. Estados: normal, preaviso (≥75 % del umbral) y alerta. Se ve en la ficha del inmueble y en «Alertas por lluvia → Ahora (en vivo)».
- **Fuentes en vivo** (`senales.py`, `fuentes_nasa.py`, `fuentes_ideam.py`), consultadas en paralelo:
  - Open-Meteo (modelo);
  - lluvia de 3 estaciones IDEAM de Barranquilla, cada 10 min;
  - alertas oficiales del IDEAM;
  - NASA FIRMS (focos de fuego);
  - NASA POWER (solo contexto, unos 2 días de retraso);
  - NASA GPM IMERG (lluvia por satélite), que necesita `PREVIENE_EARTHDATA_TOKEN` y que la cuenta Earthdata haya aprobado la aplicación «NASA GESDISC DATA ARCHIVE».

  A las fuentes externas solo se envía el centro de cada zona o el recuadro de la ciudad.
- **Claves**: van en `backend/.env` (ignorado por git), que `backend/app/__init__.py` lee al arrancar. Ejemplo: `PREVIENE_EARTHDATA_TOKEN=...` y, opcional, `PREVIENE_FIRMS_KEY=...`. Nunca se escriben en el código ni en los registros.
- **Puntos de ayuda y ruta a pie** (`ayuda.py`, `rutas_ayuda.py`, datos en `backend/data/ayuda/` de OpenStreetMap, ODbL): hay 560 puntos (colegios, hospitales, policía, bomberos, centros comunitarios). La ruta a pie no cruza arroyos salvo por puentes. Los colegios y centros comunitarios figuran como «posible albergue, confirmar con la alcaldía». Para actualizar los datos: `python scripts/importar_ayuda_osm.py`.
- **Asistente de campo dentro del aplicativo** (`asistente_campo.py`, `frontend/src/campo/Asistente.tsx`): es un botón flotante en `/campo`. Entiende mensajes como «¿qué me falta?» o «la 3 terminamos: se limpió el canal». Primero usa reglas y solo recurre a QVAC si no entiende, siempre con validación. Ningún cambio se aplica sin que la persona lo confirme. Los datos personales se retiran de las notas.
- **Pruebas**: 301 pasan (`pytest -q`).
