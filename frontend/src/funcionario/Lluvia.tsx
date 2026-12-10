/** Alerta cuando la lluvia supera el umbral de una zona: reproducción hora a hora de septiembre de 2026. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, num } from "../api";
import Mapa, { CreditosMapa } from "../componentes/Mapa";
import { LeyendaMapa } from "./comunes";
import Info from "../componentes/Info";
import { CapaVivo, CasasVivo, COLOR_VIVO, FuentesVivo, ResumenVivo } from "./EnVivo";
import type { Episodio, EstadoLluvia, EstadoZonaLluvia, GeoJSONAmenazas, InfoLluvia, RespuestaEnVivo, ResultadoDespacho,
  ValidacionLluvia } from "../tipos";
import "./lluvia.css";
import { DespachoAlerta } from "./DespachoAlerta";

// Paleta PROVISIONAL del mapa técnico (guía §8; tokens.css --tp-critical, --tp-high, --tp-low, --tp-unknown y
// --fn-sin-dato de panel.css). En hexadecimal porque Leaflet la escribe como atributo SVG. Solo rellenos, nunca texto.
const COLOR_ESTADO: Record<EstadoLluvia, string> = {
  alerta: "#D64545", preaviso: "#E8862A", normal: "#2FA98C", sin_umbral: "#8C9AAA", sin_dato: "#B9C3CD",
};
const NOMBRE_ESTADO: Record<EstadoLluvia, string> = {
  alerta: "Alerta", preaviso: "Preaviso", normal: "Normal", sin_umbral: "Incendio (no depende de la lluvia)", sin_dato: "Sin dato",
};
const ORDEN_ESTADO: EstadoLluvia[] = ["alerta", "preaviso", "normal", "sin_dato", "sin_umbral"];
const plural = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;

/** Forma además del color (para quien no distingue colores): triángulo = alerta, círculo a medias = preaviso. */
function IconoEstado({ estado }: { estado: EstadoLluvia }) {
  const p = { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (estado === "alerta") return <svg {...p}><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4M12 17.2h.01" /></svg>;
  if (estado === "preaviso") return <svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" /></svg>;
  if (estado === "normal") return <svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
  return <svg {...p}><path d="M6 12h12" /></svg>;
}

/** Lo primero que se lee: cuántas zonas están en alerta a la hora que se muestra y cuánta gente hay en ellas. */
function EstadoAhora({ zonas, hora }: { zonas: EstadoZonaLluvia[]; hora: string }) {
  const de = (e: EstadoLluvia) => zonas.filter((z) => z.estado === e);
  const alerta = de("alerta"), preaviso = de("preaviso");
  const personas = alerta.reduce((a, z) => a + z.personas, 0);
  const estado: EstadoLluvia = alerta.length ? "alerta" : preaviso.length ? "preaviso" : "normal";
  const titulo = alerta.length ? `${plural(alerta.length, "zona", "zonas")} en alerta`
    : preaviso.length ? `${plural(preaviso.length, "zona", "zonas")} en preaviso` : "Ninguna zona en alerta";
  const detalle = alerta.length ? `${num(personas)} personas en ${alerta.length === 1 ? "esa zona" : "esas zonas"}`
    : preaviso.length ? "Cerca del umbral: alistar respuesta" : "Toda la lluvia bajo el umbral";
  // La lluvia más alta frente a su umbral: dice qué tan cerca está la ciudad de la siguiente alerta.
  const mayor = zonas.filter((z) => z.mm !== null && z.umbral_mm_h)
    .reduce<EstadoZonaLluvia | null>((m, z) => (!m || (z.mm ?? 0) / z.umbral_mm_h! > (m.mm ?? 0) / m.umbral_mm_h! ? z : m), null);
  return (
    <section className={`ll-ahora e-${estado}`} aria-live="polite">
      <span className="ll-ahora-icono"><IconoEstado estado={estado} /></span>
      <div>
        <p className="ll-ahora-hora">{hora} · simulación</p>
        <h3>{titulo}</h3>
        <p>{detalle}</p>
      </div>
      <dl className="ll-conteo">
        {(["alerta", "preaviso", "normal"] as EstadoLluvia[]).map((e) => (
          <div key={e} className={`c-${e}`}><dt><i className="ll-punto" aria-hidden />{NOMBRE_ESTADO[e]}</dt><dd>{de(e).length}</dd></div>
        ))}
      </dl>
      <p className="ll-ahora-max">
        {mayor && (mayor.mm ?? 0) > 0
          ? <>Lluvia más cerca de su umbral: <b>{num(mayor.mm ?? 0, 1)} mm/h</b> en {mayor.zona}, el
            {" "}<b>{num(((mayor.mm ?? 0) / mayor.umbral_mm_h!) * 100)} %</b> de sus {num(mayor.umbral_mm_h!)} mm/h</>
          : "No llueve en ninguna estación a esta hora"}
      </p>
    </section>
  );
}

/** Grupo desplegable del panel (como en Priorización): cabecera con disco, título, resumen en cifras y cantidad. */
function Grupo({ id, abierto, onAlternar, disco, titulo, resumen, n, nEtiqueta, children }: {
  id: string; abierto: boolean; onAlternar: () => void; disco: ReactNode; titulo: string; resumen: ReactNode[];
  n?: number; nEtiqueta?: string; children: ReactNode;
}) {
  return (
    <section className={`ll-grupo${abierto ? " abierto" : ""}`}>
      <h4 className="ll-grupo-h">
        <button type="button" className="ll-grupo-cab" aria-expanded={abierto} aria-controls={id} onClick={onAlternar}>
          {disco}
          <span className="ll-grupo-texto"><b>{titulo}</b>
            <small>{resumen.filter(Boolean).map((r, i) => <span key={i} className="ll-trozo">{r}</span>)}</small></span>
          {n !== undefined && <span className="ll-grupo-n" aria-label={nEtiqueta}>{num(n)}</span>}
          <svg className="ll-grupo-flecha" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
            strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
        </button>
      </h4>
      {abierto && <div id={id} className="ll-grupo-cuerpo">{children}</div>}
    </section>
  );
}

const DiscoEstado = ({ estado }: { estado: EstadoLluvia }) =>
  <span className={`ll-disco e-${estado}`}><IconoEstado estado={estado} /></span>;

const ICONOS = {
  lluvia: <><path d="M7 15a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.6 8 3.5 3.5 0 0 1 17 15Z" /><path d="M8 18.5 7 21M12.5 18.5l-1 2.5M17 18.5l-1 2.5" /></>,
  revision: <><path d="M9 11.5 11.2 14 15.5 9" /><path d="M5 4h14v16H5z" /></>,
  casa: <><path d="M4 11 12 4l8 7" /><path d="M6.5 9.5V20h11V9.5" /></>,
  antena: <><path d="M12 13v8" /><circle cx="12" cy="11" r="2" /><path d="M7.8 6.8a6 6 0 0 0 0 8.4M16.2 6.8a6 6 0 0 1 0 8.4" /></>,
};
const DiscoNeutro = ({ icono }: { icono: keyof typeof ICONOS }) => (
  <span className="ll-disco neutro"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
    strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONOS[icono]}</svg></span>
);

const TITULO_GRUPO: Record<EstadoLluvia, string> = {
  alerta: "En alerta", preaviso: "En preaviso", normal: "Normal", sin_dato: "Sin dato de lluvia", sin_umbral: "Incendio",
};
const REGLA_GRUPO: Record<EstadoLluvia, string> = {
  alerta: "Lluvia ≥ umbral", preaviso: "Lluvia ≥ 75 % del umbral", normal: "Bajo el 75 % del umbral",
  sin_dato: "La estación no reporta esta hora", sin_umbral: "No depende de la lluvia",
};
const REGLA_VIVO: Record<EstadoLluvia, string> = {
  alerta: "Casas sobre su propio umbral", preaviso: "Casas cerca de su umbral", normal: "Sin casas cerca del umbral",
  sin_dato: "Sin dato", sin_umbral: "No depende de la lluvia",
};

type ZonaParaAlerta = { zona: string; nombre: string; mm: number | null; umbral: number | null; personas: number };

/** Lo que se hace con una zona en alerta: enviar la alerta. Va justo debajo del estado, no al final de la lista. */
function EnviarAlertas({ zonas, sel, onSel }: { zonas: ZonaParaAlerta[]; sel: string | null; onSel: (z: string) => void }) {
  const [despacho, setDespacho] = useState<ZonaParaAlerta | null>(null);
  const [enviadas, setEnviadas] = useState<Record<string, ResultadoDespacho>>({});
  if (!zonas.length) return null;
  const orden = [...zonas].sort((a, b) => (a.zona === sel ? -1 : b.zona === sel ? 1 : 0)
    || ((b.mm ?? 0) / (b.umbral ?? 1e9)) - ((a.mm ?? 0) / (a.umbral ?? 1e9)));
  return (
    <section className="ll-enviar" aria-labelledby="ll-enviar-t">
      <h3 id="ll-enviar-t">Enviar alerta<Info etiqueta="¿Qué se envía?">Vista previa primero: nada sale hasta confirmar. Con
        Vonage configurado va 1 SMS real al número de prueba; los hogares que autorizaron quedan como envíos simulados y
        auditados. También sale el aviso en la app y por push.</Info></h3>
      <ul>
        {orden.map((z, i) => {
          const r = enviadas[z.zona];
          return (
            <li key={z.zona} className={z.zona === sel ? "activo" : undefined}>
              <button type="button" className="ll-enviar-zona" onClick={() => onSel(z.zona)} aria-pressed={z.zona === sel}>
                <b>{z.zona}</b> {z.nombre}
                <small>{z.mm !== null ? `${num(z.mm, 1)} mm/h` : "sin dato"}{z.umbral ? ` (umbral ${z.umbral})` : ""} · {plural(z.personas, "persona", "personas")}
                  {r && <> · <span className="ll-enviada">enviada {r.enviados_reales_vonage.length ? "con SMS real" : "simulada"}</span></>}</small>
              </button>
              {/* Una sola acción principal a la vista: la primera (la zona elegida va primero); las demás, secundarias. */}
              <button type="button" className={i === 0 ? "btn-principal" : "pildora"} aria-haspopup="dialog"
                onClick={() => setDespacho(z)}>
                {r ? "Enviar de nuevo…" : "Enviar alerta…"}</button>
            </li>
          );
        })}
      </ul>
      {despacho && <DespachoAlerta zona={despacho.zona} mm={despacho.mm} onCerrar={() => setDespacho(null)}
        onEnviado={(r) => setEnviadas((e) => ({ ...e, [r.zona.id]: r }))} />}
    </section>
  );
}

/** En vivo: cuántas casas están sobre su propio umbral ahora mismo y cuánto llueve. */
function VivoAhora({ r }: { r: RespuestaEnVivo }) {
  const s = r.resumen;
  const conDato = r.zonas.filter((z) => z.mm_h !== null);
  const mayor = conDato.reduce<RespuestaEnVivo["zonas"][number] | null>((m, z) => (!m || (z.mm_h ?? 0) > (m.mm_h ?? 0) ? z : m), null);
  const estado: EstadoLluvia = s.en_alerta.inmuebles ? "alerta" : s.en_preaviso.inmuebles ? "preaviso" : "normal";
  const titulo = s.en_alerta.inmuebles ? `${plural(s.en_alerta.inmuebles, "casa", "casas")} sobre su propio umbral`
    : s.en_preaviso.inmuebles ? `${plural(s.en_preaviso.inmuebles, "casa", "casas")} en preaviso`
      : "Sin lluvia peligrosa en este momento";
  const detalle = s.en_alerta.inmuebles ? `${num(s.en_alerta.personas)} personas en ellas`
    : mayor && (mayor.mm_h ?? 0) > 0 ? `Máximo ahora: ${num(mayor.mm_h ?? 0, 1)} mm/h en ${mayor.zona}`
      : conDato.length ? "No llueve en las zonas" : "Esperando datos de las fuentes";
  const conectadas = r.fuentes.filter((x) => x.estado === "ok").length;
  return (
    <section className={`ll-ahora e-${estado}`} aria-live="polite">
      <span className="ll-ahora-icono"><IconoEstado estado={estado} /></span>
      <div>
        <p className="ll-ahora-hora">Ahora · {conectadas} de {r.fuentes.length} fuentes</p>
        <h3>{titulo}</h3>
        <p>{detalle}</p>
      </div>
      <dl className="ll-conteo">
        <div className="c-alerta"><dt>Casas en alerta</dt><dd>{num(s.en_alerta.inmuebles)}</dd></div>
        <div className="c-preaviso"><dt>En preaviso</dt><dd>{num(s.en_preaviso.inmuebles)}</dd></div>
        <div className="c-critico"><dt>Suben a crítico</dt><dd>{num(s.suben_a_critico.inmuebles)}</dd></div>
      </dl>
    </section>
  );
}

/** Medidor de la zona: cuánto llueve frente a su umbral, con la marca del preaviso (75 %). */
function Medidor({ mm, umbral, estado }: { mm: number | null; umbral: number | null; estado: EstadoLluvia }) {
  if (!umbral) return <span className="ll-medidor-texto ll-sin-umbral">Sin umbral de lluvia</span>;
  const real = ((mm ?? 0) / umbral) * 100;
  const pct = Math.min(100, real);
  return (
    <span className="ll-medidor" role="img"
      aria-label={`${num(mm ?? 0, 1)} de ${num(umbral)} milímetros por hora, ${num(real)} % del umbral`}>
      <span className="ll-barra"><i style={{ width: `${pct}%`, background: COLOR_ESTADO[estado] }} /><b className="ll-marca" /></span>
      <span className="ll-medidor-texto"><b>{mm !== null ? num(mm, 1) : "—"}</b> / {num(umbral)} mm/h</span>
      <span className="ll-pct">{mm !== null ? `${num(real)} %` : "—"}</span>
    </span>
  );
}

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
function Serie({ estacion, zona, umbral, actual, onHora }: {
  estacion: string; zona?: string; umbral: number | null; actual: number; onHora: (t: number) => void;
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
        <figcaption>
          Lluvia por hora en la estación {estacion}{zona ? `, que cubre ${zona}` : ""}
          <span className="serie-leyenda">
            <span><i className="sl-barra" />Lluvia (mm/h)</span>
            {umbral ? <><span><i className="sl-barra sl-alerta" />Hora en alerta</span>
              <span><i className="sl-umbral" />Umbral {num(umbral)} mm/h</span></> : null}
            <span><i className="sl-cursor" />Hora mostrada</span>
          </span>
        </figcaption>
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
                rx={Math.min(2, barra / 2)} className={`serie-barra${umbral && p.mm >= umbral ? " alerta" : ""}`}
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

/** Aguaceros de septiembre sin repetir (misma hora y zona). */
const aguacerosUnicos = (episodios: Episodio[]) =>
  episodios.filter((e, i, a) => a.findIndex((x) => x.inicio === e.inicio && x.zona === e.zona) === i);
const diaLargo = (iso: string) => new Date(iso).toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long" });
const soloHora = (iso: string) => new Date(iso).toLocaleTimeString("es-CO", { hour: "numeric" });

/** Aguaceros de septiembre: por día o del más fuerte al más débil, con pico frente al mayor del mes y gente expuesta.
 * Un toque lleva el mapa y la gráfica a esa hora. */
function Aguaceros({ episodios, onIr }: { episodios: Episodio[]; onIr: (e: Episodio) => void }) {
  const [orden, setOrden] = useState<"fecha" | "fuerza">("fecha");
  const unicos = aguacerosUnicos(episodios);
  const maximo = Math.max(...unicos.map((e) => e.pico_mm), 1);
  const fila = (e: Episodio, conDia: boolean) => (
    <li key={`${e.inicio}-${e.zona}`}>
      <button type="button" className="ll-ag" onClick={() => onIr(e)}
        title={`${diaLargo(e.inicio)}, ${soloHora(e.inicio)} · ${e.zona} · estación ${e.estacion}`}>
        <span className="ll-ag-cuando">{conDia
          ? new Date(e.inicio).toLocaleString("es-CO", { day: "numeric", month: "short", hour: "numeric" }) : soloHora(e.inicio)}</span>
        <span className="ll-ag-zona">{e.zona}</span>
        <span className="ll-ag-pico" aria-label={`pico ${num(e.pico_mm, 1)} milímetros por hora`}>
          <span className="ll-ag-barra" aria-hidden><i style={{ width: `${(e.pico_mm / maximo) * 100}%` }} /></span>
          <b>{num(e.pico_mm, 1)}</b>
        </span>
        <span className="ll-ag-gente">{num(e.expuestos.personas)}</span>
      </button>
    </li>
  );
  const dias = [...new Set([...unicos].sort((a, b) => a.inicio.localeCompare(b.inicio)).map((e) => e.inicio.slice(0, 10)))];
  return (
    <>
      <div className="ll-ag-barra-sup">
        <div className="segmentos ll-ag-orden" role="group" aria-label="Orden de los aguaceros">
          <button className={orden === "fecha" ? "activo" : ""} aria-pressed={orden === "fecha"} onClick={() => setOrden("fecha")}>Por día</button>
          <button className={orden === "fuerza" ? "activo" : ""} aria-pressed={orden === "fuerza"} onClick={() => setOrden("fuerza")}>Más fuertes</button>
        </div>
        <Info etiqueta="¿Qué muestra?">Cada fila es una hora en la que la lluvia de la estación superó el umbral de la zona.
          La barra compara su pico con el aguacero más fuerte del mes. Toque una para ver esa hora en el mapa y en la gráfica.</Info>
      </div>
      <div className="ll-ag-cols" aria-hidden><span>Hora</span><span>Zona</span><span>Pico (mm/h)</span><span>Personas</span></div>
      {orden === "fuerza" ? (
        <ul className="ll-ag-lista">{[...unicos].sort((a, b) => b.pico_mm - a.pico_mm || a.inicio.localeCompare(b.inicio)).map((e) => fila(e, true))}</ul>
      ) : dias.map((d) => {
        const xs = unicos.filter((e) => e.inicio.startsWith(d)).sort((a, b) => a.inicio.localeCompare(b.inicio));
        return (
          <div key={d} className="ll-ag-dia">
            <p className="ll-ag-dia-t"><b>{diaLargo(`${d}T12:00`)}</b>
              <span>{plural(xs.length, "aguacero", "aguaceros")} · {plural(new Set(xs.map((e) => e.zona)).size, "zona", "zonas")}</span></p>
            <ul className="ll-ag-lista">{xs.map((e) => fila(e, false))}</ul>
          </div>
        );
      })}
    </>
  );
}

/** Validación de la regla contra los eventos registrados en septiembre (datos sintéticos del reto). */
function Validacion({ v, onIr }: { v: ValidacionLluvia; onIr: (zona: string, fecha: string) => void }) {
  return (
    <>
      <dl className="ll-val-cifras">
        <div><dt>Eventos registrados</dt><dd>{num(v.eventos)}</dd><small>{num(v.personas_afectadas_total)} personas afectadas</small></div>
        <div><dt>Con alerta a tiempo</dt><dd>{num(v.eventos_con_alerta)}</dd><small>{num(v.personas_afectadas_con_alerta)} personas</small></div>
        <div><dt>Estación no representa la zona</dt><dd>{num(v.eventos_estacion_no_representa)}</dd><small>casi no registró lluvia</small></div>
      </dl>
      <ul className="ll-val-lista">
        {v.detalle.map((d) => (
          <li key={d.id_evento}>
            <button type="button" className="ll-val-ev" onClick={() => onIr(d.zona, d.fecha)} title="Ver ese día en el mapa y en la gráfica">
              <span className="ll-val-cab">
                <span className={`ll-val-chip ${d.alerta_a_tiempo ? "si" : "no"}`}>{d.alerta_a_tiempo ? "Avisó a tiempo" : "Sin alerta"}</span>
                <b>{d.zona}</b><span>{d.tipo_evento}</span>
              </span>
              <span className="ll-val-dato">
                {new Date(`${d.fecha}T12:00`).toLocaleDateString("es-CO", { day: "numeric", month: "short" })} · {plural(d.personas_afectadas, "persona", "personas")}
                {" "}· pico {d.pico_mm_h !== null ? num(d.pico_mm_h, 1) : "sin dato"} de {num(d.umbral_mm_h)} mm/h
              </span>
              {d.estacion_no_representa && (
                <span className="ll-val-dato">El evento reporta {num(d.lluvia_evento_24h ?? 0, 1)} mm en 24 h; la
                  estación {d.estacion}, {num(d.lluvia_estacion_dia ?? 0, 1)} mm ese día</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <p className="ll-val-hallazgo"><b>Hallazgo.</b> {v.hallazgo}</p>
      <p className="nota">{v.nota}</p>
    </>
  );
}

export default function Lluvia({ amenazas }: { amenazas: GeoJSONAmenazas | null }) {
  const [info, setInfo] = useState<InfoLluvia | null>(null);
  const [t, setT] = useState<number | null>(null);
  const [zonas, setZonas] = useState<EstadoZonaLluvia[]>([]);
  const [jugando, setJugando] = useState(false);
  const [zonaSel, setZonaSel] = useState<string | null>(null);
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
  const estadoVivo = (z: RespuestaEnVivo["zonas"][number]): EstadoLluvia =>
    z.en_alerta ? "alerta" : z.en_preaviso ? "preaviso" : z.umbral_zona_mm_h ? "normal" : "sin_umbral";

  // Grupos desplegables: los de alerta y preaviso arrancan abiertos; los demás, cerrados con su resumen a la vista.
  const [abiertos, setAbiertos] = useState<Record<string, boolean>>({});
  const abierto = (k: string) => abiertos[k] ?? (k === "z-alerta" || k === "z-preaviso");
  const alternar = (k: string) => setAbiertos((x) => ({ ...x, [k]: !(x[k] ?? (k === "z-alerta" || k === "z-preaviso")) }));
  // Elegir una zona (en el mapa, en un aguacero o en un evento) abre su grupo para que se vea en la lista.
  const elegirZona = (id: string, estado?: EstadoLluvia) => {
    setZonaSel(id);
    const e = estado ?? (modo === "vivo"
      ? (() => { const z = vivo?.zonas.find((x) => x.zona === id); return z ? estadoVivo(z) : undefined; })()
      : zonas.find((x) => x.zona === id)?.estado);
    if (e) setAbiertos((x) => ({ ...x, [`z-${e}`]: true }));
  };
  useEffect(() => {
    if (zonaSel) document.querySelector(`[data-zona="${zonaSel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [zonaSel]);

  if (error) return <p className="error-suave pagina">{error}</p>;
  if (!info || t === null) return <p className="cargando pagina">Cargando la lluvia de las estaciones…</p>;

  const ordenadas = [...zonas].sort((a, b) => ORDEN_ESTADO.indexOf(a.estado) - ORDEN_ESTADO.indexOf(b.estado)
    || ((b.mm ?? 0) / (b.umbral_mm_h ?? 1e9)) - ((a.mm ?? 0) / (a.umbral_mm_h ?? 1e9)));
  const grupos = ORDEN_ESTADO.map((e) => ({ e, xs: ordenadas.filter((z) => z.estado === e) })).filter((g) => g.xs.length);
  const unicos = aguacerosUnicos(info.episodios);
  const masFuerte = unicos.reduce<Episodio | null>((m, e) => (!m || e.pico_mm > m.pico_mm ? e : m), null);
  const diasAguacero = new Set(unicos.map((e) => e.inicio.slice(0, 10))).size;
  const v = info.validacion;
  const irA = (ms: number) => { setJugando(false); setT(Math.min(hasta, Math.max(desde, ms))); };

  return (
    <div className="cuerpo">
      <aside className="panel">
        <div className="panel-desliza">
        <h2>Alertas por lluvia sobre el umbral</h2>
        <div className="segmentos" role="tablist" aria-label="Qué lluvia mostrar">
          <button role="tab" aria-selected={modo === "repeticion"} className={modo === "repeticion" ? "activo" : ""}
            onClick={() => setModo("repeticion")}>Septiembre 2026 (datos del reto)</button>
          <button role="tab" aria-selected={modo === "vivo"} className={modo === "vivo" ? "activo" : ""}
            onClick={() => { setJugando(false); setModo("vivo"); }}>Ahora (en vivo)</button>
        </div>
        {modo === "vivo" ? (
          vivo && vivo.modo === "en_vivo" ? (() => {
            const ordenVivo = [...vivo.zonas].sort((a, b) => b.en_alerta - a.en_alerta || b.en_preaviso - a.en_preaviso
              || ((b.mm_h ?? 0) / (b.umbral_zona_mm_h ?? 1e9)) - ((a.mm_h ?? 0) / (a.umbral_zona_mm_h ?? 1e9)));
            const gruposVivo = ORDEN_ESTADO.map((e) => ({ e, xs: ordenVivo.filter((z) => estadoVivo(z) === e) })).filter((g) => g.xs.length);
            const conectadas = vivo.fuentes.filter((x) => x.estado === "ok").length;
            return (
            <>
              <VivoAhora r={vivo} />
              <EnviarAlertas sel={zonaSel} onSel={(z) => elegirZona(z)} zonas={vivo.zonas
                .filter((z) => z.en_alerta > 0 || (z.mm_h !== null && z.umbral_zona_mm_h !== null && z.mm_h >= z.umbral_zona_mm_h))
                .map((z) => ({ zona: z.zona, nombre: z.nombre, mm: z.mm_h, umbral: z.umbral_zona_mm_h, personas: z.personas_en_alerta }))} />

              <h3 className="ll-subtitulo">Zonas por estado<Info etiqueta="¿Cómo se decide en vivo?">Cada casa tiene su propio
                umbral (cercanía al arroyo o ladera, estado de la vivienda, eventos previos). Preaviso al 75 % de ese umbral;
                alerta al superarlo. Una alerta oficial del IDEAM también cuenta. Con varias fuentes, vale la mayor lluvia.
                Toque una zona para ver qué dicen las fuentes.</Info></h3>
              <div className="ll-grupos">
                {gruposVivo.map(({ e, xs }) => {
                  const casas = xs.reduce((a, z) => a + (e === "preaviso" ? z.en_preaviso : z.en_alerta), 0);
                  const max = Math.max(...xs.map((z) => z.mm_h ?? 0));
                  return (
                    <Grupo key={e} id={`ll-vivo-${e}`} abierto={abierto(`z-${e}`)} onAlternar={() => alternar(`z-${e}`)}
                      disco={<DiscoEstado estado={e} />} titulo={TITULO_GRUPO[e]} n={xs.length} nEtiqueta={plural(xs.length, "zona", "zonas")}
                      resumen={[REGLA_VIVO[e], (e === "alerta" || e === "preaviso") && <b>{plural(casas, "casa", "casas")}</b>,
                        e !== "sin_umbral" && (max > 0 ? `máx ${num(max, 1)} mm/h` : "sin lluvia")]}>
                      <ul className="ll-filas">
                        {xs.map((z) => (
                          <li key={z.zona} data-zona={z.zona}>
                            <button className={`ll-fila${z.zona === zonaSel ? " activo" : ""}`} aria-pressed={z.zona === zonaSel}
                              aria-expanded={z.zona === zonaSel} onClick={() => setZonaSel(z.zona === zonaSel ? null : z.zona)}>
                              <span className="ll-fila-nombre"><b>{z.zona}</b> {z.nombre}</span>
                              <Medidor mm={z.mm_h} umbral={z.umbral_zona_mm_h} estado={e} />
                              <span className="ll-fila-pie">
                                {z.en_alerta > 0 && <b className="ll-casas">{plural(z.en_alerta, "casa", "casas")} en alerta · </b>}
                                {z.en_preaviso > 0 && <>{plural(z.en_preaviso, "casa", "casas")} en preaviso · </>}
                                {z.acumulado_72h !== null ? `${num(z.acumulado_72h, 0)} mm en 72 h · ` : ""}
                                fuente: {z.fuente ?? "sin dato"}
                                {z.alerta_deslizamiento && <b className="ll-oficial"> · alerta oficial {z.alerta_deslizamiento} por deslizamiento</b>}
                                {z.alerta_incendio && <b className="ll-oficial"> · alerta oficial {z.alerta_incendio} por incendio</b>}
                              </span>
                            </button>
                            {z.zona === zonaSel && z.notas && z.notas.length > 0 && (
                              <div className="ll-notas">
                                <span className="ll-rotulo">Qué dicen las fuentes</span>
                                <ul className="vivo-notas">{z.notas.map((n) => <li key={n}>{n}</li>)}</ul>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </Grupo>
                  );
                })}
              </div>

              <h3 className="ll-subtitulo">Más detalle</h3>
              <div className="ll-grupos">
                <Grupo id="ll-vivo-casas" abierto={abierto("casas")} onAlternar={() => alternar("casas")} disco={<DiscoNeutro icono="casa" />}
                  titulo="Casas que alertan primero" n={vivo.resumen.en_alerta.inmuebles} nEtiqueta="casas en alerta propia"
                  resumen={[`${plural(vivo.resumen.en_alerta.inmuebles, "casa", "casas")} en alerta propia`,
                    `${num(vivo.resumen.suben_a_critico.inmuebles)} suben a crítico`, zonaSel && `zona ${zonaSel}`]}>
                  <ResumenVivo r={vivo} />
                  <CasasVivo r={vivo} zona={zonaSel} />
                </Grupo>
                <Grupo id="ll-vivo-fuentes" abierto={abierto("fuentes")} onAlternar={() => alternar("fuentes")} disco={<DiscoNeutro icono="antena" />}
                  titulo="Fuentes de datos"
                  resumen={[`${num(conectadas)} de ${num(vivo.fuentes.length)} conectadas`]}>
                  <FuentesVivo fuentes={vivo.fuentes} />
                </Grupo>
              </div>
            </>
            );
          })() : <p className="cargando">Consultando las fuentes en vivo…</p>
        ) : (<>
        <EstadoAhora zonas={zonas} hora={etiqueta(t)} />
        <EnviarAlertas sel={zonaSel ?? sel?.zona ?? null} onSel={(z) => elegirZona(z)}
          zonas={enAlerta.map((z) => ({ zona: z.zona, nombre: z.nombre, mm: z.mm, umbral: z.umbral_mm_h, personas: z.personas }))} />

        <div className="ll-reproductor">
          <span className="ll-rotulo">Hora de la simulación</span>
          <div className="reproductor">
            <button className="btn-icono" aria-label="Hora anterior" disabled={t <= desde}
              onClick={() => irA(t - HORA_MS)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 6l-6 6 6 6" /></svg>
            </button>
            <button className="btn-principal" onClick={() => setJugando(!jugando)}>{jugando ? "Pausar" : "Reproducir"}</button>
            <button className="btn-icono" aria-label="Hora siguiente" disabled={t >= hasta}
              onClick={() => irA(t + HORA_MS)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
            </button>
            <b className="reloj">{etiqueta(t)}</b>
          </div>
          <input type="range" min={desde} max={hasta} step={HORA_MS} value={t}
            onChange={(e) => irA(Number(e.target.value))} aria-label="Hora de la reproducción" />
        </div>

        <h3 className="ll-subtitulo">Zonas por estado<Info etiqueta="¿Cómo se decide la alerta?">La lluvia de una hora en la
          estación de la zona se compara con el umbral de la zona (mm/h). Desde el 75 %: preaviso. Al llegar al umbral:
          alerta. Las zonas de incendio no dependen de la lluvia. La barra muestra la lluvia frente al umbral; la rayita marca
          el 75 %. Toque una zona para ver su lluvia por hora.</Info></h3>
        <div className="ll-grupos">
          {grupos.map(({ e, xs }) => {
            const personas = xs.reduce((a, z) => a + z.personas, 0);
            const max = Math.max(...xs.map((z) => z.mm ?? 0));
            return (
              <Grupo key={e} id={`ll-zonas-${e}`} abierto={abierto(`z-${e}`)} onAlternar={() => alternar(`z-${e}`)}
                disco={<DiscoEstado estado={e} />} titulo={TITULO_GRUPO[e]} n={xs.length} nEtiqueta={plural(xs.length, "zona", "zonas")}
                resumen={[REGLA_GRUPO[e], <b>{plural(personas, "persona", "personas")}</b>,
                  e !== "sin_umbral" && e !== "sin_dato" && (max > 0 ? `máx ${num(max, 1)} mm/h` : "sin lluvia")]}>
                <ul className="ll-filas">
                  {xs.map((z) => {
                    const casas = casasZona(z.zona)?.en_alerta ?? 0;
                    return (
                      <li key={z.zona} data-zona={z.zona}>
                        <button className={`ll-fila${z.zona === sel?.zona ? " activo" : ""}`} aria-pressed={z.zona === sel?.zona}
                          onClick={() => setZonaSel(z.zona)}>
                          <span className="ll-fila-nombre"><b>{z.zona}</b> {z.nombre}</span>
                          <Medidor mm={z.mm} umbral={z.umbral_mm_h} estado={z.estado} />
                          <span className="ll-fila-pie">
                            {[plural(z.inmuebles, "inmueble", "inmuebles"), plural(z.personas, "persona", "personas"),
                              z.acumulado_24h !== null && `${num(z.acumulado_24h, 1)} mm en 24 h`, z.estacion,
                              casas > 0 && <b className="ll-casas">{plural(casas, "casa", "casas")} en alerta propia</b>]
                              .filter(Boolean).map((x, i) => <span key={i} className="ll-trozo">{x}</span>)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </Grupo>
            );
          })}
        </div>

        <h3 className="ll-subtitulo">Septiembre en detalle</h3>
        <div className="ll-grupos">
          {unicos.length > 0 && masFuerte && (
            <Grupo id="ll-aguaceros" abierto={abierto("aguaceros")} onAlternar={() => alternar("aguaceros")} disco={<DiscoNeutro icono="lluvia" />}
              titulo="Aguaceros sobre el umbral" n={unicos.length} nEtiqueta={plural(unicos.length, "aguacero", "aguaceros")}
              resumen={[`En ${plural(diasAguacero, "día", "días")}`, <>el más fuerte <b>{num(masFuerte.pico_mm, 1)} mm/h</b></>,
                `${masFuerte.zona}, ${new Date(masFuerte.inicio).toLocaleDateString("es-CO", { day: "numeric", month: "short" })}`]}>
              <Aguaceros episodios={info.episodios} onIr={(e) => { irA(new Date(e.inicio).getTime()); elegirZona(e.zona, "alerta"); }} />
            </Grupo>
          )}
          {v && v.detalle.length > 0 && (
            <Grupo id="ll-validacion" abierto={abierto("validacion")} onAlternar={() => alternar("validacion")} disco={<DiscoNeutro icono="revision" />}
              titulo="¿La regla habría avisado?" n={v.eventos} nEtiqueta={plural(v.eventos, "evento", "eventos")}
              resumen={[<><b>{num(v.eventos_con_alerta)} de {plural(v.eventos, "evento", "eventos")}</b> con alerta a tiempo</>, `${num(v.personas_afectadas_total)} personas afectadas`]}>
              <Validacion v={v} onIr={(zona, fecha) => { irA(new Date(`${fecha}T00:00`).getTime()); elegirZona(zona); }} />
            </Grupo>
          )}
          {vivo && vivo.modo === "repeticion" && (
            <Grupo id="ll-casas" abierto={abierto("casas")} onAlternar={() => alternar("casas")} disco={<DiscoNeutro icono="casa" />}
              titulo="Casas sobre su propio umbral" n={vivo.resumen.en_alerta.inmuebles} nEtiqueta="casas en alerta propia"
              resumen={[`${plural(vivo.resumen.en_alerta.inmuebles, "casa", "casas")} en alerta propia`,
                `${num(vivo.resumen.suben_a_critico.inmuebles)} suben a crítico`]}>
              <ResumenVivo r={vivo} />
              <CasasVivo r={vivo} zona={sel?.zona ?? null} />
            </Grupo>
          )}
        </div>
        </>)}
        </div>
      </aside>
      <div className="zona-mapa columna">
        <div className="mapa-lluvia">
          <Mapa amenazas={amenazas} colorZona={colores} onZona={(id) => elegirZona(id)}
            capas={vivo ? <CapaVivo r={vivo} /> : null}
            estaciones={modo === "vivo" ? undefined : info.estaciones.map((e) => {
              const z = zonas.find((x) => x.estacion === e.id);
              return { id: e.id, lat: e.lat, lon: e.lon,
                etiqueta: `${e.id}: ${z?.mm !== null && z?.mm !== undefined ? `${num(z.mm, 1)} mm/h` : "—"}` };
            })} />
          <LeyendaMapa>
            <strong>{modo === "vivo" ? "Estado por zona · ahora" : `Estado por zona · ${etiqueta(t)}`}</strong>
            <div className="leyenda-niveles">
              {(Object.keys(COLOR_ESTADO) as EstadoLluvia[]).filter((k) => k !== "sin_dato").map((k) => (
                <span key={k} className="leyenda-item"><i className="cuadro" style={{ background: COLOR_ESTADO[k] }} />{NOMBRE_ESTADO[k]}</span>
              ))}
            </div>
            {vivo && vivo.inmuebles.some((c) => c.estado !== "normal") && <small>Puntos: casas sobre (rojo) o cerca (naranja) de su propio umbral.</small>}
          </LeyendaMapa>
        </div>
        <CreditosMapa />
        {modo === "repeticion" && sel?.estacion && <Serie estacion={sel.estacion} zona={sel.zona} umbral={sel.umbral_mm_h} actual={t}
          onHora={(x) => { setJugando(false); setT(x); }} />}
      </div>
    </div>
  );
}
