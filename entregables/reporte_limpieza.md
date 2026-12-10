# Reporte de limpieza de datos

Fuente: `backend/data/entrega` (datos sintéticos del reto). Fecha de corte del análisis: 2026-12-09.

- Filas leídas en inmuebles.csv: 915
- Inmuebles válidos después de limpiar: 910
- Hogares: 1220 · Personas: 4560
- Correcciones aplicadas: 160 · Excluidos: 0 · Vacíos marcados: 37

| Revisión | Casos | Qué se hizo | Ids |
|---|---:|---|---|
| Filas duplicadas | 5 | Se eliminó la copia y se conservó una fila (D1). | INM-00033, INM-00122, INM-00210, INM-00307, INM-00739 |
| Latitud y longitud invertidas | 3 | Se intercambiaron: así el punto cae en Barranquilla (D2). | INM-00067, INM-00259, INM-00142 |
| Barrios escritos distinto (mayúsculas) | 6 | Se unificaron con la escritura correcta (D3). (LA ESPERANZA: 2; VILLA DEL SOL: 1; VILLA PARAÍSO: 1; ALTO BONITO: 1; LOMA VERDE: 1) | — |
| Material predominante vacío | 15 | Queda «Sin dato»: el modelo usa un valor declarado (0,65) y el inmueble entra a visitas técnicas (D4). | INM-00414, INM-00772, INM-00478, INM-00130, INM-00260, INM-00117, INM-00088, INM-00145, INM-00516, INM-00479, INM-00545, INM-00028 y 3 más |
| Estado estructural vacío | 22 | Queda «Sin dato»: el modelo usa un valor declarado (0,7) y el inmueble entra a visitas técnicas (D4). | INM-00020, INM-00318, INM-00380, INM-00249, INM-00528, INM-00339, INM-00378, INM-00353, INM-00830, INM-00769, INM-00150, INM-00840 y 10 más |
| Inmuebles sin hogares registrados | 23 | Se marcan: exposición mínima y vulnerabilidad social de referencia (mediana) (D6). | INM-00614, INM-00016, INM-00175, INM-00246, INM-00485, INM-00865, INM-00319, INM-00799, INM-00704, INM-00060, INM-00176, INM-00496 y 11 más |
| Construcciones de 2026 (ocupación nueva) | 41 | Se marcan para vigilancia y control de la ocupación (D7). (30 sin ninguna visita técnica) | INM-00443, INM-00410, INM-00020, INM-00329, INM-00440, INM-00621, INM-00758, INM-00290, INM-00777, INM-00414, INM-00831, INM-00745 y 29 más |
| Eventos históricos con fecha posterior a la fecha de corte | 1 | No cuentan en el historial de la zona (D8). | EVT-0133 |
| Nivel de amenaza distinto al del polígono donde cae el punto | 7 | Se marcan para verificar en campo (D10). | INM-00056, INM-00844, INM-00065, INM-00481, INM-00422, INM-00860, INM-00704 |
| Nivel de amenaza corregido | 2 | El polígono y la variable física contradicen el dato: se ajustó el nivel (D10). (un inmueble: nivel media->alta (polígono y variable física contradicen el dato); un inmueble: nivel media->baja (polígono y variable física contradicen el dato)) | INM-00844, INM-00860 |
| Hogares con jefe de 60+ años sin adultos mayores | 144 | Se corrigió a 1 adulto mayor en el hogar (D11). | INM-00786, INM-00352, INM-00430, INM-00550, INM-00410, INM-00548, INM-00197, INM-00498, INM-00405, INM-00245, INM-00081, INM-00414 y 129 más |
| Visita técnica de hace más de 3 años | 97 | Se marca para nueva visita (D12). | INM-00430, INM-00315, INM-00154, INM-00084, INM-00674, INM-00475, INM-00414, INM-00731, INM-00741, INM-00010, INM-00229, INM-00380 y 85 más |
| Menos de 6 m² por persona | 113 | Se marca; suma en la vulnerabilidad social (D12). | INM-00473, INM-00352, INM-00291, INM-00443, INM-00430, INM-00550, INM-00410, INM-00329, INM-00087, INM-00144, INM-00493, INM-00098 y 101 más |
| Dirección que no coincide con la coordenada | 906 | Se usa direccion_aprox de la entrega, derivada de la coordenada; la dirección original queda como referencia en la ficha (D14). (Solo 4 de 910 direcciones quedan a 300 m o menos de su calle y carrera) | INM-00473, INM-00786, INM-00352, INM-00291, INM-00483, INM-00066, INM-00443, INM-00430, INM-00062, INM-00539, INM-00773, INM-00550 y 894 más |
| Teléfonos sin enmascarar | 0 | Se enmascararon al cargar (solo quedan 3 primeros y 4 últimos dígitos). | — |

La limpieza no inventa datos: los vacíos se dejan vacíos, se marcan y el inmueble entra a la lista de visitas técnicas. El código está en `backend/app/carga.py`.
