/** Categorías visuales de los reportes ciudadanos: las mismas 6 de la cuadrícula rápida más «Otro».
 *  El servidor guarda un tipo más general (p. ej. «encharcamiento» para arroyo y calle); el nombre que la persona
 *  tocó va al inicio de la descripción, así que de ahí se recupera la categoría exacta. */

export type ClaveCategoria = "arroyo" | "calle" | "cano" | "grieta" | "arbol" | "humo" | "otro";

export interface Categoria {
  clave: ClaveCategoria;
  nombre: string;
  /** Tipo con el que se guarda en el servidor. */
  tipo: string;
  /** Degradado de la gota en el mapa (claro → oscuro). */
  gota: [string, string];
  /** Trazos del ícono (viewBox 24×24, sin relleno, trazo redondeado). */
  icono: string;
}

export const CATEGORIAS: Record<ClaveCategoria, Categoria> = {
  arroyo: { clave: "arroyo", nombre: "Arroyo peligroso", tipo: "encharcamiento", gota: ["#5fd3f3", "#1f6fd1"],
    icono: '<path d="M3 9c3-2 6-2 9 0s6 2 9 0M3 15c3-2 6-2 9 0s6 2 9 0"/><path d="M12 3v3M12 18v3"/>' },
  calle: { clave: "calle", nombre: "Calle inundada", tipo: "encharcamiento", gota: ["#67e3ef", "#0e8fb5"],
    icono: '<path d="M5 4 3 13M19 4l2 9M12 4v2M12 9v2"/><path d="M2 17c2.5-1.6 5-1.6 7.5 0s5 1.6 7.5 0 3.5-1 5-1"/>'
      + '<path d="M2 21c2.5-1.6 5-1.6 7.5 0s5 1.6 7.5 0 3.5-1 5-1"/>' },
  cano: { clave: "cano", nombre: "Caño obstruido", tipo: "canal", gota: ["#9fb6cc", "#4b6480"],
    icono: '<path d="M2 8h20M2 16h20"/><circle cx="9" cy="12" r="2.2"/><path d="M13 13.5l2-3 2 3z"/>' },
  grieta: { clave: "grieta", nombre: "Grieta / Deslizamiento", tipo: "grieta", gota: ["#ffc46b", "#d9770b"],
    icono: '<path d="M3 20h18L14 6l-3 5-2-2z"/><path d="M13 11l-1.5 3 2 1.5-1 3"/>' },
  arbol: { clave: "arbol", nombre: "Árbol o poste", tipo: "arbol", gota: ["#ffb35c", "#e0661a"],
    icono: '<path d="M12 21v-7"/><path d="M12 14c-4 0-6.5-2.5-6.5-5.5S8.5 3 12 3s6.5 2.5 6.5 5.5S16 14 12 14z"/><path d="M8 21h8"/>' },
  humo: { clave: "humo", nombre: "Quema / Humo", tipo: "humo", gota: ["#ff9a8a", "#e0413b"],
    icono: '<path d="M12 21c-3.9 0-6.5-2.6-6.5-6 0-3.2 2.2-5 3.5-7.5.6 1.8 1.6 2.8 2.8 3.3C11.5 7.5 13 5 15.5 3'
      + 'c-.3 3 3 5.3 3 10 0 4.6-2.6 8-6.5 8z"/>' },
  otro: { clave: "otro", nombre: "Otro", tipo: "otro", gota: ["#a9bccd", "#56708a"],
    icono: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>' },
};

/** Las 6 de la cuadrícula rápida de la vista ciudadana, en orden. */
export const RAPIDAS: Categoria[] = [CATEGORIAS.arroyo, CATEGORIAS.calle, CATEGORIAS.cano, CATEGORIAS.grieta,
  CATEGORIAS.arbol, CATEGORIAS.humo];

/** Categoría de un reporte guardado (tipo del servidor + inicio de la descripción). */
export function categoriaDe(r: { tipo: string; descripcion?: string }): Categoria {
  const d = (r.descripcion ?? "").toLowerCase();
  const por = RAPIDAS.find((c) => d.startsWith(c.nombre.toLowerCase()));
  if (por) return por;
  switch (r.tipo) {
    case "encharcamiento": return d.includes("calle") ? CATEGORIAS.calle : CATEGORIAS.arroyo;
    case "canal": return CATEGORIAS.cano;
    case "grieta": case "tierra": return CATEGORIAS.grieta;
    case "arbol": return CATEGORIAS.arbol;
    case "humo": return CATEGORIAS.humo;
    default: return CATEGORIAS.otro;
  }
}

/** SVG del ícono como texto (para los marcadores de Leaflet). */
export const svgIcono = (c: Categoria, tam = 16) =>
  `<svg width="${tam}" height="${tam}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" `
  + `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${c.icono}</svg>`;

/** Aviso entre pestañas del mismo navegador: la vista ciudadana avisa y el panel recarga al instante. */
export const CANAL_REPORTES = "bp-reportes";
export function avisarReporteNuevo(codigo: string) {
  try {
    const canal = new BroadcastChannel(CANAL_REPORTES);
    canal.postMessage({ codigo });
    canal.close();
  } catch {
    /* navegador sin BroadcastChannel: el panel lo verá en la siguiente consulta periódica */
  }
}
