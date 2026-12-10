/** Pantalla principal al estilo de una app del tiempo: el aviso del lugar elegido en grande y, debajo, tarjetas. */
import { BotonCerrar, useDeslizarParaCerrar, useEscape } from "../componentes/cierre";
import { useState } from "react";
import { createPortal } from "react-dom";
import { api, hora } from "../api";
import { Narracion } from "../componentes/Narrador";
import PuntosAyuda from "../componentes/PuntosAyuda";
import type { PuntoAyuda } from "../api_ayuda";
import type { Aviso, EstadoAviso, HoraLluvia, LugarGuardado } from "../tipos";
import { NOMBRE_TIPO } from "../tipos";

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
      <button className="agregar" onClick={onAgregar} aria-label="Agregar un lugar"><span aria-hidden>＋</span><span className="agregar-txt">Lugar</span></button>
    </nav>
  );
}

const mm = (x: number) => x.toLocaleString("es-CO", { maximumFractionDigits: 1 });

/** Barrio de la zona sin el tipo de amenaza delante («Inundación San Isidro» → «San Isidro»). */
const sinTipo = (nombre: string) => nombre.replace(new RegExp(`^(${Object.values(NOMBRE_TIPO).join("|")})\\s+`, "i"), "");

/** Hora con minutos, para el pie («12:00 p. m.»). */
export const horaMin = (iso: string) =>
  new Date(iso).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit" });

/** Encabezado al estilo de Apple Weather: tres datos y nada más (ubicación, estado, dato de lluvia). */
export function Heroe({ a }: { a: Aviso }) {
  const proximas = (a.lluvia?.lugar ?? []).slice(0, 12);
  const pico = proximas.reduce<HoraLluvia | null>((m, h) => (!m || h.mm > m.mm ? h : m), null);
  const dato = !pico ? null
    : pico.mm < 0.1 ? "Sin lluvia en las próximas 12 h"
      : `Lluvia pico: ${mm(pico.mm)} mm/h (${a.ventana ? `${hora(a.ventana.desde)} – ${hora(a.ventana.hasta)}` : hora(pico.hora)})`;
  const e = a.exposicion;
  const ubicacion = e?.zona ? [e.nombre_zona && sinTipo(e.nombre_zona), `Zona ${e.zona}`].filter(Boolean).join(" · ")
    : a.arroyo ? `Cerca del ${a.arroyo.nombre}` : null;
  return (
    <section className={`heroe e-${a.estado}`} aria-live="polite">
      {ubicacion && (
        <p className="heroe-zona">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
            <path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" /></svg>
          <span>{ubicacion}</span>
        </p>
      )}
      <h1 className="heroe-estado" aria-label={`${a.nombre}. ${a.color}: ${a.titulo}`}>
        <span className="heroe-icono"><Icono estado={a.estado} tam={48} /></span>{a.titulo}
      </h1>
      {dato && <p className="heroe-linea">{dato}</p>}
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
};

type Info = React.ReactNode | ((cerrar: () => void) => React.ReactNode);

/** Widget de cristal: etiqueta pequeña con icono, un dato y como máximo una línea. Si trae `info`, al tocarlo se abre el detalle. */
export function Widget({ titulo, icono, valor, detalle, info, ancho, medio, pie, children }: {
  titulo: string;
  icono: keyof typeof ICONOS_WIDGET;
  valor?: React.ReactNode;
  detalle?: string;
  info?: Info;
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
        {info && children && <button className="w-info" onClick={() => setAbierto(true)} aria-label={`Más sobre ${titulo}`}>i</button>}
        {tocable && !pie && <span className="w-info" aria-hidden>i</span>}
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
    <div className="horas" role="list">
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

export function TarjetaLluvia({ a }: { a: Aviso }) {
  const hayArriba = !!a.lluvia?.aguas_arriba;
  const [ver, setVer] = useState<"lugar" | "aguas_arriba">("lugar");
  const serie = (ver === "aguas_arriba" ? a.lluvia?.aguas_arriba : a.lluvia?.lugar) ?? null;
  return (
    <Widget titulo="Lluvia prevista" icono="lluvia" ancho info={
      <>
        <p>Milímetros de lluvia por hora y probabilidad, para las próximas 24 horas.</p>
        <p>Pronóstico de Open-Meteo en una cuadrícula de unos 2 km: puede no captar aguaceros muy locales.</p>
        {a.arroyo && <p>«Aguas arriba» es la cabecera del {a.arroyo.nombre}: el agua que cae allí baja por el cauce.</p>}
      </>
    }>
      {hayArriba && (
        <div className="mini-seg" role="group" aria-label="Dónde">
          <button className={ver === "lugar" ? "activo" : ""} onClick={() => setVer("lugar")}>En tu sector</button>
          <button className={ver === "aguas_arriba" ? "activo" : ""} onClick={() => setVer("aguas_arriba")}>Aguas arriba</button>
        </div>
      )}
      {serie && serie.length ? <Barras horas={serie} /> : <p className="widget-detalle">Sin pronóstico disponible.</p>}
    </Widget>
  );
}

const primeraFrase = (x: string) => x.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? x;

/** Dos datos del lugar: el arroyo más cercano y la exposición de la vivienda. Cada uno abre su detalle. */
export function Widgets({ a, onRiesgo }: { a: Aviso; onRiesgo: () => void }) {
  const e = a.exposicion;
  const nivel = e?.amenaza_nivel ?? e?.amenaza_inundacion ?? null;
  const tipo = e?.amenaza_tipo ? NOMBRE_TIPO[e.amenaza_tipo] : e?.amenaza_inundacion ? "Inundación" : null;
  return (
    <>
      <Widget titulo="Arroyo cercano" icono="arroyo" medio pie="Ver detalle"
        valor={a.arroyo ? `A ${a.arroyo.distancia_m.toLocaleString("es-CO")} m` : "A más de 500 m"}
        detalle={a.arroyo ? a.arroyo.nombre : "Sin cauce inmediato"}
        info={a.arroyo ? <>
          <p>{a.arroyo.nombre}, a {a.arroyo.distancia_m.toLocaleString("es-CO")} m.</p>
          <p>Canalización: sin verificar en campo. OpenStreetMap marca este tramo como {a.arroyo.canalizacion_osm_nombre}.</p>
          <p>Fuente: OpenStreetMap.</p>
        </> : <p>No hay arroyos mapeados a menos de 500 m. Fuente: OpenStreetMap.</p>} />
      <Widget titulo="Exposición" icono="exposicion" medio pie="Ver detalle"
        valor={nivel ? `Amenaza ${nivel}` : e?.cerca_de_arroyo ? "Cerca de arroyo" : "Sin zona mapeada"}
        detalle={tipo ?? (e ? "Fuera de zonas de amenaza" : "Sin dato")}
        info={(cerrar) => <>
          {e?.zona && <p>Zona {e.zona}{e.nombre_zona && ` · ${e.nombre_zona}`}.</p>}
          {e?.umbral_mm_h && <p>Alerta desde {e.umbral_mm_h} mm de lluvia en una hora.</p>}
          {e && <p>Fuente: {e.fuente_amenaza}.</p>}
          <button className="btn-vidrio" onClick={() => { cerrar(); onRiesgo(); }}>Ver riesgo de la vivienda</button>
        </>} />
    </>
  );
}

/** Qué hacer: una frase y dos acciones (guía completa y explicación sencilla con QVAC). */
export function QueHacer({ a, l, clave, onIr }: {
  a: Aviso; l: LugarGuardado; clave: string;
  /** Abre en el Mapa la ruta segura desde este lugar hasta el punto tocado en «¿A dónde ir?». */
  onIr?: (p: PuntoAyuda) => void;
}) {
  const [ver, setVer] = useState<"guia" | "facil" | "ir" | null>(null);
  // Sin zona de amenaza conocida se buscan puntos para inundación: los avisos de esta vista son por arroyos.
  const tipo = a.exposicion?.amenaza_tipo ?? "inundacion";
  return (
    <Widget titulo="Qué hacer" icono="hacer" ancho>
      <p className="accion">{primeraFrase(a.accion)}</p>
      {a.alerta_oficial && <p className="alerta-oficial"><b>{a.alerta_oficial.emisor}</b> · {primeraFrase(a.alerta_oficial.texto)}</p>}
      <div className="botones-hacer">
        <button className="btn-vidrio" onClick={() => setVer("guia")}>Ver guía</button>
        <button className="btn-vidrio btn-qvac" onClick={() => setVer("facil")}>Explícamelo fácil</button>
        <button className="btn-vidrio" onClick={() => setVer("ir")}>¿A dónde ir?</button>
      </div>
      {ver === "guia" && (
        <Detalle titulo="Qué hacer" onCerrar={() => setVer(null)}>
          <p className="accion">{a.accion}</p>
          {a.estado !== "verde" && <p>{a.motivo}{a.ventana && ` Según el pronóstico, ${a.ventana.texto}.`}</p>}
          {a.alerta_oficial && <p><b>{a.alerta_oficial.emisor}:</b> {a.alerta_oficial.texto} Alcance: {a.alerta_oficial.alcance}.</p>}
          <ul className="recomendaciones">{a.recomendaciones.map((r) => <li key={r}>{r}</li>)}</ul>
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
    </Widget>
  );
}

export function Bienvenida({ onAgregar }: { onAgregar: () => void }) {
  return (
    <section className="heroe bienvenida">
      <div className="heroe-icono"><Icono estado="vacio" tam={64} /></div>
      <div className="heroe-titulo">Anticipa, infórmate y protégete</div>
      <ol className="pasos-bienvenida">
        <li><b>Registra tus lugares:</b> tu casa, tu trabajo, el colegio.</li>
        <li><b>La app revisa</b> la lluvia prevista en tu sector y aguas arriba de los arroyos cercanos.</li>
        <li><b>Te avisa</b> si la situación cambia y te dice qué hacer.</li>
      </ol>
      <button className="btn-blanco" onClick={onAgregar}>Agregar mi primer lugar</button>
      <p className="heroe-ventana">Tus lugares se guardan solo en este celular.</p>
    </section>
  );
}
