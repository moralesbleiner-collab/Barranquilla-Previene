# Datos reales: qué existe y cómo se usa

Revisión del 07/12/2026. Se leyeron páginas y metadatos de las capas, y se pidieron conteos. **No se descargaron datos.**

Marcas usadas:
- **[V]:** verificado aquí, leyendo los metadatos de la capa;
- **[B]:** visto durante la búsqueda, sin verificación propia.

## Resumen

| Insumo | ¿Hay dato real público? | Fuente principal |
|---|---|---|
| Amenaza por inundación | **Sí** [V] | Alcaldía, estudio 2024 (Decretos 212 de 2014 y 0893 de 2024) |
| Amenaza por deslizamiento | **Sí** [V] | Alcaldía, amenaza por remoción en masa, estudio 2024 |
| Amenaza por incendio de cobertura vegetal | **No** se encontró capa oficial para Barranquilla | Pedirla a la Oficina de Gestión del Riesgo o a la CRA |
| Inmuebles | **Sí, parcial** [V] | Catastro 2025: pisos y año de construcción. Sin material, estado ni uso |
| Zonas del plan (barrios) | **Sí** [V] | 189 barrios del Distrito, con localidad |
| Hogares | **Solo agregados** | DANE: censo 2018 por manzana [B]. Sisbén: solo agregado y por solicitud |

## 1. Capas de la Alcaldía de Barranquilla (ArcGIS Online)

Todas están en `https://services3.arcgis.com/oGYAc07w6wsvgUYr/ArcGIS/rest/services/`. Se consultan con la API REST de ArcGIS (`/query?f=geojson&outSR=4326`).

| Capa | Registros | Campos útiles | Notas |
|---|---|---|---|
| `completa_AMENAZA_INUNDACIÓN_ESTUDIO_2024` [V] | 11.063 polígonos: 3.142 alta, 6.998 media, 923 baja | `NIVEL`; `zona` (decreto de origen); `PROFUNDIDA` | Editada en junio de 2025 |
| `completa_AMENAZA_POR_REMOCION_ESTUDIO_2024` [V] | 36.428 polígonos: 217 muy alta, 5.944 alta, 24.155 media, 6.091 baja, 21 licuefacción | `Amenaza`, `zona` | «Muy alta» se toma como alta; la licuefacción se descarta porque es un fenómeno sísmico |
| `Barrios_Distrito_BAQ` [V] | 189 | `NOMBRE`, `LOCALIDAD`, `PIEZA_URBA` | Editada en junio de 2025 |
| `Catastro25` → `Construcciones_0125` [V] | 291.182 (226.516 convencionales) | `numero_pis`, `anio_const`, `tipo_const`, `area_const` | Editada en enero de 2026 |

**Licencia.** Ninguna capa declara licencia: el campo `copyrightText` está vacío. Hay que citar a la «Alcaldía Distrital de Barranquilla» y **confirmar con los organizadores o con la Alcaldía** antes de mostrar los resultados en público.

**Lo que estas capas no traen:**
- material de muros;
- estado de la estructura;
- ocupación informal;
- uso del predio;
- hogares.

La herramienta deja esos campos como **dato faltante** (0,5, marcado). Con esos datos, el puntaje depende sobre todo de la amenaza y del número de pisos. La app lo advierte con el aviso «Datos oficiales parciales».

**Las construcciones «No_Convencional» no se usan.** En el catastro son tanques, cubiertas o galpones, no viviendas precarias. Usarlas como indicio de precariedad sería un error.

### Cómo cargarlas

```bash
cd backend
python scripts/importar_alcaldia.py --contar              # solo conteos, no descarga datos
python scripts/importar_alcaldia.py --salida data/alcaldia --niveles alta,media
PREVIENE_DATOS=data/alcaldia python -m uvicorn app.main:app --port 8010
```

El importador hace tres cosas:
1. Descarga las amenazas simplificadas a unos 3 m.
2. Descarga solo los **centroides** de las construcciones convencionales.
3. Cruza los datos en el equipo con un índice espacial.

La descarga estimada es de **unos 37 MB en unas 300 consultas**, con una pausa entre una y otra.

## 2. Hogares: qué es público y qué no

- **DANE, censo 2018 por manzana** (MGN integrado con el CNPV) [B]:
  - trae personas, hogares, viviendas y edades por decenios;
  - no permite el corte exacto de menores de 5 ni de mayores de 65 (hay que estimarlo);
  - no trae discapacidad ni material de paredes;
  - se descarga del geoportal del DANE, con atribución.
  - Uso propuesto: repartir los totales de la manzana entre sus construcciones y marcar el resultado como **«estimado agregado, no hogar real»**.
- **Microdatos anonimizados del CNPV 2018** [B]:
  - traen material de paredes y discapacidad (preguntas del Grupo de Washington);
  - prohíben identificar personas (Ley 79 de 1993).
- **Índice de pobreza multidimensional por manzana** [B]: solo hay un visor en el geoportal del DANE, sin descarga.
- **Sisbén IV:**
  - los registros individuales **no son públicos** (Ley 1581 de 2012);
  - lo que se puede pedir son conteos por grupo (A/B/C/D) por barrio o manzana, a la oficina del Sisbén del Distrito.

### ⚠ Capa con datos personales expuesta

La búsqueda encontró que la capa `Viviendas_Sisben` del mismo ArcGIS es pública. Según su esquema, tiene un punto por vivienda con dirección, coordenadas, personas, grupo Sisbén, discapacidad, mayores y niños. Solo se leyó el esquema, ningún registro.

**No se debe usar ni descargar.** El importador la bloquea en el código. Lo correcto es avisar a la Alcaldía (protección de datos, Ley 1581 de 2012) y, si aplica, a los organizadores.

## 3. Para calibrar los pesos: emergencias históricas

UNGRD, «Emergencias UNGRD», en datos.gov.co [B]:
- conjuntos `wwkg-r6te` (2019–2022), `rgre-6ak4` (2023–2024) y `2343-nuqp` (2025 en adelante, con coordenadas);
- licencia CC BY-SA 4.0.

Para Barranquilla hay pocos eventos: unas 10 inundaciones, 3 movimientos en masa y 4 incendios de cobertura vegetal. Alcanzan para **validar** que las zonas de mayor riesgo coinciden con los eventos, no para ajustar pesos con estadística.

## 4. Pedir datos por derecho de petición

Una solicitud de información pública (Ley 1712 de 2014 y Ley 1755 de 2015) tiene **10 días hábiles** de plazo. No llega antes del 9 de diciembre, pero sirve para la versión posterior al hackathon.

## 5. Qué pedir a los organizadores del hackathon

1. Confirmar que se pueden usar las capas públicas de la Alcaldía, y con qué licencia.
2. Un extracto **anonimizado** del catastro alfanumérico de las zonas de amenaza: destino, uso, material y estado.
3. Conteos del Sisbén por barrio o manzana (no registros individuales).
4. Una capa oficial de amenaza por incendio de cobertura vegetal, si existe.
5. El registro de emergencias georreferenciado del Distrito, para validar.
6. Un canal para reportar la exposición de la capa `Viviendas_Sisben`.

Si entregan sus propios archivos, `scripts/validar_datos.py <carpeta> --qvac --guardar` sugiere, con QVAC local, a qué campo corresponde cada columna desconocida. El resultado queda en `columnas.json` para que una persona lo revise.
