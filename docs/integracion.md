# Documento de integración — Barranquilla Previene

Entregable 4 del reto: cómo se conecta con los sistemas del Distrito, en qué formatos, cómo se actualiza, cómo notifica y cómo protege los datos personales.

## 1. Arquitectura

Un servidor FastAPI (Python) lee archivos estándar, calcula el riesgo y el plan, y expone una **API REST con documentación OpenAPI** (`/docs`, `/openapi.json`). Encima corren tres interfaces web (React):
- la **app ciudadana** (`/`, pública);
- el **panel de la alcaldía** (`/alcaldia`, con clave);
- la **vista de campo** (`/campo`, con otra clave).

La operación (visitas, bitácora, reportes, seguimiento en campo) va en SQLite. La IA (QVAC, Qwen3 1,7B) corre **en el mismo servidor**. No hay licencias ni nube obligatoria.

## 2. Conexión con los sistemas del Distrito

| Sistema | Qué aporta | Cómo se conecta | Llave |
|---|---|---|---|
| **Catastro** | Inmuebles: pisos, año, área, destino | Capa `Catastro25 → Construcciones_0125` del ArcGIS Online de la Alcaldía, consultada por su API REST (`/query?f=geojson&outSR=4326`) y cruzada por punto en polígono. Material, estado y ocupación se completan con las visitas de campo | `codigo_predial` |
| **SISBÉN IV** | Grupo A–D por hogar | **Solo por convenio**, solo para hogares en zonas de amenaza y solo el campo `grupo_sisben`. Sin convenio, conteos agregados por barrio | `id_hogar` ↔ `codigo_predial` |
| **POT / gestión del riesgo** | Zonas de amenaza | Capas oficiales del estudio 2024 (inundación: Decretos 212 de 2014 y 0893 de 2024; remoción en masa), cargadas en GeoJSON como `zonas_amenaza.geojson`. La capa de incendio de cobertura vegetal hay que pedirla a la Oficina de Gestión del Riesgo o a la CRA | `id_zona` |
| **Atención de emergencias** | Eventos y alertas oficiales | El registro de eventos (UNGRD, Bomberos, Defensa Civil) alimenta `eventos_historicos.csv` y el factor de historial. Una alerta oficial (IDEAM, Oficina de Gestión del Riesgo) es lo único que pone un aviso ciudadano en rojo. La app remite siempre a la línea **123** | `id_zona`, fecha |
| **Pluviómetros** | Lluvia horaria | Cada estación se asocia a sus zonas (`estaciones_lluvia.csv`); basta un CSV o una API con `id_estacion, fecha_hora, lluvia_mm` | `id_estacion` |

En el mismo ArcGIS aparece pública la capa `Viviendas_Sisben`, con datos de cada vivienda. **No se usa ni se descarga**, y recomendamos restringirla.

## 3. Formatos y estándares

- **Geometrías:** GeoJSON en EPSG:4326 (WGS84).
- **Tablas de entrada:** CSV UTF-8 con las columnas del diccionario de datos del reto. Si falta una columna, el cargador falla y dice cuál; no adivina.
- **Resultados** (`entregables/`):
  - `resultados_priorizacion.csv` (`id_inmueble`, puntaje, nivel, posición…);
  - `plan_por_zona.csv`;
  - `alertas_lluvia.csv`;
  - `indicadores.json`;
  - `reporte_limpieza.md`.
- **Servicios:** API REST con JSON y OpenAPI 3. Las rutas se agrupan por rol:
  - **públicas, solo agregados:** `/api/publico/*`, `/api/ciudadano/*`, `/api/avisos/*`, `/api/lluvia/*`, `/api/amenazas`, `/api/reportes`;
  - **de la alcaldía:** `/api/funcionario/*`, por ejemplo `priorizacion.csv` con filtros, `plan.csv`, envío de planes a campo y bitácora;
  - **de campo:** `/api/campo/*`, con planes enviados, estado de cada acción y visitas.
- **Autenticación:** `POST /api/sesion` con la clave del rol, que devuelve un token en la cabecera `Authorization: Bearer`, nunca en la URL. La sesión dura 8 horas.

## 4. Actualización de datos

| Qué | Cómo | Frecuencia |
|---|---|---|
| Inventario, hogares, zonas | Reemplazar los archivos (o apuntar `PREVIENE_DATOS` a otra carpeta) y reiniciar. La limpieza corre en cada carga y deja su reporte | Catastro anual; SISBÉN semestral (convenio); zonas cuando cambie el POT |
| Visitas de campo | El equipo de campo las registra desde el celular; el dato observado reemplaza al del archivo y el riesgo, la priorización y el plan **se recalculan al instante** | Continua |
| Avance del plan | Campo marca cada acción como pendiente, en curso, hecha (con evidencia) o bloqueada; la alcaldía lo ve al momento | Continua |
| Lluvia y pronóstico | Archivo o API de las estaciones; pronóstico de Open-Meteo para los avisos ciudadanos | Horaria |
| Eventos | Registro de emergencias | Mensual |
| Arroyos (OpenStreetMap) | `python -m scripts.importar_arroyos_osm` | Trimestral |
| Entregables | `python -m scripts.generar_entregables` | Con cada carga |

## 5. Canales de notificación

| Mensaje | A quién | Regla |
|---|---|---|
| **Alerta general de zona** | Toda la zona: perifoneo, redes, app ciudadana | Sin restricción: no identifica a nadie |
| **Mensaje directo** | Hogares con `acepta_notificaciones = True` (992 de 1.220 en la muestra) | Por su canal (WhatsApp, SMS, llamada o visita); primero los inmuebles críticos con más personas vulnerables |
| **Visita** | Hogares sin consentimiento en inmuebles críticos | Alerta general más visita |
| **Aviso en la app** (Web Push) | Quien guardó sus lugares en el celular | Verde, amarillo, naranja, rojo o gris. El servidor guarda solo celdas de ~2 km, no la ubicación ni el teléfono |

En el prototipo los mensajes a hogares son **simulados** y la pantalla lo dice. En producción se conectan a la pasarela de SMS o WhatsApp Business del Distrito en un solo punto: `simular_notificaciones` en `backend/app/lluvia.py`.

## 6. Protección de datos personales (Ley 1581 de 2012)

| Principio | Cómo se cumple |
|---|---|
| **Minimización** | No se cargan el sexo ni la edad del jefe de hogar. La alcaldía ve de cada hogar solo conteos, grupo SISBÉN, tenencia, canal, consentimiento y teléfono enmascarado. Campo no ve datos de hogares, solo cuántas personas viven |
| **Acceso por roles** | **Público:** agregados por zona o barrio, con los conteos de 1 a 4 ocultos. **Alcaldía** y **campo:** cada uno con su clave. Pruebas automáticas verifican que ninguna ruta pública devuelve ids de inmuebles, de hogares ni teléfonos |
| **Trazabilidad** | Bitácora de cada ficha abierta, exportación, visita, envío a campo, cambio de estado y notificación, con fecha, rol y, en campo, el nombre de la persona. Se consulta en la pestaña «Auditoría» |
| **Finalidad y consentimiento** | Los mensajes directos solo van a quien aceptó; los demás reciben la alerta general |
| **Lo que escriben las personas** | En reportes y notas se borran celulares, fijos, correos y cédulas antes de guardar. Las fotos se redibujan en el celular y el servidor les vuelve a quitar GPS, modelo y fecha |
| **Sin terceros** | QVAC corre en el servidor de la alcaldía: ningún dato de hogares sale a servicios externos. Open-Meteo solo recibe celdas de ~2 km. Los lugares del ciudadano se guardan en su celular |

## 7. Costo, mantenimiento y fuentes

- **Infraestructura:** un servidor (el prototipo corre en un portátil, con QVAC) y un perfil técnico a tiempo parcial.
- **Cambios sin reentrenar:** el modelo y las reglas del plan son pesos y costos declarados en `modelo.py` y `plan.py`, cubiertos por 166 pruebas automáticas.
- **Escala:** cargar y calcular los 910 inmuebles toma unos 0,2 s. Para toda la ciudad basta calcular las construcciones en zonas de amenaza, o pasar a PostGIS sin cambiar la API.
- **Fuentes y licencias:** OpenStreetMap (ODbL 1.0) y Open-Meteo (CC BY 4.0). Las capas de ArcGIS de la Alcaldía no declaran licencia; hay que confirmar su uso. Los datos del reto son sintéticos.
