# Reporte de limpieza de datos

Fuente: `backend/data/reto` (datos sintéticos del reto). Fecha de corte del análisis: 2026-12-09.

- Filas leídas en inmuebles.csv: 915
- Inmuebles válidos después de limpiar: 910
- Hogares: 1220 · Personas: 4560
- Correcciones aplicadas: 14 · Excluidos: 0 · Vacíos marcados: 37

| Revisión | Casos | Qué se hizo | Ids |
|---|---:|---|---|
| Filas duplicadas | 5 | Se eliminó la copia y se conservó una fila. | INM-00210, INM-00122, INM-00739, INM-00033, INM-00307 |
| Mismo id con datos distintos | 0 | Se conservó la fila con la visita técnica más reciente. | — |
| Nombres escritos distinto (mayúsculas, espacios) | 6 | Se unificó con la escritura más frecuente del mismo nombre. (barrio: «ALTO BONITO» → «Alto Bonito» (1); barrio: «LA ESPERANZA» → «La Esperanza» (2); barrio: «LOMA VERDE» → «Loma Verde» (1); barrio: «VILLA DEL SOL» → «Villa del Sol» (1); barrio: «VILLA PARAÍSO» → «Villa Paraíso» (1)) | INM-00020, INM-00045, INM-00083, INM-00296, INM-00483, INM-00590 |
| Latitud y longitud invertidas | 3 | Se intercambiaron: así el punto cae en Barranquilla. | INM-00067, INM-00142, INM-00259 |
| Coordenadas vacías o fuera del área | 0 | Se excluyeron del análisis. | — |
| Material predominante vacío | 15 | No se rellena: el modelo usa un valor intermedio (0,5) y el inmueble entra a la lista de visitas técnicas para tomar el dato. | INM-00028, INM-00043, INM-00088, INM-00117, INM-00130, INM-00145, INM-00260, INM-00414, INM-00419, INM-00478, INM-00479, INM-00501 y 3 más |
| Estado estructural vacío | 22 | No se rellena: el modelo usa un valor intermedio (0,5) y el inmueble entra a la lista de visitas técnicas para tomar el dato. | INM-00020, INM-00150, INM-00185, INM-00249, INM-00318, INM-00339, INM-00353, INM-00378, INM-00380, INM-00407, INM-00417, INM-00528 y 10 más |
| Construcciones de 2026 (ocupación nueva) | 41 | Se marcan para vigilancia y control de la ocupación. (30 sin ninguna visita técnica; 21 en amenaza alta) | INM-00016, INM-00020, INM-00063, INM-00100, INM-00120, INM-00170, INM-00181, INM-00236, INM-00290, INM-00329, INM-00344, INM-00349 y 29 más |
| Hogares cuyo inmueble no existe o se excluyó | 0 | No entran al análisis. | — |
| Teléfonos sin enmascarar | 0 | Se enmascararon al cargar (solo quedan 3 primeros y 4 últimos dígitos). | — |
| Personas u hogares que no cuadran entre inmuebles y hogares | 0 | Se reporta; el modelo usa los conteos del inmueble. | — |
| Inmuebles con una zona que no está en el mapa | 0 | Se reporta; el inmueble se evalúa con su nivel de amenaza declarado. | — |
| Nivel de amenaza distinto al del polígono donde cae el punto | 7 | Se conserva el nivel declarado y se marca para verificar en campo (puede ser un punto en el borde). | INM-00056, INM-00065, INM-00422, INM-00481, INM-00704, INM-00844, INM-00860 |
| Eventos históricos con fecha posterior a la fecha de corte | 1 | Se conservan pero no cuentan en el historial de la zona (fecha de corte 2026-12-09). | EVT-0133 |

La limpieza no inventa datos: los vacíos se dejan vacíos, se marcan y el inmueble entra a la lista de visitas técnicas. El código está en `backend/app/carga.py`.
