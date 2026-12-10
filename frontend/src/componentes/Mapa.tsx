import type { ReactNode } from "react";
import { Suspense, lazy, useEffect, useMemo } from "react";
import { CircleMarker, GeoJSON, MapContainer, TileLayer, Tooltip, ZoomControl, useMap } from "react-leaflet";
import L from "leaflet";
import type { GeoJSONAmenazas, Nivel, PuntoInmueble, Reporte, TipoAmenaza } from "../tipos";
import { useConfigMapa } from "../atlas/config";
import { areaTapadaDe } from "../atlas/encuadre";
import CapaInmuebles from "./CapaInmuebles";
import { CapaReportes } from "./Reportes";
import { CapaAyuda } from "./PuntosAyuda";
import type { PuntoAyuda, RutaAyuda } from "../api_ayuda";

// Sistema de diseño Territorio Previene: el color del pin es el nivel de riesgo (matices GIS) y el color del
// polígono es el tipo de amenaza. Su intensidad separa amenaza media y alta.
export const COLOR_NIVEL: Record<Nivel, string> = {
  bajo: "#75e0c4",
  medio: "#f6d678",
  alto: "#ffb264",
  critico: "#ff807e",
};
// Codificación secundaria: el tamaño crece con el nivel, para no depender solo del color.
export const RADIO_NIVEL: Record<Nivel, number> = { bajo: 3, medio: 4, alto: 5.5, critico: 7.5 };
export const COLOR_AMENAZA: Record<TipoAmenaza, string> = {
  inundacion: "#64c9e5",
  deslizamiento: "#efb875",
  incendio_forestal: "#dda0a5",
};
// Además del color, el trazo distingue el tipo de amenaza.
export const TRAZO_TIPO: Record<TipoAmenaza, string | undefined> = {
  inundacion: undefined,
  deslizamiento: "8 5",
  incendio_forestal: "2 5",
};
const RELLENO_NIVEL_AMENAZA = { baja: 0.1, media: 0.17, alta: 0.2 };
const GROSOR_NIVEL_AMENAZA = { baja: 1.2, media: 1.45, alta: 0.75 };
export const AGUA = "#81cfe4";
// Mosaicos estándar de OpenStreetMap; estilos.css los oscurece (clase .leaflet-tile-pane) hacia el tono del atlas.
export const MAPA_BASE = {
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
};

/** Márgenes que tapan los paneles flotantes sobre el mapa de Leaflet (ver atlas/encuadre.ts). */
export const areaTapada = (mapa: L.Map) => areaTapadaDe(mapa.getContainer());

/** Vuela hasta un punto dejándolo en el centro del área libre del mapa (no debajo de los paneles). */
export function volarA(mapa: L.Map, destino: L.LatLngExpression, zoom: number, duracion = 1.1) {
  const { izq, der, arr, aba } = areaTapada(mapa);
  const tam = mapa.getSize();
  const desplazamiento = L.point(tam.x / 2 - (izq + tam.x - der) / 2, tam.y / 2 - (arr + tam.y - aba) / 2);
  const centro = mapa.unproject(mapa.project(destino, zoom).add(desplazamiento), zoom);
  mapa.flyTo(centro, zoom, { duration: duracion });
}

/** Créditos del mapa base en una línea fuera del mapa (en celular reemplazan al control de Leaflet). */
export function CreditosMapa() {
  const [cfg] = useConfigMapa();
  return (
    <p className="creditos-mapa">
      {cfg?.motor === "mapbox" && <>© <a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer">Mapbox</a> </>}
      {cfg?.motor === "google" && <>Mapa © Google · </>}
      {cfg?.motor === "google" ? "datos de riesgo y arroyos: " : "© "}colaboradores de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>
    </p>
  );
}

/** Estilo de un polígono de amenaza: color por tipo, intensidad por nivel, refuerzo si está seleccionado. */
export function estiloAmenaza(tipo: TipoAmenaza, nivel: "baja" | "media" | "alta", sel = false, atenuada = false) {
  const color = COLOR_AMENAZA[tipo];
  return {
    color,
    weight: sel ? 2.1 : GROSOR_NIVEL_AMENAZA[nivel],
    dashArray: TRAZO_TIPO[tipo],
    fillColor: color,
    fillOpacity: sel ? 0.28 : RELLENO_NIVEL_AMENAZA[nivel] * (atenuada ? 0.4 : 1),
    opacity: atenuada ? 0.4 : 1,
  };
}

export type Vista = "hoy" | "plan";

interface Props {
  amenazas: GeoJSONAmenazas | null;
  puntos?: PuntoInmueble[];
  vista?: Vista;
  zonaSel?: string | null;
  inmuebleSel?: string | null;
  onInmueble?: (id: string) => void;
  onZona?: (id: string) => void;
  /** Relleno por zona (vista de lluvia): id_zona -> color. */
  colorZona?: Record<string, string>;
  reportes?: Reporte[];
  reporteSel?: string | null;
  onReporte?: (codigo: string) => void;
  /** Estaciones de lluvia con su etiqueta (vista de alertas). */
  estaciones?: { id: string; lat: number; lon: number; etiqueta: string }[];
  /** Puntos seguros y ruta de evacuación a pie del inmueble elegido (los dibujan los dos motores). */
  ayuda?: { puntos: PuntoAyuda[]; ruta: RutaAyuda | null } | null;
  /** Capas extra de react-leaflet (riesgo en vivo). Solo se dibujan con el motor Leaflet. */
  capas?: ReactNode;
}

export type PropsMapa = Props;

// Mapbox GL (≈1,7 MB) solo se descarga si el servidor lo habilita.
const MapaVectorial = lazy(() => import("../atlas/MapaVectorial"));

/** Mapa de la oficina: Mapbox GL vectorial si hay token; si no (o si Mapbox falla), Leaflet + OpenStreetMap. */
export default function Mapa(props: Props) {
  const [cfg, caer] = useConfigMapa();
  if (!cfg) return <div className="mapa" />;
  if (cfg.motor !== "leaflet") {
    return (
      <Suspense fallback={<div className="mapa" />}>
        <MapaVectorial {...props} cfg={cfg} onFallo={caer} />
      </Suspense>
    );
  }
  return <MapaLeaflet {...props} />;
}

function Encuadre({ amenazas, zonaSel }: { amenazas: GeoJSONAmenazas | null; zonaSel: string | null }) {
  const mapa = useMap();
  useEffect(() => {
    if (!amenazas) return;
    const feats = amenazas.features.filter((f) => !zonaSel || f.properties.id_zona === zonaSel);
    if (!feats.length) return;
    const b = L.geoJSON({ type: "FeatureCollection", features: feats } as GeoJSON.FeatureCollection).getBounds();
    mapa.flyToBounds(b, { padding: [30, 30], maxZoom: zonaSel ? 16 : 14, duration: 0.6 });
  }, [mapa, amenazas, zonaSel]);
  return null;
}

function MapaLeaflet({
  amenazas, puntos = [], vista = "hoy", zonaSel = null, inmuebleSel = null, onInmueble, onZona, colorZona,
  reportes, reporteSel = null, onReporte, estaciones, ayuda, capas,
}: Props) {
  const llave = useMemo(() => JSON.stringify(colorZona ?? {}) + (zonaSel ?? ""), [colorZona, zonaSel]);
  return (
    <MapContainer center={[10.97, -74.81]} zoom={12} preferCanvas className="mapa" zoomControl={false}>
      <TileLayer {...MAPA_BASE} />
      <ZoomControl position="topright" />
      <Encuadre amenazas={amenazas} zonaSel={zonaSel} />
      {amenazas && (
        <GeoJSON
          key={llave}
          data={amenazas}
          style={(f) => {
            const p = f!.properties as GeoJSONAmenazas["features"][number]["properties"];
            if (p.elemento === "cauce") return { color: AGUA, weight: 2, opacity: 0.93 };
            const nivel = p.nivel ?? "media";
            const color = colorZona?.[p.id_zona];
            const atenuada = zonaSel !== null && p.id_zona !== zonaSel;
            const base = estiloAmenaza(p.tipo, nivel, p.id_zona === zonaSel, atenuada);
            // En la vista de lluvia el relleno pasa a ser el estado de la zona.
            return color
              ? { ...base, color, fillColor: color, fillOpacity: nivel === "alta" ? 0.42 : 0.28, weight: base.weight + 0.6 }
              : base;
          }}
          onEachFeature={(f, capa) => {
            const p = f.properties as GeoJSONAmenazas["features"][number]["properties"];
            const extra = p.elemento === "cauce" ? "cauce" : `amenaza ${p.nivel}`;
            const umbral = p.umbral_mm_h ? `<br>Umbral de lluvia: ${p.umbral_mm_h} mm/h` : "";
            capa.bindTooltip(`<b>${p.id_zona} · ${p.nombre}</b><br>${p.nombre_tipo} · ${extra}${umbral}`, { sticky: true });
            if (onZona) capa.on("click", () => onZona(p.id_zona));
          }}
        />
      )}
      {puntos.length > 0 && onInmueble && (
        <CapaInmuebles puntos={puntos} vista={vista} zonaSel={zonaSel} inmuebleSel={inmuebleSel}
          onInmueble={onInmueble} />
      )}
      {reportes && onReporte && <CapaReportes reportes={reportes} sel={reporteSel} onSel={onReporte} />}
      {estaciones?.map((e) => (
        <CircleMarker key={e.id} center={[e.lat, e.lon]} radius={9}
          pathOptions={{ color: "#eaf5fd", weight: 2, fillColor: "#539ff0", fillOpacity: 1 }}>
          <Tooltip permanent direction="top" offset={[0, -8]}>{e.etiqueta}</Tooltip>
        </CircleMarker>
      ))}
      {ayuda && <CapaAyuda puntos={ayuda.puntos} ruta={ayuda.ruta} />}
      {capas}
    </MapContainer>
  );
}
