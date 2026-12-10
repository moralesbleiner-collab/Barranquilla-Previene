# Entrega: Barranquilla Previene

Reto Prevención del Riesgo, Hackatón Territorios Inteligentes. Todas las cifras salen de ejecutar el código sobre los datos de muestra del reto, que son **sintéticos**.

## Los 5 entregables

| # | Entregable | Dónde está |
|---|---|---|
| 1 | **Prototipo funcional:** ejecutable local con instrucciones | [README.md](README.md), sección «Cómo correrlo». Se compila el frontend, se instala el backend y se arranca el servidor. Después se abre <http://127.0.0.1:8010>. |
| 2 | **Modelo de priorización:** variables, pesos, rangos de nivel y justificación, con archivo de resultados | [docs/modelo.md](docs/modelo.md), secciones 1 a 5. Resultados en [entregables/resultados_priorizacion.csv](entregables/resultados_priorizacion.csv), con las columnas `id_inmueble, puntaje, nivel, posicion` y otras de contexto. |
| 3 | **Plan de intervención por zona:** medida, inmuebles y personas cubiertos, orden, justificación y meta | [docs/modelo.md](docs/modelo.md), sección 6. Plan de la regla, reproducible sin IA, en [entregables/plan_por_zona.csv](entregables/plan_por_zona.csv), con sus metas en [entregables/indicadores.json](entregables/indicadores.json). El plan que muestra la app, con las decisiones de QVAC, está en [entregables/plan_por_zona_qvac.csv](entregables/plan_por_zona_qvac.csv). En la app, pestaña «Plan por zona». |
| 4 | **Documento de integración:** máximo 3 páginas | [docs/integracion.pdf](docs/integracion.pdf), de 3 páginas, con su fuente en [docs/integracion.md](docs/integracion.md). Cubre catastro, SISBÉN, POT, emergencias, formatos, actualización, notificación y protección de datos. |
| 5 | **Pitch:** 5 minutos con demo en vivo y 5 de preguntas | [docs/pitch.md](docs/pitch.md): guion con los clics de la demo y las respuestas a las preguntas probables. |

## Las tres vistas del prototipo

| Vista | Dirección | Clave de demostración | Para qué |
|---|---|---|---|
| Ciudadanía | `/` | sin clave | Avisos por lugar antes de que llueva, «Explícamelo fácil», reportes con foto o voz. Solo muestra totales por zona. |
| Alcaldía | `/alcaldia` | `previene-demo-2026` | Mapa, priorización, plan por zona creado por QVAC, alertas por lluvia y auditoría (limpieza de datos y bitácora). |
| Campo | `/campo` | `campo-demo-2026`, más el nombre de quien entra | Recibe los planes que envía la alcaldía, marca cada acción (pendiente, en curso, hecha o bloqueada) con nota y foto, y registra visitas. |

Las claves son valores de prueba. En producción se cambian con variables de entorno (ver README).

## Cifras principales

**Datos:**
- 915 registros leídos y 910 válidos, con 14 correcciones y 37 vacíos marcados, sin inventar;
- 1.220 hogares y 4.560 personas.

**Riesgo hoy:**
- 72 inmuebles críticos con 595 personas;
- entre ellas, 124 menores de 5 años, 84 adultos mayores y 12 personas con discapacidad.

**Meta de los dos planes:** los 72 inmuebles críticos y las 595 personas salen de riesgo crítico.

| | Plan con QVAC (el que muestra la app) | Plan de la regla (reproducible sin IA) |
|---|---|---|
| Inmuebles que bajan al menos un nivel | 273, con 1.783 personas | 299, con 1.926 personas |
| Riesgo medio | de 39,0 a 29,9 | de 39,0 a 29,5 |
| Inmuebles reubicados | 12 (ZI-02 y ZI-03) | 1 |
| Inversión | 11.526 millones | 9.796 millones |
| Limpieza de cauces | 955 millones al año | 1.685 millones al año |
| Costo a 10 años | unos 21.070 millones | unos 26.645 millones |

**QVAC, la IA local:**
- diseñó 39 opciones, de las cuales 24 pasaron las 5 reglas de seguridad;
- eligió en 9 de las 14 zonas;
- redactó los 14 planes de acción.

**Alerta por lluvia:**
- la regla avisó a tiempo la inundación del 16 de septiembre de 2026 en ZI-01;
- detectó 1 de 5 eventos, y el modelo explica por qué no detectó los otros 4.

## Verificación rápida

Los comandos se escriben desde `backend/`:

1. `.venv/Scripts/python -m pytest -q`: corre las 301 pruebas automáticas.
2. `.venv/Scripts/python -m scripts.generar_entregables --sin-qvac`: vuelve a generar `entregables/` con el plan de la regla. Sin `--sin-qvac` usa las decisiones de QVAC guardadas en `backend/reportes/plan_qvac.json`, que son las de `plan_por_zona_qvac.csv`.
3. Con el servidor arrancado, <http://127.0.0.1:8010/docs> muestra la API documentada (OpenAPI).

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
- **Alertas tempranas y notificaciones** (`backend/app/alertas_notificaciones.py`): alertas en tres niveles (preventiva, emergencia y normalización) por lluvia en vivo, reporte ciudadano validado, evento crítico confirmado en campo o envío manual de la alcaldía.
  - El SMS sale por Vonage solo a hogares con `acepta_notificaciones = True`, primero los de riesgo crítico. En la demo va 1 SMS real a un número de prueba (`VONAGE_TEST_PHONE` en `backend/.env`) y el resto queda simulado y auditado.
  - Antes de enviar, la alcaldía ve el texto exacto del SMS. Cada despacho queda en «Auditoría».
  - En la app ciudadana, la campana «Alertas» muestra las alertas de los lugares guardados, y al tocar una se abre la ruta segura al refugio.
- **Pruebas**: 301 pasan (`pytest -q`).
