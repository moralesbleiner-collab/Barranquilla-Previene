import { useEffect, useMemo } from "react";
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
  incendio: "2 5",
};
const RELLENO_NIVEL_AMENAZA = { baja: 0.04, media: 0.09, alta: 0.15 };
const GROSOR_NIVEL_AMENAZA = { baja: 1.2, media: 1.8, alta: 2.6 };

export type Vista = "hoy" | "plan";

interface Props {
  amenazas: GeoJSONAmenazas | null;
  puntos: PuntoInmueble[];
  vista: Vista;
  tipos: Set<TipoAmenaza>;
  zonaSel: string | null;
  inmuebleSel: string | null;
  onInmueble: (id: string) => void;
  reportes?: Reporte[];
  reporteSel?: string | null;
  onReporte?: (codigo: string) => void;
}

function Encuadre({ puntos, zonaSel }: { puntos: PuntoInmueble[]; zonaSel: string | null }) {
  const mapa = useMap();
  useEffect(() => {
    const sel = zonaSel ? puntos.filter((p) => p.zona === zonaSel) : puntos;
    if (!sel.length) return;
    const b = L.latLngBounds(sel.map((p) => [p.lat, p.lon] as [number, number]));
    mapa.flyToBounds(b, { padding: [40, 40], maxZoom: zonaSel ? 16 : 14, duration: 0.6 });
  }, [mapa, puntos, zonaSel]);
  return null;
}

export default function Mapa({
  amenazas, puntos, vista, tipos, zonaSel, inmuebleSel, onInmueble, reportes, reporteSel = null, onReporte,
}: Props) {
  const visibles = useMemo(() => puntos.filter((p) => tipos.has(p.t)), [puntos, tipos]);

  const amenazasVisibles = useMemo(
    () => (amenazas ? { ...amenazas, features: amenazas.features.filter((f) => tipos.has(f.properties.tipo)) } : null),
    [amenazas, tipos],
  );

  return (
    <MapContainer center={[10.955, -74.81]} zoom={13} preferCanvas className="mapa" zoomControl={false}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ZoomControl position="topright" />
      <Encuadre puntos={puntos} zonaSel={zonaSel} />
      {amenazasVisibles && (
        <GeoJSON
          key={[...tipos].join(",")}
          data={amenazasVisibles}
          style={(f) => {
            const p = f!.properties as GeoJSONAmenazas["features"][number]["properties"];
            return {
              color: "#1d3349",
              weight: GROSOR_NIVEL_AMENAZA[p.nivel],
              dashArray: TRAZO_TIPO[p.tipo],
              fillColor: "#1d3349",
              fillOpacity: RELLENO_NIVEL_AMENAZA[p.nivel],
            };
          }}
          onEachFeature={(f, capa) => {
            const p = f.properties as GeoJSONAmenazas["features"][number]["properties"];
            capa.bindTooltip(`<b>${p.nombre}</b><br>${p.nombre_tipo} · amenaza ${p.nivel}`, { sticky: true });
          }}
        />
      )}
      <CapaInmuebles puntos={visibles} vista={vista} zonaSel={zonaSel} inmuebleSel={inmuebleSel}
        onInmueble={onInmueble} />
      {reportes && onReporte && <CapaReportes reportes={reportes} sel={reporteSel} onSel={onReporte} />}
    </MapContainer>
  );
}
