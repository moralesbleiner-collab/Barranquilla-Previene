# Barranquilla Previene · Guía visual del tema claro «Ciudad clara»

**Versión:** 1.6 · 9 de diciembre de 2026
**Mockups de referencia:** `alternativa_B_minimal_clara.html` (pantalla de inicio con sus 5 estados) y `pantallas_tema_claro.html` (todas las vistas).
**Aplica a:** la app ciudadana (móvil) y, en lo general, al panel del funcionario. La paleta del mapa técnico del panel sigue pendiente (§8).
**Para:** cualquier persona o IA que cree o modifique vistas. Proyecto en React + Vite, CSS plano con variables `--tp-*` en `frontend/src/tokens.css`.

> **En una frase:** blanco luminoso con vidrio blanco esmerilado, luces de cielo y cian difusas y sombras suaves. La pantalla es casi solo texto y **el color aparece únicamente en el estado de aviso**.

---

## ★ Prioridad n.º 1: simplicidad

> **La información se muestra de la forma más simple posible. Nunca densa, nunca cargada.** Esta regla está por encima de todas las demás: si una decisión de estilo, de contenido o de función hace la pantalla más densa, se descarta.

Orden de prioridades de esta guía, de mayor a menor:

1. **Simplicidad:** poca información, bien separada, fácil de leer.
2. **Contraste:** todo se lee sin esfuerzo (§4.6).
3. **Consistencia:** todas las vistas se ven y se comportan igual (§5–§7).
4. **Estética:** vidrio, degradados, ilustraciones. Solo suman si no restan a lo anterior.

**Límites de densidad (obligatorios en toda vista móvil):**

| Qué | Límite |
|---|---|
| Bloques visibles por pantalla (sin contar la barra de estado ni la navegación) | **6 como máximo**; la pantalla de inicio usa 5 |
| Ideas por bloque | **1** |
| Acciones principales | **1** |
| Líneas por párrafo | **3 como máximo** (2 en el motivo del aviso) |
| Palabras por frase | **15 como máximo** |
| Cifras por bloque | **1** (por ejemplo, «2–4 horas») |
| Filas en una lista o tarjeta | **5 como máximo**; la tarjeta de contexto, 3 |
| Opciones para elegir (chips, botones) a la vista | **5 como máximo** |
| Espacio entre bloques | **16 px como mínimo** |
| Espacio libre | Siempre debe quedar aire visible entre el último bloque y la navegación |
| Desplazamiento | El inicio cabe completo **sin desplazarse**; en las demás vistas, lo esencial queda arriba |

**Cómo simplificar cuando algo no cabe:** primero se quita, después se resume y por último se mueve a otra vista. Nunca se achica la letra ni se aprieta el espacio para que quepa más.

---

## 0. Cómo usar esta guía para que todas las vistas salgan iguales

Esta guía es la **única fuente de verdad** del estilo. Para que dos personas (o dos IA) produzcan la misma vista:

1. **Solo tokens.** Todo color, sombra, radio, espacio y tamaño de letra sale de los tokens de la §1 y la §4.4. Si un valor no está aquí, no se usa.
2. **Solo recetas.** Cada pieza de la interfaz se construye con la receta de la §5. No se inventan componentes nuevos sin agregarlos primero a esta guía.
3. **Siempre el mismo proceso.** Las vistas nuevas se arman con los pasos de la §6.
4. **Siempre el mismo control.** Antes de entregar, la vista pasa el checklist de la §7. Si un punto falla, la vista no está lista.
5. **La simplicidad va primero.** Antes de usar esta guía, la vista debe cumplir los límites de densidad de la sección «Prioridad n.º 1».
6. **El contraste no se negocia.** Todo texto e icono debe contrastar con su fondo según la §4.6. Una vista bonita que no se lee no está lista.

---

## 1. Paleta de colores

La paleta ya está definida y **no se amplía**. No se agregan tonos intermedios ni variantes «parecidas».

### 1.1 Base: fondos, texto e interacción

| Token | Valor | Uso |
|---|---|---|
| `--tp-bg-deep` | `#FFFFFF` | Blanco puro |
| `--tp-bg-primary` | `#F8FAFC` | Fondo principal |
| `--tp-bg-secondary` | `#EAF3FB` | Inicio del degradado de fondo |
| `--tp-surface-solid` | `#FFFFFF` | Superficie sólida (alto contraste o sin transparencias) |
| `--tp-text-primary` | `#0C2545` | Protagonista, títulos, nombres; también es el color de marca |
| `--tp-text-secondary` | `#40546C` | Cuerpo y contexto |
| `--tp-text-tertiary` | `#526C8A` | Iconos de contexto, etiquetas de sección |
| `--tp-text-muted` | `#566A80` | Metadatos, pestañas y navegación inactivas |
| `--tp-primary` | `#0064CB` | Botón principal, enlaces, navegación activa |
| `--tp-primary-hover` | `#0054AD` | Hover del botón principal |
| `--tp-on-primary` | `#FFFFFF` | Texto sobre el botón principal |
| `--tp-link` | `#0064CB` | Enlaces y botones de texto |
| `--tp-focus` | `#0064CB` | Contorno de foco del teclado |
| `--tp-line` | `rgba(12,37,69,.08)` | Separador interior entre filas |

### 1.2 Luces ambientales (solo para el fondo)

| Token | Valor | Uso |
|---|---|---|
| `--tp-luz-1` | `#8CCEF0` | Luz superior derecha (azul cielo) |
| `--tp-luz-2` | `#BCE8EC` | Luz inferior izquierda (cian pálido) |
| `--tp-luz-opacidad` | `.9` | Opacidad de las dos luces |

### 1.3 Semáforo de avisos (igual en los dos temas)

| Nivel | Color | Texto sobre su bloque de estado | Palabra | Icono |
|---|---|---|---|---|
| Verde | `#45C878` | — (solo el icono) | Sin amenaza detectada | Escudo con check |
| Amarillo | `#F2C744` | `#0C2545` | Infórmate | Círculo con «i» |
| Naranja | `#F58A25` | `#0C2545` | Prepárate | Triángulo sólido con «!» |
| Rojo | `#C62828` | `#FFFFFF` | Actúa | Sirena |
| Gris | `#596775` | `#0C2545` | Sin datos actualizados | Nube tachada |

**El semáforo solo vive en el bloque de estado** (y en la leyenda de la pantalla de Ayuda). En ningún otro lugar.

### 1.4 Tokens listos para `tokens.css`

```css
[data-theme="light"] {
  /* Base */
  --tp-bg-deep: #FFFFFF;  --tp-bg-primary: #F8FAFC;  --tp-bg-secondary: #EAF3FB;  --tp-surface-solid: #FFFFFF;
  --tp-text-primary: #0C2545;  --tp-text-secondary: #40546C;  --tp-text-tertiary: #526C8A;  --tp-text-muted: #566A80;
  --tp-primary: #0064CB;  --tp-primary-hover: #0054AD;  --tp-on-primary: #FFFFFF;
  --tp-link: #0064CB;  --tp-focus: #0064CB;  --tp-line: rgba(12,37,69,.08);

  /* Fondo y luces */
  --tp-background: linear-gradient(170deg, #EAF3FB 0%, #F8FAFC 50%, #EEF6FA 100%);
  --tp-luz-1: #8CCEF0;  --tp-luz-2: #BCE8EC;  --tp-luz-opacidad: .9;

  /* Vidrio */
  --tp-glass: linear-gradient(135deg, rgba(255,255,255,.72) 0%, rgba(255,255,255,.44) 100%);
  --tp-glass-strong: linear-gradient(135deg, rgba(255,255,255,.86) 0%, rgba(255,255,255,.60) 100%);
  --tp-glass-edge: inset 0 1px 0 rgba(255,255,255,.95), inset 0 0 0 1px rgba(255,255,255,.55);
  --tp-glass-filter: blur(24px) saturate(170%);

  /* Sombras (la profundidad sale de aquí, no de bordes) */
  --tp-shadow-sm: 0 2px 8px rgba(12,37,69,.04);
  --tp-shadow-md: 0 10px 30px rgba(12,37,69,.09);
  --tp-shadow-lg: 0 14px 40px rgba(12,37,69,.12);

  /* Bloque de estado sólido (§2.4) */
  --tp-estado-texto: #0C2545;
  --tp-estado-calma: linear-gradient(120deg, #FFFFFF 0%, #F4F9FD 100%);
  --tp-estado-calma-capsula: #EEF4FA;     --tp-estado-calma-capsula-texto: #40546C;
  --tp-estado-amarillo: linear-gradient(120deg, #FFEFB0 0%, #FFF8DE 50%, #FFFFFF 100%);
  --tp-estado-amarillo-capsula: #FCEDB0;  --tp-estado-amarillo-capsula-texto: #5C4300;
  --tp-estado-naranja: linear-gradient(120deg, #FFDDBA 0%, #FFEEDD 50%, #FFFFFF 100%);
  --tp-estado-naranja-capsula: #FDE2C8;   --tp-estado-naranja-capsula-texto: #7A3306;
  --tp-estado-naranja-brillo: 0 12px 30px rgba(245,138,37,.16);
  --tp-estado-gris: linear-gradient(120deg, #DDE3EA 0%, #EEF1F5 50%, #FFFFFF 100%);
  --tp-estado-gris-capsula: #E1E6EC;      --tp-estado-gris-capsula-texto: #40546C;
  --tp-estado-rojo: linear-gradient(120deg, #D63434 0%, #C62828 55%, #B72222 100%);
  --tp-estado-rojo-capsula: #A81F1F;
  --tp-estado-rojo-brillo: 0 14px 32px rgba(198,40,40,.28);
}

:root {
  /* Semáforo (igual en los dos temas) */
  --tp-alert-green: #45C878;  --tp-alert-yellow: #F2C744;  --tp-alert-orange: #F58A25;
  --tp-alert-red: #C62828;    --tp-alert-gray: #596775;

  /* Forma */
  --tp-radius-sm: 8px;  --tp-radius-md: 10px;  --tp-radius-lg: 14px;

  /* Espacio (múltiplos de 4) */
  --tp-space-xs: 4px;  --tp-space-sm: 8px;  --tp-space-md: 16px;  --tp-space-lg: 24px;  --tp-space-xl: 32px;
  --tp-pantalla-margen: 20px;   /* margen lateral de toda vista móvil */
  --tp-touch-min: 44px;

  /* Tipografía (ver §4.4) */
  --tp-font-family: Inter, Roboto, Arial, sans-serif;
  --tp-fs-titular: 31px;  --tp-fs-estado: 32px;  --tp-fs-titulo-g: 30px;  --tp-fs-titulo: 20px;
  --tp-fs-nombre: 16px;   --tp-fs-cuerpo: 16px;  --tp-fs-secundario: 14px; --tp-fs-etiqueta: 13px;
  --tp-fs-meta: 12px;     --tp-fs-nav: 11.5px;
}
```

---

## 2. Estilo a usar

Tres principios, siempre juntos: **minimalismo, glasmorfismo y sombras sutiles**.

### 2.1 Minimalismo

- **Poco contenido, no estética plana.** Se conservan el vidrio y los degradados; lo que se reduce es la cantidad de cosas en pantalla.
- Cada vista tiene **una tarea**, **un protagonista** y **una acción principal**.
- Espacio vacío generoso: el aire es lo que hace que el protagonista se note.
- Si un elemento no ayuda a entender o a actuar, se quita.
- Ver los límites de densidad en «Prioridad n.º 1: simplicidad». Son obligatorios.

### 2.2 Glasmorfismo

| Pieza | Receta |
|---|---|
| **Fondo** | Degradado `--tp-background` con **dos luces difusas**: círculos de 230–250 px, `filter: blur(48px)`, opacidad `--tp-luz-opacidad`, uno arriba a la derecha y otro abajo a la izquierda. Sin luces, el vidrio no se percibe |
| **Vidrio normal** | `background: var(--tp-glass)` + `backdrop-filter: var(--tp-glass-filter)` |
| **Vidrio denso** | `--tp-glass-strong`. Solo para lo que flota encima de otra cosa: navegación, barra superior, hojas del mapa, notificaciones, tarjeta de acceso |
| **Cantidad** | **Máximo 3 superficies de vidrio por pantalla.** No se anida vidrio dentro de vidrio |

### 2.3 Sombras sutiles, sin color en los bordes

- **La profundidad la da la sombra suave**, nunca un borde.
- **Sin `border` de color en ningún elemento.** El único canto permitido es el reflejo de luz del vidrio: 1 px **blanco translúcido** por dentro (`--tp-glass-edge`). No es un borde de color: imita la luz sobre el vidrio.
- Tres niveles de sombra, y nada más:

| Token | Valor | Uso |
|---|---|---|
| `--tp-shadow-sm` | `0 2px 8px rgba(12,37,69,.04)` | Botón secundario, campos |
| `--tp-shadow-md` | `0 10px 30px rgba(12,37,69,.09)` | Tarjetas de vidrio, listas |
| `--tp-shadow-lg` | `0 14px 40px rgba(12,37,69,.12)` | Lo que flota: navegación, hojas, notificaciones |

- **Única excepción de sombra con color:** el bloque de estado naranja y el rojo llevan un brillo de su propio color debajo (`--tp-estado-*-brillo`), porque ese brillo es parte del aviso. Ningún otro elemento lleva sombra de color.

### 2.4 Bloque de estado (avisos): sólido, sin vidrio

El bloque de estado es **la única superficie sólida de la pantalla**. No lleva vidrio ni desenfoque: así se distingue del resto y se lee igual sobre cualquier fondo.

| Capa | Qué hace |
|---|---|
| **Fondo** | Degradado suave y opaco (`--tp-estado-<nivel>`) que va del color del nivel, arriba a la izquierda, hacia el blanco abajo a la derecha |
| **Sombra** | Solo sombra suave, sin canto ni borde. Naranja y rojo con un brillo leve de su color; los demás con `--tp-shadow-md` |
| **Cuadro de icono, ilustración y cápsula** | Ver §5. La cápsula es sólida, de un tono más intenso del mismo nivel (`--tp-estado-<nivel>-capsula`) |
| **Texto** | `--tp-estado-texto` en todos los niveles menos el rojo, que va en blanco |

- La **calma** usa el mismo bloque sólido, casi sin color: solo el escudo verde del cuadro de icono.
- El **rojo** es el bloque más intenso: rojo de principio a fin, sin desvanecer.
- Con alto contraste, cada nivel pasa a un fondo plano (ver §5.1).

---

## 3. Prohibiciones

### 3.1 Barras de énfasis (prohibidas en cualquier forma)

- ❌ Barras laterales o superiores de color en tarjetas, filas o avisos. **Incluido el bloque de estado:** su color está en el degradado del fondo, el cuadro de icono y la ilustración; no necesita una barra.
- ❌ Puntos, círculos o marcas de color junto a nombres, pestañas o filas para «llamar la atención».
- ❌ Subrayados de color. El subrayado de la pestaña activa es del color del texto (`--tp-text-primary`), no de un color de acento.
- ❌ Etiquetas o chips rellenos de color repetidos en una lista.
- ❌ Fondos de color detrás de un texto para resaltarlo.

### 3.2 Bordes gruesos o con color

- ❌ Cualquier `border` de más de 1 px.
- ❌ Cualquier borde de color, gris o de semáforo. La separación entre filas se hace con una línea interior de 1 px en `--tp-line`, no con bordes.
- ❌ Contornos alrededor de tarjetas, campos o botones para «delimitar». La sombra delimita.
- ✅ Excepción obligatoria: el contorno de **foco del teclado** (`--tp-focus`, 2 px). Es accesibilidad, no decoración.

### 3.3 Pantallas densas o cargadas (prohibición principal)

- ❌ Superar cualquiera de los límites de densidad de «Prioridad n.º 1: simplicidad».
- ❌ Muros de texto: párrafos de más de 3 líneas o frases de más de 15 palabras.
- ❌ Varias cifras, fechas o datos técnicos juntos en un mismo bloque.
- ❌ Achicar la letra, reducir márgenes o quitar espacio entre bloques para que quepa más información.
- ❌ Tarjetas dentro de tarjetas, listas dentro de listas o más de un nivel de agrupación.
- ❌ Repetir en pantalla algo que ya se entiende por otro elemento (por ejemplo, poner «Nivel naranja» encima de un bloque naranja que ya dice «Prepárate»).
- ❌ Mostrar información «por si acaso». Lo opcional va detrás de un enlace o en otra vista.

### 3.4 Elementos sin jerarquía ni intención

- ❌ Dos o más elementos compitiendo por ser el protagonista.
- ❌ Más de una acción principal por pantalla.
- ❌ Varios textos con el mismo tamaño y el mismo peso, sin un orden claro de lectura.
- ❌ Iconos, ilustraciones, degradados o formas que no comunican nada.
- ❌ Repetir la misma información en dos lugares de la misma pantalla.
- ❌ Tamaños o pesos de letra fuera de la escala de la §4.4.

### 3.5 Contraste

- ❌ Texto o icono que no alcance el contraste mínimo de la §4.6 con su fondo, por estético que se vea.
- ❌ Texto gris claro sobre fondos claros, o azul oscuro sobre fondos oscuros, «para que se vea suave».
- ❌ Texto directamente sobre las luces difusas, ilustraciones o degradados sin una superficie debajo.
- ❌ Comunicar algo importante solo con un color tenue o con opacidad baja (`opacity` menor a 1 en texto).
- ❌ Inventar un color de texto nuevo para «combinar» con un fondo: solo se usan los pares de la tabla de la §4.6.

### 3.6 Color

- ❌ Usar el semáforo (verde, amarillo, naranja, rojo, gris) fuera del bloque de estado o de la leyenda de Ayuda: ni en botones, iconos decorativos, ilustraciones, gráficos ni fondos.
- ❌ Usar rojo para errores de formulario, botones de borrar o avisos no oficiales.
- ❌ Leyenda permanente de niveles en el inicio.
- ❌ Azul brillante (`#0878E8`, `#42B5ED`, `#1A7AE0`) como fondo de texto blanco: no llega a 4.5:1.
- ❌ Texto amarillo o naranja sobre blanco: no tiene contraste. El amarillo y el naranja solo son fondo del bloque de estado o icono.
- ❌ Usar las luces cian o cielo para comunicar algo: son solo ambiente.
- ❌ Sombras negras: la sombra siempre es azulada (`rgba(12,37,69,…)`).
- ❌ Texto sobre las luces difusas sin una superficie de vidrio debajo.
- ❌ Poner vidrio, transparencia o desenfoque en el bloque de estado: es la única superficie sólida de la pantalla.

### 3.7 Otras

- ❌ Formas de píldora (`border-radius: 999px`) en botones o tarjetas.
- ❌ Fuentes o imágenes remotas, efectos neón.
- ❌ Logos, escudos o identidad gráfica de la Alcaldía o de entidades reales.
- ❌ Presentar datos sintéticos como alertas reales: toda simulación lleva la etiqueta «Simulación».

---

## 4. Buenas prácticas de diseño UI/UX

### 4.1 Menos es más

- Cada pantalla responde **una sola pregunta** del usuario: «¿qué riesgo hay?», «¿qué hago?», «¿dónde está?».
- Antes de agregar algo, se pregunta: ¿qué quito a cambio?
- Lo que no se necesita ahora va a otra vista: la leyenda de colores va en Ayuda, el detalle técnico va en el mapa.
- **Prueba de quitar:** por cada elemento, pregunta «si lo quito, ¿alguien deja de entender o de poder actuar?». Si la respuesta es no, se quita.
- **Prueba de lejos:** mira la pantalla a un brazo de distancia. Si se ve como un bloque gris de texto, está demasiado cargada.

### 4.2 Todo se debe entender a la primera

- **Prueba de 3 segundos:** si alguien mira la pantalla 3 segundos, debe poder decir qué pasa y qué tiene que hacer.
- El aviso siempre responde **qué pasa** (motivo), **cuándo** (ventana de tiempo) y **qué hago** (acción).
- Lenguaje cotidiano: «Prepárate», «Posible afectación en 2–4 horas». Nunca milímetros de lluvia, caudales ni siglas.
- Verbos en imperativo y frases cortas: una idea por frase.
- No prometer seguridad: nunca «estás a salvo» ni «sin riesgo».

### 4.3 Jerarquía visual: tres niveles por pantalla

| Nivel | Qué es | Cómo se marca | Cuántos |
|---|---|---|---|
| **1 · Protagonista** | Lo que la persona debe ver primero (el estado, el titular, el título de la vista) | Tamaño grande (30–32 px), peso 700–800, y es lo único con color de semáforo si hay aviso | **Uno** |
| **2 · Apoyo** | Lo que explica o permite actuar (motivo, acción principal, lista principal) | 15–16 px, peso 400 en el texto y 600 en el botón, vidrio normal | Pocos |
| **3 · Detalle** | Lo que se consulta si hace falta (fuente, hora, notas, navegación) | 11.5–14 px, peso 400, color `--tp-text-muted` o `--tp-text-tertiary` | Los necesarios |

Orden de lectura fijo de arriba abajo: **protagonista → explicación → acción → contexto → detalle**.

### 4.4 Tamaño de fuente estratégico

La escala es cerrada: **solo estos tamaños**. Cada tamaño tiene un rol y un límite.

| Rol | Tamaño | Peso | Color | Máximo por pantalla |
|---|---|---|---|---|
| Titular de presentación (solo bienvenida) | 31 px | 800 | `--tp-text-primary` (una palabra en degradado azul) | 1 |
| Estado del aviso | 32 px | 700 | El del bloque de estado | 1 |
| Titular de primer uso («¿Dónde vives?») | 30 px | 700 | `--tp-text-primary` | 1 |
| Título de vista (con flecha de volver) | 20 px | 700 | `--tp-text-primary` | 1 |
| Nombre de lugar, título de tarjeta o fila | 16 px | 600 | `--tp-text-primary` | Los de la lista |
| Texto de botón | 16 px | 600 | Según el botón | 1 principal |
| Cuerpo | 15–16 px | 400 | `--tp-text-secondary` | — |
| Secundario y contexto | 14 px | 400 | `--tp-text-secondary` o `--tp-text-tertiary` | — |
| Etiqueta de sección («Mis lugares») | 13 px | 600 | `--tp-text-tertiary` | — |
| Metadatos (fuente, hora, notas) | 12 px | 400 | `--tp-text-muted` | — |
| Navegación inferior | 11.5 px | 400 (activo: 600) | `--tp-text-muted` (activo: `--tp-text-primary`) | — |

- Solo **un** texto por pantalla de 30 px o más.
- La diferencia entre niveles debe verse: no se usan tamaños vecinos (por ejemplo, 15 y 16 px) para marcar jerarquía; para eso están el peso y el color.
- Interlineado: 1.05–1.1 en titulares, 1.45–1.5 en cuerpo.

### 4.5 Uso correcto de las negritas

> **Cuando todo está en negrita compitiendo por atención, nada tiene atención.**

| Peso | Para qué | Para qué no |
|---|---|---|
| **800** | Solo el titular de la bienvenida y el nombre de la marca | Nada más |
| **700** | El protagonista: estado, titular de primer uso, título de vista | Textos de apoyo, botones, listas |
| **600** | Nombres en listas, botones, pestaña activa, etiquetas de sección | Párrafos |
| **400** | Todo el cuerpo, el contexto y los metadatos | — |

- Dentro de un párrafo se resalta **como máximo una frase**: la que la persona no puede perderse (por ejemplo, «Posible afectación en 2–4 horas»).
- Nunca un párrafo completo en negrita.
- Nunca negrita y color al mismo tiempo para resaltar la misma palabra.
- Si al mirar la pantalla hay más de tres zonas en negrita compitiendo, hay que quitar negritas.

### 4.6 Contraste entre textos y fondos (obligatorio)

> **El contraste es lo más importante de esta guía después del mensaje.** Esta app se usa en la calle, al sol, con lluvia, en celulares de gama baja, con el brillo al mínimo, por personas mayores y en momentos de estrés. Si el texto no se distingue de su fondo, el aviso no sirve, por bien diseñado que esté.

**Mínimos obligatorios (WCAG 2.1 AA):**

| Qué | Contraste mínimo | Objetivo en esta app |
|---|---:|---:|
| Texto normal (menos de 24 px, o menos de 19 px en negrita) | 4.5:1 | 7:1 |
| Texto grande (24 px o más, o 19 px o más en negrita) | 3:1 | 4.5:1 |
| Iconos y elementos gráficos que comunican algo | 3:1 | 4.5:1 |
| Texto del bloque de estado (el aviso) | 4.5:1 | **7:1 o más** cuando el color lo permite. El rojo con texto blanco queda entre 4.8 y 6.5:1: cumple, pero no se puede aclarar más |

**Cómo se garantiza:**

1. **Solo pares aprobados.** Cada color de texto se usa únicamente sobre los fondos con los que fue verificado en la tabla de abajo. Si un texto va sobre un fondo nuevo, se mide antes de usarlo.
2. **Medir sobre lo que se ve, no sobre el token.** En el vidrio, el fondo real es la mezcla del vidrio con lo que hay detrás (luces, mapa). Se mide en el punto más desfavorable: el más claro para texto oscuro, el más oscuro para texto claro.
3. **En degradados, medir los dos extremos.** El texto debe cumplir en el tono más claro y en el más oscuro del degradado.
4. **Si no cumple, se cambia el color, no el tamaño.** Agrandar la letra no arregla un mal contraste en texto normal.
5. **Jerarquía con contraste, no contra él.** El texto secundario puede ser menos intenso que el principal, pero nunca por debajo del mínimo.
6. **Herramientas:** el selector de color de las herramientas de desarrollo del navegador (muestra la relación de contraste) o cualquier verificador de contraste WCAG. Anotar el resultado en la tabla de abajo cuando se agrega un par nuevo.

**Pares verificados de este tema** (en degradados se reporta el extremo más desfavorable):

| Combinación | Contraste | Cumple |
|---|---:|---|
| `#0C2545` sobre `#F8FAFC` (texto principal) | 14.69:1 | Sí |
| `#40546C` sobre `#FFFFFF` (texto secundario) | 7.77:1 | Sí |
| `#566A80` sobre `#EAF3FB` (texto atenuado sobre el fondo) | 4.96:1 | Sí |
| `#FFFFFF` sobre `#0064CB` (botón) | 5.70:1 | Sí |
| `#FFFFFF` sobre `#0A6CD2` (inicio del degradado del botón) | 5.14:1 | Sí |
| `#FFFFFF` sobre `#0054AD` (hover) | 7.31:1 | Sí |
| `#0C2545` sobre el bloque naranja (tono más intenso, `#FFDDBA`) | 11.93:1 | Sí |
| `#0C2545` sobre el bloque amarillo (`#FFEFB0`) | 13.34:1 | Sí |
| `#0C2545` sobre el bloque gris (`#DDE3EA`) | 11.89:1 | Sí |
| `#FFFFFF` sobre el bloque rojo (tono más claro, `#D63434`) | 4.77:1 | Sí |
| Cápsulas: naranja 7.33 · amarillo 7.92 · gris 6.19 · calma 7.01 · rojo 7.29 | ≥ 6:1 | Sí |
| `#0C2545` (icono) sobre el cuadro naranja `#F58A25` | 6.25:1 | Sí |


### 4.7 Otras reglas de accesibilidad

- Cada nivel de aviso lleva color, palabra e icono: se entiende sin ver el color.
- Áreas táctiles de 44 × 44 px como mínimo; el botón principal mide 48 px.
- Foco visible con `--tp-focus`, 2 px y separación de 3 px.
- Respetar `prefers-reduced-motion`, `prefers-contrast: more` y `prefers-reduced-transparency` (el vidrio pasa a sólido).
- El texto soporta zoom al 200 % sin cortarse.

### 4.8 Contexto real

- `backdrop-filter` es costoso: probar en un Android de gama baja. Si va lento, bajar el desenfoque a 12 px o usar `--tp-surface-solid`.
- Este tema es el más legible al sol y en exteriores: conviene que sea el predeterminado.
- Notificaciones push: título «Nivel · Palabra | Lugar» y cuerpo con motivo, ventana y acción, sin datos personales.

---

## 5. Recetas de componentes

Estas son las únicas piezas con las que se construyen las vistas. Los valores son exactos.

| Componente | Receta |
|---|---|
| **Pantalla** | Fondo `--tp-background` + 2 luces difusas. Margen lateral 20 px. Barra de estado de 36 px arriba |
| **Título de vista** | Flecha de volver (área de 44 px) + título 20 px/700. Sin barra ni fondo |
| **Etiqueta de sección** | 13 px/600 `--tp-text-tertiary`, 18 px arriba y 8 px abajo |
| **Selector de lugar** | Pestañas de texto centradas, 22 px entre ellas, 15 px. Activa: 700 + subrayado de 2 px del color del texto. Inactivas: 500 `--tp-text-muted`. Solo texto |
| **Bloque de estado** | Vidrio, radio 14, padding 18 × 18 × 16. De arriba abajo: **cuadro de icono** → **palabra** 32 px/700 (30 px en «Sin amenaza detectada») → **motivo** 16 px/400 en una o dos líneas, sin negritas → **cápsula de ventana**. Arriba a la derecha, la **ilustración del clima**. Fondo sólido con degradado suave del nivel y sombra (§2.4), sin vidrio. El rojo agrega «Simulación» si aplica y el emisor (13 px) antes de la cápsula |
| **Cuadro de icono** | 40 × 40 px, radio 10, icono lineal de 22 px, reflejo interior de 1 px y sombra `sm`. Fondos: calma `#EAF7EE` (claro) o `#13293F` (oscuro) con icono verde; amarillo degradado `#F7D46A → #E9B730` con icono `#0C2545`; naranja `#FFB15C → #F58A25` con icono `#0C2545`; gris `#8C9AAA → #596775` con icono blanco; rojo blanco con icono rojo |
| **Ilustración del clima** | 128 × 96 px en la esquina superior derecha, detrás del texto, desvanecida hacia la izquierda (`mask-image`). Nube del color del nivel: calma `#8CCEF0` al 55 %, amarillo `#F2C744` al 75 %, naranja `#F7A95C` al 85 % con lluvia, gris `#9AA8B7` al 70 %, rojo blanco al 35 % con lluvia fuerte. No lleva texto ni se usa fuera del bloque |
| **Cápsula de ventana** | Una sola por bloque. Icono de reloj 18 px + texto 14.5 px con **solo la cifra en negrita** («Posible afectación en **2–4 horas**», «Vigente hasta las **12:00**», «Último dato a las **6:35**»). Radio 10, padding 9 × 12, fondo sólido. Fondo y texto por nivel: calma `#EEF4FA` / `#40546C`; amarillo `#FCEDB0` / `#5C4300`; naranja `#FDE2C8` / `#7A3306`; gris `#E1E6EC` / `#40546C`; rojo `#A81F1F` / blanco. |
| **Botón principal** | Ancho completo, 48 px de alto, radio 10, degradado de `#0A6CD2` a `--tp-primary`, texto `--tp-on-primary` 16 px/600, sombra suave azul. Uno por pantalla |
| **Botón secundario** | Igual de alto, vidrio normal, texto `--tp-text-primary` 16 px/500, `--tp-shadow-sm` |
| **Botón de texto** | Sin fondo, `--tp-link`, 44 px de alto. Para «Ahora no», «Ver en el mapa →» |
| **Tarjeta de vidrio / lista** | Vidrio normal, radio 14, `--tp-glass-edge` + `--tp-shadow-md`. Filas de mínimo 56 px, padding 8 × 16, icono lineal de 22 px en `--tp-text-tertiary`, nombre 16 px/600, subtítulo 13 px. Separador: línea interior de 1 px `--tp-line` |
| **Tarjeta de contexto** | Vidrio normal, padding 14 × 16, filas de 14 px con icono de 20 px, 11 px entre filas. Máximo 3 filas |
| **Campo** | 48 px de alto, radio 10, fondo translúcido, `--tp-glass-edge`, icono a la izquierda, texto 15 px |
| **Nota de privacidad** | Icono de candado 18 px + texto 13 px `--tp-text-muted` |
| **Fuente y hora** | 12 px `--tp-text-muted`, pegado al fondo del contenido |
| **Navegación inferior** | Vidrio denso flotante, margen 12 px a los lados y 14 px abajo, radio 14. 4 ítems: Inicio, Mapa, Reportar, Ayuda. Iconos de 22 px |
| **Hoja del mapa** | Vidrio denso flotante sobre el mapa, radio 16, padding 16, título 18 px/700 y hasta 2 botones |
| **Bienvenida** | Logo centrado (olas en degradado azul + nombre en 2 líneas, 17 px/800). Ilustración de 190 px de alto como máximo. Titular 31 px/800 con la última palabra en degradado azul. Texto 14.5 px. Botón principal, botón secundario e indicador de páginas abajo |
| **Indicador de páginas** | Puntos de 7 px en `--tp-text-tertiary` al 35 %; el activo es una barra de 18 × 7 px en `--tp-primary`. Solo en el primer uso |
| **Ilustraciones** | Solo azules, navy, cian y blanco (ver `prompts_imagenes.md`). Sin semáforo, sin texto |

### 5.1 CSS base

```css
.tp-app { min-height: 100dvh; background: var(--tp-background); color: var(--tp-text-primary);
  font-family: var(--tp-font-family); position: relative; overflow: hidden; }
.tp-app::before, .tp-app::after { content: ""; position: absolute; border-radius: 50%; filter: blur(48px);
  opacity: var(--tp-luz-opacidad); pointer-events: none; }
.tp-app::before { width: 230px; height: 230px; top: 70px; right: -90px; background: var(--tp-luz-1); }
.tp-app::after  { width: 250px; height: 250px; top: 360px; left: -120px; background: var(--tp-luz-2); }
.tp-app > * { position: relative; z-index: 1; }

.tp-glass { background: var(--tp-glass); border: none; border-radius: var(--tp-radius-lg);
  -webkit-backdrop-filter: var(--tp-glass-filter); backdrop-filter: var(--tp-glass-filter);
  box-shadow: var(--tp-glass-edge), var(--tp-shadow-md); }
.tp-glass--flota { background: var(--tp-glass-strong); box-shadow: var(--tp-glass-edge), var(--tp-shadow-lg); }

.tp-estado { position: relative; overflow: hidden; border-radius: var(--tp-radius-lg); padding: 18px 18px 16px;
  color: var(--tp-estado-texto); box-shadow: var(--tp-shadow-md); }   /* sólido: sin backdrop-filter */
.tp-estado--calma    { background: var(--tp-estado-calma); }
.tp-estado--amarillo { background: var(--tp-estado-amarillo); }
.tp-estado--naranja  { background: var(--tp-estado-naranja); box-shadow: var(--tp-estado-naranja-brillo); }
.tp-estado--gris     { background: var(--tp-estado-gris); }
.tp-estado--rojo     { background: var(--tp-estado-rojo); color: #fff; box-shadow: var(--tp-estado-rojo-brillo); }
.tp-estado__capsula  { display: inline-flex; align-items: center; gap: 8px; margin-top: 14px; padding: 9px 12px;
  border-radius: var(--tp-radius-md); font-size: 14.5px; }
.tp-estado--calma    .tp-estado__capsula { background: var(--tp-estado-calma-capsula);    color: var(--tp-estado-calma-capsula-texto); }
.tp-estado--amarillo .tp-estado__capsula { background: var(--tp-estado-amarillo-capsula); color: var(--tp-estado-amarillo-capsula-texto); }
.tp-estado--naranja  .tp-estado__capsula { background: var(--tp-estado-naranja-capsula);  color: var(--tp-estado-naranja-capsula-texto); }
.tp-estado--gris     .tp-estado__capsula { background: var(--tp-estado-gris-capsula);     color: var(--tp-estado-gris-capsula-texto); }
.tp-estado--rojo     .tp-estado__capsula { background: var(--tp-estado-rojo-capsula);     color: #fff; }

.tp-button-primary { min-height: 48px; width: 100%; border: none; border-radius: var(--tp-radius-md);
  font-size: var(--tp-fs-nombre); font-weight: 600;
  background: linear-gradient(135deg, #0A6CD2, var(--tp-primary)); color: var(--tp-on-primary);
  box-shadow: 0 6px 16px rgba(0,100,203,.22); }
@media (hover: hover) { .tp-button-primary:hover { background: var(--tp-primary-hover); } }
:focus-visible { outline: 2px solid var(--tp-focus); outline-offset: 3px; }

@media (prefers-contrast: more), (prefers-reduced-transparency: reduce) {
  .tp-glass, .tp-glass--flota { background: var(--tp-surface-solid); backdrop-filter: none; -webkit-backdrop-filter: none; }
  .tp-estado--amarillo { background: #FFF1C2; color: #0C2545; }
  .tp-estado--naranja { background: #FFE2C4; color: #0C2545; }
  .tp-estado--gris { background: #DDE3EA; color: #0C2545; }
  .tp-estado--rojo { background: var(--tp-alert-red); color: #fff; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
```

---

## 6. Cómo construir una vista nueva

Seguir estos pasos en orden, siempre:

1. **Escribe la tarea de la vista en una frase.** Ejemplo: «Reportar un problema en la calle». Si necesitas dos frases, son dos vistas.
2. **Elige el protagonista (nivel 1).** Un solo elemento: el estado, el titular o el título de la vista.
3. **Elige la acción principal.** Una sola. Las demás son botones secundarios o de texto.
4. **Arma la vista con recetas de la §5**, en este orden de arriba abajo: título o selector → protagonista → explicación → acción → contexto → detalle → navegación.
5. **Aplica la escala tipográfica de la §4.4** y las reglas de negrita de la §4.5.
6. **Usa solo tokens de la §1.** Ningún color, sombra o radio escrito a mano.
7. **Cuenta:** máximo 6 bloques, 3 superficies de vidrio, 1 texto grande, 1 botón principal, 0 barras de énfasis, 0 bordes. Si sobra algo, quítalo antes de seguir.
8. **Pasa el checklist de la §7.**

Estructura de referencia de una vista móvil:

```
[ barra de estado 36 px ]
[ título de vista o selector ]        ← margen 20 px a los lados
[ protagonista ]                      ← nivel 1
[ explicación ]                       ← nivel 2
[ acción principal ]                  ← nivel 2
[ tarjeta de contexto o lista ]       ← nivel 2–3
            (espacio libre)
[ fuente · hora / nota ]              ← nivel 3
[ navegación flotante ]
```

---

## 7. Checklist de consistencia (antes de entregar una vista)

**Simplicidad (primero; si algo falla aquí, no se revisa lo demás)**
- [ ] La vista cumple todos los límites de densidad de «Prioridad n.º 1» (6 bloques, 1 idea por bloque, 1 acción, 3 líneas, 15 palabras, 1 cifra por bloque, 5 filas, 5 opciones).
- [ ] Pasa la prueba de quitar: no queda ningún elemento prescindible.
- [ ] Pasa la prueba de lejos: se ven bloques separados con aire, no una masa de texto.
- [ ] Nada se hizo más pequeño ni más apretado para que cupiera.

**Estilo**
- [ ] El fondo es `--tp-background` con las dos luces difusas.
- [ ] Hay 3 superficies de vidrio o menos (sin contar el bloque de estado, que es sólido), y ninguna está dentro de otra.
- [ ] Ningún elemento tiene `border` de color ni de más de 1 px (salvo el foco).
- [ ] La profundidad viene de las sombras `sm`, `md` o `lg`; solo el estado naranja o rojo tiene brillo de color.
- [ ] El bloque de estado es sólido (sin vidrio), con el degradado y la cápsula de su nivel (§2.4).
- [ ] El bloque de estado sigue el orden: cuadro de icono → palabra → motivo → cápsula de ventana, con la ilustración arriba a la derecha.
- [ ] El bloque de estado no tiene barra lateral ni borde de color.
- [ ] Radios: 14 (tarjetas), 10 (botones y campos), 8 (pequeños). Sin píldoras.

**Color**
- [ ] Todos los colores son tokens de la §1.
- [ ] El semáforo solo aparece en el bloque de estado (o en la leyenda de Ayuda).
- [ ] No hay barras, puntos, subrayados ni chips de color para dar énfasis.
- [ ] El azul solo marca interacción: botones, enlaces, foco y navegación activa.

**Jerarquía y tipografía**
- [ ] Hay un solo protagonista y se reconoce en 3 segundos.
- [ ] Hay una sola acción principal.
- [ ] Todos los tamaños de letra están en la escala de la §4.4.
- [ ] Solo un texto de 30 px o más.
- [ ] Peso 700–800 solo en el protagonista (y la marca); 600 solo en nombres, botones y etiquetas.
- [ ] Ningún párrafo está completo en negrita; como máximo una frase resaltada.

**Contenido y accesibilidad**
- [ ] El texto usa lenguaje cotidiano, sin cifras técnicas.
- [ ] Si hay aviso: dice qué pasa, cuándo y qué hacer.
- [ ] **Cada texto e icono cumple el contraste de la §4.6** con su fondo real (4.5:1 en texto normal, 3:1 en texto grande e iconos; en el aviso, 7:1 cuando el color lo permite).
- [ ] En vidrio y degradados, el contraste se midió en el punto más desfavorable.
- [ ] Ningún texto va directo sobre luces, ilustraciones o degradados sin superficie.
- [ ] Solo se usaron pares de texto y fondo de la tabla de la §4.6 (o se agregaron a la tabla tras medirlos).
- [ ] Las áreas táctiles miden 44 px o más.
- [ ] Las simulaciones llevan la etiqueta «Simulación».

---

## 8. Pendientes

- Paleta del mapa técnico del panel del funcionario (niveles crítico, alto, medio y bajo, y tipos de amenaza). Mientras tanto, los mockups usan colores provisionales marcados como tales.
- Ilustraciones finales: se generan con `prompts_imagenes.md` y reemplazan las provisionales.
- Pruebas en dispositivos reales: rendimiento del vidrio, legibilidad al sol y zoom.
