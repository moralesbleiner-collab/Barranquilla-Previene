/** Inicio de la vista ciudadana (guía «Ciudad clara» §5): responde «¿qué riesgo hay en mi lugar y qué hago?».
 * De arriba abajo: bloque de estado (icono → palabra → motivo → cápsula), UNA acción principal y una lista de contexto
 * de 3 filas como máximo. Lo demás (lluvia hora por hora, zona, arroyo, pasos, QVAC) se abre en hojas de detalle. */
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

/** Iconos de nivel (guía §1.3): escudo con check, círculo con «i», triángulo sólido con «!», sirena y nube tachada. */
export function Icono({ estado, tam = 22 }: { estado: EstadoAviso | "vacio"; tam?: number }) {
  const comun = { width: tam, height: tam, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (estado) {
    case "verde":
      return <svg {...comun}><path d="M12 3 5 5.8v5.4c0 4.4 2.9 8.3 7 9.8 4.1-1.5 7-5.4 7-9.8V5.8z" /><path d="m9 12 2.2 2.2L15.5 10" /></svg>;
    case "amarillo":
      return <svg {...comun}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.6v.4" /></svg>;
    case "naranja": // triángulo sólido; el «!» se dibuja con el color del fondo (clase cz-icono-hueco)
      return <svg {...comun}><path d="M12 3.2 2.4 20h19.2z" fill="currentColor" /><path className="cz-icono-hueco" d="M12 9.5v4.5M12 16.8v.2" /></svg>;
    case "rojo":
      return <svg {...comun}><path d="M7 18v-5a5 5 0 0 1 10 0v5" /><path d="M5 18h14v3H5zM12 3v2M4.2 6.2l1.4 1.4M19.8 6.2l-1.4 1.4" /></svg>;
    case "gris":
      return <svg {...comun}><path d="M7 18h9.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.6 4.2 4.2 0 0 0 7 18z" /><path d="m4 4 16 16" /></svg>;
    default: // ondas de agua (logo)
      return <svg {...comun}><path d="M3 9c2-1.8 4-1.8 6 0s4 1.8 6 0 4-1.8 6 0M3 15c2-1.8 4-1.8 6 0s4 1.8 6 0 4-1.8 6 0" /></svg>;
  }
}

/** Logo: olas en degradado azul (guía §5, «Bienvenida»). */
export function Logo({ tam = 28 }: { tam?: number }) {
  return (
    <svg width={tam} height={tam} viewBox="0 0 24 24" fill="none" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
      <defs>
        <linearGradient id="cz-olas" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0A6CD2" /><stop offset="1" stopColor="#0C2545" />
        </linearGradient>
      </defs>
      <path stroke="url(#cz-olas)" d="M3 9c2-1.8 4-1.8 6 0s4 1.8 6 0 4-1.8 6 0M3 15c2-1.8 4-1.8 6 0s4 1.8 6 0 4-1.8 6 0" />
    </svg>
  );
}

/** La palabra de cada nivel (guía §1.3). El color nunca va solo: siempre con palabra e icono. */
export const PALABRA: Record<EstadoAviso, string> = {
  verde: "Sin amenaza detectada", amarillo: "Infórmate", naranja: "Prepárate", rojo: "Actúa", gris: "Sin datos actualizados",
};
/** Nombre del nivel para la clase del bloque de estado (tokens --tp-estado-*). */
const NIVEL_CSS: Record<EstadoAviso, string> = { verde: "calma", amarillo: "amarillo", naranja: "naranja", rojo: "rojo", gris: "gris" };

/** Leyenda de niveles: solo en Ayuda (guía §1.3 y §3.6), nunca permanente en el inicio. */
export function LeyendaNiveles() {
  const filas: [EstadoAviso, string][] = [
    ["verde", "No se prevé lluvia que afecte tu lugar."],
    ["amarillo", "Puede llover. Revisa los avisos."],
    ["naranja", "Lluvia fuerte cerca. Ten listo tu plan."],
    ["rojo", "Solo con alerta oficial. Sigue las instrucciones."],
    ["gris", "Faltan datos. No es señal de que no haya peligro."],
  ];
  return (
    <ul className="cz-leyenda">
      {filas.map(([e, t]) => (
        <li key={e}>
          <span className={`cz-estado-icono cz-caja--${NIVEL_CSS[e]}`}><Icono estado={e} /></span>
          <span><b>{PALABRA[e]}</b><small>{t}</small></span>
        </li>
      ))}
    </ul>
  );
}

export function SelectorLugares({ lugares, sel, avisos, onSel, onAgregar }: {
  lugares: LugarGuardado[];
  sel: string | null;
  avisos: Aviso[];
  onSel: (id: string) => void;
  onAgregar: () => void;
}) {
  // Pestañas de texto (guía §5): sin puntos ni marcas de color; un nivel distinto de calma se dice con su icono neutro.
  return (
    <nav className="cz-pestanas" aria-label="Mis lugares">
      {lugares.map((l) => {
        const a = avisos.find((x) => x.id === l.id);
        const aviso = a && a.estado !== "verde" ? a.estado : null;
        return (
          <button key={l.id} className={l.id === sel ? "activo" : ""} onClick={() => onSel(l.id)} aria-current={l.id === sel}
            aria-label={aviso ? `${l.nombre}: ${PALABRA[aviso]}` : l.nombre}>
            {aviso && <Icono estado={aviso} tam={14} />}
            {l.nombre}
          </button>
        );
      })}
      <button className="cz-pestana-agregar" onClick={onAgregar} aria-label="Agregar un lugar">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" /></svg>
      </button>
    </nav>
  );
}

const mm = (x: number) => x.toLocaleString("es-CO", { maximumFractionDigits: 1 });

/** Barrio de la zona sin el tipo de amenaza delante («Inundación San Isidro» → «San Isidro»). */
const sinTipo = (nombre: string) => nombre.replace(new RegExp(`^(${Object.values(NOMBRE_TIPO).join("|")})\\s+`, "i"), "");

/** Hora con minutos («12:00 p. m.»). */
export const horaMin = (iso: string) =>
  new Date(iso).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit" });

const primeraFrase = (x: string) => x.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? x;
/** Quita el prefijo de simulación del servidor: la vista ya lo dice con la etiqueta «Simulación». */
const sinPrefijoSim = (x: string) => x.replace(/^SIMULACI[ÓO]N\s*[—-]\s*no es una alerta real:?\s*/i, "").trim();
/** Motivo para el bloque de estado (guía §4.2 y §5): una frase, sin cifras técnicas entre paréntesis. El texto
 *  completo sigue en la hoja «Qué hacer». */
export function motivoCorto(motivo: string): string {
  const frase = primeraFrase(sinPrefijoSim(motivo)).replace(/\s*\([^)]*\)/g, "").replace(/\s+([.,;:])/g, "$1");
  // Más de 15 palabras (guía §1): se corta en la última coma o punto y coma antes de la palabra 15.
  const palabras = frase.split(/\s+/);
  if (palabras.length <= 15) return frase;
  const cabeza = palabras.slice(0, 15).join(" ");
  const corte = Math.max(cabeza.lastIndexOf(","), cabeza.lastIndexOf(";"));
  return corte > 20 ? `${cabeza.slice(0, corte)}.` : frase;
}

const TRAZO = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
export const ICONOS_WIDGET = {
  hacer: <svg {...TRAZO}><path d="M9 11l3 3 8-8" /><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" /></svg>,
  lluvia: <svg {...TRAZO}><path d="M7 15a4 4 0 0 1-.6-8A6 6 0 0 1 18 8a3.5 3.5 0 0 1-.5 7" /><path d="M8 19l1-2M12 21l1-2M16 19l1-2" /></svg>,
  arroyo: <svg {...TRAZO}><path d="M3 8c3-2 6-2 9 0s6 2 9 0M3 14c3-2 6-2 9 0s6 2 9 0M3 20c3-2 6-2 9 0s6 2 9 0" /></svg>,
  exposicion: <svg {...TRAZO}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.5" /></svg>,
  reloj: <svg {...TRAZO}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>,
  chispa: <svg {...TRAZO}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /></svg>,
  ir: <svg {...TRAZO}><path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" /></svg>,
  campana: <svg {...TRAZO}><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></svg>,
  candado: <svg {...TRAZO}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>,
};
const Chevron = () => (
  <svg className="cz-fila-flecha" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
);

/** Icono de cada paso de «Qué hacer», elegido por las palabras de la recomendación (solo dibujo; el texto no cambia). */
const ICONOS_PASO: [RegExp, React.ReactNode][] = [
  [/123|emergencia llama|llama al/i, <svg {...TRAZO}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></svg>],
  [/ruta|salir|desplaz|calles/i, <svg {...TRAZO}><path d="M6 21 10 3M18 21 14 3M12 7v2M12 13v2M12 19v1" /></svg>],
  [/cruc|corriente/i, <svg {...TRAZO}><path d="M3 15c3-2 6-2 9 0s6 2 9 0M3 20c3-2 6-2 9 0s6 2 9 0" /><circle cx="12" cy="7" r="4.5" /><path d="m9 4 6 6" /></svg>],
  [/alto|sube/i, <svg {...TRAZO}><path d="M12 20V6M6 12l6-6 6 6" /><path d="M4 21h16" /></svg>],
  [/niños|mascotas/i, <svg {...TRAZO}><circle cx="9" cy="7" r="3" /><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6" /><circle cx="17.5" cy="10" r="2" /><path d="M15.5 20c0-2.5 1-4 3-4.3" /></svg>],
  [/documento|medicament|celular/i, <svg {...TRAZO}><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></svg>],
  [/basura|desag/i, <svg {...TRAZO}><path d="M4 7h16M10 7V4h4v3M6 7l1 14h10l1-14" /></svg>],
  [/plan|kit/i, <svg {...TRAZO}><rect x="5" y="7" width="14" height="13" rx="3" /><path d="M9 7V5a3 3 0 0 1 6 0v2M12 11v5M9.5 13.5h5" /></svg>],
  [/instruccion|autoridad|oficial|canales|actualiza/i, <svg {...TRAZO}><path d="M3 10v4h3l7 4V6L6 10z" /><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11" /></svg>],
];
const VISTO = <svg {...TRAZO}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
const iconoPaso = (texto: string) => ICONOS_PASO.find(([re]) => re.test(texto))?.[1] ?? VISTO;

/** Pasos numerados con icono (filas de lista, guía §5). */
function Pasos({ lista }: { lista: string[] }) {
  return (
    <ol className="cz-pasos">
      {lista.map((r, i) => (
        <li key={r}>
          <span className="cz-paso-icono">{iconoPaso(r)}</span>
          <span className="cz-paso-texto"><span className="cz-paso-num">Paso {i + 1}</span>{r}</span>
        </li>
      ))}
    </ol>
  );
}

/** Hoja de detalle (vidrio denso). Portal a la raíz de la vista para que ningún vidrio la encierre. */
export function Detalle({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  useEscape(true, onCerrar);
  const deslizar = useDeslizarParaCerrar(onCerrar);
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

/** Ilustración del clima (guía §5): nube del color del nivel arriba a la derecha, sin texto. Lluvia en naranja y rojo. */
function Ilustracion({ estado }: { estado: EstadoAviso }) {
  const lluvia = estado === "naranja" || estado === "rojo";
  const fuerte = estado === "rojo";
  return (
    <svg className="cz-estado-ilus" viewBox="0 0 128 96" aria-hidden>
      <path fill="currentColor" d="M40 58h54a17 17 0 0 0 2.5-33.8A25 25 0 0 0 49 27.5 15.5 15.5 0 0 0 40 58z" />
      {lluvia && (
        <g stroke="currentColor" strokeWidth={fuerte ? 5 : 4} strokeLinecap="round">
          <path d="M52 68l-5 12M70 68l-5 12M88 68l-5 12" />
          {fuerte && <path d="M61 70l-5 12M79 70l-5 12M97 70l-4 10" />}
        </g>
      )}
    </svg>
  );
}

/** Texto de la cápsula de ventana: solo la cifra en negrita (guía §5). */
function textoCapsula(a: Aviso, actualizado: string | undefined): React.ReactNode {
  if (a.ventana) {
    const ahora = Date.now();
    const desde = new Date(a.ventana.desde).getTime();
    const hasta = new Date(a.ventana.hasta).getTime();
    if (desde > ahora) {
      const h1 = Math.max(1, Math.round((desde - ahora) / 3.6e6));
      const h2 = Math.max(h1 + 1, Math.round((hasta - ahora) / 3.6e6));
      return <>Posible afectación en <b>{h1}–{h2} horas</b></>;
    }
    return <>Vigente hasta las <b>{horaMin(a.ventana.hasta)}</b></>;
  }
  if (actualizado) return <>Último dato a las <b>{horaMin(actualizado)}</b></>;
  return <>Sin hora del último dato</>;
}

/** Icono del cielo de una hora (línea, color del texto): lluvia, nube, sol o luna con nube, sol o luna. */
function IconoHora({ h }: { h: HoraLluvia }) {
  const horaLocal = Number(new Intl.DateTimeFormat("es-CO", { hour: "numeric", hourCycle: "h23", timeZone: "America/Bogota" })
    .format(new Date(h.hora)));
  const dia = h.dia ?? (horaLocal >= 6 && horaLocal < 18);
  const nubes = h.nubes ?? ((h.prob ?? 0) >= 60 ? 80 : 10);
  const tipo = h.mm >= 0.2 ? "lluvia" : nubes >= 75 ? "nube" : nubes >= 30 ? "parcial" : "claro";
  const astro = dia
    ? <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>
    : <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" />;
  const nube = <path d="M7 19h10a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 7.1 11.5 3.75 3.75 0 0 0 7 19z" />;
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden>
      {tipo === "claro" && astro}
      {tipo === "parcial" && <><g transform="translate(-3 -4) scale(.75)">{astro}</g><path d="M9 20h8a3.5 3.5 0 0 0 .5-6.96A4.8 4.8 0 0 0 8.4 13.8 3.1 3.1 0 0 0 9 20z" /></>}
      {tipo === "nube" && nube}
      {tipo === "lluvia" && <><path d="M7 15h10a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 7.1 7.5 3.75 3.75 0 0 0 7 15z" /><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5" /></>}
    </svg>
  );
}

/** Próximas horas (escritorio): como la franja horaria de una app del clima. Cielo y probabilidad de lluvia de cada
 *  hora, del mismo pronóstico del aviso. Sin probabilidad (simulaciones), muestra los milímetros. */
function ProximasHoras({ a }: { a: Aviso }) {
  const serie = a.lluvia?.lugar?.slice(0, 8);
  if (!serie || serie.length < 2) return null;
  return (
    <div className="cz-horas-estado">
      <p className="cz-horas-titulo">Próximas horas</p>
      <ol>
        {serie.map((h, i) => {
          const valor = h.prob != null ? `${h.prob} %` : `${mm(h.mm)} mm`;
          return (
            <li key={h.hora} aria-label={`${i === 0 ? "Ahora" : hora(h.hora)}: ${h.prob != null ? `${h.prob} % de probabilidad de lluvia` : ""}${h.mm > 0 ? `, ${mm(h.mm)} milímetros` : ""}`}>
              <span className="cz-hh">{i === 0 ? "Ahora" : hora(h.hora)}</span>
              <IconoHora h={h} />
              <span className="cz-hv">{valor}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Bloque de estado (guía §2.4 y §5): sólido, sin vidrio. Cuadro de icono → palabra → motivo → cápsula. */
export function BloqueEstado({ a, simulacion, actualizado }: { a: Aviso; simulacion: string | null; actualizado?: string }) {
  const nivel = NIVEL_CSS[a.estado];
  const sim = !!simulacion || !!a.alerta_oficial?.simulada;
  const emisor = a.estado === "rojo" && a.alerta_oficial ? sinPrefijoSim(a.alerta_oficial.emisor) || null : null;
  return (
    <section className={`cz-estado cz-estado--${nivel}`} aria-label={`Aviso para ${a.nombre}`}>
      <Ilustracion estado={a.estado} />
      {/* Región viva: si el aviso cambia, el lector de pantalla lo anuncia. */}
      <div className="cz-estado-cuerpo" aria-live="polite">
        <span className={`cz-estado-icono cz-caja--${nivel}`}><Icono estado={a.estado} /></span>
        <h1 className={`cz-estado-palabra${a.estado === "verde" ? " larga" : ""}`}>{PALABRA[a.estado]}</h1>
        <p className="cz-estado-motivo">{motivoCorto(a.motivo)}</p>
        {(sim || emisor) && (
          <p className="cz-estado-emisor">{[sim && "Simulación", emisor].filter(Boolean).join(" · ")}</p>
        )}
        <p className="cz-estado-capsula">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
          <span>{textoCapsula(a, actualizado)}</span>
        </p>
      </div>
      <ProximasHoras a={a} />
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
          <span className="hora-mm">{h.mm > 0 ? mm(h.mm) : "–"}</span>
          {h.prob !== null && <span className="hora-prob">{h.prob}%</span>}
        </div>
      ))}
    </div>
  );
}

/** La hora más lluviosa de las próximas 12 h. */
const picoLluvia = (a: Aviso) => (a.lluvia?.lugar ?? []).slice(0, 12)
  .reduce<HoraLluvia | null>((m, h) => (!m || h.mm > m.mm ? h : m), null);

/** Medidor: la lluvia más fuerte de las próximas 12 h frente al límite con el que la zona entra en alerta. */
function MedidorLluvia({ a }: { a: Aviso }) {
  const pico = picoLluvia(a);
  if (!pico) return null;
  if (pico.mm < 0.1) return <p className="cz-medidor-seco"><b>Sin lluvia</b> en las próximas 12 horas.</p>;
  const umbral = a.exposicion?.umbral_mm_h ?? null;
  const cuando = a.ventana ? `${hora(a.ventana.desde)} – ${hora(a.ventana.hasta)}` : hora(pico.hora);
  const tope = umbral ? Math.max(umbral * 1.5, pico.mm) : null;
  return (
    <div className="cz-medidor">
      <p className="cz-medidor-dato"><b>{mm(pico.mm)} mm</b> en una hora
        <Info etiqueta="¿Qué es un milímetro de lluvia?">
          Es la altura que tendría el agua de lluvia en el piso si no corriera. Más milímetros en una hora: aguacero más fuerte.
        </Info>
      </p>
      <p className="cz-medidor-cuando">La hora más fuerte: {cuando}</p>
      {umbral && tope && (
        <>
          <div className="cz-barra" role="img"
            aria-label={`Lluvia más fuerte: ${mm(pico.mm)} milímetros en una hora. Tu zona entra en alerta con ${mm(umbral)}.`}>
            <span className="cz-barra-relleno" style={{ width: `${Math.min(100, (pico.mm / tope) * 100)}%` }} />
            <span className="cz-barra-marca" style={{ left: `${(umbral / tope) * 100}%` }} />
          </div>
          <p className="cz-barra-leyenda">La línea es el límite de tu zona: {mm(umbral)} mm.</p>
        </>
      )}
    </div>
  );
}

/** Detalle de la lluvia: medidor, hora por hora (en tu sector o aguas arriba) y fuente. */
function DetalleLluvia({ a, errorPronostico, onZona }: { a: Aviso; errorPronostico?: string | null; onZona: () => void }) {
  const hayArriba = !!a.lluvia?.aguas_arriba;
  const [ver, setVer] = useState<"lugar" | "aguas_arriba">("lugar");
  const serie = (ver === "aguas_arriba" ? a.lluvia?.aguas_arriba : a.lluvia?.lugar) ?? null;
  return (
    <>
      <MedidorLluvia a={a} />
      {hayArriba && (
        <div className="cz-pestanas cz-pestanas--hoja" role="group" aria-label="Dónde">
          <button className={ver === "lugar" ? "activo" : ""} aria-pressed={ver === "lugar"} onClick={() => setVer("lugar")}>En tu sector</button>
          <button className={ver === "aguas_arriba" ? "activo" : ""} aria-pressed={ver === "aguas_arriba"} onClick={() => setVer("aguas_arriba")}>
            Aguas arriba</button>
        </div>
      )}
      {serie && serie.length ? <Barras horas={serie} /> : <p>Sin pronóstico disponible.</p>}
      <p className="cz-meta">Pronóstico de Open-Meteo, en celdas de unos 2 km. Puede no captar aguaceros muy locales.</p>
      {a.arroyo && hayArriba && <p className="cz-meta">«Aguas arriba» es la cabecera del {a.arroyo.nombre}.</p>}
      {errorPronostico && <p className="cz-meta">Error del pronóstico: {errorPronostico}.</p>}
      <button className="tp-button-text" onClick={onZona}>Ver tu zona y el arroyo →</button>
    </>
  );
}

/** Detalle del lugar: zona de peligro mapeada y arroyo más cercano. */
function DetalleZona({ a, onRiesgo }: { a: Aviso; onRiesgo: () => void }) {
  const e = a.exposicion;
  return (
    <>
      <p>«Peligro» es lo que los mapas de la ciudad llaman «amenaza»: qué tan expuesta está la zona.</p>
      {e?.zona && <p><b>Zona {e.zona}</b>{e.nombre_zona && ` · ${sinTipo(e.nombre_zona)}`}.</p>}
      {e?.umbral_mm_h && <p>Entra en alerta desde {mm(e.umbral_mm_h)} mm de lluvia en una hora.</p>}
      {a.arroyo ? (
        <p>Arroyo más cercano: <b>{a.arroyo.nombre}</b>, a {a.arroyo.distancia_m.toLocaleString("es-CO")} m.
          Canalización sin verificar en campo.</p>
      ) : <p>No hay arroyos mapeados a menos de 500 m.</p>}
      <p className="cz-meta">Fuentes: {e ? `${e.fuente_amenaza} · ` : ""}OpenStreetMap.</p>
      <button className="tp-button-secondary ancho" onClick={onRiesgo}>Ver riesgo de la vivienda</button>
    </>
  );
}

/** Resumen de una línea para la fila «Tu zona». */
function resumenZona(a: Aviso): string {
  const e = a.exposicion;
  const nivel = e?.amenaza_nivel ?? e?.amenaza_inundacion ?? null;
  const tipo = e?.amenaza_tipo ? NOMBRE_TIPO[e.amenaza_tipo].toLowerCase() : e?.amenaza_inundacion ? "inundación" : null;
  if (nivel) return `Peligro ${PELIGRO[nivel] ?? nivel}${tipo ? ` de ${tipo}` : ""}`;
  if (e?.cerca_de_arroyo) return "Cerca de un arroyo";
  return e ? "Fuera de zonas de peligro" : "Sin zona mapeada";
}

/** Resumen de una línea para la fila «Lluvia que viene» (una sola cifra). */
function resumenLluvia(a: Aviso): string {
  const pico = picoLluvia(a);
  if (!pico) return "Sin pronóstico disponible";
  if (pico.mm < 0.1) return "Sin lluvia en las próximas 12 horas";
  return `Hasta ${mm(pico.mm)} mm en una hora`;
}

/** Alerta de la alcaldía que toca un lugar: va como primera fila de la lista de contexto. */
export type FilaAlertaInicio = { titulo: string; detalle: string; onAbrir: () => void };

type Hoja = "guia" | "facil" | "ir" | "lluvia" | "zona";

/** Inicio con un lugar elegido: bloque de estado, una acción principal y la lista de contexto (máx. 3 filas). */
export function PantallaAviso({ a, l, clave, simulacion, actualizado, errorPronostico, alerta, onIr, onRiesgo }: {
  a: Aviso; l: LugarGuardado; clave: string; simulacion: string | null;
  actualizado?: string;
  errorPronostico?: string | null;
  alerta?: FilaAlertaInicio | null;
  /** Abre en el Mapa la ruta segura desde este lugar hasta el punto tocado en «¿A dónde ir?». */
  onIr?: (p: PuntoAyuda) => void;
  onRiesgo: () => void;
}) {
  const [ver, setVer] = useState<Hoja | null>(null);
  // Sin zona de amenaza conocida se buscan puntos para inundación: los avisos de esta vista son por arroyos.
  const tipo = a.exposicion?.amenaza_tipo ?? "inundacion";
  // Naranja y rojo: lo más útil es saber a dónde ir. El resto: qué hacer. La otra acción queda como fila.
  const urgente = a.estado === "naranja" || a.estado === "rojo";
  const principal = urgente ? { texto: "¿A dónde ir?", icono: ICONOS_WIDGET.ir, hoja: "ir" as Hoja }
    : { texto: "Qué hacer", icono: ICONOS_WIDGET.hacer, hoja: "guia" as Hoja };
  const filas: { k: string; icono: React.ReactNode; nombre: string; detalle: string; onClick: () => void }[] = [];
  if (alerta) filas.push({ k: "alerta", icono: ICONOS_WIDGET.campana, nombre: alerta.titulo, detalle: alerta.detalle, onClick: alerta.onAbrir });
  filas.push(urgente
    ? { k: "guia", icono: ICONOS_WIDGET.hacer, nombre: "Qué hacer", detalle: "Pasos para cuidarte", onClick: () => setVer("guia") }
    : { k: "ir", icono: ICONOS_WIDGET.ir, nombre: "¿A dónde ir?", detalle: "Puntos seguros cerca", onClick: () => setVer("ir") });
  filas.push({ k: "lluvia", icono: ICONOS_WIDGET.lluvia, nombre: "Lluvia que viene", detalle: resumenLluvia(a), onClick: () => setVer("lluvia") });
  filas.push({ k: "zona", icono: ICONOS_WIDGET.exposicion, nombre: "Tu zona", detalle: resumenZona(a), onClick: () => setVer("zona") });
  const cerrar = () => setVer(null);
  return (
    <>
      <BloqueEstado a={a} simulacion={simulacion} actualizado={actualizado} />
      <button type="button" className="tp-button-primary" onClick={() => setVer(principal.hoja)}>
        {principal.icono}<span>{principal.texto}</span>
      </button>
      {/* Tarjeta de vidrio con 3 filas como máximo (guía §1 y §5). Con alerta, «Tu zona» pasa a la hoja de lluvia. */}
      <ul className="cz-lista tp-glass" aria-label="Más sobre tu lugar">
        {filas.slice(0, 3).map((f) => (
          <li key={f.k}>
            <button type="button" className="cz-fila" onClick={f.onClick}>
              <span className="cz-fila-icono">{f.icono}</span>
              <span className="cz-fila-texto"><b>{f.nombre}</b><small>{f.detalle}</small></span>
              <Chevron />
            </button>
          </li>
        ))}
      </ul>

      {ver === "guia" && (
        <Detalle titulo="Qué hacer" onCerrar={cerrar}>
          <p className="accion">{a.accion}</p>
          {a.estado !== "verde" && <p>{a.motivo}{a.ventana && ` Según el pronóstico, ${a.ventana.texto.replace(/\.$/, "")}.`}</p>}
          {a.alerta_oficial && (
            <p>{a.alerta_oficial.simulada && <span className="cz-sim">Simulación · </span>}
              <b>{a.alerta_oficial.emisor}:</b> {a.alerta_oficial.texto} Alcance: {a.alerta_oficial.alcance}.</p>
          )}
          <Pasos lista={a.recomendaciones} />
          <button className="tp-button-text" onClick={() => setVer("facil")}>{ICONOS_WIDGET.chispa}Explícamelo fácil</button>
        </Detalle>
      )}
      {ver === "ir" && (
        <Detalle titulo="¿A dónde ir?" onCerrar={cerrar}>
          <PuntosAyuda origen={{ lat: l.lat, lon: l.lon, tipo }} titulo={`Puntos seguros cerca de ${l.nombre}`}
            onIr={onIr ? (p) => {
              cerrar();
              onIr(p);
            } : undefined} />
        </Detalle>
      )}
      {ver === "facil" && (
        <Detalle titulo="En palabras sencillas" onCerrar={cerrar}>
          <div className="narrador-clima">
            <Narracion auto clave={`${clave}:${a.estado}:${a.motivo}`} pedir={() => api.explicarAviso(l)}
              etiqueta="Explícamelo fácil (QVAC)" titulo="En palabras sencillas" />
          </div>
        </Detalle>
      )}
      {ver === "lluvia" && (
        <Detalle titulo="Lluvia que viene" onCerrar={cerrar}>
          <DetalleLluvia key={a.id} a={a} errorPronostico={errorPronostico} onZona={() => setVer("zona")} />
        </Detalle>
      )}
      {ver === "zona" && (
        <Detalle titulo="Tu zona" onCerrar={cerrar}>
          <DetalleZona a={a} onRiesgo={() => { cerrar(); onRiesgo(); }} />
        </Detalle>
      )}
    </>
  );
}

/** Primer uso (guía §5, «Bienvenida»): logo, titular con la última palabra en degradado, texto corto y dos botones. */
export function Bienvenida({ onAgregar }: { onAgregar: () => void }) {
  const [como, setComo] = useState(false);
  return (
    <section className="cz-bienvenida">
      <div className="cz-logo"><Logo tam={56} /><span>Barranquilla<br />Previene</span></div>
      <h1 className="cz-titular">Anticipa, infórmate y <span className="cz-degradado">protégete</span></h1>
      <p className="cz-bv-texto">Guarda tus lugares. Revisamos la lluvia y te decimos qué hacer.</p>
      <div className="cz-bv-botones">
        <button className="tp-button-primary" onClick={onAgregar}>Agregar mi primer lugar</button>
        <button className="tp-button-secondary" onClick={() => setComo(true)}>¿Cómo funciona?</button>
      </div>
      <p className="cz-privacidad">{ICONOS_WIDGET.candado}Tus lugares se guardan solo en este celular.</p>
      {como && (
        <Detalle titulo="¿Cómo funciona?" onCerrar={() => setComo(false)}>
          <Pasos lista={[
            "Registra tu casa, tu trabajo o el colegio.",
            "La app revisa la lluvia en tu sector y aguas arriba de los arroyos.",
            "Si la situación cambia, te avisa y te dice qué hacer.",
          ]} />
        </Detalle>
      )}
    </section>
  );
}
