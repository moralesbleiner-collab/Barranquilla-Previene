import { Fragment, Suspense, lazy, useEffect } from "react";
import { Circle, CircleMarker, GeoJSON, MapContainer, Marker, Polyline, TileLayer, Tooltip, ZoomControl, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import { AGUA, CapaIconosZona, MAPA_BASE, estiloAmenaza } from "../componentes/Mapa";
import { useConfigMapa } from "../atlas/config";
import { areaTapadaDe } from "../atlas/encuadre";
import { CapaReportes } from "../componentes/Reportes";
import { CapaReportesEnVia } from "../componentes/PuntosAyuda";
import type { Aviso, GeoJSONAmenazas, GeoJSONArroyos, LugarGuardado, Reporte } from "../tipos";
import type { Punto } from "./Comunidad";
import type { RutaSegura } from "../api_ayuda";
import type { DestinoMapa } from "../maps/MapProvider";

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
  /** Ruta segura: hasta 3 rutas (la elegida resaltada), con origen y destino. */
  rutaSegura?: { rutas: RutaSegura[]; sel: string | null; origen: Punto | null; destino: DestinoMapa | null } | null;
  onRuta?: (id: string) => void;
  /** Punto azul con la ubicación GPS real; radio_m dibuja el perímetro permitido para reportar. */
  ubicacion?: { p: Punto; radio_m: number | null } | null;
}

/** Encuadra las rutas cuando cambian (elegir otra no mueve la cámara). */
function EncuadrarRutas({ rutas }: { rutas: RutaSegura[] }) {
  const mapa = useMap();
  const firma = rutas.map((r) => r.id + r.geometria.coordinates.length).join("|");
  useEffect(() => {
    if (!rutas.length) return;
    const b = L.latLngBounds(rutas.flatMap((r) => r.geometria.coordinates.map(([x, y]) => [y, x] as [number, number])));
    // Igual que en Mapbox: el panel (lateral o inferior) y la barra de secciones no deben tapar las rutas.
    const t = areaTapadaDe(mapa.getContainer());
    mapa.flyToBounds(b, { paddingTopLeft: [Math.max(40, t.izq + 28), Math.max(70, t.arr + 28)],
      paddingBottomRight: [Math.max(60, t.der + 28), Math.max(90, t.aba + 28)], maxZoom: 17, duration: 0.8 });
  }, [firma]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

const MapaLugaresVectorial = lazy(() => import("../atlas/MapaLugaresVectorial"));

/** Mapa ciudadano: Mapbox GL si hay token (sin datos de inmuebles), si no Leaflet + OpenStreetMap. */
export default function MapaLugares(props: PropsMapaLugares) {
  const [cfg, caer] = useConfigMapa();
  if (!cfg) return <div className="mapa" />;
  if (cfg.motor !== "leaflet") {
    return (
      <Suspense fallback={<div className="mapa" />}>
        <MapaLugaresVectorial {...props} cfg={cfg} onFallo={caer} />
      </Suspense>
    );
  }
  return <MapaLugaresLeaflet {...props} />;
}

function MapaLugaresLeaflet({ amenazas, arroyos, lugares, avisos, punto, centro, onPunto, onLugar, reportes, onReporte, rutaSegura, onRuta,
  ubicacion }: PropsMapaLugares) {
  const rs = rutaSegura;
  const ordenadas = rs ? [...rs.rutas].sort((a, b) => Number(a.id === rs.sel) - Number(b.id === rs.sel)) : [];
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
      {amenazas && <CapaIconosZona amenazas={amenazas} />}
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
      {ordenadas.map((r) => {
        const linea = r.geometria.coordinates.map(([x, y]) => [y, x] as [number, number]);
        const activa = r.id === rs!.sel;
        return activa ? (
          <Fragment key={r.id}>
            <Polyline positions={linea} pathOptions={{ color: "#FFFFFF", weight: 8, opacity: 1, lineCap: "round", lineJoin: "round" }} interactive={false} />
            <Polyline positions={linea} pathOptions={{ color: "#0064CB", weight: 4.5, opacity: 1, lineCap: "round", lineJoin: "round" }}>
              <Tooltip permanent direction="center" className="burbuja-leaflet">{r.minutos} min</Tooltip>
            </Polyline>
          </Fragment>
        ) : (
          <Polyline key={r.id} positions={linea} eventHandlers={{ click: (e) => {
            L.DomEvent.stopPropagation(e);
            onRuta?.(r.id);
          } }} pathOptions={{ color: "#526C8A", opacity: 0.55, weight: 4, lineCap: "round", lineJoin: "round" }}>
            <Tooltip sticky>{r.minutos} min · toca para elegirla</Tooltip>
          </Polyline>
        );
      })}
      {rs && <EncuadrarRutas rutas={rs.rutas} />}
      {rs && <CapaReportesEnVia lista={rs.rutas.find((r) => r.id === rs.sel)?.reportes_en_via} />}
      {rs?.origen && <>
        <CircleMarker center={[rs.origen.lat, rs.origen.lon]} radius={13} interactive={false}
          pathOptions={{ stroke: false, fillColor: "#0064CB", fillOpacity: 0.18 }} />
        <CircleMarker center={[rs.origen.lat, rs.origen.lon]} radius={7} interactive={false}
          pathOptions={{ color: "#fff", weight: 3, fillColor: "#0064CB", fillOpacity: 1 }} />
      </>}
      {rs?.destino && <CircleMarker center={[rs.destino.lat, rs.destino.lon]} radius={8} interactive={false}
        pathOptions={{ color: "#fff", weight: 3, fillColor: "#0C2545", fillOpacity: 1 }} />}
      {ubicacion?.radio_m && (
        <Circle center={[ubicacion.p.lat, ubicacion.p.lon]} radius={ubicacion.radio_m} interactive={false}
          pathOptions={{ color: "#0064CB", weight: 1.5, opacity: 0.7, fillColor: "#0064CB", fillOpacity: 0.08, dashArray: "4 4" }} />
      )}
      {ubicacion && <>
        <CircleMarker center={[ubicacion.p.lat, ubicacion.p.lon]} radius={14} interactive={false}
          pathOptions={{ stroke: false, fillColor: "#0064CB", fillOpacity: 0.18 }} />
        <CircleMarker center={[ubicacion.p.lat, ubicacion.p.lon]} radius={6.5} interactive={false}
          pathOptions={{ color: "#fff", weight: 2.5, fillColor: "#0064CB", fillOpacity: 1 }} />
      </>}
      {punto && (
        <CircleMarker center={[punto.lat, punto.lon]} radius={8} interactive={false}
          pathOptions={{ color: "#fff", weight: 3, fillColor: "#0064CB", fillOpacity: 1 }} />
      )}
    </MapContainer>
  );
}
