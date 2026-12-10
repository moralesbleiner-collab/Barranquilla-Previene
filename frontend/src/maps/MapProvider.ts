/** MapProvider: el mapa detrás de una interfaz (patrón Adapter): Google Maps Platform o Mapbox.
 *
 *  La aplicación solo habla con `MapAdapter`. `MAP_PROVIDER` (servidor, expuesto en /api/config como `mapa.motor`)
 *  elige la implementación: `GoogleMapAdapter` (Google Maps JavaScript API) o `AtlasController` (Mapbox GL JS v3). */
import type { PuntoAyuda, RutaAyuda } from "../api_ayuda";
import type { GeoJSONAmenazas, GeoJSONArroyos, PuntoInmueble, Reporte } from "../tipos";
import { marcarFalloGoogle, type ConfigMapa } from "../atlas/config";
import type { Estacion, LugarMapa, Manejadores, Rol, RutaMapa, VistaRiesgo } from "../atlas/AtlasController";

export interface Punto { lat: number; lon: number }
export interface Caja { oeste: number; sur: number; este: number; norte: number }
export interface Margen { top: number; bottom: number; left: number; right: number }
/** Destino de una ruta: con sigla y color se dibuja como el punto de ayuda (H, E, P…). */
export interface DestinoMapa extends Punto { sigla?: string; color?: string }

export interface MapAdapter {
  readonly proveedor: "mapbox" | "google";
  setHandlers(h: Manejadores): void;
  destroy(): void;

  // Cámara
  flyTo(p: Punto, zoom?: number): void;
  /** Encuadra la caja dejando libre el margen (paneles que tapan el mapa). */
  fitBounds(caja: Caja, margen?: Partial<Margen>): void;
  centrar(p: Punto): void;

  // Capas vectoriales: zonas de amenaza y cauces (zonas_amenaza.geojson) y arroyos de OpenStreetMap.
  setAmenazas(g: GeoJSONAmenazas, colorZona?: Record<string, string>, zonaSel?: string | null): void;
  setArroyos(g: GeoJSONArroyos | null): void;
  enfocarZona(id: string | null): void;

  // Marcadores: gotas de reportes, inmuebles (solo Alcaldía), estaciones, lugares guardados, punto tocado.
  setReportes(reportes: Reporte[], sel: string | null): void;
  setInmuebles(puntos: PuntoInmueble[], vista: VistaRiesgo, zonaSel: string | null): void;
  seleccionarInmueble(id: string | null): void;
  setEstaciones(lista: Estacion[]): void;
  setLugares(lista: LugarMapa[]): void;
  setPunto(p: Punto | null): void;
  /** Ubicación GPS real (punto azul) y, al reportar, el círculo del radio permitido (radioM; null sin círculo). */
  setUbicacion(p: Punto | null, radioM: number | null): void;

  // Rutas: la de evacuación de la ficha y las rutas seguras ciudadanas (la elegida resaltada).
  setAyuda(puntos: PuntoAyuda[], ruta: RutaAyuda | null): void;
  setRutas(rutas: RutaMapa[], sel: string | null, origen: Punto | null, destino: DestinoMapa | null): void;

  /** Espera un toque en el mapa y devuelve ese punto (cursor en cruz mientras tanto). Rechaza si se cancela. */
  pickLocationOnMap(senal?: AbortSignal): Promise<Punto>;
}

/** Google falló al montar: no es un error del mapa, la configuración ya pasó a Mapbox. */
export class CambioDeMotor extends Error {}

/** Monta el mapa del motor configurado. Con Google, si la clave falla, no hay cuota o el SDK no carga, pasa en
 *  silencio a Mapbox (y la sesión sigue en Mapbox). Si tampoco hay Mapbox, rechaza: el componente usa Leaflet. */
export async function montarMapa(cfg: ConfigMapa, contenedor: HTMLElement, rol: Rol): Promise<MapAdapter> {
  if (cfg.motor === "google" && cfg.google_maps_key) {
    try {
      const { GoogleMapAdapter } = await import("./GoogleMapAdapter");
      return await GoogleMapAdapter.mount(contenedor, cfg.google_maps_key, rol);
    } catch (e) {
      contenedor.innerHTML = "";
      contenedor.removeAttribute("style");
      // La configuración pasa a Mapbox y el componente vuelve a montar el mapa (una sola vez, sin dos mapas a la par).
      marcarFalloGoogle(e);
      throw new CambioDeMotor();
    }
  }
  if (!cfg.mapbox_token || !cfg.estilo) throw new Error("Sin token de Mapbox");
  const { AtlasController } = await import("../atlas/AtlasController");
  return AtlasController.mount(contenedor, { token: cfg.mapbox_token, estilo: cfg.estilo, rol });
}
