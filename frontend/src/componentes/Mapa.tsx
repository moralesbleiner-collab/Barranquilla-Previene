import { useEffect, useMemo, type ReactNode } from "react";
import { GeoJSON, MapContainer, TileLayer, ZoomControl, useMap } from "react-leaflet";
import L from "leaflet";
import type { GeoJSONAmenazas, Nivel, PuntoInmueble, Reporte, TipoAmenaza } from "../tipos";
import CapaInmuebles from "./CapaInmuebles";
import { CapaReportes } from "./Reportes";

export const COLOR_NIVEL: Record<Nivel, string> = {
  bajo: "#0aac23",
  medio: "#fbb315",
  alto: "#f18a59",
  critico: "#dc3c3d",
};
// Codificación secundaria: el tamaño crece con el nivel, para no depender solo del color.
export const RADIO_NIVEL: Record<Nivel, number> = { bajo: 3, medio: 4, alto: 5.5, critico: 7.5 };
// Las zonas de amenaza no usan color (el color es del riesgo): se distinguen por el trazo.
export const TRAZO_TIPO: Record<TipoAmenaza, string | undefined> = {
  inundacion: undefined,
  deslizamiento: "8 5",
  incendio_forestal: "2 5",
};
const RELLENO_NIVEL_AMENAZA = { baja: 0.04, media: 0.07, alta: 0.14 };
const GROSOR_NIVEL_AMENAZA = { baja: 1.2, media: 1.4, alta: 2.4 };
export const AGUA = "#1565c0";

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
  children?: ReactNode;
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

export default function Mapa({
  amenazas, puntos = [], vista = "hoy", zonaSel = null, inmuebleSel = null, onInmueble, onZona, colorZona,
  reportes, reporteSel = null, onReporte, children,
}: Props) {
  const llave = useMemo(() => JSON.stringify(colorZona ?? {}) + (zonaSel ?? ""), [colorZona, zonaSel]);
  return (
    <MapContainer center={[10.97, -74.81]} zoom={12} preferCanvas className="mapa" zoomControl={false}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ZoomControl position="topright" />
      <Encuadre amenazas={amenazas} zonaSel={zonaSel} />
      {amenazas && (
        <GeoJSON
          key={llave}
          data={amenazas}
          style={(f) => {
            const p = f!.properties as GeoJSONAmenazas["features"][number]["properties"];
            if (p.elemento === "cauce") return { color: AGUA, weight: 3.5, opacity: 0.9 };
            const nivel = p.nivel ?? "media";
            const color = colorZona?.[p.id_zona];
            const atenuada = zonaSel !== null && p.id_zona !== zonaSel;
            return {
              color: color ?? "#1d3349",
              weight: GROSOR_NIVEL_AMENAZA[nivel] + (p.id_zona === zonaSel ? 1 : 0),
              dashArray: TRAZO_TIPO[p.tipo],
              fillColor: color ?? "#1d3349",
              fillOpacity: color ? (nivel === "alta" ? 0.45 : 0.25) : RELLENO_NIVEL_AMENAZA[nivel] * (atenuada ? 0.4 : 1),
              opacity: atenuada ? 0.4 : 1,
            };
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
      {children}
    </MapContainer>
  );
}
