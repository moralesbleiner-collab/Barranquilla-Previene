import { useEffect } from "react";
import { CircleMarker, GeoJSON, MapContainer, Marker, TileLayer, ZoomControl, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import { TRAZO_TIPO } from "../componentes/Mapa";
import type { Aviso, GeoJSONAmenazas, GeoJSONArroyos, LugarGuardado } from "../tipos";
import type { Punto } from "./Comunidad";

const RELLENO = { baja: 0.05, media: 0.1, alta: 0.16 };
const AGUA = "#1565c0";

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

export default function MapaLugares({ amenazas, arroyos, lugares, avisos, punto, centro, onPunto, onLugar }: {
  amenazas: GeoJSONAmenazas | null;
  arroyos: GeoJSONArroyos | null;
  lugares: LugarGuardado[];
  avisos: Aviso[];
  punto: Punto | null;
  centro: Punto | null;
  onPunto: (p: Punto) => void;
  onLugar: (id: string) => void;
}) {
  return (
    <MapContainer center={[10.97, -74.81]} zoom={12} className="mapa" zoomControl={false}>
      <TileLayer
        attribution='&copy; colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> (ODbL)'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ZoomControl position="topright" />
      {amenazas && (
        <GeoJSON data={amenazas} style={(f) => {
          const p = f!.properties as GeoJSONAmenazas["features"][number]["properties"];
          if (p.elemento === "cauce") return { color: "#1e6fd9", weight: 3, opacity: 0.85 };
          return { color: "#1d3349", weight: 1.2, dashArray: TRAZO_TIPO[p.tipo], fillColor: "#1d3349",
            fillOpacity: RELLENO[p.nivel ?? "media"] };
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
            weight: p.canalizacion_osm === "canal_abierto" ? 4 : 3,
            dashArray: p.canalizacion_osm === "subterraneo" ? "2 6" : undefined,
            opacity: 0.9,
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
      {punto && (
        <CircleMarker center={[punto.lat, punto.lon]} radius={8} interactive={false}
          pathOptions={{ color: "#ffffff", weight: 3, fillColor: "#0b0b0b", fillOpacity: 1 }} />
      )}
    </MapContainer>
  );
}
