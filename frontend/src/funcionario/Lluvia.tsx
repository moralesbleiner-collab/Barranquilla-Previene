/** Alerta cuando la lluvia supera el umbral de una zona: reproducción hora a hora de septiembre de 2026. */
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, Tooltip } from "react-leaflet";
import { api, num } from "../api";
import Mapa, { CreditosMapa } from "../componentes/Mapa";
import { LeyendaMapa } from "./comunes";
import { CapaVivo, CasasVivo, COLOR_VIVO, FuentesVivo, ResumenVivo } from "./EnVivo";
import type { EstadoLluvia, EstadoZonaLluvia, GeoJSONAmenazas, InfoLluvia, Notificacion, RespuestaEnVivo } from "../tipos";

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

// Cuántas horas caben a la vista en cada acercamiento (el resto se recorre desplazando la gráfica).
const VISTAS = { mes: { nombre: "Mes", horas: 0 }, semana: { nombre: "Semana", horas: 7 * 24 }, dias: { nombre: "2 días", horas: 48 } };
type Vista = keyof typeof VISTAS;
const horaCorta = (t: number) => new Date(t).toLocaleString("es-CO", { day: "numeric", month: "short", hour: "numeric" });

/** Lluvia horaria de la estación: se desplaza en el tiempo (rueda, arrastre o barra), se acerca por mes, semana o
 * 2 días, sigue al reproductor y, con un clic, lleva el reproductor a esa hora. */
function Serie({ estacion, umbral, actual, onHora }: {
  estacion: string; umbral: number | null; actual: number; onHora: (t: number) => void;
}) {
  const [datos, setDatos] = useState<{ hora: string; mm: number }[]>([]);
  const [vista, setVista] = useState<Vista>("semana");
  const [anchoCaja, setAnchoCaja] = useState(800);
  const [encima, setEncima] = useState<number | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  const arrastre = useRef<{ x: number; scroll: number; movio: boolean } | null>(null);

  useEffect(() => {
    api.serieLluvia(estacion).then(setDatos).catch(() => setDatos([]));
  }, [estacion]);

  const hayDatos = datos.length > 0;
  useEffect(() => {
    const c = caja.current;
    if (!c) return;
    const medir = () => setAnchoCaja(c.clientWidth);
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(c);
    // La rueda vertical recorre la gráfica en el tiempo (sin esto, la rueda sobre la gráfica no hacía nada).
    const rueda = (e: WheelEvent) => {
      if (c.scrollWidth <= c.clientWidth + 1) return;
      const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      c.scrollLeft += d;
      e.preventDefault();
    };
    c.addEventListener("wheel", rueda, { passive: false });
    return () => {
      ro.disconnect();
      c.removeEventListener("wheel", rueda);
    };
  }, [hayDatos]);

  const t0 = hayDatos ? new Date(datos[0].hora).getTime() : 0;
  const idx = Math.round((actual - t0) / HORA_MS);
  const horasVista = VISTAS[vista].horas || datos.length || 1;
  const pxHora = anchoCaja / horasVista;

  // El reproductor manda: si la hora actual sale de la vista, la gráfica se desplaza para mostrarla.
  useEffect(() => {
    const c = caja.current;
    if (!c || idx < 0 || idx >= datos.length) return;
    const x = idx * pxHora;
    if (x < c.scrollLeft + 8 || x > c.scrollLeft + c.clientWidth - 8) c.scrollLeft = x - c.clientWidth / 3;
  }, [idx, pxHora, datos.length]);

  if (!hayDatos) return null;
  const W = Math.max(anchoCaja, Math.ceil(datos.length * pxHora));
  const H = 150, mS = 8, mA = 22;
  const max = Math.max(umbral ?? 0, ...datos.map((d) => d.mm), 10);
  const y = (v: number) => H - mA - (v / max) * (H - mA - mS);
  const barra = Math.max(1, pxHora - Math.min(2, pxHora * 0.25));
  const paso = vista === "mes" ? 7 * 24 : vista === "semana" ? 24 : 6;
  const marcas = [];
  for (let i = 0; i < datos.length; i += paso) marcas.push(i);

  const indice = (clientX: number, svg: SVGSVGElement) => {
    const i = Math.floor((clientX - svg.getBoundingClientRect().left) / pxHora);
    return i >= 0 && i < datos.length ? i : null;
  };
  const d = encima !== null ? datos[encima] : null;
  const xEncima = encima !== null && caja.current ? (encima + 0.5) * pxHora - caja.current.scrollLeft : 0;

  return (
    <figure className="serie-lluvia">
      <div className="serie-cab">
        <figcaption>Lluvia horaria en {estacion} (mm/h){umbral ? ` · umbral de la zona ${umbral} mm/h` : ""}</figcaption>
        <div className="serie-vistas" role="group" aria-label="Acercamiento de la gráfica">
          {(Object.keys(VISTAS) as Vista[]).map((k) => (
            <button key={k} className={`pildora${vista === k ? " activo" : ""}`} aria-pressed={vista === k}
              onClick={() => setVista(k)}>{VISTAS[k].nombre}</button>
          ))}
        </div>
      </div>
      <div className="serie-cuerpo">
        <svg className="serie-eje" width={34} height={H} aria-hidden="true">
          <text x={30} y={y(max) + 4} textAnchor="end" className="eje">{num(max)}</text>
          {umbral && <text x={30} y={y(umbral) + 3} textAnchor="end" className="eje eje-umbral">{num(umbral)}</text>}
          <text x={30} y={y(0)} textAnchor="end" className="eje">0</text>
        </svg>
        <div className="serie-scroll" ref={caja} onScroll={() => setEncima(null)}
          onPointerDown={(e) => { arrastre.current = { x: e.clientX, scroll: e.currentTarget.scrollLeft, movio: false }; }}
          onPointerMove={(e) => {
            const a = arrastre.current;
            if (!a || e.buttons !== 1) return;
            if (Math.abs(e.clientX - a.x) > 4) a.movio = true;
            if (a.movio) e.currentTarget.scrollLeft = a.scroll - (e.clientX - a.x);
          }}>
          <svg width={W} height={H} role="img" aria-label={`Lluvia horaria de septiembre en ${estacion}`}
            onMouseMove={(e) => setEncima(indice(e.clientX, e.currentTarget))} onMouseLeave={() => setEncima(null)}
            onClick={(e) => {
              const movio = arrastre.current?.movio;
              arrastre.current = null;
              const i = indice(e.clientX, e.currentTarget);
              if (!movio && i !== null) onHora(t0 + i * HORA_MS);
            }}>
            {marcas.map((i) => <line key={`g${i}`} x1={i * pxHora} x2={i * pxHora} y1={mS} y2={y(0)} className="rejilla" />)}
            <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="rejilla" />
            {datos.map((p, i) => p.mm > 0 && (
              <rect key={p.hora} x={i * pxHora + (pxHora - barra) / 2} y={y(p.mm)} width={barra} height={y(0) - y(p.mm)}
                rx={Math.min(2, barra / 2)} fill={umbral && p.mm >= umbral ? COLOR_ESTADO.alerta : "#97cbe3"}
                opacity={encima === null || encima === i ? 1 : 0.75} />
            ))}
            {umbral && <line x1={0} x2={W} y1={y(umbral)} y2={y(umbral)} className="umbral" />}
            {encima !== null && <rect x={encima * pxHora} y={mS} width={Math.max(pxHora, 1)} height={y(0) - mS} className="serie-foco" />}
            {idx >= 0 && idx < datos.length && <line x1={(idx + 0.5) * pxHora} x2={(idx + 0.5) * pxHora} y1={2} y2={y(0)} className="cursor" />}
            {marcas.map((i) => (
              <text key={`m${i}`} x={i * pxHora + 3} y={H - 6} className="eje">
                {vista === "dias" ? horaCorta(t0 + i * HORA_MS) : `${new Date(t0 + i * HORA_MS).getDate()} sep`}
              </text>
            ))}
          </svg>
        </div>
        {d && (
          <div className="serie-tip" style={{ left: 34 + Math.min(Math.max(xEncima, 70), anchoCaja - 70) }}>
            <b>{num(d.mm, 1)} mm/h</b> · {etiqueta(t0 + (encima ?? 0) * HORA_MS)}
            {umbral ? <small>{d.mm >= umbral ? "Sobre el umbral: alerta" : d.mm >= umbral * 0.75 ? "Preaviso (≥ 75 % del umbral)" : "Bajo el umbral"}</small> : null}
            <small>Clic para ir a esta hora</small>
          </div>
        )}
      </div>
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
  const [modo, setModo] = useState<"repeticion" | "vivo">("repeticion");
  const [vivo, setVivo] = useState<RespuestaEnVivo | null>(null);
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
    if (modo === "repeticion") api.enVivo(aIso(t)).then((r) => vivo && setVivo(r)).catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [t, modo]);

  // En vivo: las señales actuales (fuentes en vivo), cada minuto.
  useEffect(() => {
    if (modo !== "vivo") return;
    let activo = true;
    const cargar = () => api.enVivo().then((r) => activo && setVivo(r)).catch((e) => setError(String(e.message ?? e)));
    cargar();
    const id = setInterval(cargar, 60_000);
    return () => {
      activo = false;
      clearInterval(id);
    };
  }, [modo]);

  useEffect(() => {
    if (!jugando) return;
    reloj.current = setInterval(() => setT((x) => (x === null || x >= hasta ? (setJugando(false), x) : x + HORA_MS)), 450);
    return () => {
      if (reloj.current) clearInterval(reloj.current);
    };
  }, [jugando, hasta]);

  const colores = useMemo(() => modo === "vivo" && vivo
    ? Object.fromEntries(vivo.zonas.map((z) => [z.zona, z.en_alerta ? COLOR_VIVO.alerta : z.en_preaviso ? COLOR_VIVO.preaviso : COLOR_VIVO.normal]))
    : Object.fromEntries(zonas.map((z) => [z.zona, COLOR_ESTADO[z.estado]])), [zonas, vivo, modo]);
  const casasZona = (id: string) => vivo?.zonas.find((x) => x.zona === id);
  const enAlerta = zonas.filter((z) => z.estado === "alerta");
  const sel = zonas.find((z) => z.zona === zonaSel) ?? enAlerta[0] ?? zonas.find((z) => z.estacion) ?? null;
  const v = info?.validacion;

  if (error) return <p className="error-suave pagina">{error}</p>;
  if (!info || t === null) return <p className="cargando pagina">Cargando la lluvia de las estaciones…</p>;

  return (
    <div className="cuerpo">
      <aside className="panel">
        <h2>Alertas por lluvia sobre el umbral</h2>
        <div className="segmentos" role="tablist" aria-label="Qué lluvia mostrar">
          <button role="tab" aria-selected={modo === "repeticion"} className={modo === "repeticion" ? "activo" : ""}
            onClick={() => setModo("repeticion")}>Septiembre 2026 (datos del reto)</button>
          <button role="tab" aria-selected={modo === "vivo"} className={modo === "vivo" ? "activo" : ""}
            onClick={() => { setJugando(false); setModo("vivo"); }}>Ahora (en vivo)</button>
        </div>
        {modo === "vivo" ? (
          vivo && vivo.modo === "en_vivo" ? (
            <>
              <p className="nota">Lluvia de la última hora y de las últimas 72 h en cada zona, de las fuentes conectadas.
                Cada casa se compara con <b>su propio umbral</b>.</p>
              <ResumenVivo r={vivo} />
              <ul className="lista-zonas-lluvia">
                {[...vivo.zonas].sort((a, b) => b.en_alerta - a.en_alerta || b.en_preaviso - a.en_preaviso).map((z) => (
                  <li key={z.zona} className={z.zona === zonaSel ? "activo" : ""}>
                    <button onClick={() => setZonaSel(z.zona)}>
                      <span className="estado-lluvia" style={{ background: z.en_alerta ? COLOR_VIVO.alerta : z.en_preaviso ? COLOR_VIVO.preaviso : COLOR_VIVO.normal }}>
                        {z.en_alerta ? `${z.en_alerta} en alerta` : z.en_preaviso ? `${z.en_preaviso} en preaviso` : "Normal"}</span>
                      <b>{z.zona}</b>
                      <span className="lluvia-mm">{z.mm_h !== null ? `${num(z.mm_h, 1)} mm/h` : "—"}
                        {z.acumulado_72h !== null ? ` · ${num(z.acumulado_72h, 0)} mm en 72 h` : ""}</span>
                      <span className="lluvia-exp">{z.fuente ?? "sin dato"}{z.alerta_deslizamiento ? ` · alerta ${z.alerta_deslizamiento} por deslizamiento` : ""}{z.alerta_incendio ? ` · alerta ${z.alerta_incendio} por incendio` : ""}</span>
                    </button>
                    {z.zona === zonaSel && z.notas && z.notas.length > 0 && (
                      <ul className="vivo-notas">{z.notas.map((n) => <li key={n}>{n}</li>)}</ul>
                    )}
                  </li>
                ))}
              </ul>
              <CasasVivo r={vivo} zona={zonaSel} />
              <FuentesVivo fuentes={vivo.fuentes} />
            </>
          ) : <p className="cargando">Consultando las fuentes en vivo…</p>
        ) : (<>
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
                <span className="lluvia-exp">{num(z.inmuebles)} inm. · {num(z.personas)} pers.
                  {(casasZona(z.zona)?.en_alerta ?? 0) > 0 && <> · <b>{casasZona(z.zona)!.en_alerta} casas en alerta propia</b></>}</span>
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
        {vivo && vivo.modo === "repeticion" && (
          <>
            <ResumenVivo r={vivo} />
            <CasasVivo r={vivo} zona={sel?.zona ?? null} />
          </>
        )}
        </>)}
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
            {vivo && <CapaVivo r={vivo} />}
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
        {sel?.estacion && <Serie estacion={sel.estacion} umbral={sel.umbral_mm_h} actual={t}
          onHora={(x) => { setJugando(false); setT(x); }} />}
      </div>
    </div>
  );
}
