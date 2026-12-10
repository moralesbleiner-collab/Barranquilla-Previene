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
}

export interface LineaRuta {
  type: "LineString";
  coordinates: [number, number][]; // [lon, lat]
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
  aviso?: string;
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
  /** Solo en la consulta de funcionario. */
  id?: string;
  id_zona?: string;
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
  /** Puntos seguros y ruta a pie desde una ubicación (el servidor no la guarda). */
  cerca: (lat: number, lon: number, tipo: TipoAmenaza) =>
    pedirAyuda<AyudaCerca>(`/api/publico/ayuda/cerca?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&tipo=${tipo}`),
  /** Puntos seguros y ruta a pie para un inmueble (requiere sesión de funcionario). */
  inmueble: (id: string) => pedirAyuda<AyudaCerca>(`/api/funcionario/ayuda/inmuebles/${encodeURIComponent(id)}`),
  /** Según el origen, la consulta pública o la de funcionario. */
  desde: (o: OrigenAyuda) => ("inmuebleId" in o ? apiAyuda.inmueble(o.inmuebleId) : apiAyuda.cerca(o.lat, o.lon, o.tipo)),
};
