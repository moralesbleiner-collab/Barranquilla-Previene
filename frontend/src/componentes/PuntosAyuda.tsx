import { useEffect, useId, useState } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import { num } from "../api";
import { apiAyuda, type AyudaCerca, type CategoriaAyuda, type OrigenAyuda, type PuntoAyuda, type ReporteEnVia,
  type RutaAyuda } from "../api_ayuda";
import { alternarEtiqueta, htmlReporteEnVia, resumenReportesEnVia } from "../maps/reportesEnVia";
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
// Trazado de navegación sobre el mapa claro: canto blanco y línea sólida azul (--tp-primary), o verde azulado
// (--tp-low, provisional) si la ruta sale rápido de la zona de amenaza.
export const COLOR_RUTA = "#0064CB";
export const COLOR_RUTA_SEGURA = "#2FA98C";
export const COLOR_BORDE_RUTA = "#FFFFFF";
export const colorRuta = (r: RutaAyuda | null | undefined) => (r?.salida_rapida ? COLOR_RUTA_SEGURA : COLOR_RUTA);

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
/** Marcadores Leaflet de los reportes en la vía (ícono con halo; al tocarlos, la etiqueta). */
export function marcasReportesEnVia(lista: ReporteEnVia[] | undefined): L.Marker[] {
  return (lista ?? []).map((r) => L.marker([r.lat, r.lng], {
    icon: L.divIcon({ className: "rv-contenedor", html: htmlReporteEnVia(r), iconSize: [34, 34] }),
    zIndexOffset: 900, keyboard: false,
  }).on("click", (e) => alternarEtiqueta((e.target as L.Marker).getElement()?.querySelector(".rv-marca"))));
}

/** Reportes sobre la ruta elegida (vista ciudadana con Leaflet). */
export function CapaReportesEnVia({ lista }: { lista: ReporteEnVia[] | undefined }) {
  const mapa = useMap();
  useEffect(() => {
    const grupo = L.layerGroup(marcasReportesEnVia(lista)).addTo(mapa);
    return () => {
      grupo.remove();
    };
  }, [mapa, lista]);
  return null;
}

export function capasAyuda(puntos: PuntoAyuda[], ruta: RutaAyuda | null | undefined): L.LayerGroup {
  const grupo = L.layerGroup();
  if (ruta?.disponible) for (const m of marcasReportesEnVia(ruta.reportes_en_via)) m.addTo(grupo);
  if (ruta?.disponible && ruta.geometria) {
    const linea = ruta.geometria.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]);
    L.polyline(linea, { color: COLOR_BORDE_RUTA, weight: 8, opacity: 0.9, lineCap: "round", lineJoin: "round" }).addTo(grupo);
    L.polyline(linea, { color: colorRuta(ruta), weight: 4.5, opacity: 1, lineCap: "round", lineJoin: "round" })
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
  /** Sin mapa propio: tocar un punto abre su ruta segura en el Mapa (vista ciudadana, «¿A dónde ir?»). */
  onIr?: (p: PuntoAyuda) => void;
  titulo?: string;
}

/** Tipo del punto sin la aclaración entre paréntesis: «Colegio (posible albergue)» → «Colegio». */
const tipoPunto = (p: PuntoAyuda) => p.rotulo.replace(/\s*\(.*\)\s*$/, "");

/** Lista de puntos de ayuda seguros más cercanos. Con mapa (onCambio), cada punto se puede tocar para trazar la ruta a
 *  pie hasta él; la distancia y los minutos del punto activo pasan a ser los de la ruta. */
export default function PuntosAyuda({ origen, datos: datosDados, onCambio, onIr, titulo = "Puntos de ayuda cercanos" }: Props) {
  const [pedidos, setPedidos] = useState<AyudaCerca | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [verRuta, setVerRuta] = useState(false);
  const [info, setInfo] = useState(false);
  // Ruta al punto que eligió la persona (null = la del punto más cercano, que trae la consulta).
  const [elegida, setElegida] = useState<RutaAyuda | null>(null);
  const [buscando, setBuscando] = useState<string | null>(null);
  const idInfo = useId();
  const llave = origen ? ("inmuebleId" in origen ? origen.inmuebleId : `${origen.lat},${origen.lon},${origen.tipo}`) : "";

  useEffect(() => {
    if (datosDados !== undefined || !origen) return;
    let vigente = true;
    setPedidos(null); // al cambiar de inmueble no queda en el mapa ni un punto ni una ruta del anterior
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
  const ruta = elegida ?? datos?.ruta ?? null;

  useEffect(() => {
    setVerRuta(false);
    setInfo(false);
    setElegida(null);
    setBuscando(null);
  }, [llave]);
  useEffect(() => {
    onCambio?.(datos?.puntos ?? [], verRuta && ruta?.disponible ? ruta : null);
  }, [datos, verRuta, ruta]);

  /** Traza la ruta hasta el punto tocado (la del más cercano ya viene; las otras se piden al servidor). */
  const elegir = (p: PuntoAyuda) => {
    if (!origen || !datos) return;
    setVerRuta(true);
    if (datos.ruta.destino?.id === p.id) {
      setElegida(null);
      return;
    }
    if (elegida?.destino?.id === p.id) return;
    const lista = datos.rutas?.[p.id];
    if (lista) {
      setElegida(lista); // ya calculada por el servidor: el cambio es inmediato
      return;
    }
    setBuscando(p.id);
    apiAyuda
      .desde(origen, p.id)
      .then((d) => setElegida(d.ruta.disponible ? d.ruta : { ...d.ruta, destino: p }))
      .catch((e: Error) => setElegida({ disponible: false, motivo: e.message, destino: p }))
      .finally(() => setBuscando(null));
  };
  const activo = ruta?.destino?.id ?? null;
  const conMapa = !!onCambio && !!origen;

  return (
    <section className="puntos-ayuda" aria-live="polite">
      <header className="ayuda-cab">
        <div className="ayuda-titulo">
          <h3>{titulo}</h3>
          {datos && (
            <button type="button" className="ayuda-info" aria-label="Cómo se calculan las rutas"
              aria-expanded={info} aria-controls={idInfo} onClick={() => setInfo((v) => !v)}
              onKeyDown={(e) => e.key === "Escape" && setInfo(false)}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                strokeLinecap="round" aria-hidden><circle cx="12" cy="12" r="9.5" /><path d="M12 11v6M12 7.5v.01" /></svg>
            </button>
          )}
        </div>
        {datos?.disponible && (
          <p>{conMapa ? "Toca un punto para ver su ruta a pie"
            : onIr ? "Fuera de las zonas de amenaza · toca uno para ver la ruta segura"
              : `Fuera de las zonas de ${datos.nombre_tipo.toLowerCase()}`}</p>
        )}
        {datos && info && (
          <div id={idInfo} className="ayuda-info-pop" role="note">
            <p>{ruta?.fuente && ruta.fuente !== "local"
              ? `Rutas a pie por las calles hacia puntos fuera de la zona de ${datos.nombre_tipo.toLowerCase()}. Gana la de menos riesgo: arroyos a cielo abierto, reportes ciudadanos activos y metros dentro de la zona. `
              : `Rutas a pie estimadas a 4 km/h hacia puntos fuera de la zona de ${datos.nombre_tipo.toLowerCase()}. `}
              En emergencia real sigue las indicaciones de la línea 123.</p>
            <small>{ruta?.fuente === "mapbox" ? "Rutas · " : ruta?.fuente === "google" ? "Rutas · " : ""}Puntos © Barranquilla Previene</small>
          </div>
        )}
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
            const esActivo = conMapa && activo === p.id; // sin mapa propio no hay un punto «elegido»
            const activa = esActivo && ruta?.disponible && ruta.longitud_m !== undefined;
            const porRuta = activa || p.ruta_m !== undefined;
            const metros = activa ? ruta!.longitud_m : p.ruta_m ?? p.distancia_m;
            const minutos = activa ? ruta!.minutos_a_pie : p.ruta_min ?? p.minutos_a_pie;
            const contenido = (
              <>
                <span className="ayuda-sigla" style={{ ["--color-ayuda" as string]: c.color }} aria-hidden>
                  {c.sigla}
                </span>
                <span className="ayuda-texto">
                  <b>{nombrePunto(p)}</b>
                  <span>{tipoPunto(p)}</span>
                </span>
                {metros !== undefined && (
                  <span className="ayuda-dist">
                    <b>{buscando === p.id ? "…" : distancia(metros)}</b>
                    <span>~{minutos} min</span>
                  </span>
                )}
              </>
            );
            return (
              <li key={p.id} className={esActivo ? "ayuda-destino" : undefined}>
                {conMapa ? (
                  <button type="button" className="ayuda-fila" aria-pressed={esActivo && verRuta}
                    title={porRuta ? "Distancia y tiempo por la ruta a pie" : "Distancia en línea recta"}
                    onClick={() => elegir(p)}>{contenido}</button>
                ) : onIr ? (
                  <button type="button" className="ayuda-fila con-ir" onClick={() => onIr(p)}
                    aria-label={`Ver la ruta segura a ${nombrePunto(p)}${metros !== undefined ? `, ${distancia(metros)} a pie` : ""}`}>
                    {contenido}
                    <span className="ayuda-ir" aria-hidden>Ver ruta<svg width="12" height="12" viewBox="0 0 24 24" fill="none"
                      stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg></span>
                  </button>
                ) : <div className="ayuda-fila">{contenido}</div>}
              </li>
            );
          })}
        </ul>
      )}
      {datos?.disponible && ruta && !ruta.disponible && <p className="ayuda-estado">Sin ruta a pie: {ruta.motivo}</p>}
      {conMapa && verRuta && ruta?.disponible && ruta.insignia && (
        <p className="ayuda-insignias">
          <span className={`rs-insignia ${ruta.insignia.tono}`}>{ruta.insignia.texto}</span>
          {ruta.detalle && <small>{ruta.detalle}</small>}
          {resumenReportesEnVia(ruta.reportes_en_via) && <small className="rs-reportes-via">{resumenReportesEnVia(ruta.reportes_en_via)}</small>}
          {datos?.modo === "emergencia" && <small className="ayuda-modo">Modo emergencia: lluvia sobre el umbral</small>}
        </p>
      )}
      {conMapa && datos?.disponible && ruta?.disponible && ruta.destino && (
        <button type="button" className="btn-ruta" aria-pressed={verRuta} onClick={() => setVerRuta((v) => !v)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="6" cy="19" r="2.2" /><circle cx="18" cy="5" r="2.2" /><path d="M8.2 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.8" />
          </svg>
          {verRuta ? "Ocultar ruta" : "Ver ruta en el mapa"}
        </button>
      )}
    </section>
  );
}
