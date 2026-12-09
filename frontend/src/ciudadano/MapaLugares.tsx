import { Suspense, lazy, useEffect } from "react";
import { CircleMarker, GeoJSON, MapContainer, Marker, TileLayer, ZoomControl, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import { AGUA, MAPA_BASE, estiloAmenaza } from "../componentes/Mapa";
import { useConfigMapa } from "../atlas/config";
import { CapaReportes } from "../componentes/Reportes";
import type { Aviso, GeoJSONAmenazas, GeoJSONArroyos, LugarGuardado, Reporte } from "../tipos";
import type { Punto } from "./Comunidad";

function AlTocar({ onPunto }: { onPunto: (p: Punto) => void }) {
  useMapEvents({ click: (e) => onPunto({ lat: e.latlng.lat, lon: e.latlng.lng }) });
  return null;
}

function Centrar({ punto }: { punto: Punto | null }) {
  const mapa = useMap();
  useEffect(() => {
    if (punto) mapa.flyTo([punto.lat, punto.lon], Math.max(mapa.getZoom(), 15), { duration: 0.6 });
  }, [mapa, punto]);
  return null;
}

const iconoLugar = (nombre: string, estado: string | undefined) =>
  L.divIcon({
    className: "",
    html: `<div class="pin-lugar e-${estado ?? "sin"}"><span>${nombre.replace(/[<>&"]/g, "")}</span></div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });

export interface PropsMapaLugares {
  amenazas: GeoJSONAmenazas | null;
  arroyos: GeoJSONArroyos | null;
  lugares: LugarGuardado[];
  avisos: Aviso[];
  punto: Punto | null;
  centro: Punto | null;
  onPunto: (p: Punto) => void;
  onLugar: (id: string) => void;
  /** Reportes propios (de este celular), como gotas. */
  reportes?: Reporte[];
  onReporte?: (codigo: string) => void;
}

const MapaLugaresVectorial = lazy(() => import("../atlas/MapaLugaresVectorial"));

/** Mapa ciudadano: Mapbox GL si hay token (sin datos de inmuebles), si no Leaflet + OpenStreetMap. */
export default function MapaLugares(props: PropsMapaLugares) {
  const [cfg, caer] = useConfigMapa();
  if (!cfg) return <div className="mapa" />;
  if (cfg.motor === "mapbox" && cfg.mapbox_token && cfg.estilo) {
    return (
      <Suspense fallback={<div className="mapa" />}>
        <MapaLugaresVectorial {...props} token={cfg.mapbox_token} estilo={cfg.estilo} onFallo={caer} />
      </Suspense>
    );
  }
  return <MapaLugaresLeaflet {...props} />;
}

function MapaLugaresLeaflet({ amenazas, arroyos, lugares, avisos, punto, centro, onPunto, onLugar, reportes, onReporte }: PropsMapaLugares) {
  return (
    <MapContainer center={[10.97, -74.81]} zoom={12} className="mapa" zoomControl={false}>
      <TileLayer {...MAPA_BASE} />
      <ZoomControl position="topright" />
      {amenazas && (
        <GeoJSON data={amenazas} style={(f) => {
          const p = f!.properties as GeoJSONAmenazas["features"][number]["properties"];
          if (p.elemento === "cauce") return { color: AGUA, weight: 2, opacity: 0.93 };
          return estiloAmenaza(p.tipo, p.nivel ?? "media");
        }} onEachFeature={(f, capa) => {
          const p = f.properties as GeoJSONAmenazas["features"][number]["properties"];
          capa.bindTooltip(p.elemento === "cauce" ? `Cauce · ${p.nombre}` : `${p.id_zona} · ${p.nombre_tipo} · amenaza ${p.nivel} (datos del reto)`, { sticky: true });
        }} />
      )}
      {arroyos && (
        <GeoJSON data={arroyos} style={(f) => {
          const p = f!.properties as GeoJSONArroyos["features"][number]["properties"];
          return {
            color: AGUA,
            weight: p.canalizacion_osm === "canal_abierto" ? 2.2 : 1.5,
            dashArray: p.canalizacion_osm === "subterraneo" ? "2 5" : undefined,
            opacity: 0.8,
          };
        }} onEachFeature={(f, capa) => {
          const p = f.properties as GeoJSONArroyos["features"][number]["properties"];
          const can = { subterraneo: "subterráneo", canal_abierto: "canal abierto", sin_dato_de_canal: "sin dato de canal" }[
            p.canalizacion_osm] ?? p.canalizacion_osm;
          capa.bindTooltip(`<b>${p.nombre}</b><br>Según OSM: ${can} (sin verificar)`, { sticky: true });
        }} />
      )}
      <AlTocar onPunto={onPunto} />
      <Centrar punto={centro} />
      {lugares.map((l) => (
        <Marker key={l.id} position={[l.lat, l.lon]} icon={iconoLugar(l.nombre, avisos.find((a) => a.id === l.id)?.estado)}
          eventHandlers={{ click: () => onLugar(l.id) }} />
      ))}
      {reportes && reportes.length > 0 && <CapaReportes reportes={reportes} sel={null} onSel={onReporte ?? (() => {})} />}
      {punto && (
        <CircleMarker center={[punto.lat, punto.lon]} radius={8} interactive={false}
          pathOptions={{ color: "#eaf5fd", weight: 3, fillColor: "#539ff0", fillOpacity: 1 }} />
      )}
    </MapContainer>
  );
}
