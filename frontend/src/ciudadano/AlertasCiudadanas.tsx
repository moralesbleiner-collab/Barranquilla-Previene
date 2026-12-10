/** Bandeja de alertas tempranas en la vista ciudadana: campana con contador, panel flotante y banner en Inicio.
 *
 * - Las alertas vienen de GET /api/ciudadano/notificaciones (por zona; sin datos de hogares ni teléfonos).
 * - Qué lugares guardados afecta cada alerta se calcula AQUÍ, en el celular: la zona contiene el lugar, o el reporte
 *   validado queda a ≤ 200 m. Los lugares no se envían al servidor.
 * - «Leída» se recuerda con un identificador aleatorio de este navegador (no es un dato personal).
 * - Con permiso del sistema, una alerta nueva de nivel 1 o 2 que afecta un lugar sale como notificación nativa; al
 *   tocarla (o la alerta en la campana o el banner) se abre el Mapa con la ruta segura hasta el refugio. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { BotonCerrar, useEscape } from "../componentes/cierre";
import { notificacionesPosibles } from "./lugares";
import type { AlertaPublica, GeoJSONAmenazas, LugarGuardado } from "../tipos";
import "./alertas_ciudadanas.css";

export type AlertaConLugares = AlertaPublica & { lugares: LugarGuardado[] };

const NOMBRE: Record<number, string> = { 2: "Emergencia", 1: "Preventiva", 3: "Normalizada" };
const ORDEN = [2, 1, 3];
const CLAVE_DISPOSITIVO = "previene.dispositivo";
const CLAVE_AVISADAS = "previene.alertas.avisadas";

function dispositivo(): string {
  let d = localStorage.getItem(CLAVE_DISPOSITIVO);
  if (!d) {
    d = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(CLAVE_DISPOSITIVO, d);
  }
  return d;
}

function enAnillo(lon: number, lat: number, anillo: number[][]): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i], [xj, yj] = anillo[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

function enGeometria(lon: number, lat: number, g: GeoJSON.Geometry): boolean {
  if (g.type === "Polygon") return enAnillo(lon, lat, g.coordinates[0]) && !g.coordinates.slice(1).some((h) => enAnillo(lon, lat, h));
  if (g.type === "MultiPolygon") return g.coordinates.some((p) => enAnillo(lon, lat, p[0]) && !p.slice(1).some((h) => enAnillo(lon, lat, h)));
  return false;
}

function metros(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

/** Lugares guardados que toca la alerta: dentro de la zona o a ≤ radio del reporte validado. */
export function lugaresAfectados(a: AlertaPublica, lugares: LugarGuardado[], amenazas: GeoJSONAmenazas | null, radio = 200) {
  if (a.punto) return lugares.filter((l) => metros(l, a.punto!) <= radio);
  const zonas = (amenazas?.features ?? []).filter((f) => f.properties.id_zona === a.zona && f.properties.elemento === "zona");
  return lugares.filter((l) => zonas.some((f) => enGeometria(l.lon, l.lat, f.geometry)));
}

export function useAlertasCiudadanas(lugares: LugarGuardado[], amenazas: GeoJSONAmenazas | null,
  alTocarNativa: (a: AlertaConLugares) => void) {
  const [crudas, setCrudas] = useState<AlertaPublica[]>([]);
  const [radio, setRadio] = useState(200);
  // El servidor marca la bandeja como simulación cuando las alertas son de prueba: se rotulan «Simulación».
  const [simulacion, setSimulacion] = useState(false);
  const disp = useMemo(dispositivo, []);
  const tocar = useRef(alTocarNativa);
  tocar.current = alTocarNativa;

  const cargar = useCallback(() => api.bandejaAlertas(disp).then((b) => {
    setCrudas(b.alertas);
    setRadio(b.radio_reporte_m);
    setSimulacion(!!b.simulacion);
  }).catch(() => undefined), [disp]);
  useEffect(() => {
    cargar();
    const id = setInterval(cargar, 60_000);
    const visible = () => document.visibilityState === "visible" && cargar();
    document.addEventListener("visibilitychange", visible);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", visible); };
  }, [cargar]);

  const alertas: AlertaConLugares[] = useMemo(() => crudas.map((a) => ({ ...a, lugares: lugaresAfectados(a, lugares, amenazas, radio) }))
    .sort((a, b) => (a.estado === "activa" ? 0 : 1) - (b.estado === "activa" ? 0 : 1)
      || ORDEN.indexOf(a.nivel) - ORDEN.indexOf(b.nivel) || b.creada_en.localeCompare(a.creada_en)), [crudas, lugares, amenazas, radio]);
  // Con lugares guardados, cuentan las que tocan alguno; sin lugares, todas las de la ciudad.
  const relevantes = useMemo(() => (lugares.length ? alertas.filter((a) => a.lugares.length) : alertas), [alertas, lugares.length]);
  const noLeidas = relevantes.filter((a) => a.estado === "activa" && !a.leida).length;

  const marcarLeidas = useCallback((ids: number[]) => {
    if (!ids.length) return;
    setCrudas((cs) => cs.map((a) => (ids.includes(a.id) ? { ...a, leida: true } : a)));
    api.leerAlertas(disp, ids).catch(() => undefined);
  }, [disp]);

  // Notificación nativa para alertas nuevas de nivel 1 o 2 que tocan un lugar guardado (una sola vez por alerta).
  useEffect(() => {
    if (!notificacionesPosibles() || Notification.permission !== "granted") return;
    const avisadas = new Set<number>(JSON.parse(localStorage.getItem(CLAVE_AVISADAS) ?? "[]"));
    const nuevas = alertas.filter((a) => a.estado === "activa" && a.nivel !== 3 && a.lugares.length && !a.leida && !avisadas.has(a.id));
    if (!nuevas.length) return;
    for (const a of nuevas) {
      avisadas.add(a.id);
      const titulo = `${a.titulo} · ${a.lugares.map((l) => l.nombre).join(", ")}`;
      const opciones: NotificationOptions = { body: a.texto, tag: `alerta-${a.id}`, icon: "/icono.svg", badge: "/icono.svg",
        requireInteraction: a.nivel === 2, data: { url: `/mapa?alerta=${a.id}`, id: a.id } };
      navigator.serviceWorker?.getRegistration().then((reg) => {
        if (reg) return reg.showNotification(titulo, opciones);
        const n = new Notification(titulo, opciones);
        n.onclick = () => { window.focus(); tocar.current(a); n.close(); };
      }).catch(() => undefined);
    }
    localStorage.setItem(CLAVE_AVISADAS, JSON.stringify([...avisadas].slice(-200)));
  }, [alertas]);

  return { alertas, relevantes, noLeidas, marcarLeidas, simulacion, recargar: cargar };
}

const hora = (iso: string) => new Date(iso).toLocaleString("es-CO", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function IconoNivel({ nivel }: { nivel: number }) {
  const p = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (nivel === 2) return <svg {...p}><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4M12 17.2h.01" /></svg>;
  if (nivel === 1) return <svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5M12 16h.01" /></svg>;
  return <svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
}

/** Botón de campana con el número de alertas activas sin leer. */
export function Campana({ noLeidas, onAbrir, abierta }: { noLeidas: number; onAbrir: () => void; abierta: boolean }) {
  return (
    <button className="cz-boton-icono al-campana" onClick={onAbrir} aria-haspopup="dialog" aria-expanded={abierta}
      aria-label={noLeidas ? `Alertas: ${noLeidas} sin leer` : "Alertas"}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></svg>
      {noLeidas > 0 && <b className="al-contador" aria-hidden>{noLeidas > 9 ? "9+" : noLeidas}</b>}
    </button>
  );
}

function FilaAlerta({ a, simulacion, onAbrir }: { a: AlertaConLugares; simulacion: boolean; onAbrir: (a: AlertaConLugares) => void }) {
  const ruta = a.estado === "activa" && a.nivel !== 3 && !!a.refugio;
  return (
    <li className="al-fila">
      <button type="button" onClick={() => onAbrir(a)}>
        <span className="al-icono"><IconoNivel nivel={a.nivel} /></span>
        <span className="al-cuerpo">
          <b>{a.titulo}{!a.leida && <span className="al-nueva"> · Nueva</span>}</b>
          {simulacion && <small className="al-origen">Simulación</small>}
          <span>{a.texto}</span>
          <small>{hora(a.creada_en)}{a.lugares.length > 0 && <> · <b>{a.lugares.map((l) => l.nombre).join(", ")}</b></>}
            {a.estado !== "activa" && a.nivel !== 3 ? " · ya terminó" : ""}</small>
          {ruta && <span className="al-accion">Ver ruta segura a {a.refugio!.nombre ?? "el refugio"} →</span>}
        </span>
      </button>
    </li>
  );
}

/** Panel flotante (tp-glass) con las alertas clasificadas por nivel. × y Escape lo cierran. */
export function PanelAlertas({ alertas, hayLugares, simulacion = false, onCerrar, onAbrir, onAjustes, onVisto }: {
  alertas: AlertaConLugares[]; hayLugares: boolean; simulacion?: boolean; onCerrar: () => void; onAbrir: (a: AlertaConLugares) => void;
  onAjustes: () => void; onVisto: (ids: number[]) => void;
}) {
  const origen = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const cerrar = () => { onCerrar(); setTimeout(() => origen.current?.focus(), 0); };  // el foco vuelve a la campana
  useEscape(true, cerrar);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
    onVisto(alertas.filter((a) => !a.leida).map((a) => a.id));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const mias = hayLugares ? alertas.filter((a) => a.lugares.length) : alertas;
  const otras = hayLugares ? alertas.filter((a) => !a.lugares.length && a.estado === "activa") : [];
  return (
    <div className="al-fondo" onClick={cerrar}>
      <div ref={panel} tabIndex={-1} className="al-panel tp-glass tp-glass--flota" role="dialog" aria-modal="true" aria-labelledby="al-titulo"
        onClick={(e) => e.stopPropagation()}>
        <div className="al-cab">
          <h2 id="al-titulo">Alertas</h2>
          <BotonCerrar onClick={cerrar} etiqueta="Cerrar alertas" />
        </div>
        {mias.length === 0 && otras.length === 0 && (
          <p className="al-vacio">{hayLugares ? "No hay alertas para tus lugares." : "No hay alertas activas en la ciudad."}</p>
        )}
        {ORDEN.map((n) => {
          const del = mias.filter((a) => a.nivel === n);
          return del.length > 0 && (
            <section key={n} aria-label={NOMBRE[n]}>
              <h3 className="al-nivel"><IconoNivel nivel={n} />{NOMBRE[n]}<span>{del.length}</span></h3>
              <ul className="al-lista">{del.map((a) => <FilaAlerta key={a.id} a={a} simulacion={simulacion} onAbrir={onAbrir} />)}</ul>
            </section>
          );
        })}
        {otras.length > 0 && (
          <details className="al-otras">
            <summary>Otras zonas de la ciudad · {otras.length}</summary>
            <ul className="al-lista">{otras.map((a) => <FilaAlerta key={a.id} a={a} simulacion={simulacion} onAbrir={onAbrir} />)}</ul>
          </details>
        )}
        <p className="al-pie">Avisos preventivos, no oficiales · Emergencias <b>123</b> ·{" "}
          <button type="button" className="enlace" onClick={onAjustes}>Notificaciones del celular</button></p>
      </div>
    </div>
  );
}

/** Texto corto de la fila de Inicio para una alerta (sin color: el semáforo solo vive en el bloque de estado). */
export function detalleAlerta(a: AlertaConLugares, simulacion: boolean): string {
  const origen = `${simulacion ? "Simulación · " : ""}Alerta de la Alcaldía`;
  return a.nivel !== 3 && a.refugio ? `${origen} · Ver ruta segura` : origen;
}

/** Banner de Inicio sin lugares guardados: la alerta activa más grave de la ciudad, como fila de vidrio neutra. */
export function BannerAlerta({ a, simulacion = false, onAbrir }: { a: AlertaConLugares; simulacion?: boolean; onAbrir: (a: AlertaConLugares) => void }) {
  return (
    <button type="button" className="al-banner tp-glass" onClick={() => onAbrir(a)}>
      <span className="al-icono"><IconoNivel nivel={a.nivel} /></span>
      <span className="al-cuerpo">
        <small className="al-origen">{simulacion ? "Simulación · " : ""}Alerta de la Alcaldía{a.origen === "reporte" ? " · reporte ciudadano validado" : ""}</small>
        <b>{a.titulo}{a.lugares.length > 0 && ` · ${a.lugares.map((l) => l.nombre).join(", ")}`}</b>
        <span>{a.nivel !== 3 && a.refugio ? `Toca para ver la ruta segura a ${a.refugio.nombre ?? "el refugio"}.` : a.texto}</span>
      </span>
    </button>
  );
}
