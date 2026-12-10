# Motor de Rutas Seguras (SafeRoutingEngine)

Cómo funciona por dentro el generador de rutas seguras de **Barranquilla Previene**, el mismo para la vista de la **Alcaldía** y la **Ciudadana**.

Revisión del 09/12/2026. Cada cifra de este documento sale del código vigente:

| Pieza | Archivo |
|---|---|
| Núcleo del motor | `backend/app/ruta_segura.py` |
| Proveedores de rutas (Google, Mapbox) | `backend/app/proveedores_rutas.py`, `backend/app/rutas_mapbox.py` |
| Anclaje a la calle | `backend/app/red_peatonal.py` |
| Endpoints | `backend/app/rutas_ayuda.py` |
| Mapa (interfaz) | `frontend/src/maps/MapProvider.ts` |
| Búsqueda y rutas (interfaz) | `frontend/src/maps/RoutingProvider.ts` |
| Panel «Ruta segura» | `frontend/src/ciudadano/RutaSegura.tsx` |
| Tests | `backend/tests/test_ruta_segura.py`, `test_google.py`, `test_ayuda.py`, `test_ciudadano.py` |

Si cambias una constante en el código, actualiza la tabla correspondiente aquí.

---

## 1. ¿Qué es y en qué se diferencia de un GPS normal?

Un GPS normal responde **«¿cuál es el camino más rápido?»**. El motor de Barranquilla Previene responde **«¿cuál es el camino que no me pone en peligro?»**.

- **No inventa calles ni traza líneas rectas.** Las rutas son las reales de **Google Maps Platform** (Routes API). Si Google no responde, se pasa sin avisar a **Mapbox**. Sin conexión con ninguno, se usa un respaldo con las calles de OpenStreetMap.
- **Audita cada ruta antes de mostrarla.** Cruza su trazado con:
  - el **estado del clima** en el origen (¿llueve sobre el umbral o hay alerta?);
  - los **arroyos**: a cielo abierto o canalizados;
  - las **zonas de amenaza** del reto;
  - los **reportes ciudadanos activos** sobre la vía.
- **Reordena las opciones.** La primera ruta es la de menos riesgo, no necesariamente la más corta.

> Ejemplo en Barranquilla: en un aguacero, Waze puede mandarte por la calle 84 porque es 3 minutos más rápida. Si esa calle cruza un arroyo a cielo abierto, el motor propone primero la que pasa por un puente, aunque tarde un poco más.

El motor **no guarda** el origen ni el destino. Se envían al proveedor solo para calcular la ruta. De los reportes que afectan una ruta devuelve solo lo necesario para dibujarlos sobre ella: tipo, estado, hora y punto, con un identificador opaco. Nunca devuelve la descripción, las fotos ni el código de seguimiento.

---

## 2. Arquitectura desacoplada

La interfaz nunca habla directamente con Google ni con Mapbox. Usa dos «enchufes» (patrón *Adapter*), y todas las rutas pasan por un único núcleo en el servidor.

```mermaid
flowchart TD
    subgraph UI["Interfaz (navegador)"]
        ALC["Vista Alcaldía<br/>ficha del inmueble"]
        CIU["Vista Ciudadana<br/>Ruta segura · ¿A dónde ir?"]
        MP["MapProvider.ts<br/>dibuja el mapa"]
        RP["RoutingProvider.ts<br/>búsqueda y rutas"]
    end

    ALC --> MP
    CIU --> MP
    CIU --> RP
    MP -->|"Google Maps JS"| GM["GoogleMapAdapter"]
    MP -.->|"si Google falla"| MB["AtlasController (Mapbox GL)"]
    MB -.->|"sin token"| LF["Leaflet"]

    RP -->|"POST /api/publico/ruta-segura"| API
    ALC -->|"GET /api/funcionario/ayuda/inmuebles/{id}"| API
    CIU -->|"GET /api/publico/ayuda/cerca"| API

    subgraph SRV["Servidor (FastAPI)"]
        API["rutas_ayuda.py"]
        MOTOR["SafeRoutingEngine<br/>ruta_segura.MotorRutaSegura"]
        ANC["red_peatonal.py<br/>anclaje a la calle"]
        PROV["proveedores_rutas.py<br/>ConRespaldo"]
        G["GoogleRutas<br/>Routes API"]
        M["MapboxRutas<br/>Directions API"]
        LOC["ruta_local<br/>Dijkstra OSM"]
    end

    API --> MOTOR
    MOTOR --> ANC
    MOTOR --> PROV
    PROV --> G
    PROV -.->|"sin cuota, sin clave o sin respuesta"| M
    MOTOR -.->|"ningún proveedor responde"| LOC

    subgraph DATOS["Datos que alimentan cada cálculo"]
        Z["data/reto/zonas_amenaza.geojson<br/>28 zonas (14 alta, 14 media)<br/>+ 7 cauces del reto"]
        A["data/arroyos/arroyos.geojson<br/>133 tramos OSM"]
        C["data/ayuda/calles.json<br/>red de calles OSM"]
        CL["Estado del clima<br/>(lluvia, umbral, alertas)"]
        R["Base de reportes ciudadanos"]
    end

    Z --> MOTOR
    A --> MOTOR
    C --> ANC
    CL -->|"modo emergencia o preventivo"| API
    R --> MOTOR
```

| Capa | Qué hace | Si falla… |
|---|---|---|
| `MapProvider` (`montarMapa`) | Dibuja el mapa con Google Maps JavaScript API. | Pasa en silencio a Mapbox GL. Sin token de Mapbox, a Leaflet. |
| `RoutingProvider` (`routingAdapter`) | Autocompletado de direcciones y pedido de rutas al servidor. | Google Places → Mapbox. Las rutas siempre salen del servidor. |
| `ConRespaldo` (servidor) | Pide la ruta a Google y, si no responde, a Mapbox. | Error de cuota o de acceso: Google queda en pausa **600 s (10 min)**. Espera máxima por petición: **6 s**. |
| `SafeRoutingEngine` | Ancla los pines, evalúa, puntúa, filtra y ordena. | Sin rutas del proveedor: ruta a pie local por OpenStreetMap. |

**De dónde sale cada dato:**

- **Arroyos.** No existe un archivo `cauces.geojson`. Se unen dos fuentes:
  - `data/arroyos/arroyos.geojson` (OpenStreetMap): 29 tramos de canal abierto, 34 subterráneos y 70 sin dato de canal. «Sin dato» se trata como **a cielo abierto**, por precaución.
  - Los 7 cauces de `zonas_amenaza.geojson`, que también cuentan como **a cielo abierto**.
- **Reportes.** Son los de la base de reportes ciudadanos. Solo cuentan los **vigentes**, según la regla única de `backend/app/vigencia_reportes.py` (ver §4.3). El mapa de la Alcaldía usa la misma regla para pintar un reporte como activo.
- **Clima.** Se evalúa en el origen de la ruta en cada consulta (ver §4).

**Caché.** El motor guarda hasta **500** respuestas crudas del proveedor (las líneas y los tiempos). La **puntuación no se guarda**: se recalcula en cada consulta con los reportes y el clima de ese momento.

---

## 3. Reglas de limpieza y precisión antes de calcular

### 3.1 Origen dentro de Barranquilla y pegado a una calle (*snapping* ortogonal)

1. **Dentro del área.** El origen y el destino deben estar en la caja del área metropolitana: longitud −74,95 a −74,70 y latitud 10,85 a 11,12. Si no, el servidor responde **422**. El GPS del celular se valida además con una caja más estrecha en el navegador: −74,88 a −74,75 y 10,90 a 11,06.
2. **A menos de 150 m de una calle** (`MAX_ANCLA_M = 150`). Cada pin se proyecta en **ángulo recto** sobre el tramo de calle más cercano. En la vista ciudadana, un origen a más de 150 m de toda calle se rechaza con el mensaje «El origen no está cerca de ninguna calle (¿río, puerto o un predio cerrado?)». No hay un mapa del río Magdalena: lo que deja fuera el río, el puerto y los lotes cerrados es esta regla de los 150 m.
3. **Solo calles de barrio.** Para anclar se usan las vías residenciales, terciarias, secundarias, primarias, peatonales, `living_street`, `unclassified`, `road` y sus enlaces. **Nunca** se ancla a:
   - vías rápidas (`trunk`, `motorway`): la **Vía 40** y la **Avenida Circunvalar**;
   - vías de servicio internas (bodegas, bases, conjuntos);
   - senderos.
4. **Línea exacta.** El punto anclado es el que se envía al proveedor. La línea dibujada empieza **exactamente** en el pin, baja en ángulo recto a la calle, sigue la ruta real y termina exactamente en el pin de destino.

> Ejemplo: alguien marca su casa en mitad de una manzana de Rebolo. El pin cae dentro del predio, y Mapbox, por su cuenta, a veces lo pegaba a un sendero interno al otro lado de la Circunvalar. El motor proyecta el pin a la calle del barrio, a 25 m, y solo envía ese punto.

### 3.2 Cero *waypoints* artificiales

- Al proveedor se le envían **solo dos puntos**, origen y destino, y se piden alternativas:
  - Google: `computeAlternativeRoutes: true`;
  - Mapbox: `alternatives=true`.
- **No se agregan puntos intermedios.** Un punto intermedio inventado obliga a la ruta a pasar por él y produce vueltas en «U» o desvíos absurdos por la Vía 40.
- Se muestran como máximo **3 rutas** (`MAX_RUTAS = 3`).
- Se descartan las alternativas **demasiado largas**: más de 1,8 veces la más corta, salvo que la diferencia sea menor de 500 m (`LARGO_MAX = 1.8`, `LARGO_EXTRA_M = 500`).

| Más corta | Largo máximo aceptado para una alternativa |
|---|---|
| 400 m | 900 m (gana la regla de +500 m) |
| 2 km | 3,6 km (gana la regla de ×1,8) |

### 3.3 Modo por defecto y refugios

**Modo que abre el panel** (`perfilPorDefecto`, `RutaSegura.tsx`):

| Destino | Modo por defecto |
|---|---|
| Refugio elegido de «Refugios seguros», propuesto en una evacuación o tocado en «¿A dónde ir?», a **≤ 1,2 km** en línea recta | **A pie** |
| Refugio a más de 1,2 km | **En carro** |
| Cualquier otro destino (dirección, lugar buscado, punto en el mapa) | **En carro** |
| Ruta abierta desde «¿A dónde ir?» (Inicio) | **A pie** siempre: la lista muestra tiempos caminando |

Si la persona cambia el modo, se respeta hasta que cambie el origen o el destino. La ficha de la Alcaldía calcula siempre **a pie** (evacuación).

**Qué refugios se proponen** (`refugios_cercanos`):

- Solo puntos **fuera de toda zona de amenaza** que contenga ese lugar.
- Solo de estas categorías: hospital, clínica, colegio, policía, bomberos, centro comunitario, albergue, refugio y punto de encuentro.
- **Regla de la vía rápida.** Si el trayecto recto hasta un refugio **cruza la Vía 40 o la Circunvalar**, se descarta cuando hay otro refugio **del mismo lado** a una distancia de hasta el doble, o hasta 800 m más (`DESVIO_VIA_RAPIDA_M = 800`). Cruzar una vía rápida a pie obliga a buscar un puente o un semáforo; el refugio de este lado suele quedar más cerca caminando.
- Los 3 primeros de esa lista son los que se muestran.

| Vista | Zonas que excluyen un refugio | Orden |
|---|---|---|
| Ciudadana: «Refugios seguros» del panel Ruta segura | Todas las zonas de amenaza | Línea recta |
| Ciudadana: «¿A dónde ir?» (Inicio) | Todas las zonas de amenaza | **Distancia caminada real** del motor |
| Alcaldía: ficha del inmueble | Solo las zonas del **tipo de amenaza del inmueble** | Distancia; se recomienda la ruta de **menos puntos de riesgo** |

### 3.4 Protección contra reportes falsos

Un reporte activo empeora las rutas de **todas** las personas que pasen por ahí. Por eso:

- Para enviar un reporte hay que estar a **≤ 100 m** del lugar reportado (`RADIO_REPORTE_MAX_M = 100`).
- El celular envía su ubicación GPS real. El servidor la compara con el punto del reporte y responde **400** si está más lejos o si falta el GPS. Esa ubicación no se guarda.
- En el navegador se dibuja el círculo de 100 m, y el botón de enviar se bloquea fuera de él.
- Los funcionarios pueden marcar un reporte como `atendido` o `descartado`. Desde la siguiente consulta deja de afectar las rutas.

---

## 4. Sistema de puntuación

> **Aclaración importante: no es una nota sobre 100.** El motor suma **puntos de riesgo** (penalización): **menos puntos = ruta más segura**. La cifra no tiene tope; una ruta de 6 km parte de 600 puntos solo por su largo. Esa cifra se devuelve en el campo `puntos` de cada ruta.

### 4.1 ¿Cuándo hay Modo Emergencia?

El modo se decide **en el origen**, en cada consulta (`_modo_ruta`, `main.py`):

- **Emergencia:** el aviso del origen está en **naranja o rojo**. Eso ocurre con:
  - lluvia sobre el umbral de la zona;
  - lluvia fuerte en una zona expuesta;
  - una alerta oficial naranja o roja.

  Vale con datos reales o con el **escenario simulado** de la demo.
- **Preventivo (seco):** en cualquier otro caso. También si el pronóstico no responde: nunca se bloquea una ruta por falta de datos.

### 4.2 Tabla de pesos

| Factor | Cómo se mide | Emergencia | Preventivo (seco) |
|---|---|---|---|
| **Distancia** (base) | Largo total, incluido el tramo pin–calle | **+1 punto cada 10 m** | **+1 punto cada 10 m** |
| **Arroyo a cielo abierto** (o sin dato de canal, o cauce del reto) | Cada vez que la línea lo corta | **+70** por cruce | **+15** por cruce |
| **Arroyo canalizado o subterráneo** | Cada vez que la línea lo corta | **+10** por cruce | **+2** por cruce |
| **Reporte crítico activo** a ≤ 45 m de la ruta | Cada reporte | **+80** | **+80** |
| **Reporte medio activo** a ≤ 45 m de la ruta | Cada reporte | **+40** | **+40** |
| **Salir de la zona del origen** | Metros hasta salir de la zona donde empieza | **+0,15 por metro** | **+0,02 por metro** |
| **Metros en zona de amenaza alta** | Muestreo cada 10 m | **+0,08 por metro** | **+0,02 por metro** |
| **Metros en zona de amenaza media** | Muestreo cada 10 m | **+0,03 por metro** | **+0,005 por metro** |

Cómo leer la tabla:

- En seco, **cruzar un arroyo abierto «cuesta» lo mismo que 150 m más de camino**: el motor no te obliga a rodeos absurdos con las calles secas. En emergencia **cuesta como 700 m más**.
- Los reportes pesan **igual en los dos modos**: una calle inundada reportada es un peligro, llueva o no en ese momento.
- En las zonas de amenaza solo existen los niveles **alta** y **media**; no hay nivel «crítico». Si un punto está en varias zonas, cuenta la de **mayor nivel**.

### 4.3 Qué reportes cuentan y cuánto

El radio es de **45 m** (`RADIO_REPORTE_M = 45`) alrededor de cualquier punto de la ruta, muestreada cada 10 m.

| Botón en la app | Tipo interno | Categoría | Puntos | Demora |
|---|---|---|---|---|
| Arroyo peligroso | `encharcamiento` | Crítico | +80 | **+4 min** |
| Calle inundada | `encharcamiento` | Crítico | +80 | **+4 min** |
| Tierra, talud o muro que se mueve | `tierra` | Crítico | +80 | **+4 min** |
| Árbol o poste | `arbol` | Medio | +40 | **+2 min** |
| Quema / Humo | `humo` | Medio | +40 | **+2 min** |
| Grieta / Deslizamiento | `grieta` | — | **no cuenta** | — |
| Caño obstruido | `canal` | — | **no cuenta** | — |
| Otro | `otro` | — | **no cuenta** | — |

> **Ojo:** el botón «Grieta / Deslizamiento» crea reportes de tipo `grieta`, que hoy **no** afectan las rutas. Solo cuentan como socavación los reportes de tipo `tierra`; ese tipo lo asigna QVAC cuando la descripción habla de tierra, talud o muro que se mueve.

**Vigencia: una sola regla para el motor y los mapas** (`vigencia_reportes.py`). Un reporte cuenta solo si:

- su estado es `recibido` o `en_revision`. Los estados `atendido` y `descartado` no cuentan;
- no ha pasado su ventana desde que se creó:

| Tipo | Vigencia | Por qué |
|---|---|---|
| `encharcamiento` (calle inundada, arroyo) | 12 h | El agua baja en horas |
| `humo` | 12 h | Una quema se apaga |
| `arbol` | 48 h | Sigue en la vía hasta que lo retiran, pero no indefinidamente |
| `tierra` | 72 h | El terreno sigue inestable más tiempo |
| Cualquier otro | 72 h | — |

La bandeja de la Alcaldía recibe el campo `vigente` calculado con esta misma función, y el mapa solo hace titilar los reportes vigentes. Así nunca se penaliza una ruta con un reporte que el mapa no muestra como activo.

**Liberación automática.** Al marcar un reporte como `atendido` o `descartado` desde la Alcaldía, o al vencer su ventana, la vía queda libre en la siguiente consulta, sin esperar a que se borre la caché: la caché solo guarda las rutas crudas, no la puntuación.

**Reportes en la vía (`reportes_en_via`).** Cada ruta trae la lista de los reportes que la afectan. Cada uno lleva:

- `id`: identificador opaco `RV-…`, no el código de seguimiento;
- `categoria`: por ejemplo «Calle inundada», «Arroyo peligroso» o «Árbol o poste caído», tomada del botón que tocó la persona;
- `gravedad`, `lat`, `lng`, `minutos_extra`, `estado` y `creado_en`.

Mientras una ruta está elegida, el mapa dibuja esos reportes sobre ella, en Google, Mapbox o Leaflet, con su ícono y un halo de advertencia, **aunque la capa general de reportes esté apagada**. Pasa igual en la Ruta segura ciudadana y en la ruta de evacuación de la ficha de la Alcaldía. Al tocar el marcador aparece la etiqueta «Árbol o poste caído · hace 1 h · +2 min».

### 4.4 Etiqueta de la tarjeta (insignia)

Cada ruta muestra **una sola** insignia, por este orden de prioridad:

| Condición | Insignia | Color |
|---|---|---|
| Algún reporte crítico | ⚠️ Reporte activo en vía | coral |
| Cruza arroyos abiertos | ⚠️ Cruza N arroyo(s) | coral en emergencia, ámbar en seco |
| Algún reporte medio | ⚠️ N reporte(s) en la vía | ámbar |
| Ninguna de las anteriores | ✓ Sin arroyos abiertos · 0 reportes | verde |

Debajo puede aparecer un detalle, por ejemplo «Sale de la zona en 120 m» o «2 arroyos canalizados». Una ruta tiene **salida rápida** cuando sale de la zona del origen en ≤ 150 m y recorre ≤ 150 m en zona alta.

---

## 5. Cálculo de tiempos reales

$$\text{Tiempo total} = \underbrace{\text{Tiempo del proveedor}}_{\text{Google/Mapbox, con tráfico}} + \underbrace{\frac{\text{metros pin→calle}}{4\ \text{km/h}}}_{\text{tramo de salida}} + \underbrace{\text{Demora por reportes}}_{4\text{ o }2\text{ min cada uno}}$$

1. **Tiempo del proveedor.** No se recalcula con una velocidad fija.
   - **En carro:** Google pide `TRAFFIC_AWARE` sin hora de salida, así que la hora es «ahora». El tiempo es **con el tráfico actual**, y `staticDuration` da el mismo trayecto sin tráfico. Mapbox usa el perfil `driving-traffic`, y `duration_typical` hace de tiempo sin tráfico.
   - **A pie:** el tiempo caminando del proveedor.
   - **Sin proveedor:** la ruta local se calcula a **4 km/h**.
2. **Tramo de salida.** Los metros del pin a la calle se suman caminando a **4 km/h**, también en carro: hay que llegar a la calle. Por ejemplo, 30 m suman 27 s.
3. **Demora por reportes.** Se suman **240 s (+4 min)** por cada reporte crítico y **120 s (+2 min)** por cada reporte medio a ≤ 45 m de esa ruta.

La interfaz muestra los minutos totales, redondeados y como mínimo 1. Debajo aparece el desglose, solo cuando hay algo que contar:

```
Ruta 2 · Alternativa                         24 min
                                             6,2 km
⚠️ Reporte activo en vía
Tráfico actual +3 min
2 reportes activos a menos de 45 m: Calle inundada (+4 min), Árbol o poste caído (+2 min)
```

- «Tráfico actual +X min» es **informativo**: ya está dentro del tiempo del proveedor, no se suma dos veces. Es la diferencia entre el tiempo con tráfico y sin tráfico.
- La línea de reportes dice **qué incidente es** y cuánto suma, y **sí** se suma al total. Cada uno de esos reportes está dibujado sobre la ruta en el mapa.

La respuesta del servidor trae cada parte por separado:

| Campo | Contenido |
|---|---|
| `minutos` | Tiempo total |
| `minutos_base` | Proveedor + tramo de salida |
| `trafico_min` | Demora por tráfico (informativa) |
| `retraso_reportes_min` | Demora por reportes |

---

## 6. ¿Cómo decide cuál es la ruta ganadora?

### 6.1 El orden real

El código **ordena por una sola cifra: el total de puntos de riesgo**, de menor a mayor. No hay un desempate en tres pasos separados. Los tres criterios están dentro de esa misma suma, con pesos que hacen que la seguridad pese más que los minutos:

| Criterio | Cómo entra en el orden |
|---|---|
| 1. Seguridad: arroyos y reportes | Pesos grandes (+15 a +80 por evento). Mandan sobre la distancia: un cruce abierto en emergencia equivale a 700 m de camino. |
| 2. Exposición a zonas de amenaza | +0,005 a +0,15 por metro según nivel y modo. Premia salir rápido de la zona del origen. |
| 3. Distancia | +1 por cada 10 m. Es lo que desempata entre rutas igual de seguras. |
| Empate exacto de puntos | Se conserva el orden en que el proveedor entregó las rutas (Google y Mapbox suelen dar primero la más rápida). |

El **tiempo no suma puntos**. La demora por reportes cambia los minutos que ves, pero el reporte ya pesa por sus propios puntos (+80 o +40).

### 6.2 Las etiquetas

| Situación | Etiqueta de la ruta 1 | Etiqueta de las demás |
|---|---|---|
| El proveedor solo dio **un** camino (o los demás eran demasiado largos) | **Ruta recomendada** | — |
| Dos o tres caminos, y la ganadora **no** cruza arroyos abiertos ni tiene reportes críticos | **Ruta 1 · Más segura** | **Ruta 2 · Alternativa**, **Ruta 3 · Alternativa** |
| Dos o tres caminos, pero **hasta la ganadora** cruza un arroyo abierto o tiene un reporte crítico | **Ruta 1 · Menor riesgo** | **Ruta k · Alternativa** |

Además, encima de las rutas puede aparecer un **aviso**:

- En emergencia, si **la mejor ruta cruza un arroyo abierto**: «Todas las rutas cruzan un arroyo a cielo abierto. No lo cruces si lleva agua: espera o elige otro destino.»
- Si **la mejor ruta tiene un reporte crítico**: «Hay un reporte ciudadano activo de calle inundada o arroyo en el camino. Avanza con precaución.»

---

## 7. Dos ejemplos prácticos paso a paso

Los números son ilustrativos, pero las cuentas son las del código.

### Caso A: evacuación a pie en emergencia, cerca de un arroyo a cielo abierto

Una familia en el barrio **La Paz**, cerca de un arroyo a cielo abierto. Llueve sobre el umbral de su zona: el aviso está en **naranja**, así que el motor trabaja en **modo emergencia**. El refugio propuesto, un colegio fuera de la zona de amenaza, está a 700 m en línea recta: el panel abre **A pie**.

Google devuelve dos caminos reales:

| | Ruta X (la directa) | Ruta Y (por el puente) |
|---|---|---|
| Distancia | 900 m | 1.100 m |
| Tiempo a pie (Google) | 12 min | 15 min |
| Cruces de arroyo abierto | 1 | 0 |
| ¿Pasa el filtro de largo? | Es la más corta | Sí: 1.100 ≤ máx(1,8 × 900; 900 + 500) = 1.620 m |

**Puntos en emergencia:**

- Ruta X: 900 m ÷ 10 = 90, más 1 cruce × 70 = **160 puntos**.
- Ruta Y: 1.100 m ÷ 10 = 110, más 0 = **110 puntos**. **Gana.**

**Lo que ve la familia:**

```
Ruta 1 · Más segura                          15 min · 1,1 km
✓ Sin arroyos abiertos · 0 reportes          (verde)

Ruta 2 · Alternativa                         12 min · 900 m
⚠️ Cruza 1 arroyo                             (coral)
```

La ruta **3 minutos más larga gana** porque evita el cauce.

**El mismo trayecto en seco** (modo preventivo):

- Ruta X: 90 + 15 = **105 puntos**. **Gana.**
- Ruta Y: **110 puntos**.

Sin lluvia, el motor no obliga a dar la vuelta. La ruta directa sale primera como **«Ruta 1 · Menor riesgo»**, con la insignia ámbar «⚠️ Cruza 1 arroyo» para que la persona lo sepa.

Si el pin de la casa estuviera a 30 m de la calle, se sumarían 30 m a la distancia (+3 puntos) y 27 s al tiempo, en las dos rutas por igual.

### Caso B: traslado en carro con un incidente reportado

Una persona va de **Barrio Abajo** a una clínica del norte, a unos 6 km. No es un refugio cercano, así que el panel abre **En carro**. No llueve: **modo preventivo**. Sobre la ruta más corta hay dos reportes ciudadanos activos (estado `recibido`): una **calle inundada** y un **árbol caído**, ambos a menos de 45 m del trazado.

Google, con el tráfico de ahora, devuelve:

| | Ruta 1 de Google | Ruta 2 de Google |
|---|---|---|
| Distancia | 6.200 m | 7.000 m |
| Con tráfico / sin tráfico | 18 min / 15 min | 20 min / 18 min |
| Reportes a ≤ 45 m | Calle inundada (crítico) + árbol (medio) | Ninguno |
| ¿Pasa el filtro de largo? | Es la más corta | Sí: 7.000 ≤ 1,8 × 6.200 = 11.160 m |

**Puntos:**

- Ruta 1 de Google: 620 + 80 + 40 = **740**.
- Ruta 2 de Google: 700 + 0 = **700**. **Gana.**

**Tiempos:**

- Ruta 1 de Google: 18 min + 4 min (inundación) + 2 min (árbol) = **24 min**.
- Ruta 2 de Google: **20 min**.

**El motor invierte el orden de Google:**

```
Ruta 1 · Más segura                          20 min · 7 km
✓ Sin arroyos abiertos · 0 reportes
Tráfico actual +2 min

Ruta 2 · Alternativa                         24 min · 6,2 km
⚠️ Reporte activo en vía
Tráfico actual +3 min
2 reportes activos a menos de 45 m: Calle inundada (+4 min), Árbol o poste caído (+2 min)
```

**Una hora después**, la Alcaldía marca el reporte de la calle inundada como **`atendido`**. En la siguiente consulta, sin reiniciar nada:

- Ruta corta: 620 + 40 (el árbol sigue activo) = **660** puntos, y 18 + 2 = **20 min**. **Vuelve a ganar.**
- Ruta larga: **700** puntos, 20 min.

Ahora sale primera la ruta corta como **«Ruta 1 · Más segura»**: el árbol es un reporte medio, no crítico. Lleva la insignia ámbar «⚠️ 1 reporte en la vía» y debajo «Tráfico actual +3 min» y «1 reporte activo a menos de 45 m: Árbol o poste caído (+2 min)». El marcador del árbol queda dibujado sobre la ruta.

---

## Anexo: constantes en un vistazo

| Constante | Valor | Archivo |
|---|---|---|
| `MAX_RUTAS` | 3 | `ruta_segura.py` |
| `PASO_M` (muestreo) | 10 m | `ruta_segura.py` |
| `RADIO_REPORTE_M` | 45 m | `ruta_segura.py` |
| `LARGO_MAX` / `LARGO_EXTRA_M` | 1,8 / 500 m | `ruta_segura.py` |
| `VELOCIDAD_PIE_M_S` | 4 km/h | `ruta_segura.py` |
| `PUNTOS_POR_METRO` | 0,1 | `ruta_segura.py` |
| `PESOS` (emergencia) | abierto 70 · canalizado 10 · salida 0,15 · alta 0,08 · media 0,03 | `ruta_segura.py` |
| `PESOS` (preventivo) | abierto 15 · canalizado 2 · salida 0,02 · alta 0,02 · media 0,005 | `ruta_segura.py` |
| `PUNTOS_REPORTE` | crítico 80 · medio 40 | `ruta_segura.py` |
| `RETRASO_REPORTE_S` | encharcamiento 240 · tierra 240 · árbol 120 · humo 120 | `ruta_segura.py` |
| `DESVIO_VIA_RAPIDA_M` | 800 m | `ruta_segura.py` |
| `MAX_CACHE` | 500 rutas crudas | `ruta_segura.py` |
| `MAX_ANCLA_M` | 150 m | `red_peatonal.py` |
| `PAUSA_GOOGLE_S` / `TIEMPO_ESPERA_S` | 600 s / 6 s | `proveedores_rutas.py` |
| `RADIO_REPORTE_MAX_M` | 100 m | `main.py` |
| `VIGENCIA_H` | encharcamiento 12 h · humo 12 h · árbol 48 h · tierra 72 h (otros 72 h) | `vigencia_reportes.py` |
| `MAX_A_PIE_M` | 1.200 m | `RutaSegura.tsx` |
| `FACTOR_DENTRO` (solo ruta local) | cada metro en zona cuesta ×3 | `ayuda.py` |

**Respaldo local.** Sin Google ni Mapbox, el motor busca una ruta a pie con el algoritmo de Dijkstra sobre las calles de OpenStreetMap:

- cada metro dentro de una zona de amenaza cuesta el triple;
- solo cruza arroyos por los puentes;
- calcula el tiempo a 4 km/h;
- abandona la búsqueda pasados 40.000 de costo.

Esa ruta pasa por la misma evaluación y puntuación que las demás.

**Tests que fijan este comportamiento** (`backend/tests/test_ruta_segura.py`):

- `test_emergencia_prefiere_la_que_no_cruza_y_preventivo_la_corta`
- `test_arroyo_canalizado_pesa_poco`
- `test_reporte_activo_penaliza_y_al_atenderlo_libera_la_via`
- `test_tiempo_del_proveedor_mas_demora_por_reportes_en_la_via`
- `test_salida_rapida_de_la_zona`
- `test_origen_lejos_de_las_calles_se_rechaza_en_modo_estricto`
- `test_anclaje_ignora_vias_rapidas`
- `test_refugios_del_otro_lado_de_la_via_rapida_se_descartan`
- `test_sin_proveedor_usa_la_ruta_local`
- `test_reportes_en_via_con_la_misma_vigencia_que_el_mapa`

En `test_google.py`: `test_google_en_carro_usa_el_trafico_actual`, `test_sin_cuota_pausa_google_y_la_cadena_usa_mapbox` y `test_acceso_denegado_tambien_pasa_a_mapbox`. En `test_ciudadano.py`: `test_reporte_solo_a_100_m_de_la_ubicacion_gps`.
