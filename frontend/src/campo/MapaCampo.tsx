/** Mapas de la vista de campo: las zonas asignadas (por estado del plan) y, dentro de un plan, la zona con sus inmuebles. */
import { useMemo } from "react";
import { CircleMarker, Tooltip } from "react-leaflet";
import Mapa, { CreditosMapa } from "../componentes/Mapa";
import Info from "../componentes/Info";
import type { EstadoPlanCampo, GeoJSONAmenazas, InmuebleCampo, ResumenCampo } from "../tipos";

export const COLOR_PLAN: Record<EstadoPlanCampo, string> = {
  por_iniciar: "#a9bccb", en_ejecucion: "#8cc8f0", con_bloqueos: "#ff8984", terminado: "#7ddac9",
};
const NOMBRE: Record<EstadoPlanCampo, string> = {
  por_iniciar: "Por iniciar", en_ejecucion: "En ejecución", con_bloqueos: "Con bloqueos", terminado: "Terminado",
};

/** Solo las zonas que la alcaldía le envió a campo (polígonos y cauces de esas zonas). */
function soloZonas(amenazas: GeoJSONAmenazas | null, ids: Set<string>): GeoJSONAmenazas | null {
  if (!amenazas) return null;
  return { ...amenazas, features: amenazas.features.filter((f) => ids.has(f.properties.id_zona)) };
}

/** Todas mis zonas: color por estado del plan; tocar una zona abre su plan. */
export function MapaZonasCampo({ amenazas, planes, onAbrir }: {
  amenazas: GeoJSONAmenazas | null; planes: ResumenCampo[]; onAbrir: (zona: string) => void;
}) {
  const mias = useMemo(() => soloZonas(amenazas, new Set(planes.map((p) => p.zona))), [amenazas, planes]);
  const colores = useMemo(() => Object.fromEntries(planes.map((p) => [p.zona, COLOR_PLAN[p.estado]])), [planes]);
  const estados = [...new Set(planes.map((p) => p.estado))];
  if (!planes.length) return null;
  return (
    <section className="mc-caja" aria-label="Mapa de mis zonas">
      <div className="mc-cab">
        <h3>Mis zonas en el mapa<Info etiqueta="¿Cómo se usa?">Cada área es una zona con plan asignado. El color dice cómo va
          el plan. Toque una zona para abrir su plan.</Info></h3>
        <ul className="mc-leyenda">
          {estados.map((e) => <li key={e}><i style={{ background: COLOR_PLAN[e] }} />{NOMBRE[e]}</li>)}
        </ul>
      </div>
      <div className="mc-mapa">
        {mias ? <Mapa amenazas={mias} colorZona={colores} onZona={onAbrir} /> : <div className="mapa" />}
      </div>
      <CreditosMapa />
    </section>
  );
}

/** Una zona con sus inmuebles: naranja = para visitar (acciones del plan, construcción nueva o sin visita). */
export function MapaZonaCampo({ amenazas, zona, inmuebles }: {
  amenazas: GeoJSONAmenazas | null; zona: string; inmuebles: InmuebleCampo[];
}) {
  const suya = useMemo(() => soloZonas(amenazas, new Set([zona])), [amenazas, zona]);
  const visitar = (i: InmuebleCampo) => i.acciones.length > 0 || i.construccion_nueva || !i.fecha_ultima_visita;
  const nVisitar = inmuebles.filter(visitar).length;
  return (
    <section className="mc-caja" aria-label={`Mapa de la zona ${zona}`}>
      <div className="mc-cab">
        <h3>Zona {zona}<Info etiqueta="¿Qué muestra?">El área es la zona del plan. Cada punto es un inmueble: naranja si
          hay que visitarlo, gris si no. Toque un punto para ver su dirección.</Info></h3>
        <ul className="mc-leyenda">
          <li><i className="mc-punto" style={{ background: "#ffb368" }} />Para visitar · {nVisitar}</li>
          <li><i className="mc-punto" style={{ background: "#a9bccb" }} />Otros · {inmuebles.length - nVisitar}</li>
        </ul>
      </div>
      <div className="mc-mapa mc-mapa-alto">
        {suya ? (
          <Mapa amenazas={suya} zonaSel={zona} capas={
            <>
              {inmuebles.map((i) => (
                <CircleMarker key={i.id} center={[i.lat, i.lon]} radius={visitar(i) ? 7 : 5}
                  pathOptions={{ color: "#06182a", weight: 1.5, fillColor: visitar(i) ? "#ffb368" : "#a9bccb", fillOpacity: 0.95 }}>
                  <Tooltip direction="top">
                    <b>{i.direccion_aprox ?? i.id}</b><br />{i.barrio} · {i.personas} personas
                    {i.acciones.length > 0 && <><br />{i.acciones.length} {i.acciones.length === 1 ? "acción" : "acciones"} del plan</>}
                    {i.construccion_nueva && <><br />Construcción nueva</>}
                  </Tooltip>
                </CircleMarker>
              ))}
            </>
          } />
        ) : <div className="mapa" />}
      </div>
      <CreditosMapa />
    </section>
  );
}
