/** RoutingProvider: búsqueda de lugares, dirección de un punto y rutas detrás de una interfaz (patrón Adapter).
 *
 *  `MapboxRoutingAdapter` usa Mapbox Geocoding (v5, limitado a Barranquilla y en español) más el buscador local de
 *  lugares de ayuda de OpenStreetMap. `GoogleRoutingAdapter` usa Places Autocomplete (New), Place Details y
 *  Geocoding de Google por el servidor. Las rutas siempre pasan por el servidor: allí el proveedor activo (MAP_PROVIDER) da las
 *  trayectorias y el motor de rutas seguras (SafeRoutingEngine) las evalúa con zonas, arroyos y reportes. */
import { apiRutaSegura, type PerfilRuta, type RespuestaRutaSegura } from "../api_ayuda";
import type { ConfigMapa } from "../atlas/config";
import type { Punto } from "./MapProvider";

export interface LugarBuscado {
  id: string;
  nombre: string;
  detalle: string;
  lat: number;
  lon: number;
  /** Categoría del punto de ayuda (hospital, colegio, policía…) si viene de OpenStreetMap. */
  categoria?: string;
  /** Sugerencia de Google sin ubicación todavía: `resolver` la pide al elegirla. */
  placeId?: string;
}

export interface RoutingAdapter {
  readonly proveedor: "mapbox" | "google";
  /** Espera tras la última tecla antes de buscar (ms). */
  readonly esperaMs: number;
  searchPlaces(query: string, biasCoords?: Punto | null, senal?: AbortSignal): Promise<LugarBuscado[]>;
  /** Dirección corta del punto («Cra. 10 # 35-14»), o null si no se encuentra. */
  reverseGeocode(lng: number, lat: number, senal?: AbortSignal): Promise<string | null>;
  fetchRoutes(origin: Punto, destination: Punto, mode: PerfilRuta): Promise<RespuestaRutaSegura>;
  /** Ubicación de un resultado que aún no la tiene (sugerencias de Google). */
  resolver?(l: LugarBuscado): Promise<LugarBuscado | null>;
}

// Área de Barranquilla (lon y lat mínimos y máximos).
export const CAJA_BARRANQUILLA = [-74.88, 10.9, -74.75, 11.06] as const;
export const enBarranquilla = (p: Punto) =>
  p.lon >= CAJA_BARRANQUILLA[0] && p.lon <= CAJA_BARRANQUILLA[2] && p.lat >= CAJA_BARRANQUILLA[1] && p.lat <= CAJA_BARRANQUILLA[3];

/** «Carrera 10 # 35-14, Barranquilla, Atlántico» → «Cra. 10 # 35-14». */
export function direccionCorta(texto: string): string {
  const primera = texto.split(",")[0].trim();
  return primera
    .replace(/^Carrera\b/i, "Cra.")
    .replace(/^Calle\b/i, "Cl.")
    .replace(/^Avenida\b/i, "Av.")
    .replace(/^Diagonal\b/i, "Dg.")
    .replace(/^Transversal\b/i, "Tv.");
}

/** Lugares de ayuda de OpenStreetMap por nombre (servidor): Mapbox casi no tiene sitios de Barranquilla. */
async function buscarLocal(q: string, senal?: AbortSignal): Promise<LugarBuscado[]> {
  try {
    const r = await fetch(`/api/publico/ruta-segura/buscar?q=${encodeURIComponent(q)}`, { signal: senal });
    const j = (await r.json()) as { resultados: LugarBuscado[] };
    return j.resultados;
  } catch {
    return [];
  }
}

const rutasDelServidor = (o: Punto, d: Punto, modo: PerfilRuta) => apiRutaSegura.rutas(o, d, modo);

export class MapboxRoutingAdapter implements RoutingAdapter {
  readonly proveedor = "mapbox" as const;
  readonly esperaMs = 280;
  constructor(private token: string | null) {}

  async searchPlaces(query: string, biasCoords?: Punto | null, senal?: AbortSignal): Promise<LugarBuscado[]> {
    const q = query.trim();
    if (q.length < 3) return [];
    const locales = buscarLocal(q, senal);
    const mapbox = !this.token ? Promise.resolve([] as LugarBuscado[]) : fetch(
      `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(q)}.json`
        + `?bbox=${CAJA_BARRANQUILLA.join(",")}&language=es&country=co&limit=5`
        + (biasCoords ? `&proximity=${biasCoords.lon.toFixed(4)},${biasCoords.lat.toFixed(4)}` : "")
        + `&access_token=${this.token}`, { signal: senal })
      .then((r) => r.json())
      .then((j: { features?: { id: string; text: string; place_name: string; center: [number, number] }[] }) =>
        (j.features ?? []).map((f) => ({
          id: f.id, nombre: f.text, detalle: f.place_name.replace(`${f.text}, `, ""), lat: f.center[1], lon: f.center[0],
        })))
      .catch(() => [] as LugarBuscado[]);
    const [a, b] = await Promise.all([locales, mapbox]);
    return [...a, ...b].slice(0, 7);
  }

  async reverseGeocode(lng: number, lat: number, senal?: AbortSignal): Promise<string | null> {
    if (!this.token) return null;
    try {
      const r = await fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lng.toFixed(5)},${lat.toFixed(5)}.json`
        + `?language=es&types=address,poi,neighborhood&access_token=${this.token}`, { signal: senal });
      const j = (await r.json()) as { features?: { place_name: string; text: string; address?: string; place_type: string[] }[] };
      const f = j.features?.[0];
      if (!f) return null;
      if (f.place_type.includes("address")) return direccionCorta(f.address ? `${f.text} # ${f.address}` : f.text);
      return direccionCorta(f.place_name);
    } catch {
      return null;
    }
  }

  fetchRoutes(origin: Punto, destination: Punto, mode: PerfilRuta) {
    return rutasDelServidor(origin, destination, mode);
  }
}

/** Google Maps Platform, a través del servidor (la clave no viaja en cada búsqueda y el servidor pasa a Mapbox solo
 *  si Google no tiene cuota o rechaza la clave):
 *  · searchPlaces → Places Autocomplete (New) con locationRestriction en Barranquilla y token de sesión, más los
 *    lugares de ayuda de OpenStreetMap; caché en memoria y 450 ms de espera tras la última tecla;
 *  · resolver → Place Details (New) para la ubicación de la sugerencia elegida (cierra la sesión);
 *  · reverseGeocode → Geocoding inverso (respaldo: Mapbox);
 *  · fetchRoutes → Routes API (WALK con alternativas) y el mismo motor de rutas seguras. */
export class GoogleRoutingAdapter implements RoutingAdapter {
  readonly proveedor = "google" as const;
  readonly esperaMs = 450;
  private cache = new Map<string, LugarBuscado[]>();
  private direcciones = new Map<string, string | null>();
  private sesion = nuevaSesion();

  async searchPlaces(query: string, biasCoords?: Punto | null, senal?: AbortSignal): Promise<LugarBuscado[]> {
    const q = query.trim().replace(/\s+/g, " ");
    if (q.length < 3) return [];
    const k = q.toLowerCase();
    const hit = this.cache.get(k);
    if (hit) return hit;
    const sesgo = biasCoords ? `&lat=${biasCoords.lat.toFixed(4)}&lon=${biasCoords.lon.toFixed(4)}` : "";
    const google = fetch(`/api/publico/lugares/autocompletar?q=${encodeURIComponent(q)}&sesion=${this.sesion}${sesgo}`, { signal: senal })
      .then((r) => (r.ok ? r.json() : { resultados: [] }))
      .then((j: { resultados: (Omit<LugarBuscado, "lat" | "lon"> & { lat?: number; lon?: number })[] }) =>
        j.resultados.map((x) => ({ ...x, lat: x.lat ?? NaN, lon: x.lon ?? NaN, placeId: x.lat === undefined ? x.id : undefined })))
      .catch(() => [] as LugarBuscado[]);
    const [locales, externos] = await Promise.all([buscarLocal(q, senal), google]);
    const res = [...locales.slice(0, 3), ...externos].slice(0, 7);
    if (!senal?.aborted) {
      this.cache.set(k, res);
      if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
    }
    return res;
  }

  async resolver(l: LugarBuscado): Promise<LugarBuscado | null> {
    if (!l.placeId) return l;
    try {
      const r = await fetch(`/api/publico/lugares/detalle?id=${encodeURIComponent(l.placeId)}&sesion=${this.sesion}`);
      this.sesion = nuevaSesion();
      if (!r.ok) return null;
      const d = (await r.json()) as { lat: number; lon: number; detalle: string };
      return { ...l, lat: d.lat, lon: d.lon, detalle: l.detalle || direccionCorta(d.detalle), placeId: undefined };
    } catch {
      return null;
    }
  }

  async reverseGeocode(lng: number, lat: number, senal?: AbortSignal): Promise<string | null> {
    const k = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    if (this.direcciones.has(k)) return this.direcciones.get(k)!;
    try {
      const r = await fetch(`/api/publico/lugares/direccion?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`, { signal: senal });
      const d = r.ok ? ((await r.json()) as { direccion: string | null }).direccion : null;
      this.direcciones.set(k, d);
      return d;
    } catch {
      return null;
    }
  }

  fetchRoutes(origin: Punto, destination: Punto, mode: PerfilRuta) {
    return rutasDelServidor(origin, destination, mode);
  }
}

function nuevaSesion(): string {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function routingAdapter(cfg: ConfigMapa | null): RoutingAdapter {
  if (cfg?.proveedor === "google") return new GoogleRoutingAdapter();
  return new MapboxRoutingAdapter(cfg?.mapbox_token ?? null);
}
