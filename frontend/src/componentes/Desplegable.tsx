import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface OpcionDesplegable {
  value: string;
  label: string;
  /** Texto secundario bajo la opción (65 % de blanco). */
  sub?: string;
  disabled?: boolean;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  options: OpcionDesplegable[];
  /** Texto del botón cuando el valor no coincide con ninguna opción. */
  placeholder?: string;
  ariaLabel?: string;
  /** Versión baja (32 px) para filas de listas. */
  compacto?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
}

const MARGEN = 8;
const ALTO_MAX = 320;

/** Desplegable propio (reemplaza a <select>): cápsula translúcida y menú de cristal de alto contraste.
 *  Se abre con clic, Enter, Espacio o flechas; flechas, Inicio/Fin y letras para moverse; Enter elige; Esc o clic
 *  fuera cierra. El menú se dibuja en <body> para que ningún panel con overflow o backdrop-filter lo recorte. */
export default function Desplegable({ value, onChange, options, placeholder = "Elegir…", ariaLabel, compacto, disabled,
  className, id }: Props) {
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; arriba: boolean; alto: number } | null>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLUListElement>(null);
  const base = useId();
  const elegida = options.find((o) => o.value === value);
  const habilitadas = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);

  const ubicar = () => {
    const r = boton.current?.getBoundingClientRect();
    if (!r) return;
    const abajo = window.innerHeight - r.bottom - MARGEN;
    const arriba = r.top - MARGEN;
    const haciaArriba = abajo < Math.min(ALTO_MAX, 200) && arriba > abajo;
    const width = Math.min(Math.max(r.width, 220), window.innerWidth - 2 * MARGEN);
    const left = Math.min(Math.max(MARGEN, r.left), window.innerWidth - width - MARGEN);
    setPos({ left, width, arriba: haciaArriba, top: haciaArriba ? r.top - 6 : r.bottom + 6,
      alto: Math.min(ALTO_MAX, (haciaArriba ? arriba : abajo) - 6) });
  };

  const abrir = (indice?: number) => {
    if (disabled) return;
    ubicar();
    const actual = options.findIndex((o) => o.value === value && !o.disabled);
    setActivo(indice ?? (actual >= 0 ? actual : habilitadas[0] ?? -1));
    setAbierto(true);
  };
  const cerrar = (enfocar = true) => {
    setAbierto(false);
    if (enfocar) boton.current?.focus();
  };
  const elegir = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    if (o.value !== value) onChange(o.value);
    cerrar();
  };

  useLayoutEffect(() => {
    if (!abierto) return;
    lista.current?.focus({ preventScroll: true });
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return;
    // El menú es el contenedor redondeado (padre de la lista); el evento resize llega con window como objetivo.
    const dentro = (t: EventTarget | null) =>
      t instanceof Node && (!!boton.current?.contains(t) || !!lista.current?.parentElement?.contains(t));
    const fuera = (e: MouseEvent | TouchEvent) => {
      if (!dentro(e.target)) cerrar(false);
    };
    const mover = (e: Event) => {
      if (!(e.target instanceof Node && lista.current?.parentElement?.contains(e.target))) ubicar();
    };
    document.addEventListener("mousedown", fuera);
    document.addEventListener("touchstart", fuera);
    window.addEventListener("resize", mover);
    window.addEventListener("scroll", mover, true);
    return () => {
      document.removeEventListener("mousedown", fuera);
      document.removeEventListener("touchstart", fuera);
      window.removeEventListener("resize", mover);
      window.removeEventListener("scroll", mover, true);
    };
  }, [abierto]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mantiene visible la opción activa al moverse con el teclado.
  useEffect(() => {
    if (abierto && activo >= 0) document.getElementById(`${base}-op-${activo}`)?.scrollIntoView({ block: "nearest" });
  }, [abierto, activo, base]);

  const paso = (dir: 1 | -1) => {
    const k = habilitadas.indexOf(activo);
    const sig = k < 0 ? habilitadas[0] : habilitadas[Math.min(habilitadas.length - 1, Math.max(0, k + dir))];
    if (sig !== undefined) setActivo(sig);
  };
  const buscarLetra = (letra: string) => {
    const l = letra.toLowerCase();
    const orden = [...habilitadas.filter((i) => i > activo), ...habilitadas.filter((i) => i <= activo)];
    const hallada = orden.find((i) => options[i].label.trim().toLowerCase().startsWith(l));
    if (hallada !== undefined) setActivo(hallada);
  };

  const teclaBoton = (e: KeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
      e.preventDefault();
      abrir();
    }
  };
  const teclaLista = (e: KeyboardEvent) => {
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); paso(1); break;
      case "ArrowUp": e.preventDefault(); paso(-1); break;
      case "Home": e.preventDefault(); setActivo(habilitadas[0] ?? -1); break;
      case "End": e.preventDefault(); setActivo(habilitadas[habilitadas.length - 1] ?? -1); break;
      case "Enter": case " ": e.preventDefault(); elegir(activo); break;
      case "Escape": e.preventDefault(); e.stopPropagation(); cerrar(); break;
      case "Tab": cerrar(false); break;
      default:
        if (e.key.length === 1 && /\S/.test(e.key)) buscarLetra(e.key);
    }
  };

  return (
    <>
      <button ref={boton} type="button" id={id} className={`desplegable${compacto ? " compacto" : ""}${abierto ? " abierto" : ""}${className ? ` ${className}` : ""}`}
        aria-haspopup="listbox" aria-expanded={abierto} aria-label={ariaLabel ? `${ariaLabel}: ${elegida?.label ?? placeholder}` : undefined}
        disabled={disabled} onKeyDown={teclaBoton}
        onClick={(e) => {
          e.stopPropagation();
          if (abierto) cerrar();
          else abrir();
        }}>
        <span className={`desp-valor${elegida ? "" : " vacio"}`}>{elegida?.label ?? placeholder}</span>
        <svg className="desp-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {abierto && pos && createPortal(
        // El contorno redondeado recorta; la lista de adentro es la que desplaza (la barra no toca las esquinas).
        <div className={`desp-menu${pos.arriba ? " arriba" : ""}`} onClick={(e) => e.stopPropagation()}
          style={{ left: pos.left, width: pos.width, maxHeight: pos.alto,
            ...(pos.arriba ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}>
        <ul ref={lista} role="listbox" tabIndex={-1} aria-label={ariaLabel} className="desp-lista"
          aria-activedescendant={activo >= 0 ? `${base}-op-${activo}` : undefined} onKeyDown={teclaLista}>
          {options.map((o, i): ReactNode => (
            <li key={`${o.value}-${i}`} id={`${base}-op-${i}`} role="option" aria-selected={o.value === value}
              aria-disabled={o.disabled || undefined}
              className={`desp-opcion${i === activo ? " activa" : ""}${o.value === value ? " elegida" : ""}${o.disabled ? " deshabilitada" : ""}`}
              onMouseEnter={() => !o.disabled && setActivo(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(i)}>
              <span className="desp-texto">
                <span>{o.label}</span>
                {o.sub && <small>{o.sub}</small>}
              </span>
              {o.value === value && (
                <svg className="desp-check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              )}
            </li>
          ))}
        </ul>
        </div>,
        document.body,
      )}
    </>
  );
}
