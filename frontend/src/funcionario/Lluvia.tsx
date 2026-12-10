/** Alerta cuando la lluvia supera el umbral de una zona: reproducción hora a hora de septiembre de 2026. */
import { useEffect, useMemo, useRef, useState } from "react";
import { api, num } from "../api";
import Mapa, { CreditosMapa } from "../componentes/Mapa";
import { LeyendaMapa } from "./comunes";
import Info from "../componentes/Info";
import { CapaVivo, CasasVivo, COLOR_VIVO, FuentesVivo, ResumenVivo } from "./EnVivo";
import type { Episodio, EstadoLluvia, EstadoZonaLluvia, GeoJSONAmenazas, InfoLluvia, RespuestaEnVivo, ResultadoDespacho } from "../tipos";
import { DespachoAlerta } from "./DespachoAlerta";

const COLOR_ESTADO: Record<EstadoLluvia, string> = {
  alerta: "#ff8984", preaviso: "#ffb368", normal: "#7ddac9", sin_umbral: "#a9bccb", sin_dato: "#6b8191",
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
          <div key={e} className={`c-${e}`}><dt>{NOMBRE_ESTADO[e]}</dt><dd>{de(e).length}</dd></div>
        ))}
      </dl>
    </section>
  );
}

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
        {orden.map((z) => {
          const r = enviadas[z.zona];
          return (
            <li key={z.zona} className={z.zona === sel ? "activo" : undefined}>
              <button type="button" className="ll-enviar-zona" onClick={() => onSel(z.zona)} aria-pressed={z.zona === sel}>
                <b>{z.zona}</b> {z.nombre}
                <small>{z.mm !== null ? `${num(z.mm, 1)} mm/h` : "sin dato"}{z.umbral ? ` (umbral ${z.umbral})` : ""} · {plural(z.personas, "persona", "personas")}
                  {r && <> · <span className="ll-enviada">enviada {r.enviados_reales_vonage.length ? "con SMS real" : "simulada"}</span></>}</small>
              </button>
              <button type="button" className="btn-principal" aria-haspopup="dialog" onClick={() => setDespacho(z)}>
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
  if (!umbral) return <span className="ll-medidor-texto">Sin umbral de lluvia</span>;
  const pct = Math.min(100, ((mm ?? 0) / umbral) * 100);
  return (
    <span className="ll-medidor" role="img"
      aria-label={`${num(mm ?? 0, 1)} de ${num(umbral)} milímetros por hora, ${num(pct)} % del umbral`}>
      <span className="ll-barra"><i style={{ width: `${pct}%`, background: COLOR_ESTADO[estado] }} /><b className="ll-marca" /></span>
      <span className="ll-medidor-texto"><b>{mm !== null ? num(mm, 1) : "—"}</b> de {num(umbral)} mm/h</span>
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

/** Aguaceros de septiembre: con fecha, zona, pico y gente expuesta, para saltar a los momentos que importan. */
function Aguaceros({ episodios, onIr }: { episodios: Episodio[]; onIr: (e: Episodio) => void }) {
  const [todos, setTodos] = useState(false);
  const unicos = episodios.filter((e, i, a) => a.findIndex((x) => x.inicio === e.inicio && x.zona === e.zona) === i);
  const fuertes = [...unicos].sort((a, b) => b.pico_mm - a.pico_mm).slice(0, 4)
    .sort((a, b) => a.inicio.localeCompare(b.inicio));
  const lista = todos ? [...unicos].sort((a, b) => a.inicio.localeCompare(b.inicio)) : fuertes;
  if (!unicos.length) return null;
  return (
    <section className="ll-aguaceros">
      <h3 className="ll-subtitulo">{todos ? "Todos los aguaceros" : "Aguaceros más fuertes"}<Info etiqueta="¿Para qué sirve?">Toque uno para
        ver esa hora en el mapa y en la gráfica.</Info></h3>
      <ul>
        {lista.map((e) => (
          <li key={`${e.inicio}-${e.zona}`}>
            <button onClick={() => onIr(e)}>
              <span className="ll-ag-fecha">{new Date(e.inicio).toLocaleString("es-CO", { weekday: "short", day: "numeric", month: "short", hour: "numeric" })}</span>
              <span className="ll-ag-zona">{e.zona}</span>
              <span className="ll-ag-dato"><b>{num(e.pico_mm, 1)} mm/h</b> · {num(e.expuestos.personas)} personas</span>
            </button>
          </li>
        ))}
      </ul>
      {unicos.length > 4 && (
        <button className="btn-enlace" onClick={() => setTodos(!todos)}>
          {todos ? "Ver menos" : `Ver los ${unicos.length}`}</button>
      )}
    </section>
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

  if (error) return <p className="error-suave pagina">{error}</p>;
  if (!info || t === null) return <p className="cargando pagina">Cargando la lluvia de las estaciones…</p>;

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
          vivo && vivo.modo === "en_vivo" ? (
            <>
              <VivoAhora r={vivo} />
              <EnviarAlertas sel={zonaSel} onSel={setZonaSel} zonas={vivo.zonas
                .filter((z) => z.en_alerta > 0 || (z.mm_h !== null && z.umbral_zona_mm_h !== null && z.mm_h >= z.umbral_zona_mm_h))
                .map((z) => ({ zona: z.zona, nombre: z.nombre, mm: z.mm_h, umbral: z.umbral_zona_mm_h, personas: z.personas_en_alerta }))} />
              <div className="ll-leyenda">
                <span className="ll-pastilla e-normal"><IconoEstado estado="normal" />Normal</span>
                <span className="ll-pastilla e-preaviso"><IconoEstado estado="preaviso" />Preaviso</span>
                <span className="ll-pastilla e-alerta"><IconoEstado estado="alerta" />Alerta</span>
                <Info etiqueta="¿Cómo se decide en vivo?">Cada casa tiene su propio umbral (cercanía al arroyo o ladera,
                  estado de la vivienda, eventos previos). Preaviso al 75 % de ese umbral; alerta al superarlo. Una alerta
                  oficial del IDEAM también cuenta. Con varias fuentes, vale la mayor lluvia.</Info>
              </div>
              <details className="ll-fuentes">
                <summary>Fuentes de datos: {vivo.fuentes.filter((x) => x.estado === "ok").length} de {vivo.fuentes.length} conectadas</summary>
                <FuentesVivo fuentes={vivo.fuentes} />
              </details>

              <h3 className="ll-subtitulo">Zonas<Info etiqueta="¿En qué orden?">Primero las que necesitan atención. Toque una para ver su detalle.</Info></h3>
              <ul className="ll-zonas">
                {[...vivo.zonas].sort((a, b) => b.en_alerta - a.en_alerta || b.en_preaviso - a.en_preaviso
                  || ((b.mm_h ?? 0) / (b.umbral_zona_mm_h ?? 1e9)) - ((a.mm_h ?? 0) / (a.umbral_zona_mm_h ?? 1e9))).map((z) => {
                  const est: EstadoLluvia = z.en_alerta ? "alerta" : z.en_preaviso ? "preaviso" : z.umbral_zona_mm_h ? "normal" : "sin_umbral";
                  const pastilla = z.en_alerta ? plural(z.en_alerta, "casa en alerta", "casas en alerta")
                    : z.en_preaviso ? plural(z.en_preaviso, "casa en preaviso", "casas en preaviso")
                      : est === "sin_umbral" ? "Incendio" : "Normal";
                  return (
                    <li key={z.zona}>
                      <button className={`ll-zona${z.zona === zonaSel ? " activo" : ""}`} aria-pressed={z.zona === zonaSel}
                        aria-expanded={z.zona === zonaSel} onClick={() => setZonaSel(z.zona === zonaSel ? null : z.zona)}>
                        <span className={`ll-pastilla e-${est}`}><IconoEstado estado={est} />{pastilla}</span>
                        <span className="ll-zona-nombre"><b>{z.zona}</b> {z.nombre}</span>
                        <Medidor mm={z.mm_h} umbral={z.umbral_zona_mm_h} estado={est} />
                        <span className="ll-zona-pie">
                          {z.acumulado_72h !== null ? `${num(z.acumulado_72h, 0)} mm en las últimas 72 h · ` : ""}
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
                  );
                })}
              </ul>
              <CasasVivo r={vivo} zona={zonaSel} />
            </>
          ) : <p className="cargando">Consultando las fuentes en vivo…</p>
        ) : (<>
        <EstadoAhora zonas={zonas} hora={etiqueta(t)} />
        <EnviarAlertas sel={zonaSel ?? sel?.zona ?? null} onSel={setZonaSel}
          zonas={enAlerta.map((z) => ({ zona: z.zona, nombre: z.nombre, mm: z.mm, umbral: z.umbral_mm_h, personas: z.personas }))} />
        <div className="ll-leyenda">
          <span className="ll-pastilla e-normal"><IconoEstado estado="normal" />Normal</span>
          <span className="ll-pastilla e-preaviso"><IconoEstado estado="preaviso" />Preaviso 75 %</span>
          <span className="ll-pastilla e-alerta"><IconoEstado estado="alerta" />Alerta 100 %</span>
          <Info etiqueta="¿Cómo se decide la alerta?">La lluvia de una hora en la estación de la zona se compara con el
            umbral de la zona (mm/h). Desde el 75 %: preaviso. Al llegar al umbral: alerta. Las zonas de incendio no
            dependen de la lluvia.</Info>
        </div>

        <div className="ll-reproductor">
          <span className="ll-rotulo">Hora de la simulación</span>
          <div className="reproductor">
            <button className="btn-icono" aria-label="Hora anterior" disabled={t <= desde}
              onClick={() => { setJugando(false); setT(Math.max(desde, t - HORA_MS)); }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 6l-6 6 6 6" /></svg>
            </button>
            <button className="btn-principal" onClick={() => setJugando(!jugando)}>{jugando ? "Pausar" : "Reproducir"}</button>
            <button className="btn-icono" aria-label="Hora siguiente" disabled={t >= hasta}
              onClick={() => { setJugando(false); setT(Math.min(hasta, t + HORA_MS)); }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
            </button>
            <b className="reloj">{etiqueta(t)}</b>
          </div>
          <input type="range" min={desde} max={hasta} step={HORA_MS} value={t}
            onChange={(e) => { setJugando(false); setT(Number(e.target.value)); }} aria-label="Hora de la reproducción" />
        </div>

        <Aguaceros episodios={info.episodios} onIr={(e) => { setJugando(false); setT(new Date(e.inicio).getTime()); setZonaSel(e.zona); }} />

        <h3 className="ll-subtitulo">Zonas<Info etiqueta="¿En qué orden?">Primero las que necesitan atención. Toque una para ver su detalle.</Info></h3>
        <ul className="ll-zonas">
          {[...zonas].sort((a, b) => ORDEN_ESTADO.indexOf(a.estado) - ORDEN_ESTADO.indexOf(b.estado)
            || ((b.mm ?? 0) / (b.umbral_mm_h ?? 1e9)) - ((a.mm ?? 0) / (a.umbral_mm_h ?? 1e9))).map((z) => {
            const casas = casasZona(z.zona)?.en_alerta ?? 0;
            return (
              <li key={z.zona}>
                <button className={`ll-zona${z.zona === sel?.zona ? " activo" : ""}`} aria-pressed={z.zona === sel?.zona}
                  onClick={() => setZonaSel(z.zona)}>
                  <span className={`ll-pastilla e-${z.estado}`}><IconoEstado estado={z.estado} />{z.estado === "sin_umbral" ? "Incendio" : NOMBRE_ESTADO[z.estado]}</span>
                  <span className="ll-zona-nombre"><b>{z.zona}</b> {z.nombre}</span>
                  <Medidor mm={z.mm} umbral={z.umbral_mm_h} estado={z.estado} />
                  <span className="ll-zona-pie">{plural(z.inmuebles, "inmueble", "inmuebles")} · {plural(z.personas, "persona", "personas")}
                    {z.estacion ? ` · estación ${z.estacion}` : ""}
                    {casas > 0 && <b className="ll-casas"> · {plural(casas, "casa", "casas")} en alerta propia</b>}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {vivo && vivo.modo === "repeticion" && (
          <>
            <ResumenVivo r={vivo} />
            <CasasVivo r={vivo} zona={sel?.zona ?? null} />
          </>
        )}
        </>)}
        </div>
      </aside>
      <div className="zona-mapa columna">
        <div className="mapa-lluvia">
          <Mapa amenazas={amenazas} colorZona={colores} onZona={setZonaSel}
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
