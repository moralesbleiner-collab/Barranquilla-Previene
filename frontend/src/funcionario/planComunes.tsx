/** Piezas de «Plan por zona»: menú desplegable y pestañas accesibles por teclado, hoja modal y cifras en millones. */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { num } from "../api";
import { BotonCerrar, useEscape } from "../componentes/cierre";

/** Millones de COP en formato colombiano: 849 · 9.722 · 2,8 (un decimal solo por debajo de 10 millones). */
export const millones = (cop: number) => {
  const m = cop / 1e6;
  if (m === 0) return "0";
  return m < 10 ? num(m, 1) : num(Math.round(m));
};

/** Cifra o «Sin dato» (nunca confunde un cero con un dato que falta). */
export const cifra = (n: number | null | undefined, f: (x: number) => string = (x) => num(x)) =>
  n === null || n === undefined || Number.isNaN(n) ? "Sin dato" : f(n);

export const plural = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;

export type ItemMenu = {
  texto: string;
  detalle?: string;
  onClick?: () => void;
  href?: string;
  /** Si trae texto, la opción se ve deshabilitada y ese texto dice por qué. */
  deshabilitado?: string | null;
};

/** Botón con menú (role=menu): flechas, Inicio/Fin, Escape y clic afuera lo cierran y devuelven el foco al botón. */
export function Menu({ etiqueta, items, className = "pildora", titulo }: {
  etiqueta: ReactNode; items: ItemMenu[]; className?: string; titulo?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const id = useId();
  const cerrar = (foco = true) => {
    setAbierto(false);
    if (foco) boton.current?.focus();
  };
  useEscape(abierto, () => cerrar());
  useEffect(() => {
    if (!abierto) return;
    lista.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const fuera = (e: MouseEvent) => {
      if (!lista.current?.contains(e.target as Node) && !boton.current?.contains(e.target as Node)) setAbierto(false);
    };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [abierto]);
  const mover = (e: React.KeyboardEvent) => {
    const els = [...(lista.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    const ir = (k: number) => { e.preventDefault(); els[(k + els.length) % els.length]?.focus(); };
    if (e.key === "ArrowDown") ir(i + 1);
    else if (e.key === "ArrowUp") ir(i - 1);
    else if (e.key === "Home") ir(0);
    else if (e.key === "End") ir(els.length - 1);
    else if (e.key === "Tab") setAbierto(false);
  };
  return (
    <div className="pz-menu">
      <button ref={boton} type="button" className={className} aria-haspopup="menu" aria-expanded={abierto}
        aria-controls={abierto ? id : undefined} title={titulo}
        onClick={() => setAbierto((a) => !a)}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setAbierto(true); } }}>
        {etiqueta}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {abierto && (
        <div ref={lista} id={id} className="pz-menu-lista" role="menu" onKeyDown={mover}>
          {items.map((it) => {
            const contenido = (<><span>{it.texto}</span>{(it.deshabilitado || it.detalle) && <small>{it.deshabilitado || it.detalle}</small>}</>);
            return it.href && !it.deshabilitado ? (
              <a key={it.texto} role="menuitem" tabIndex={-1} href={it.href} onClick={() => cerrar(false)}>{contenido}</a>
            ) : (
              <button key={it.texto} type="button" role="menuitem" tabIndex={-1} aria-disabled={Boolean(it.deshabilitado)}
                className={it.deshabilitado ? "deshabilitado" : ""}
                onClick={() => { if (it.deshabilitado) return; cerrar(); it.onClick?.(); }}>{contenido}</button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Pestañas (role=tablist) con foco itinerante: flechas izquierda/derecha, Inicio y Fin. */
export function Pestanas<T extends string>({ opciones, valor, onCambio, etiqueta, prefijo, className = "pz-pestanas" }: {
  opciones: [T, string][]; valor: T; onCambio: (v: T) => void; etiqueta: string; prefijo: string; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const tecla = (e: React.KeyboardEvent, i: number) => {
    const n = opciones.length;
    const k = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n
      : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (k < 0) return;
    e.preventDefault();
    onCambio(opciones[k][0]);
    ref.current?.querySelectorAll<HTMLElement>("[role=tab]")[k]?.focus();
  };
  return (
    <div ref={ref} className={className} role="tablist" aria-label={etiqueta}>
      {opciones.map(([k, t], i) => (
        <button key={k} type="button" role="tab" id={`${prefijo}-tab-${k}`} aria-controls={`${prefijo}-panel-${k}`}
          aria-selected={valor === k} tabIndex={valor === k ? 0 : -1} className={valor === k ? "activo" : ""}
          onClick={() => onCambio(k)} onKeyDown={(e) => tecla(e, i)}>{t}</button>
      ))}
    </div>
  );
}

/** Hoja modal del panel, fuera de los contenedores con desenfoque para quedar encima de todo. */
export function Modal({ titulo, onCerrar, children, ancho = false }: {
  titulo: string; onCerrar: () => void; children: ReactNode; ancho?: boolean;
}) {
  useEscape(true, onCerrar);
  return createPortal(
    <div className="modal-fondo" onClick={onCerrar}>
      <div className={`modal-panel${ancho ? " modal-ancho" : ""}`} role="dialog" aria-modal="true" aria-label={titulo}
        onClick={(e) => e.stopPropagation()}>
        <div className="ficha-cab"><h2>{titulo}</h2><BotonCerrar onClick={onCerrar} /></div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Panel que se abre con un botón (aria-expanded/aria-controls). Escape, con el foco en el botón o dentro del panel,
 * lo cierra y devuelve el foco al botón. Se maneja en el propio panel (no en la pila global) para no cerrar otro. */
export function usePanel(inicial = false) {
  const [abierto, setAbierto] = useState(inicial);
  const boton = useRef<HTMLButtonElement>(null);
  const id = useId();
  const cerrar = () => { setAbierto(false); boton.current?.focus(); };
  const tecla = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && abierto) { e.preventDefault(); e.stopPropagation(); cerrar(); }
  };
  return {
    abierto, setAbierto, cerrar, id,
    boton: { ref: boton, type: "button" as const, "aria-expanded": abierto, "aria-controls": id, onKeyDown: tecla,
      onClick: () => setAbierto((a) => !a) },
    panel: { id, onKeyDown: tecla },
  };
}

/** Nombre corto de una opción (el completo se abre en su detalle): primer tramo, sin cortar palabras. */
export const nombreCorto = (s: string, max = 36) => {
  if (s.length <= max) return s;
  const tramo = s.split(" + ")[0];
  if (tramo.length <= max) return `${tramo}…`;
  return `${tramo.slice(0, max).replace(/\s+\S*$/, "")}…`;
};
