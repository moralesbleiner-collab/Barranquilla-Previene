# Barranquilla Previene

Propuesta para el reto **«Barranquilla Previene»** del Tether Caribe Hack 2026 (9 y 10 de diciembre, Universidad Americana).

Es una aplicación web con dos vistas sobre el mismo cálculo de riesgo:

| Vista | Dirección | Para quién | Qué hace |
|---|---|---|---|
| **Ciudadana** | `/` | Cualquier vecino, desde el celular | Consulta el riesgo del lugar donde vive, lo explica en palabras sencillas, responde preguntas frecuentes y recibe reportes de la comunidad (grietas, arroyos, caños tapados, quemas) |
| **Alcaldía** | `/alcaldia` | Oficina de Gestión del Riesgo | Mapa de riesgo por inmueble, plan por zona (mitigar, reubicar, vigilar o comunicar) y bandeja de reportes ciudadanos |

La vista de la alcaldía responde las dos preguntas del reto:
1. **¿Qué zonas atiendo primero, con qué medida y por qué?**
2. **¿Cuántos inmuebles críticos bajarían de nivel si se ejecuta el plan?**

La vista ciudadana cierra el ciclo: la gente conoce su riesgo y qué hacer, y la alcaldía recibe lo que la comunidad ve en el terreno.

> **Aviso:** los datos incluidos en `backend/data/demo/` son **sintéticos**. No describen inmuebles, hogares ni zonas de amenaza reales de Barranquilla. Ambas vistas lo indican en la cabecera.

## Vista ciudadana

- **Mi riesgo.** La persona usa su ubicación, elige su sector o toca el mapa, y ve:
  - las amenazas del lugar;
  - el nivel de riesgo de la construcción más cercana (a menos de 40 m) y sus características físicas;
  - la propuesta para su sector, marcada como «propuesta de análisis, no decisión de la alcaldía»;
  - qué hacer: señales de alerta, cómo prepararse y qué hacer si pasa, por tipo de amenaza.
- **Explícamelo fácil (QVAC).** Lo mismo, redactado en tres o cuatro frases.
- **Preguntas.** Once respuestas escritas de antemano. La app elige cuál corresponde a lo que la persona escribe; nunca genera una respuesta nueva.
- **Reportar.** Tipo (o «No sé», y la app lo clasifica), descripción y ubicación. La persona recibe un código como `R-7KQ2MX`.
- **Mi reporte.** Con el código se ve si está recibido, en revisión o atendido.
- Una franja fija recuerda que la línea de emergencias es el **123**. Si el texto describe una emergencia en curso («atrapado», «se derrumbó»), la app lo dice de inmediato. Esa detección usa una lista fija de palabras, no QVAC.

**Privacidad.** Cualquier persona puede consultar cualquier punto, así que la vista pública:
- **nunca muestra datos de hogares** (personas, pobreza, discapacidad): solo dice que también cuentan;
- no muestra el riesgo de las casas vecinas, solo el de la construcción más cercana al punto consultado;
- no pide nombre ni teléfono, y borra de la descripción los teléfonos, correos y números de documento antes de guardar;
- no guarda la ubicación consultada ni las preguntas;
- en el seguimiento por código no muestra ni la ubicación exacta ni la descripción.

Detalles y evaluación en [docs/vista_ciudadana.md](docs/vista_ciudadana.md).

## Vista de la alcaldía

| Requisito del reto | Dónde está |
|---|---|
| Mapa interactivo con inmuebles coloreados por nivel de riesgo | Mapa: color y tamaño indican el nivel; las zonas de amenaza se distinguen por el trazo |
| Riesgo explicable de 0 a 100 (amenaza + vulnerabilidad física + vulnerabilidad social) | Ficha de cada inmueble: fórmula con sus números, el aporte de cada factor en barras y una frase explicativa |
| Plan por zona: medida, orden y cuánto baja el riesgo | Panel izquierdo y detalle de cada zona |
| Reportes ciudadanos | Botón «Reportes ciudadanos»: lista por estado y por sector, rombos en el mapa, cambio de estado |

La metodología completa está en [docs/metodologia.md](docs/metodologia.md). Todos los supuestos también se ven en la app, en «Supuestos del modelo».

## QVAC: IA local

QVAC (de Tether) corre **en el mismo equipo**, con el modelo Qwen3 1,7B. **No calcula riesgo ni elige medidas.** Cuando redacta, parte del texto calculado y su versión pasa por un validador. Las respuestas a preguntas son siempre textos fijos.

| Uso | Para quién | Cómo |
|---|---|---|
| Resumen del plan | Alcalde, concejo | Redacta el texto calculado; pasa por el validador |
| Explicación de la zona | Funcionario no técnico | Ídem |
| Explicación del inmueble | La familia (vista de la alcaldía) | Ídem |
| Mensajes a la comunidad | SMS de 160 caracteres y texto para perifoneo | Ídem, con marcadores como `[punto de encuentro]` |
| «Explícamelo fácil» | Vecino (vista ciudadana) | Ídem, sin datos de hogares en el texto de partida |
| Preguntas frecuentes | Vecino | Si las palabras clave no reconocen la pregunta, QVAC elige cuál de las 11 respuestas corresponde, o ninguna |
| Clasificar reportes | Oficina | Si la persona no elige el tipo y las palabras clave no lo reconocen, QVAC elige uno de 6 tipos |
| Asistente de columnas | Quien carga datos | `scripts/validar_datos.py --qvac` |

**Garantías:**
- Cada texto redactado pasa por un validador. Se rechaza si:
  - trae números que no están en los datos;
  - omite el nombre de la zona, la medida o el nivel;
  - pierde o inventa marcadores;
  - promete o exagera («garantiza», «sin riesgo», «seguro»);
  - pasa de 160 caracteres en un SMS.
- Si QVAC falla o su texto se rechaza, se muestra el texto calculado y la app lo indica.
- En preguntas y reportes, QVAC solo elige un número de una lista cerrada. Con frases nuevas, el sistema combinado acertó en 11 de 14 preguntas y 10 de 12 reportes; las palabras clave solas, en 9 y 9.
- **Los datos de hogares nunca salen del equipo.**

**Tiempos en este equipo:** de 2 a 12 s por texto redactado, según su largo; entre 1 y 3,5 s para elegir una pregunta.

Configuración: `PREVIENE_QVAC=0` lo apaga, `PREVIENE_QVAC_MODELO` cambia el modelo y `PREVIENE_QVAC_TIMEOUT_S` fija el tiempo límite. El modelo se descarga la primera vez, salvo que ya esté en `~/.qvac/models`.

## Estructura

```
backend/
  app/datos.py      carga y normaliza (alias de columnas, coordenadas invertidas, datos faltantes)
  app/geo.py        punto en polígono, sin dependencias
  app/riesgo.py     puntaje explicable: los aportes suman exactamente el puntaje
  app/plan.py       simula las 4 medidas por zona, elige con reglas explícitas y ordena
  app/narrador.py   QVAC local: 6 tareas de redacción con validador y respaldo determinista
  app/ciudadano.py  vista pública: consulta por punto, consejos, preguntas, reportes (SQLite)
  app/main.py       API (FastAPI); sirve también el frontend compilado
  scripts/generar_datos_demo.py   datos sintéticos (semilla fija)
  scripts/validar_datos.py        revisa un conjunto de datos nuevo (--qvac sugiere columnas)
  scripts/importar_alcaldia.py    arma un conjunto real parcial con capas públicas de la Alcaldía
  tests/            89 pruebas
frontend/
  src/Ciudadano.tsx vista ciudadana (/)
  src/App.tsx       vista de la alcaldía (/alcaldia)
docs/               metodología, formato de datos, datos reales y vista ciudadana
```

## Cómo correrlo

Requisitos: Python 3.12 o superior y Node 20 o superior.

```bash
# Backend (puerto 8010)
cd backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt   # en Linux o macOS: .venv/bin/python
# QVAC (opcional): el SDK se publica en los releases de GitHub de tetherto/qvac
.venv/Scripts/python -m pip install tetherto-qvac-sdk==0.26.0 --find-links https://github.com/tetherto/qvac/releases/expanded_assets/sdk-v0.26.0
.venv/Scripts/python -m pytest -q
.venv/Scripts/python -m uvicorn app.main:app --port 8010

# Frontend en desarrollo (puerto 5180; reenvía /api al 8010)
cd frontend
npm install
npm run dev
```

**Modo demo en un solo puerto:** ejecuta `npm run build` en `frontend/`. El backend sirve la vista ciudadana en http://127.0.0.1:8010 y la de la alcaldía en http://127.0.0.1:8010/alcaldia.

**Desde un celular en la misma red:** arranca uvicorn con `--host 0.0.0.0` y abre `http://<IP del equipo>:8010`. El botón «Usar mi ubicación» solo funciona con HTTPS o en `localhost`; en la red local, usa «elige tu sector» o toca el mapa.

**Reportes:** se guardan en `backend/reportes/reportes.sqlite` (o en la ruta de `PREVIENE_REPORTES`). Si defines `PREVIENE_CLAVE_ALCALDIA`, la bandeja la exige en la cabecera `X-Clave`. El frontend la toma de `sessionStorage["clave-alcaldia"]`. Sin esa variable, la bandeja queda abierta: sirve para la demo, no para producción.

**Nota local:** en este equipo el `.venv` (con el SDK de QVAC) y `node_modules` ya existen. No uses `--reload` en Windows: QVAC necesita el loop Proactor.

## Datos reales

Ver [docs/datos_reales.md](docs/datos_reales.md):
- **Ya hay capas oficiales públicas de la Alcaldía:** amenaza por inundación y por remoción en masa (estudio 2024), 189 barrios y el catastro 2025 de construcciones. `scripts/importar_alcaldia.py` arma con ellas un conjunto real **parcial**.
- **Hogares:** solo existen agregados (DANE por manzana, Sisbén por solicitud).
- **Incendio:** no hay capa oficial.

## Usar los datos del reto

1. Pon `amenazas.geojson`, `inmuebles.csv` y `hogares.csv` en una carpeta.
2. Ejecuta `python scripts/validar_datos.py <carpeta>` para ver qué columnas reconoce, qué falta y cómo queda el plan. Con `--qvac --guardar`, QVAC sugiere a qué campo va cada columna desconocida y lo guarda en `columnas.json` para revisarlo.
3. Arranca con `PREVIENE_DATOS=<carpeta>`.

El formato y los nombres de columna aceptados están en [docs/formato_datos.md](docs/formato_datos.md).

## API

| Ruta | Qué devuelve |
|---|---|
| `GET /api/estado` | Origen de los datos, si es demo, conteos y avisos de calidad |
| `GET /api/amenazas` | Zonas de amenaza (GeoJSON) |
| `GET /api/inmuebles` · `/api/inmuebles/{id}` | Puntos del mapa; ficha completa con hogares (vista de la alcaldía) |
| `GET /api/plan` · `/api/supuestos` | Plan por zona; pesos, umbrales y efectos de las medidas |
| `GET /api/qvac` | Estado del modelo local |
| `GET /api/narrar/plan` · `/zona?nombre=` · `/inmueble/{id}` · `/mensajes?zona=` | Textos de QVAC para la alcaldía (o el texto base) |
| `GET /api/ciudadano/sectores` | Sectores con un punto central, para «elige tu sector» |
| `GET /api/ciudadano/consulta?lat=&lon=` | Amenazas, construcción más cercana (sin hogares), propuesta del sector y consejos |
| `GET /api/ciudadano/explicar?lat=&lon=` | «Explícamelo fácil» (QVAC o texto base) |
| `GET /api/ciudadano/preguntas` · `POST /api/ciudadano/preguntar` | Preguntas frecuentes; elegir la que corresponde a un texto |
| `POST /api/reportes` · `GET /api/reportes/{codigo}` | Crear un reporte; seguimiento público (sin ubicación ni descripción) |
| `GET /api/alcaldia/reportes` · `PATCH /api/alcaldia/reportes/{codigo}` | Bandeja de la oficina; cambiar el estado |

## Pendiente o posible

- Autenticación real para la bandeja de la alcaldía y límite de reportes por minuto.
- Fotos en los reportes, con borrado automático de rostros y placas antes de guardarlas.
- Avisos por SMS o WhatsApp a quien se suscriba a su sector, con consentimiento explícito.
- Calibrar pesos y efectos con la Oficina de Gestión del Riesgo.
- Hogares estimados por manzana a partir del censo del DANE de 2018, marcados como agregados.
