import { useEffect, useState } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import { num } from "../api";
import { apiAyuda, type AyudaCerca, type CategoriaAyuda, type OrigenAyuda, type PuntoAyuda, type RutaAyuda } from "../api_ayuda";
import "./ayuda.css";

// Puntos de ayuda de OpenStreetMap: sigla y color por grupo (salud, socorro, posible albergue, encuentro o refugio).
// La sigla acompaña al color para no depender solo de él.
const SALUD = "#ff9f9a";
const SOCORRO = "#ffc37a";
const ALBERGUE = "#b4e5ff";
const ENCUENTRO = "#83e2c6";
export const CATEGORIA_AYUDA: Record<CategoriaAyuda, { sigla: string; color: string }> = {
  hospital: { sigla: "H", color: SALUD },
  clinica: { sigla: "C+", color: SALUD },
  bomberos: { sigla: "B", color: SOCORRO },
  policia: { sigla: "P", color: SOCORRO },
  colegio: { sigla: "E", color: ALBERGUE },
  universidad: { sigla: "U", color: ALBERGUE },
  centro_comunitario: { sigla: "CC", color: ALBERGUE },
  templo_refugio: { sigla: "T", color: ALBERGUE },
  punto_encuentro: { sigla: "PE", color: ENCUENTRO },
  refugio: { sigla: "R", color: ENCUENTRO },
  albergue: { sigla: "A", color: ENCUENTRO },
};
export const COLOR_RUTA = "#83e2c6";

/** «350 m» o «1,2 km». */
export const distancia = (m: number) => (m < 1000 ? `${num(m)} m` : `${num(m / 1000, 1)} km`);

const nombrePunto = (p: PuntoAyuda) => p.nombre ?? `${p.rotulo} (sin nombre en OpenStreetMap)`;

// --- Capas para el mapa ----------------------------------------------------------------------------------------

/** Puntos como GeoJSON (FeatureCollection de Point) con sus propiedades. */
export function puntosGeoJSON(puntos: PuntoAyuda[]) {
  return {
    type: "FeatureCollection" as const,
    features: puntos.map((p) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] },
      properties: { ...p, sigla: CATEGORIA_AYUDA[p.categoria]?.sigla, color: CATEGORIA_AYUDA[p.categoria]?.color },
    })),
  };
}

/** Ruta como GeoJSON (Feature de LineString) o null si no hay ruta. */
export function rutaGeoJSON(ruta: RutaAyuda | null | undefined) {
  if (!ruta?.disponible || !ruta.geometria) return null;
  return {
    type: "Feature" as const,
    geometry: ruta.geometria,
    properties: { longitud_m: ruta.longitud_m, minutos_a_pie: ruta.minutos_a_pie, destino: ruta.destino?.id },
  };
}

/** Capas de Leaflet listas para añadir a un mapa: marcadores de los puntos y, si hay, la línea de la ruta. */
export function capasAyuda(puntos: PuntoAyuda[], ruta: RutaAyuda | null | undefined): L.LayerGroup {
  const grupo = L.layerGroup();
  if (ruta?.disponible && ruta.geometria) {
    const linea = ruta.geometria.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]);
    L.polyline(linea, { color: "#0b1f30", weight: 7, opacity: 0.55 }).addTo(grupo); // contorno sobre el atlas
    L.polyline(linea, { color: COLOR_RUTA, weight: 4, opacity: 0.95, dashArray: "1 8", lineCap: "round" })
      .bindTooltip(`Ruta a pie · ${distancia(ruta.longitud_m ?? 0)} · ~${ruta.minutos_a_pie} min (aprox.)`, { sticky: true })
      .addTo(grupo);
  }
  for (const p of puntos) {
    const c = CATEGORIA_AYUDA[p.categoria] ?? { sigla: "?", color: ALBERGUE };
    const destino = ruta?.destino?.id === p.id;
    L.marker([p.lat, p.lon], {
      icon: L.divIcon({
        className: "",
        html: `<span class="marca-ayuda${destino ? " destino" : ""}" style="--color-ayuda:${c.color}">${c.sigla}</span>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      }),
      keyboard: false,
    })
      .bindTooltip(
        `<b>${nombrePunto(p).replace(/</g, "&lt;")}</b><br>${p.rotulo}${p.nota ? `<br>${p.nota}` : ""}`
          + "<br><small>OpenStreetMap, © colaboradores, ODbL</small>",
        { direction: "top", offset: [0, -10] },
      )
      .addTo(grupo);
  }
  return grupo;
}

/** Capa para usar dentro de <Mapa> (react-leaflet): dibuja los puntos y la ruta, y encuadra la ruta al mostrarla. */
export function CapaAyuda({ puntos, ruta }: { puntos: PuntoAyuda[]; ruta: RutaAyuda | null }) {
  const mapa = useMap();
  useEffect(() => {
    const grupo = capasAyuda(puntos, ruta).addTo(mapa);
    if (ruta?.disponible && ruta.geometria) {
      const b = L.latLngBounds(ruta.geometria.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]));
      mapa.flyToBounds(b, { padding: [40, 40], maxZoom: 17, duration: 0.6 });
    }
    return () => {
      grupo.remove();
    };
  }, [mapa, puntos, ruta]);
  return null;
}

// --- Lista ----------------------------------------------------------------------------------------------------

interface Props {
  /** Desde dónde buscar; el componente pide los datos a la API. */
  origen?: OrigenAyuda | null;
  /** Datos ya pedidos (si se pasan, no se pide nada). */
  datos?: AyudaCerca | null;
  /** Avisa qué dibujar en el mapa: los puntos y la ruta (null mientras «Ver ruta» esté apagado). */
  onCambio?: (puntos: PuntoAyuda[], ruta: RutaAyuda | null) => void;
  titulo?: string;
}

/** Lista de puntos de ayuda seguros más cercanos, con distancia, minutos a pie y la ruta de evacuación. */
export default function PuntosAyuda({ origen, datos: datosDados, onCambio, titulo = "Puntos de ayuda cercanos" }: Props) {
  const [pedidos, setPedidos] = useState<AyudaCerca | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [verRuta, setVerRuta] = useState(false);
  const llave = origen ? ("inmuebleId" in origen ? origen.inmuebleId : `${origen.lat},${origen.lon},${origen.tipo}`) : "";

  useEffect(() => {
    if (datosDados !== undefined || !origen) return;
    let vigente = true;
    setCargando(true);
    setError(null);
    apiAyuda
      .desde(origen)
      .then((d) => vigente && setPedidos(d))
      .catch((e: Error) => vigente && setError(e.message))
      .finally(() => vigente && setCargando(false));
    return () => {
      vigente = false;
    };
  }, [llave, datosDados]);

  const datos = datosDados !== undefined ? datosDados : pedidos;
  const ruta = datos?.ruta ?? null;

  useEffect(() => setVerRuta(false), [llave]);
  useEffect(() => {
    onCambio?.(datos?.puntos ?? [], verRuta && ruta?.disponible ? ruta : null);
  }, [datos, verRuta]);

  return (
    <section className="puntos-ayuda" aria-live="polite">
      <header className="ayuda-cab">
        <h3>{titulo}</h3>
        {datos?.disponible && <p>Fuera de las zonas de {datos.nombre_tipo.toLowerCase()} · distancia en línea recta</p>}
      </header>
      {cargando && <p className="ayuda-estado">Buscando puntos de ayuda…</p>}
      {error && <p className="ayuda-estado ayuda-error">No se pudieron consultar los puntos de ayuda: {error}</p>}
      {datos && !datos.disponible && (
        <p className="ayuda-estado">Los datos de puntos de ayuda de OpenStreetMap no están cargados en el servidor.</p>
      )}
      {datos?.disponible && datos.puntos.length === 0 && (
        <p className="ayuda-estado">No hay puntos de ayuda identificados en OpenStreetMap fuera de la zona.</p>
      )}
      {datos?.disponible && datos.puntos.length > 0 && (
        <ul className="ayuda-lista">
          {datos.puntos.map((p) => {
            const c = CATEGORIA_AYUDA[p.categoria] ?? { sigla: "?", color: ALBERGUE };
            return (
              <li key={p.id} className={ruta?.destino?.id === p.id ? "ayuda-destino" : undefined}>
                <span className="ayuda-sigla" style={{ ["--color-ayuda" as string]: c.color }} aria-hidden>
                  {c.sigla}
                </span>
                <div className="ayuda-texto">
                  <b>{nombrePunto(p)}</b>
                  <span>{p.rotulo}</span>
                  {p.nota && <span className="ayuda-nota">{p.nota}</span>}
                </div>
                {p.distancia_m !== undefined && (
                  <div className="ayuda-dist">
                    <b>{distancia(p.distancia_m)}</b>
                    <span>~{p.minutos_a_pie} min</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {datos?.disponible && ruta && (
        <div className="ayuda-ruta">
          {ruta.disponible && ruta.destino ? (
            <>
              <p>
                Ruta a pie hasta <b>{nombrePunto(ruta.destino)}</b>: {distancia(ruta.longitud_m ?? 0)} ·
                {" "}~{ruta.minutos_a_pie} min
                {ruta.metros_dentro_zona ? ` · ${distancia(ruta.metros_dentro_zona)} dentro de la zona` : ""}
              </p>
              <button type="button" className="btn-ayuda" aria-pressed={verRuta} onClick={() => setVerRuta((v) => !v)}>
                {verRuta ? "Ocultar ruta" : "Ver ruta"}
              </button>
              <p className="ayuda-pie">{ruta.aviso}</p>
            </>
          ) : (
            <p className="ayuda-estado">Sin ruta a pie: {ruta.motivo}</p>
          )}
        </div>
      )}
      {datos && (
        <p className="ayuda-pie">
          {datos.atribucion}
          {datos.fecha_datos_osm ? ` · datos del ${datos.fecha_datos_osm.slice(0, 10)}` : ""}. {datos.aviso}
        </p>
      )}
    </section>
  );
}
