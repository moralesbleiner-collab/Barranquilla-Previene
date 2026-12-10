/** Mapas de la vista de campo: las zonas asignadas (por estado del plan) y, dentro de un plan, la zona con sus inmuebles.
 * Tema «Ciudad clara»: tonos azules y neutros, sin semáforo. El estado nunca depende solo del color: cada zona lleva
 * escrito su estado sobre el mapa y los inmuebles se distinguen por forma (relleno o anillo) y tamaño. */
import { useEffect, useMemo } from "react";
import { CircleMarker, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import Mapa, { CreditosMapa } from "../componentes/Mapa";
import Info from "../componentes/Info";
import type { EstadoPlanCampo, GeoJSONAmenazas, InmuebleCampo, ResumenCampo } from "../tipos";

/* Leaflet necesita colores literales: son los valores de tokens.css (guía §1.1 y paleta PROVISIONAL del mapa, §8).
   Solo marcan áreas y puntos del mapa, siempre con la palabra o la forma al lado; nunca se usan como color de texto. */
const AZUL = "#0064CB";        // --tp-primary
const NAVY = "#0C2545";        // --tp-text-primary
const GRIS = "#8C9AAA";        // --tp-unknown
const CELESTE = "#4BA3CC";     // --tp-stream
const BLANCO = "#FFFFFF";      // --tp-surface-solid

export const COLOR_PLAN: Record<EstadoPlanCampo, string> = {
  por_iniciar: GRIS, en_ejecucion: AZUL, con_bloqueos: NAVY, terminado: CELESTE,
};
const NOMBRE: Record<EstadoPlanCampo, string> = {
  por_iniciar: "Por iniciar", en_ejecucion: "En ejecución", con_bloqueos: "Con bloqueos", terminado: "Terminado",
};

/** Solo las zonas que la alcaldía le envió a campo (polígonos y cauces de esas zonas). */
function soloZonas(amenazas: GeoJSONAmenazas | null, ids: Set<string>): GeoJSONAmenazas | null {
  if (!amenazas) return null;
  return { ...amenazas, features: amenazas.features.filter((f) => ids.has(f.properties.id_zona)) };
}

/** Centro de cada zona (sin cauces), para escribir encima su estado. */
function centrosZonas(zonas: GeoJSONAmenazas | null): { zona: string; centro: L.LatLng }[] {
  if (!zonas) return [];
  const limites = new Map<string, L.LatLngBounds>();
  for (const f of zonas.features) {
    if (f.properties.elemento === "cauce") continue;
    const b = L.geoJSON(f as GeoJSON.Feature).getBounds();
    if (!b.isValid()) continue;
    const antes = limites.get(f.properties.id_zona);
    limites.set(f.properties.id_zona, antes ? antes.extend(b) : b);
  }
  return [...limites].map(([zona, b]) => ({ zona, centro: b.getCenter() }));
}

/** Todas mis zonas: tono por estado del plan y el estado escrito encima; tocar una zona abre su plan. */
export function MapaZonasCampo({ amenazas, planes, onAbrir }: {
  amenazas: GeoJSONAmenazas | null; planes: ResumenCampo[]; onAbrir: (zona: string) => void;
}) {
  const mias = useMemo(() => soloZonas(amenazas, new Set(planes.map((p) => p.zona))), [amenazas, planes]);
  const colores = useMemo(() => Object.fromEntries(planes.map((p) => [p.zona, COLOR_PLAN[p.estado]])), [planes]);
  const estadoDe = useMemo(() => Object.fromEntries(planes.map((p) => [p.zona, p.estado])), [planes]);
  const centros = useMemo(() => centrosZonas(mias), [mias]);
  const estados = [...new Set(planes.map((p) => p.estado))];
  if (!planes.length) return null;
  return (
    <section className="mc-caja" aria-label="Mapa de mis zonas">
      <div className="mc-cab">
        <h3>Mis zonas<Info etiqueta="¿Cómo se usa?">Cada área es una zona con plan asignado y lleva escrito cómo va
          su plan. Toque una zona para abrirlo.</Info></h3>
        <ul className="mc-leyenda">
          {estados.map((e) => <li key={e}><i style={{ background: COLOR_PLAN[e] }} />{NOMBRE[e]}</li>)}
        </ul>
      </div>
      <div className="mc-mapa">
        {mias ? (
          <Mapa amenazas={mias} colorZona={colores} onZona={onAbrir} capas={
            <>
              {centros.filter((c) => estadoDe[c.zona]).map((c) => (
                <CircleMarker key={c.zona} center={c.centro} radius={1} interactive={false}
                  pathOptions={{ opacity: 0, fillOpacity: 0 }}>
                  <Tooltip permanent direction="top" offset={[0, -16]} className="mc-etiqueta">
                    {c.zona} · {NOMBRE[estadoDe[c.zona]]}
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

/** Lleva el mapa hasta el inmueble elegido (después del encuadre de la zona, que corre antes). */
function IrA({ lat, lon }: { lat: number; lon: number }) {
  const mapa = useMap();
  useEffect(() => {
    const t = setTimeout(() => mapa.flyTo([lat, lon], 18, { duration: 0.8 }), 50);
    return () => clearTimeout(t);
  }, [mapa, lat, lon]);
  return null;
}

/** Una zona con sus inmuebles: punto azul relleno = para visitar (acciones del plan, construcción nueva o sin visita);
 * anillo gris = los demás. Con `foco`, el mapa va hasta ese inmueble y lo resalta con un aro y su etiqueta fija. */
export function MapaZonaCampo({ amenazas, zona, inmuebles, foco = null, onFoco, onVolver }: {
  amenazas: GeoJSONAmenazas | null; zona: string; inmuebles: InmuebleCampo[];
  foco?: string | null; onFoco?: (id: string) => void; onVolver?: () => void;
}) {
  const suya = useMemo(() => soloZonas(amenazas, new Set([zona])), [amenazas, zona]);
  const visitar = (i: InmuebleCampo) => i.acciones.length > 0 || i.construccion_nueva || !i.fecha_ultima_visita;
  const nVisitar = inmuebles.filter(visitar).length;
  const elegido = foco ? inmuebles.find((i) => i.id === foco) ?? null : null;
  return (
    <section className="mc-caja" aria-label={`Mapa de la zona ${zona}`}>
      {elegido && (
        <div className="mc-foco" role="status">
          <span className="mc-foco-texto"><b>{elegido.id}</b>
            <span>{elegido.direccion_aprox ?? "Sin dirección"} · {elegido.barrio} · {elegido.personas} {elegido.personas === 1 ? "persona" : "personas"}</span></span>
          {onVolver && <button type="button" className="cp-accion-texto" onClick={onVolver}>Volver a la lista</button>}
        </div>
      )}
      <div className="mc-cab">
        <h3>Zona {zona}<Info etiqueta="¿Qué muestra?">El área es la zona del plan. Cada punto es un inmueble: azul y
          relleno si hay que visitarlo, anillo gris si no. Toque un punto para resaltarlo y ver su dirección.</Info></h3>
        <ul className="mc-leyenda">
          <li><i className="mc-punto" />Para visitar · {nVisitar}</li>
          <li><i className="mc-punto mc-anillo" />Otros · {inmuebles.length - nVisitar}</li>
        </ul>
      </div>
      <div className="mc-mapa mc-mapa-alto">
        {suya ? (
          <Mapa amenazas={suya} zonaSel={zona} capas={
            <>
              {inmuebles.filter((i) => i.id !== foco).map((i) => {
                const v = visitar(i);
                return (
                  <CircleMarker key={i.id} center={[i.lat, i.lon]} radius={v ? 7 : 5}
                    eventHandlers={onFoco ? { click: () => onFoco(i.id) } : undefined}
                    pathOptions={v ? { color: BLANCO, weight: 2, fillColor: AZUL, fillOpacity: 1 }
                      : { color: GRIS, weight: 2, fillColor: BLANCO, fillOpacity: 1 }}>
                    <Tooltip direction="top">
                      <b>{i.direccion_aprox ?? i.id}</b><br />{i.barrio} · {i.personas} personas
                      {i.acciones.length > 0 && <><br />{i.acciones.length} {i.acciones.length === 1 ? "acción" : "acciones"} del plan</>}
                      {i.construccion_nueva && <><br />Construcción nueva</>}
                    </Tooltip>
                  </CircleMarker>
                );
              })}
              {elegido && (
                <>
                  {/* El elegido va encima de todos: aro azul ancho + punto, y la etiqueta queda fija. */}
                  <CircleMarker key={`aro-${elegido.id}`} center={[elegido.lat, elegido.lon]} radius={18} interactive={false}
                    pathOptions={{ color: AZUL, weight: 3, fillColor: AZUL, fillOpacity: 0.15 }} />
                  <CircleMarker key={`foco-${elegido.id}`} center={[elegido.lat, elegido.lon]} radius={9}
                    pathOptions={{ color: BLANCO, weight: 3, fillColor: NAVY, fillOpacity: 1 }}>
                    <Tooltip permanent direction="top" offset={[0, -16]} className="mc-etiqueta">
                      <b>{elegido.id}</b> · {elegido.direccion_aprox ?? elegido.barrio}
                    </Tooltip>
                  </CircleMarker>
                  <IrA lat={elegido.lat} lon={elegido.lon} />
                </>
              )}
            </>
          } />
        ) : <div className="mapa" />}
      </div>
      <CreditosMapa />
    </section>
  );
}
