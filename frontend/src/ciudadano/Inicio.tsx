/** Pantalla principal al estilo de una app del tiempo. Lo primero responde «¿estoy en riesgo ahora y qué hago?»:
 * un estado grande (color, icono y palabra) y una sola acción principal. Debajo: lluvia frente al límite, pasos y datos. */
import { BotonCerrar, useDeslizarParaCerrar, useEscape } from "../componentes/cierre";
import { useState } from "react";
import { createPortal } from "react-dom";
import { api, hora } from "../api";
import Info from "../componentes/Info";
import { Narracion } from "../componentes/Narrador";
import PuntosAyuda from "../componentes/PuntosAyuda";
import type { PuntoAyuda } from "../api_ayuda";
import type { Aviso, EstadoAviso, HoraLluvia, LugarGuardado } from "../tipos";
import { NOMBRE_TIPO } from "../tipos";
import { PELIGRO } from "./Comunidad";

export function Icono({ estado, tam = 56 }: { estado: EstadoAviso | "vacio"; tam?: number }) {
  const comun = { width: tam, height: tam, viewBox: "0 0 48 48", fill: "none", stroke: "currentColor",
    strokeWidth: 3, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (estado) {
    case "verde": // escudo con visto bueno
      return <svg {...comun}><path d="M24 5 9 11v11c0 10 6.5 17.5 15 21 8.5-3.5 15-11 15-21V11z" /><path d="m17 24 5 5 9-10" /></svg>;
    case "amarillo": // ojo: infórmate
      return <svg {...comun}><path d="M4 24s7-12 20-12 20 12 20 12-7 12-20 12S4 24 4 24z" /><circle cx="24" cy="24" r="5" /></svg>;
    case "naranja": // triángulo de advertencia
      return <svg {...comun}><path d="M24 6 3 42h42z" /><path d="M24 19v10M24 35v.5" /></svg>;
    case "rojo": // sirena
      return <svg {...comun}><path d="M13 38V26a11 11 0 0 1 22 0v12" /><path d="M8 38h32M24 5v5M8 13l3.5 3.5M40 13l-3.5 3.5" /></svg>;
    case "gris": // nube con signo de pregunta
      return <svg {...comun}><path d="M14 36h20a8 8 0 0 0 1-16 11 11 0 0 0-21 2 7 7 0 0 0 0 14z" /><path d="M21 24a3 3 0 1 1 4 3v2M25 32v.5" /></svg>;
    default: // ondas de agua (logo)
      return <svg {...comun}><path d="M6 18c4-3.5 8-3.5 12 0s8 3.5 12 0 8-3.5 12 0M6 30c4-3.5 8-3.5 12 0s8 3.5 12 0 8-3.5 12 0" /></svg>;
  }
}

const NOMBRE_COLOR: Record<EstadoAviso, string> = {
  verde: "Verde", amarillo: "Amarillo", naranja: "Naranja", rojo: "Rojo", gris: "Gris",
};

/** Qué significa cada color, en palabras de todos los días (va detrás del «?»). */
const COLORES_TXT = "Verde: sin aviso. Amarillo: infórmate. Naranja: prepárate. Rojo: actúa (solo con alerta oficial). " +
  "Gris: faltan datos, no es señal de que no haya peligro.";

export function SelectorLugares({ lugares, sel, avisos, onSel, onAgregar }: {
  lugares: LugarGuardado[];
  sel: string | null;
  avisos: Aviso[];
  onSel: (id: string) => void;
  onAgregar: () => void;
}) {
  return (
    <nav className="selector-lugares" aria-label="Mis lugares">
      {lugares.map((l) => {
        const a = avisos.find((x) => x.id === l.id);
        return (
          <button key={l.id} className={l.id === sel ? "activo" : ""} onClick={() => onSel(l.id)}
            aria-current={l.id === sel}>
            {l.nombre}
            {a && a.estado !== "verde" && <span className={`mini-estado e-${a.estado}`}>{NOMBRE_COLOR[a.estado]}</span>}
          </button>
        );
      })}
      <button className="agregar" onClick={onAgregar} aria-label="Agregar un lugar">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" /></svg>
        <span className="agregar-txt">Lugar</span>
      </button>
    </nav>
  );
}

const mm = (x: number) => x.toLocaleString("es-CO", { maximumFractionDigits: 1 });

/** Barrio de la zona sin el tipo de amenaza delante («Inundación San Isidro» → «San Isidro»). */
const sinTipo = (nombre: string) => nombre.replace(new RegExp(`^(${Object.values(NOMBRE_TIPO).join("|")})\\s+`, "i"), "");

/** Hora con minutos, para el pie («12:00 p. m.»). */
export const horaMin = (iso: string) =>
  new Date(iso).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit" });

const TRAZO = { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
export const ICONOS_WIDGET = {
  hacer: <svg {...TRAZO}><path d="M9 11l3 3 8-8" /><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" /></svg>,
  lluvia: <svg {...TRAZO}><path d="M7 15a4 4 0 0 1-.6-8A6 6 0 0 1 18 8a3.5 3.5 0 0 1-.5 7" /><path d="M8 19l1-2M12 21l1-2M16 19l1-2" /></svg>,
  arroyo: <svg {...TRAZO}><path d="M3 8c3-2 6-2 9 0s6 2 9 0M3 14c3-2 6-2 9 0s6 2 9 0M3 20c3-2 6-2 9 0s6 2 9 0" /></svg>,
  canal: <svg {...TRAZO}><rect x="3" y="7" width="18" height="10" rx="5" /><path d="M8 7v10M16 7v10" /></svg>,
  exposicion: <svg {...TRAZO}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.5" /></svg>,
  reloj: <svg {...TRAZO}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>,
  casa: <svg {...TRAZO}><path d="M4 11l8-6.5 8 6.5V20H4z" /><path d="M10 20v-5h4v5" /></svg>,
  chispa: <svg {...TRAZO}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" /></svg>,
  ir: <svg {...TRAZO}><path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" /></svg>,
  lista: <svg {...TRAZO}><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></svg>,
};

/** Icono de cada paso de «Qué hacer», elegido por las palabras de la recomendación (solo dibujo; el texto no cambia). */
const PASO = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const ICONOS_PASO: [RegExp, React.ReactNode][] = [
  [/123|emergencia llama|llama al/i, <svg {...PASO}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></svg>],
  [/ruta|salir|desplaz|calles/i, <svg {...PASO}><path d="M6 21 10 3M18 21 14 3M12 7v2M12 13v2M12 19v1" /></svg>],
  [/cruc|corriente/i, <svg {...PASO}><path d="M3 15c3-2 6-2 9 0s6 2 9 0M3 20c3-2 6-2 9 0s6 2 9 0" /><circle cx="12" cy="7" r="4.5" /><path d="m9 4 6 6" /></svg>],
  [/alto|sube/i, <svg {...PASO}><path d="M12 20V6M6 12l6-6 6 6" /><path d="M4 21h16" /></svg>],
  [/niños|mascotas/i, <svg {...PASO}><circle cx="9" cy="7" r="3" /><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6" /><circle cx="17.5" cy="10" r="2" /><path d="M15.5 20c0-2.5 1-4 3-4.3" /></svg>],
  [/documento|medicament|celular/i, <svg {...PASO}><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></svg>],
  [/basura|desag/i, <svg {...PASO}><path d="M4 7h16M10 7V4h4v3M6 7l1 14h10l1-14" /></svg>],
  [/plan|kit/i, <svg {...PASO}><rect x="5" y="7" width="14" height="13" rx="3" /><path d="M9 7V5a3 3 0 0 1 6 0v2M12 11v5M9.5 13.5h5" /></svg>],
  [/instruccion|autoridad|oficial|canales|actualiza/i, <svg {...PASO}><path d="M3 10v4h3l7 4V6L6 10z" /><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11" /></svg>],
];
const VISTO = <svg {...PASO}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
const iconoPaso = (texto: string) => ICONOS_PASO.find(([re]) => re.test(texto))?.[1] ?? VISTO;

/** Pasos numerados con icono: reemplazan los párrafos de recomendaciones. */
function Pasos({ lista }: { lista: string[] }) {
  return (
    <ol className="cz-pasos">
      {lista.map((r, i) => (
        <li key={r}>
          <span className="cz-paso-icono">{iconoPaso(r)}<b className="cz-paso-num" aria-hidden>{i + 1}</b></span>
          <span className="cz-paso-texto">{r}</span>
        </li>
      ))}
    </ol>
  );
}

type AccionPrincipal = { texto: string; icono: keyof typeof ICONOS_WIDGET; onClick: () => void };

/** El estado en grande: icono y palabra con el color del aviso, una frase y UN botón principal. */
export function Heroe({ a, simulacion, principal }: { a: Aviso; simulacion: string | null; principal: AccionPrincipal }) {
  const e = a.exposicion;
  const ubicacion = e?.zona ? [e.nombre_zona && sinTipo(e.nombre_zona), `Zona ${e.zona}`].filter(Boolean).join(" · ")
    : a.arroyo ? `Cerca del ${a.arroyo.nombre}` : null;
  return (
    <section className={`cz-heroe e-${a.estado}`} aria-label={`Aviso para ${a.nombre}`}>
      <p className="cz-heroe-lugar">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" /></svg>
        <span><b>{a.nombre}</b>{ubicacion && ` · ${ubicacion}`}</span>
      </p>
      {/* Región viva: si el aviso cambia, el lector de pantalla lo anuncia. */}
      <div className="cz-heroe-estado" aria-live="polite">
        <span className="cz-heroe-icono"><Icono estado={a.estado} tam={46} /></span>
        <h1 className="cz-heroe-palabra">{a.titulo}</h1>
        <p className="cz-heroe-nivel">
          <span className="cz-punto" aria-hidden />Nivel {a.color.toLowerCase()}
          {simulacion && <span className="cz-sim" title={`Simulación: ${simulacion}`}>Simulación</span>}
        </p>
        <p className="cz-heroe-frase">{a.accion}</p>
      </div>
      <p className="cz-heroe-ayuda">¿Qué significan los colores?<Info etiqueta="¿Qué significan los colores?">{COLORES_TXT}</Info></p>
      <button type="button" className="cz-principal" onClick={principal.onClick}>
        {ICONOS_WIDGET[principal.icono]}<span>{principal.texto}</span>
      </button>
    </section>
  );
}

/** Hoja de detalle: aquí van las notas largas para que los widgets queden de una línea. */
export function Detalle({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  useEscape(true, onCerrar);
  const deslizar = useDeslizarParaCerrar(onCerrar);
  // Portal a la raíz de la vista: dentro de un widget (con backdrop-filter) un elemento fijo quedaría encerrado en él.
  return createPortal(
    <div className="hoja-fondo" onClick={(e) => { e.stopPropagation(); onCerrar(); }}>
      <div className="hoja-modal" role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()} {...deslizar}>
        <div className="hoja-cab"><h2>{titulo}</h2><BotonCerrar onClick={onCerrar} /></div>
        <div className="detalle-texto">{children}</div>
      </div>
    </div>,
    document.querySelector(".ciu") ?? document.body,
  );
}

type InfoWidget = React.ReactNode | ((cerrar: () => void) => React.ReactNode);

/** Widget de cristal: etiqueta pequeña con icono, un dato y como máximo una línea. Si trae `info`, al tocarlo se abre el detalle. */
export function Widget({ titulo, icono, valor, detalle, info, ancho, medio, pie, children }: {
  titulo: string;
  icono: keyof typeof ICONOS_WIDGET;
  valor?: React.ReactNode;
  detalle?: string;
  info?: InfoWidget;
  ancho?: boolean;
  medio?: boolean;
  pie?: string;
  children?: React.ReactNode;
}) {
  const [abierto, setAbierto] = useState(false);
  const tocable = !!info && !children;
  const cerrar = () => setAbierto(false);
  return (
    <section className={`widget${ancho ? " w-ancho" : ""}${medio ? " w-medio" : ""}${tocable ? " tocable" : ""}`}
      {...(tocable ? { role: "button", tabIndex: 0, "aria-label": `${titulo}: ver detalle`, onClick: () => setAbierto(true),
        onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setAbierto(true); } } } : {})}>
      <h3 className="w-titulo">
        {ICONOS_WIDGET[icono]}<span>{titulo}</span>
        {info && children && (
          <button className="w-info" onClick={() => setAbierto(true)} aria-label={`Más sobre ${titulo}`}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M12 11v6M12 7.5v.5" /></svg>
          </button>
        )}
      </h3>
      {valor !== undefined && <div className="widget-valor">{valor}</div>}
      {detalle && <p className="widget-detalle">{detalle}</p>}
      {children}
      {pie && <span className="widget-pie">{pie} ›</span>}
      {abierto && <Detalle titulo={titulo} onCerrar={cerrar}>{typeof info === "function" ? info(cerrar) : info}</Detalle>}
    </section>
  );
}

function Barras({ horas }: { horas: HoraLluvia[] }) {
  const max = Math.max(10, ...horas.map((h) => h.mm));
  return (
    <div className="horas" role="list" aria-label="Lluvia hora por hora">
      {horas.map((h, i) => (
        <div key={h.hora} className="hora" role="listitem"
          aria-label={`${i === 0 ? "Ahora" : hora(h.hora)}: ${h.mm.toLocaleString("es-CO")} milímetros`}>
          <span className="hora-et">{i === 0 ? "Ahora" : hora(h.hora)}</span>
          <span className="hora-pista"><span className="hora-barra" style={{ height: `${(h.mm / max) * 100}%` }} /></span>
          <span className="hora-mm">{h.mm > 0 ? h.mm.toLocaleString("es-CO", { maximumFractionDigits: 1 }) : "–"}</span>
          {h.prob !== null && <span className="hora-prob">{h.prob}%</span>}
        </div>
      ))}
    </div>
  );
}

/** Medidor: la lluvia más fuerte de las próximas 12 h frente al límite con el que la zona entra en alerta. */
function MedidorLluvia({ a }: { a: Aviso }) {
  const proximas = (a.lluvia?.lugar ?? []).slice(0, 12);
  const pico = proximas.reduce<HoraLluvia | null>((m, h) => (!m || h.mm > m.mm ? h : m), null);
  if (!pico) return null;
  if (pico.mm < 0.1) {
    return (
      <p className="cz-medidor-seco">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></svg>
        <span><b>Sin lluvia</b> en las próximas 12 horas</span>
      </p>
    );
  }
  const umbral = a.exposicion?.umbral_mm_h ?? null;
  const cuando = a.ventana ? `${hora(a.ventana.desde)} – ${hora(a.ventana.hasta)}` : hora(pico.hora);
  const tope = umbral ? Math.max(umbral * 1.5, pico.mm) : null;
  return (
    <div className={`cz-medidor e-${a.estado}`}>
      <p className="cz-medidor-dato">
        <b>{mm(pico.mm)} mm</b> en una hora
        <Info etiqueta="¿Qué es un milímetro de lluvia?">
          Es la altura que tendría el agua de lluvia en el piso si no corriera. Más milímetros en una hora: aguacero más fuerte.
          Aquí ves la hora más lluviosa de las próximas 12 horas.
        </Info>
      </p>
      <p className="cz-medidor-cuando">La más fuerte: {cuando}</p>
      {umbral && tope && (
        <>
          <div className="cz-barra" role="img"
            aria-label={`Lluvia más fuerte: ${mm(pico.mm)} milímetros en una hora. Tu zona entra en alerta con ${mm(umbral)}.`}>
            <span className="cz-barra-relleno" style={{ width: `${Math.min(100, (pico.mm / tope) * 100)}%` }} />
            <span className="cz-barra-marca" style={{ left: `${(umbral / tope) * 100}%` }} />
          </div>
          <p className="cz-barra-leyenda">
            <i className="cz-ley-marca" aria-hidden />Alerta de tu zona: {mm(umbral)} mm
            <Info etiqueta="¿Qué es la alerta de tu zona?">
              Es la lluvia en una hora con la que tu zona entra en alerta. Si la barra pasa la línea, llueve más que ese límite.
            </Info>
          </p>
        </>
      )}
    </div>
  );
}

export function TarjetaLluvia({ a }: { a: Aviso }) {
  const hayArriba = !!a.lluvia?.aguas_arriba;
  const [ver, setVer] = useState<"lugar" | "aguas_arriba">("lugar");
  const serie = (ver === "aguas_arriba" ? a.lluvia?.aguas_arriba : a.lluvia?.lugar) ?? null;
  return (
    <Widget titulo="Lluvia que viene" icono="lluvia" ancho info={
      <>
        <p>Milímetros de lluvia por hora y probabilidad, para las próximas 24 horas.</p>
        <p>Pronóstico de Open-Meteo en una cuadrícula de unos 2 km: puede no captar aguaceros muy locales.</p>
        {a.arroyo && <p>«Aguas arriba» es la cabecera del {a.arroyo.nombre}: el agua que cae allí baja por el cauce.</p>}
      </>
    }>
      <MedidorLluvia a={a} />
      {hayArriba && (
        <div className="mini-seg" role="group" aria-label="Dónde">
          <button className={ver === "lugar" ? "activo" : ""} aria-pressed={ver === "lugar"} onClick={() => setVer("lugar")}>En tu sector</button>
          <button className={ver === "aguas_arriba" ? "activo" : ""} aria-pressed={ver === "aguas_arriba"} onClick={() => setVer("aguas_arriba")}>
            Aguas arriba</button>
        </div>
      )}
      {serie && serie.length ? <Barras horas={serie} /> : <p className="widget-detalle">Sin pronóstico disponible.</p>}
    </Widget>
  );
}

/** Dos datos del lugar: el arroyo más cercano y el peligro mapeado de la zona. Cada uno abre su detalle. */
export function Widgets({ a, onRiesgo }: { a: Aviso; onRiesgo: () => void }) {
  const e = a.exposicion;
  const nivel = e?.amenaza_nivel ?? e?.amenaza_inundacion ?? null;
  const tipo = e?.amenaza_tipo ? NOMBRE_TIPO[e.amenaza_tipo] : e?.amenaza_inundacion ? "Inundación" : null;
  return (
    <>
      <Widget titulo="Arroyo cercano" icono="arroyo" medio pie="Ver más"
        valor={a.arroyo ? `A ${a.arroyo.distancia_m.toLocaleString("es-CO")} m` : "A más de 500 m"}
        detalle={a.arroyo ? a.arroyo.nombre : "Sin cauce inmediato"}
        info={a.arroyo ? <>
          <p>{a.arroyo.nombre}, a {a.arroyo.distancia_m.toLocaleString("es-CO")} m.</p>
          <p>Canalización: sin verificar en campo. OpenStreetMap marca este tramo como {a.arroyo.canalizacion_osm_nombre}.</p>
          <p>Fuente: OpenStreetMap.</p>
        </> : <p>No hay arroyos mapeados a menos de 500 m. Fuente: OpenStreetMap.</p>} />
      <Widget titulo="Tu zona" icono="exposicion" medio pie="Ver más"
        valor={nivel ? `Peligro ${PELIGRO[nivel] ?? nivel}` : e?.cerca_de_arroyo ? "Cerca de arroyo" : "Sin zona mapeada"}
        detalle={tipo ?? (e ? "Fuera de zonas de peligro" : "Sin dato")}
        info={(cerrar) => <>
          <p>«Peligro» es lo que los mapas de la ciudad llaman «amenaza»: qué tan expuesta está la zona.</p>
          {e?.zona && <p>Zona {e.zona}{e.nombre_zona && ` · ${e.nombre_zona}`}.</p>}
          {e?.umbral_mm_h && <p>Alerta desde {e.umbral_mm_h} mm de lluvia en una hora.</p>}
          {e && <p>Fuente: {e.fuente_amenaza}.</p>}
          <button className="btn-vidrio" onClick={() => { cerrar(); onRiesgo(); }}>Ver riesgo de la vivienda</button>
        </>} />
    </>
  );
}

const primeraFrase = (x: string) => x.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? x;

type VerHacer = "guia" | "facil" | "ir";

/** Qué hacer: tres pasos con icono y las tres ayudas (guía completa, QVAC y «¿A dónde ir?»). */
export function QueHacer({ a, onVer }: { a: Aviso; onVer: (v: VerHacer) => void }) {
  const pasos = a.recomendaciones.slice(0, 3);
  return (
    <Widget titulo="Qué hacer" icono="hacer" ancho>
      {a.alerta_oficial && (
        <p className="alerta-oficial">
          {a.alerta_oficial.simulada && <span className="cz-sim">Simulación</span>}
          <b>{a.alerta_oficial.emisor}</b> · {primeraFrase(a.alerta_oficial.texto)}
        </p>
      )}
      <Pasos lista={pasos} />
      <div className="botones-hacer">
        <button className="btn-vidrio" onClick={() => onVer("guia")}
          aria-label={a.recomendaciones.length > pasos.length ? `Ver la guía completa (${a.recomendaciones.length} pasos)` : "Ver la guía completa"}>
          {ICONOS_WIDGET.lista}<span>Ver más</span></button>
        <button className="btn-vidrio btn-qvac" onClick={() => onVer("facil")}>{ICONOS_WIDGET.chispa}<span>Explícamelo fácil</span></button>
        <button className="btn-vidrio" onClick={() => onVer("ir")}>{ICONOS_WIDGET.ir}<span>¿A dónde ir?</span></button>
      </div>
    </Widget>
  );
}

/** Inicio con un lugar elegido: estado, lluvia, pasos y datos. Las tres hojas de ayuda se abren desde aquí. */
export function PantallaAviso({ a, l, clave, simulacion, onIr, onRiesgo }: {
  a: Aviso; l: LugarGuardado; clave: string; simulacion: string | null;
  /** Abre en el Mapa la ruta segura desde este lugar hasta el punto tocado en «¿A dónde ir?». */
  onIr?: (p: PuntoAyuda) => void;
  onRiesgo: () => void;
}) {
  const [ver, setVer] = useState<VerHacer | null>(null);
  // Sin zona de amenaza conocida se buscan puntos para inundación: los avisos de esta vista son por arroyos.
  const tipo = a.exposicion?.amenaza_tipo ?? "inundacion";
  // Naranja y rojo: lo más útil es saber a dónde ir. El resto: qué hacer.
  const urgente = a.estado === "naranja" || a.estado === "rojo";
  const principal: AccionPrincipal = urgente
    ? { texto: "¿A dónde ir?", icono: "ir", onClick: () => setVer("ir") }
    : { texto: "Qué hacer", icono: "hacer", onClick: () => setVer("guia") };
  return (
    <>
      <Heroe a={a} simulacion={simulacion} principal={principal} />
      <div className="rejilla-widgets">
        <QueHacer a={a} onVer={setVer} />
        <TarjetaLluvia key={a.id} a={a} />
        <Widgets a={a} onRiesgo={onRiesgo} />
      </div>
      {ver === "guia" && (
        <Detalle titulo="Qué hacer" onCerrar={() => setVer(null)}>
          <p className="accion">{a.accion}</p>
          {a.estado !== "verde" && <p>{a.motivo}{a.ventana && ` Según el pronóstico, ${a.ventana.texto}.`}</p>}
          {a.alerta_oficial && (
            <p>{a.alerta_oficial.simulada && <span className="cz-sim">Simulación</span>}
              <b>{a.alerta_oficial.emisor}:</b> {a.alerta_oficial.texto} Alcance: {a.alerta_oficial.alcance}.</p>
          )}
          <Pasos lista={a.recomendaciones} />
        </Detalle>
      )}
      {ver === "ir" && (
        <Detalle titulo="¿A dónde ir?" onCerrar={() => setVer(null)}>
          <PuntosAyuda origen={{ lat: l.lat, lon: l.lon, tipo }} titulo={`Puntos seguros cerca de ${l.nombre}`}
            onIr={onIr ? (p) => {
              setVer(null);
              onIr(p);
            } : undefined} />
        </Detalle>
      )}
      {ver === "facil" && (
        <Detalle titulo="En palabras sencillas" onCerrar={() => setVer(null)}>
          <div className="narrador-clima">
            <Narracion auto clave={`${clave}:${a.estado}:${a.motivo}`} pedir={() => api.explicarAviso(l)}
              etiqueta="Explícamelo fácil (QVAC)" titulo="En palabras sencillas" />
          </div>
        </Detalle>
      )}
    </>
  );
}

const ICONO_BIENVENIDA = { width: 26, height: 26, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export function Bienvenida({ onAgregar }: { onAgregar: () => void }) {
  return (
    <section className="heroe bienvenida">
      <div className="heroe-icono"><Icono estado="vacio" tam={64} /></div>
      <h1 className="heroe-titulo">Anticipa, infórmate y protégete</h1>
      <ol className="cz-pasos-bienvenida">
        <li><span className="cz-bv-icono"><svg {...ICONO_BIENVENIDA}><path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" />
          <circle cx="12" cy="9" r="2.5" /></svg></span><span>Guarda tus lugares</span></li>
        <li><span className="cz-bv-icono"><svg {...ICONO_BIENVENIDA}><path d="M7 15a4 4 0 0 1-.6-8A6 6 0 0 1 18 8a3.5 3.5 0 0 1-.5 7" />
          <path d="M8 19l1-2M12 21l1-2M16 19l1-2" /></svg></span><span>Revisamos la lluvia</span></li>
        <li><span className="cz-bv-icono"><svg {...ICONO_BIENVENIDA}><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
          <path d="M10 20.5a2 2 0 0 0 4 0" /></svg></span><span>Te avisamos qué hacer</span></li>
      </ol>
      <p className="cz-bv-como">¿Cómo funciona?
        <Info etiqueta="¿Cómo funciona?">
          Registra tu casa, tu trabajo o el colegio. La app revisa la lluvia prevista en tu sector y aguas arriba de los arroyos
          cercanos. Si la situación cambia, te avisa y te dice qué hacer.
        </Info>
      </p>
      <button className="btn-blanco cz-principal-bv" onClick={onAgregar}>Agregar mi primer lugar</button>
      <p className="heroe-ventana">Tus lugares se guardan solo en este celular.</p>
    </section>
  );
}
