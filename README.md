# Barranquilla Previene

Propuesta para el **Reto de Prevención del Riesgo** del Hackatón Territorios Inteligentes (Tether Caribe Hack 2026, 9 y 10 de diciembre).

Responde las dos preguntas del reto con los datos oficiales de muestra:
1. **¿Qué inmuebles y zonas atiendo primero, con qué medida y por qué?**
2. **¿Cuántos inmuebles críticos, y cuántas personas, bajarían de nivel si se ejecuta el plan?**

Con los datos limpios del equipo de datos, el plan de la regla saca de riesgo crítico a los 72 inmuebles críticos. En ellos viven 595 personas: 124 menores de 5 años, 84 adultos mayores y 12 personas con discapacidad. Cuesta unos 9.796 millones de pesos, más unos 1.685 millones al año de mantenimiento de cauces.

> **Datos sintéticos.** Los datos de muestra del reto (`backend/data/reto/`) y su versión limpia (`backend/data/entrega/`) son 100 % inventados: no corresponden a personas ni predios reales. Las notificaciones son **simuladas**: no se envía ningún mensaje.

## Tres vistas

| Vista | Dirección | Para quién | Qué hace |
|---|---|---|---|
| **Panel del funcionario** | `/alcaldia` | Oficina de Gestión del Riesgo (con clave) | Mapa y priorización, plan por zona, alertas por lluvia, reportes ciudadanos, privacidad y bitácora |
| **App ciudadana** | `/` | Cualquier vecino, desde el celular (consulta pública) | Avisos por colores al estilo de una app del clima para sus lugares, agregados de su zona y barrio, qué hacer, preguntas y reportes |
| **API** | `/docs` | Otros sistemas del Distrito | API REST con documentación OpenAPI interactiva |

### Panel del funcionario (`/alcaldia`)

Se ingresa con clave. Pestañas:
- **Mapa y priorización.** Zonas de amenaza (núcleo alto y anillo medio), cauces e inmuebles coloreados por nivel. Lista priorizada con filtros por localidad, barrio, zona, tipo de amenaza y nivel, y descarga en CSV. Cada ficha tiene:
  - la explicación del puntaje, factor por factor;
  - los hogares, con datos minimizados;
  - lo que propone el plan;
  - los botones **«Imprimir ficha para la familia»** y **«Registrar visita de campo»**.
- **Plan por zona (creado por QVAC).** Meta de reducción, indicadores antes y después, curva de inversión y detalle de cada zona: medida, por qué, componentes con costo, **opciones evaluadas** (la elegida por QVAC con su razón, y las descartadas con la regla que incumplen), alternativas «mitigar vs. reubicar» y simulación de notificación. El botón «Decidir con QVAC», en la cabecera de cada zona, le pide al modelo que vuelva a decidir esa zona en vivo (queda en la bitácora). Además:
  - **Preguntar al plan.** Preguntas en lenguaje natural («¿qué zonas tienen más niños en riesgo crítico y cuestan menos de 500 millones?»). QVAC **no responde**: traduce la pregunta a una consulta (filtros, orden y límite sobre una lista fija de campos). El programa la valida, la ejecuta sobre los datos y muestra cómo la entendió. Si QVAC no está listo o su consulta no es válida, un intérprete de palabras clave hace lo mismo.
  - **Informe para el concejo (PDF).** Un clic arma una página imprimible con KPIs, resumen de QVAC (verificado), mapa de zonas por medida, curva de impacto y tabla del plan; se guarda con «Guardar como PDF» del navegador. Solo agregados por zona.
- **Alertas por lluvia.** Reproducción hora a hora de septiembre de 2026, con un deslizador: cada zona se pinta según su lluvia frente a su umbral.
- **Calidad de datos.** Reporte de limpieza, construcciones nuevas y visitas de campo.
- **Reportes ciudadanos.** Bandeja con lo que la comunidad reporta desde la app.
- **Privacidad y bitácora.** Roles, reglas de protección de datos y registro de accesos.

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
- **Reportes de la comunidad**, con código de seguimiento. **Se pueden dictar:** el celular graba hasta 30 s, el audio va al servidor de la app, Whisper de QVAC (`WHISPER_SMALL_Q8_0`) lo pasa a texto. El audio no se guarda. Para que entienda mejor: el celular recorta el silencio, sube el volumen y cambia a 16 kHz con el remuestreador del navegador; Whisper decodifica con búsqueda en haz y recibe como contexto un vocabulario de reportes de riesgo (arroyo, caño, carrera, grieta…). Las frases que Whisper inventa con silencio («Subtítulos realizados por…») se descartan y la app pide repetir. Luego:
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
| **Entregable 4:** documento de integración (máximo 3 páginas) | [docs/integracion.md](docs/integracion.md) |
| **Entregable 5:** pitch | [docs/pitch.md](docs/pitch.md) |
| Privacidad: dos roles, vista pública agregada, mensajes solo con `acepta_notificaciones` | Ver «Privacidad» |

**Bonus implementados:**

| Bonus | Dónde |
|---|---|
| Alerta cuando la lluvia supera el umbral de una zona | `backend/app/lluvia.py`, con las estaciones y la lluvia horaria de septiembre de 2026, validada contra los eventos históricos. También en los avisos de la app ciudadana |
| Notificaciones por zona (simuladas) | Alerta general a toda la zona y mensaje directo solo a hogares que aceptaron, por su canal y con teléfono enmascarado |
| Costeo del plan y comparación mitigar vs. reubicar | Con `costos_referencia.csv`. Tres alternativas por zona: solo mitigar (con canalización), reubicar a todos los críticos y la propuesta |
| Ficha imprimible para la familia | Ficha del inmueble → «Imprimir ficha para la familia». Habla solo de la vivienda, sin datos del hogar |
| Registro de visitas de campo desde el celular | Ficha → «Registrar visita de campo». El riesgo se recalcula al instante y las notas pasan por el filtro de datos personales |
| Detección de construcciones nuevas | 41 construcciones de 2026; 30 sin visita y 21 en amenaza alta. Entran a «vigilar y controlar la ocupación» |
| Interfaz estética | App ciudadana al estilo de una app del clima; panel con pestañas |

## Cómo correrlo

Requisitos: Python 3.12 o superior y Node 20 o superior.

```bash
# Backend (puerto 8010)
cd backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt    # en Linux o macOS: .venv/bin/python
# QVAC (opcional): el SDK se publica en los releases de GitHub de tetherto/qvac
.venv/Scripts/python -m pip install tetherto-qvac-sdk==0.26.0 --find-links https://github.com/tetherto/qvac/releases/expanded_assets/sdk-v0.26.0
.venv/Scripts/python -m pytest -q                           # pruebas
.venv/Scripts/python -m scripts.generar_entregables         # regenera entregables/
.venv/Scripts/python -m uvicorn app.main:app --port 8010    # sin --reload en Windows: QVAC necesita el loop Proactor

# Frontend
cd frontend
npm install
npm run build    # el backend sirve todo en http://127.0.0.1:8010 (app ciudadana) y /alcaldia
npm run dev      # o desarrollo en http://127.0.0.1:5180 (reenvía /api al 8010)
```

**Clave de demostración del funcionario:** `previene-demo-2026`. Es un valor de prueba documentado. En producción se define otra con `PREVIENE_CLAVE_FUNCIONARIO`; mientras no exista, `/api/estado` avisa que se está usando la clave de demostración.

**Desde un celular en la misma red:** arranca uvicorn con `--host 0.0.0.0` y abre `http://<IP del equipo>:8010`. «Usar mi ubicación» solo funciona con HTTPS o en `localhost`; en la red local, elige la zona o toca el mapa.

### Variables de entorno

| Variable | Para qué | Valor por defecto |
|---|---|---|
| `PREVIENE_DATOS` | Carpeta de datos: la entrega del equipo de datos (con `01_entradas_limpias/`) o una carpeta con el formato crudo del reto, que se limpia al cargar | `backend/data/entrega` |
| `PREVIENE_CLAVE_FUNCIONARIO` | Clave del rol funcionario | `previene-demo-2026` (solo demo) |
| `PREVIENE_OPERACION` | SQLite de visitas, bitácora y notificaciones simuladas | `backend/reportes/operacion.sqlite` |
| `PREVIENE_REPORTES` | SQLite de reportes ciudadanos | `backend/reportes/reportes.sqlite` |
| `PREVIENE_ARROYOS` | Inventario de arroyos (OSM) | `backend/data/arroyos` |
| `PREVIENE_QVAC` · `PREVIENE_QVAC_MODELO` · `PREVIENE_QVAC_TIMEOUT_S` | Apagar QVAC (`0`), cambiar el modelo, tiempo límite | encendido, Qwen3 1,7B |
| `PREVIENE_PLAN_QVAC` | Decisiones de QVAC ya tomadas (se reaplican al reiniciar si los datos no cambiaron) | `backend/reportes/plan_qvac.json` |
| `PREVIENE_QVAC_VOZ` · `PREVIENE_QVAC_VOZ_ACTIVA` | Modelo de voz (Whisper) y apagarlo (`0`) | `WHISPER_SMALL_Q8_0` (264,5 MB; el anterior, `WHISPER_SPANISH_TINY_Q8_0` de 43,5 MB, transcribía mal con audio real) |
| `PREVIENE_PUSH` | Carpeta de `push.sqlite` (suscripciones) y `vapid_privada.pem` (se crea sola) | `backend/reportes` |
| `PREVIENE_VAPID_CONTACTO` | Contacto del operador que exige Web Push (`mailto:` o `https://`) | `mailto:demo@previene.invalid` |
| `MAPBOX_TOKEN` | Token **público** de Mapbox (`pk.…`) para el mapa vectorial 3D | sin token: Leaflet + OpenStreetMap |

Web Push necesita HTTPS en producción (en `localhost` funciona sin él). En iPhone, la app debe estar agregada a la pantalla de inicio.

**Mapa vectorial (opcional):** copia `backend/.env.example` como `backend/.env` y pon tu token público de Mapbox (`.env` no se sube a git). El servidor lo entrega al navegador en `/api/config` y nunca entrega un token secreto (`sk.…`). Sin token, o si Mapbox no carga (token inválido, sin WebGL, sin red), el mapa vuelve solo a Leaflet + OpenStreetMap. En la vista ciudadana el mapa vectorial no carga datos de inmuebles.

## Privacidad (Ley 1581 de 2012)

- **Dos roles:**
  - **consulta pública:** sin clave. Solo agregados por zona y barrio; los conteos de 1 a 4 se muestran como «menos de 5»;
  - **funcionario:** sesión de 8 horas. Ve inmuebles y hogares minimizados.
- **Minimización:**
  - no se cargan el sexo ni la edad del jefe de hogar;
  - los teléfonos llegan y se muestran enmascarados.
- **Bitácora:** registra cada consulta de una ficha, exportación, visita y notificación.
- **Consentimiento:** los mensajes directos solo van a hogares con `acepta_notificaciones = True`. La alerta general de zona no tiene restricción porque no identifica a nadie.
- **Filtro de datos personales:** en reportes y notas de visita se borran celulares, fijos, correos y cédulas.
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

Para cada zona hay un reparto claro del trabajo:

1. **El programa** arma varias opciones completas (mitigar con obra local, obra mayor/canalización, reubicar los críticos, vigilar, prevenir, solo comunicar) y simula cada una con el modelo de riesgo: críticos que quedan, personas y vulnerables que salen de riesgo crítico, inmuebles que bajan de nivel, hogares trasladados y costo (inversión, mantenimiento y costo a 10 años).
2. **Las reglas de seguridad** descartan las inaceptables: (1) primero la vida, (2) no dejar críticos que otra opción saca, (3) con riesgo alto o construcciones nuevas no basta con comunicar, (4) Ley 1523: no trasladar hogares si mitigar logra lo mismo por hasta el doble del costo a 10 años, (5) no elegir una opción peor en todo que otra.
3. **QVAC** recibe el diagnóstico y las opciones que quedan (con rótulos verificados como «es la más barata en 10 años») y responde `OPCION` y `RAZON`, con criterios en orden: vida, presupuesto y bajar de nivel.
4. **El programa verifica** la respuesta: la letra debe ser una opción admisible; si la razón afirma que la opción es «la más económica» y no lo es, se rechaza; la razón no puede traer cifras que no estén en la tabla ni promesas. Si algo falla, decide la regla y la pantalla lo dice.

Si solo una opción cumple las reglas, no se consulta al modelo. La creación corre en segundo plano al arrancar (unos segundos); mientras tanto se sirve el plan de la regla. Las decisiones se guardan con una llave que depende del texto exacto que vio el modelo: una visita de campo que cambie los datos de una zona hace que QVAC la vuelva a decidir.

Las decisiones de QVAC se guardan en `backend/reportes/plan_qvac.json` (local, fuera de git) con una llave que depende de los datos: al cambiar a los datos limpios del equipo de datos, QVAC vuelve a decidir cada zona la primera vez que arranca el servidor. Las cifras de este README y de `entregables/` son las del plan de la regla; la comparación con lo que elige QVAC está en «Opciones evaluadas».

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
  app/planificador.py QVAC elige la opción de cada zona; verificación y caché de decisiones
  app/consultas.py    preguntar al plan: QVAC traduce la pregunta a una consulta validada
  app/lluvia.py       umbral de lluvia por zona, episodios, validación, notificaciones simuladas
  app/operacion.py    roles, bitácora, y visitas de campo (SQLite)
  app/push.py         notificaciones Web Push (VAPID) que guardan solo celdas de ~2 km
  app/entregables.py  CSV de resultados, plan, indicadores y reporte de limpieza
  app/avisos.py       avisos por colores de la app ciudadana (Open-Meteo, arroyos OSM)
  app/ciudadano.py    consulta pública agregada, consejos, preguntas, reportes
  app/narrador.py     QVAC local con validador y respaldo determinista; voz con Whisper
  app/main.py         API (FastAPI); sirve también el frontend compilado
  data/entrega/       entrega del equipo de datos: entradas limpias, resultados de referencia, contrato y documentos
  data/reto/          datos de muestra del reto (sin modificar; de aquí salen lluvia, estaciones y costos)
  data/arroyos/       arroyos de OpenStreetMap
  scripts/            generar_entregables.py, importar_arroyos_osm.py
  tests/              pruebas (pytest)
frontend/             React + Vite + Leaflet: app ciudadana (/) y panel del funcionario (/alcaldia)
entregables/         archivos de resultados del reto
docs/                modelo, integración, pitch, vista ciudadana
```

## Fuentes y licencias

- **Datos del reto:** sintéticos, entregados por los organizadores (`backend/data/reto/README.md`). Limpieza, capas externas y motor de riesgo: equipo de datos del proyecto (`backend/data/entrega/LEEME_ENTREGA.md`).
- **Calles y carreras para ubicar las direcciones** (`backend/data/osm/calles_carreras.json`): © colaboradores de OpenStreetMap, licencia ODbL 1.0 (extraídas de la capa de vías de la entrega del equipo de datos).
- **Arroyos:** © colaboradores de OpenStreetMap, licencia ODbL 1.0. La canalización se marca «sin verificar».
- **Pronóstico de lluvia:** Open-Meteo, licencia CC BY 4.0.
- **Mapa base:** teselas de OpenStreetMap.
