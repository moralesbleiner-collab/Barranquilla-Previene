// Puntos de ayuda cercanos y ruta de evacuación a pie (datos de OpenStreetMap, © colaboradores, ODbL).
// Cartografía complementaria: no es un registro oficial de albergues.
import { sesion } from "./api";
import type { TipoAmenaza } from "./tipos";

export type CategoriaAyuda =
  | "hospital" | "clinica" | "bomberos" | "policia" | "colegio" | "universidad" | "centro_comunitario"
  | "punto_encuentro" | "refugio" | "albergue" | "templo_refugio";

export interface PuntoAyuda {
  id: string;
  categoria: CategoriaAyuda;
  rotulo: string;
  nombre: string | null;
  posible_albergue: boolean;
  nota?: string;
  lat: number;
  lon: number;
  /** Distancia en línea recta (la de la ruta va en RutaAyuda.longitud_m). */
  distancia_m?: number;
  minutos_a_pie?: number;
  /** Distancia y minutos por la ruta a pie real del SafeRoutingEngine (los mismos que muestra la Ruta segura). */
  ruta_m?: number;
  ruta_min?: number;
}

export interface LineaRuta {
  type: "LineString";
  coordinates: [number, number][]; // [lon, lat]
}

/** Reporte ciudadano vigente a menos de 45 m de una ruta (lo dibuja el mapa sobre la ruta elegida). */
export interface ReporteEnVia {
  /** Identificador opaco (no es el código de seguimiento). */
  id: string;
  tipo: "encharcamiento" | "tierra" | "arbol" | "humo";
  /** «Calle inundada», «Arroyo peligroso», «Árbol o poste caído»… */
  categoria: string;
  gravedad: "critico" | "medio";
  lat: number;
  lng: number;
  minutos_extra: number;
  estado: string;
  creado_en: string | null;
}

export interface RutaAyuda {
  disponible: boolean;
  motivo?: string;
  destino?: PuntoAyuda;
  geometria?: LineaRuta;
  longitud_m?: number;
  /** Aproximación a 4 km/h. */
  minutos_a_pie?: number;
  metros_dentro_zona?: number;
  /** Veces que la ruta cruza un arroyo o cauce. */
  cruces_arroyo?: number;
  /** Sale de la zona de amenaza en pocos metros (se pinta en verde). */
  salida_rapida?: boolean;
  /** «mapbox»: ruta peatonal de Mapbox Directions; «local»: calles de OpenStreetMap en el servidor. */
  fuente?: "mapbox" | "google" | "local";
  alternativas?: number;
  aviso?: string;
  /** Puntos de riesgo del motor de rutas seguras (menos = más segura). */
  puntos?: number;
  /** Minutos sumados por reportes en la vía y cuáles son. */
  retraso_reportes_min?: number;
  reportes_en_via?: ReporteEnVia[];
  insignia?: InsigniaRuta;
  detalle?: string | null;
  modo?: ModoRuta;
}

export interface AyudaCerca {
  disponible: boolean;
  tipo: TipoAmenaza;
  nombre_tipo: string;
  puntos: PuntoAyuda[];
  ruta: RutaAyuda;
  atribucion: string;
  aviso: string;
  fecha_datos_osm: string | null;
  /** Solo en la consulta pública: zona de amenaza del tipo que contiene el punto. */
  en_zona?: { id: string; nombre: string; nivel: string } | null;
  /** Solo en la consulta de funcionario: ruta a cada punto de la lista, para cambiar de destino sin esperar. */
  rutas?: Record<string, RutaAyuda>;
  /** Solo en la consulta de funcionario. */
  id?: string;
  id_zona?: string;
  /** Solo en la consulta de funcionario: el pin del inmueble en el mapa, origen exacto de las rutas. */
  origen?: { lat: number; lon: number };
  modo?: ModoRuta;
}

export interface ZonaAyuda {
  id: string;
  nombre: string;
  tipo: TipoAmenaza;
  nombre_tipo: string;
  centro: { lat: number; lon: number };
  puntos_cercanos: PuntoAyuda[];
  puntos_a_1500m: number;
  categorias_a_1500m: Partial<Record<CategoriaAyuda, number>>;
  sin_punto_cercano: boolean;
  inmuebles: number;
  /** null = «menos de 5» (suprimido por privacidad). */
  inmuebles_sin_punto_1500m: number | null;
  personas_sin_punto_1500m: number | null;
  hallazgo: string | null;
}

export interface ResumenAyuda {
  disponible: boolean;
  radio_m?: number;
  distancia?: string;
  zonas: ZonaAyuda[];
  atribucion: string;
  aviso: string;
  fecha_datos_osm: string | null;
}

/** Desde dónde se buscan los puntos: una ubicación (consulta pública) o un inmueble (sesión de funcionario). */
export type OrigenAyuda = { lat: number; lon: number; tipo: TipoAmenaza } | { inmuebleId: string };

async function pedirAyuda<T>(ruta: string): Promise<T> {
  const t = sesion.token();
  const r = await fetch(ruta, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
  if (!r.ok) {
    let detalle = `${r.status}`;
    try {
      const j = await r.json();
      if (typeof j.detail === "string") detalle = j.detail;
    } catch {
      /* sin cuerpo JSON */
    }
    throw new Error(detalle);
  }
  return r.json() as Promise<T>;
}

export const apiAyuda = {
  /** Resumen público por zona: puntos seguros más cercanos y zonas sin ninguno a menos de 1.500 m. */
  zonas: () => pedirAyuda<ResumenAyuda>("/api/publico/ayuda/zonas"),
  /** Puntos seguros y ruta a pie desde una ubicación (el servidor no la guarda). Con `destino`, la ruta va a ese
   *  punto (uno de los puntos seguros cercanos) en vez de al más cercano. */
  cerca: (lat: number, lon: number, tipo: TipoAmenaza, destino?: string) =>
    pedirAyuda<AyudaCerca>(`/api/publico/ayuda/cerca?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&tipo=${tipo}`
      + (destino ? `&destino=${encodeURIComponent(destino)}` : "")),
  /** Puntos seguros y ruta a pie para un inmueble (requiere sesión de funcionario). */
  inmueble: (id: string, destino?: string) =>
    pedirAyuda<AyudaCerca>(`/api/funcionario/ayuda/inmuebles/${encodeURIComponent(id)}`
      + (destino ? `?destino=${encodeURIComponent(destino)}` : "")),
  /** Según el origen, la consulta pública o la de funcionario. */
  desde: (o: OrigenAyuda, destino?: string) =>
    ("inmuebleId" in o ? apiAyuda.inmueble(o.inmuebleId, destino) : apiAyuda.cerca(o.lat, o.lon, o.tipo, destino)),
};

// --- Ruta segura (vista ciudadana) -------------------------------------------------------------------------------
// El origen y el destino se envían por POST (no quedan en la dirección ni en los registros); el servidor los usa para
// pedir las rutas al proveedor de mapas activo y no los guarda.

export type PerfilRuta = "walking" | "driving";

export interface ZonaEnPunto {
  id: string;
  nombre: string;
  tipo: TipoAmenaza;
  nombre_tipo: string;
  nivel: "alta" | "media";
}

export type ModoRuta = "emergencia" | "preventivo";
export type FuenteRuta = "mapbox" | "google" | "local";
export interface InsigniaRuta { texto: string; tono: "verde" | "ambar" | "coral" }

export interface RutaSegura {
  id: string;
  puesto: number;
  etiqueta: string;
  geometria: LineaRuta;
  distancia_m: number;
  /** Tiempo total: el del proveedor (en carro, con el tráfico actual) más la demora por reportes en la vía. */
  duracion_s: number;
  minutos: number;
  /** Tiempo del proveedor sin la demora por reportes. */
  duracion_base_s?: number;
  minutos_base?: number;
  /** Minutos sumados por reportes activos a menos de 45 m (+4 calle inundada o arroyo, +2 árbol o poste caído). */
  retraso_reportes_min?: number;
  /** En carro: minutos de más por el tráfico de este momento. */
  trafico_min?: number;
  /** Puntos de riesgo (menos = más segura). */
  puntos: number;
  cruces_abiertos: number;
  cruces_canalizados: number;
  reportes_criticos: number;
  reportes_medios: number;
  metros_zona_alta: number;
  metros_zona_media: number;
  /** Metros hasta salir de la zona de amenaza en la que está el origen (0 si no está en ninguna). */
  salida_zona_m: number;
  cruces_arroyo: number;
  metros_zona: number;
  reportes_cercanos: number;
  salida_rapida: boolean;
  insignia: InsigniaRuta;
  detalle: string | null;
  /** Reportes vigentes a menos de 45 m de esta ruta (los que suman puntos y minutos). */
  reportes_en_via?: ReporteEnVia[];
}

export interface RespuestaRutaSegura {
  disponible: boolean;
  fuente: FuenteRuta | null;
  perfil: PerfilRuta;
  /** «emergencia»: lluvia sobre el umbral o alerta en el origen (real o simulada); «preventivo»: sin alerta. */
  modo: ModoRuta;
  rutas: RutaSegura[];
  origen_en_zona: ZonaEnPunto | null;
  destino_en_zona: ZonaEnPunto | null;
  /** El origen no está cerca de ninguna calle (río, puerto o predio cerrado). */
  origen_fuera_de_calle?: boolean;
  aviso?: string | null;
  nota?: string;
  motivo?: string;
}

export interface LugaresSeguros {
  disponible: boolean;
  puntos: (PuntoAyuda & { fuera_de_zona?: boolean; cruza_via_rapida?: boolean })[];
  origen_en_zona: ZonaEnPunto | null;
}

async function enviarAyuda<T>(ruta: string, cuerpo: unknown): Promise<T> {
  const r = await fetch(ruta, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
  if (!r.ok) {
    let detalle = `${r.status}`;
    try {
      const j = await r.json();
      if (typeof j.detail === "string") detalle = j.detail;
    } catch {
      /* sin cuerpo JSON */
    }
    throw new Error(detalle);
  }
  return r.json() as Promise<T>;
}

const coord = (p: { lat: number; lon: number }) => ({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) });

export const apiRutaSegura = {
  /** Los 3 lugares de ayuda más cercanos fuera de toda zona de amenaza. */
  lugares: (p: { lat: number; lon: number }) => enviarAyuda<LugaresSeguros>("/api/publico/ruta-segura/lugares", coord(p)),
  /** Hasta 3 rutas reales ordenadas por seguridad (la primera es la recomendada). */
  rutas: (origen: { lat: number; lon: number }, destino: { lat: number; lon: number }, perfil: PerfilRuta) =>
    enviarAyuda<RespuestaRutaSegura>("/api/publico/ruta-segura", { origen: coord(origen), destino: coord(destino), perfil }),
};
