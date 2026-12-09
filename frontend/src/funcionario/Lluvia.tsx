/** Alerta cuando la lluvia supera el umbral de una zona: reproducción hora a hora de septiembre de 2026. */
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, Tooltip } from "react-leaflet";
import { api, num } from "../api";
import Mapa, { CreditosMapa } from "../componentes/Mapa";
import { LeyendaMapa } from "./comunes";
import type { EstadoLluvia, EstadoZonaLluvia, GeoJSONAmenazas, InfoLluvia, Notificacion } from "../tipos";

const COLOR_ESTADO: Record<EstadoLluvia, string> = {
  alerta: "#ff8984", preaviso: "#ffb368", normal: "#7ddac9", sin_umbral: "#a9bccb", sin_dato: "#6b8191",
};
const NOMBRE_ESTADO: Record<EstadoLluvia, string> = {
  alerta: "Alerta", preaviso: "Preaviso", normal: "Normal", sin_umbral: "Sin umbral (incendio)", sin_dato: "Sin dato",
};

const HORA_MS = 3600_000;
const aIso = (t: number) => {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:00`;
};
const etiqueta = (t: number) =>
  new Date(t).toLocaleString("es-CO", { weekday: "short", day: "numeric", month: "short", hour: "numeric" });

function Serie({ estacion, umbral, actual }: { estacion: string; umbral: number | null; actual: number }) {
  const [datos, setDatos] = useState<{ hora: string; mm: number }[]>([]);
  useEffect(() => {
    api.serieLluvia(estacion).then(setDatos).catch(() => setDatos([]));
  }, [estacion]);
  if (!datos.length) return null;
  const W = 1000, H = 130, mI = 30, mA = 18;
  const max = Math.max(umbral ?? 0, ...datos.map((d) => d.mm), 10);
  const t0 = new Date(datos[0].hora).getTime();
  const ancho = (W - mI) / datos.length;
  const y = (v: number) => H - mA - (v / max) * (H - mA - 6);
  const idx = Math.round((actual - t0) / HORA_MS);
  return (
    <figure className="serie-lluvia">
      <figcaption>Lluvia horaria en {estacion} (mm/h){umbral ? ` · umbral de la zona ${umbral} mm/h` : ""}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Lluvia horaria de septiembre en ${estacion}`}>
        <line x1={mI} x2={W} y1={y(0)} y2={y(0)} className="rejilla" />
        <text x={mI - 4} y={y(max) + 8} textAnchor="end" className="eje">{num(max)}</text>
        <text x={mI - 4} y={y(0)} textAnchor="end" className="eje">0</text>
        {datos.map((d, i) => d.mm > 0 && (
          <rect key={d.hora} x={mI + i * ancho} y={y(d.mm)} width={Math.max(1, ancho - 0.3)} height={y(0) - y(d.mm)}
            fill={umbral && d.mm >= umbral ? COLOR_ESTADO.alerta : "#97cbe3"} />
        ))}
        {umbral && <line x1={mI} x2={W} y1={y(umbral)} y2={y(umbral)} className="umbral" />}
        {idx >= 0 && idx < datos.length && <line x1={mI + idx * ancho} x2={mI + idx * ancho} y1={4} y2={y(0)} className="cursor" />}
        {[1, 8, 15, 22, 29].map((dia) => (
          <text key={dia} x={mI + (dia - 1) * 24 * ancho} y={H - 4} className="eje">{dia} sep</text>
        ))}
      </svg>
    </figure>
  );
}

export default function Lluvia({ amenazas }: { amenazas: GeoJSONAmenazas | null }) {
  const [info, setInfo] = useState<InfoLluvia | null>(null);
  const [t, setT] = useState<number | null>(null);
  const [zonas, setZonas] = useState<EstadoZonaLluvia[]>([]);
  const [jugando, setJugando] = useState(false);
  const [zonaSel, setZonaSel] = useState<string | null>(null);
  const [notif, setNotif] = useState<Notificacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reloj = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    api.lluvia().then((i) => {
      setInfo(i);
      // Arranca una hora antes del primer episodio del 16 de septiembre (el que coincide con un evento).
      const ep = i.episodios.find((e) => e.inicio.startsWith("2026-09-16")) ?? i.episodios[0];
      setT(new Date(ep ? ep.inicio : i.periodo.desde!).getTime() - HORA_MS);
    }).catch((e) => setError(String(e.message ?? e)));
  }, []);

  const desde = info?.periodo.desde ? new Date(info.periodo.desde).getTime() : 0;
  const hasta = info?.periodo.hasta ? new Date(info.periodo.hasta).getTime() : 0;

  useEffect(() => {
    if (t === null) return;
    let vivo = true;
    api.lluviaEstado(aIso(t)).then((r) => vivo && setZonas(r.zonas)).catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [t]);

  useEffect(() => {
    if (!jugando) return;
    reloj.current = setInterval(() => setT((x) => (x === null || x >= hasta ? (setJugando(false), x) : x + HORA_MS)), 450);
    return () => {
      if (reloj.current) clearInterval(reloj.current);
    };
  }, [jugando, hasta]);

  const colores = useMemo(() => Object.fromEntries(zonas.map((z) => [z.zona, COLOR_ESTADO[z.estado]])), [zonas]);
  const enAlerta = zonas.filter((z) => z.estado === "alerta");
  const sel = zonas.find((z) => z.zona === zonaSel) ?? enAlerta[0] ?? zonas.find((z) => z.estacion) ?? null;
  const v = info?.validacion;

  if (error) return <p className="error-suave pagina">{error}</p>;
  if (!info || t === null) return <p className="cargando pagina">Cargando la lluvia de las estaciones…</p>;

  return (
    <div className="cuerpo">
      <aside className="panel">
        <h2>Alertas por lluvia sobre el umbral</h2>
        <p className="nota">Regla: <b>alerta</b> si la estación que cubre la zona registra lluvia ≥ el umbral de la zona
          (mm/h); <b>preaviso</b> desde el 75 %. Reproducción de septiembre de 2026 con los datos del reto (simulación).</p>
        <div className="reproductor">
          <button className="btn-principal" onClick={() => setJugando(!jugando)}>{jugando ? "Pausar" : "Reproducir"}</button>
          <input type="range" min={desde} max={hasta} step={HORA_MS} value={t}
            onChange={(e) => { setJugando(false); setT(Number(e.target.value)); }} aria-label="Hora de la reproducción" />
          <b className="reloj">{etiqueta(t)}</b>
        </div>
        <div className="saltos">
          {info.episodios.slice(0, 40).filter((e, i, a) => a.findIndex((x) => x.inicio === e.inicio) === i).map((e) => (
            <button key={e.inicio} className="btn-mini" onClick={() => { setJugando(false); setT(new Date(e.inicio).getTime()); setZonaSel(e.zona); }}>
              {new Date(e.inicio).toLocaleString("es-CO", { day: "numeric", month: "short", hour: "numeric" })}
            </button>
          ))}
        </div>
        <ul className="lista-zonas-lluvia">
          {[...zonas].sort((a, b) => ["alerta", "preaviso", "normal", "sin_dato", "sin_umbral"].indexOf(a.estado)
            - ["alerta", "preaviso", "normal", "sin_dato", "sin_umbral"].indexOf(b.estado)).map((z) => (
            <li key={z.zona} className={z.zona === sel?.zona ? "activo" : ""}>
              <button onClick={() => setZonaSel(z.zona)}>
                <span className="estado-lluvia" style={{ background: COLOR_ESTADO[z.estado] }}>{NOMBRE_ESTADO[z.estado]}</span>
                <b>{z.zona}</b>
                <span className="lluvia-mm">{z.mm !== null ? `${num(z.mm, 1)} mm/h` : "—"}{z.umbral_mm_h ? ` / ${z.umbral_mm_h}` : ""}</span>
                <span className="lluvia-exp">{num(z.inmuebles)} inm. · {num(z.personas)} pers.</span>
              </button>
            </li>
          ))}
        </ul>
        {sel && sel.estado === "alerta" && (
          <div className="caja-notificacion">
            <p><b>{sel.zona} en alerta:</b> {num(sel.mm ?? 0, 1)} mm/h (umbral {sel.umbral_mm_h}). {num(sel.personas)} personas
              en la zona.</p>
            <button className="btn-principal" onClick={() => api.notificar(sel.zona, sel.mm).then(setNotif)
              .catch((e) => setError(String(e.message ?? e)))}>Notificar a la zona (simulación)</button>
            {notif && notif.zona.id === sel.zona && (
              <div className="resultado-notif">
                <p className="mensaje-sim">{notif.alerta_general.texto}</p>
                <p>{num(notif.directos.length)} mensajes directos a hogares que aceptaron ({Object.entries(notif.por_canal)
                  .map(([k, n]) => `${k} ${n}`).join(", ")}); {num(notif.hogares_sin_consentimiento)} hogares sin
                  consentimiento reciben solo la alerta general. Nada se envía: es una simulación.</p>
              </div>
            )}
          </div>
        )}
        {v && (
          <div className="validacion">
            <h3>¿La regla habría avisado a tiempo?</h3>
            <p><b>{v.eventos_con_alerta} de {v.eventos}</b> eventos por lluvia de septiembre tuvieron alerta ese día o el
              anterior ({num(v.personas_afectadas_con_alerta)} de {num(v.personas_afectadas_total)} personas afectadas).</p>
            <p className="hallazgo"><b>Hallazgo:</b> {v.hallazgo}</p>
            <table className="tabla">
              <thead><tr><th>Evento</th><th>Zona</th><th>Lluvia del evento</th><th>Estación ese día</th><th>¿Alerta?</th></tr></thead>
              <tbody>
                {v.detalle.map((d) => (
                  <tr key={d.id_evento}>
                    <td>{d.fecha}<small className="regla">{d.tipo_evento}</small></td>
                    <td>{d.zona}</td>
                    <td>{d.lluvia_evento_24h !== null ? `${num(d.lluvia_evento_24h, 1)} mm/24 h` : "—"}</td>
                    <td>{d.lluvia_estacion_dia !== null ? `${num(d.lluvia_estacion_dia, 1)} mm (${d.estacion})` : "—"}</td>
                    <td>{d.alerta_a_tiempo ? "Sí" : d.estacion_no_representa ? "No · estación no representa" : "No"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="nota">{v.nota}</p>
          </div>
        )}
      </aside>
      <div className="zona-mapa columna">
        <div className="mapa-lluvia">
          <Mapa amenazas={amenazas} colorZona={colores} onZona={setZonaSel}>
            {info.estaciones.map((e) => {
              const z = zonas.find((x) => x.estacion === e.id);
              return (
                <CircleMarker key={e.id} center={[e.lat, e.lon]} radius={9}
                  pathOptions={{ color: "#eaf5fd", weight: 2, fillColor: "#539ff0", fillOpacity: 1 }}>
                  <Tooltip permanent direction="top" offset={[0, -8]}>
                    {e.id}: {z?.mm !== null && z?.mm !== undefined ? `${num(z.mm, 1)} mm/h` : "—"}
                  </Tooltip>
                </CircleMarker>
              );
            })}
          </Mapa>
          <LeyendaMapa>
            <strong>Estado por zona · {etiqueta(t)}</strong>
            <div className="leyenda-niveles">
              {(Object.keys(COLOR_ESTADO) as EstadoLluvia[]).filter((k) => k !== "sin_dato").map((k) => (
                <span key={k} className="leyenda-item"><i className="cuadro" style={{ background: COLOR_ESTADO[k] }} />{NOMBRE_ESTADO[k]}</span>
              ))}
            </div>
          </LeyendaMapa>
        </div>
        <CreditosMapa />
        {sel?.estacion && <Serie estacion={sel.estacion} umbral={sel.umbral_mm_h} actual={t} />}
      </div>
    </div>
  );
}
