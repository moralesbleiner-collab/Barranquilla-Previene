/** Cierre estándar de hojas, tarjetas y paneles: botón ×, tecla Escape (cierra lo último que se abrió) y deslizar
 *  hacia abajo en las hojas inferiores del celular. */
import { useEffect, useRef } from "react";

/** Botón circular × (32 px visibles, 40 px de área táctil). */
export function BotonCerrar({ onClick, etiqueta = "Cerrar", className = "" }: {
  onClick: () => void; etiqueta?: string; className?: string;
}) {
  return (
    <button type="button" className={`btn-cerrar ${className}`.trim()} onClick={onClick} aria-label={etiqueta} title={etiqueta}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
    </button>
  );
}

// --- Escape: una pila global, el último en abrirse es el primero en cerrarse --------------------------------------
const pila: { cerrar: () => void }[] = [];
let escuchando = false;

function alTeclado(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.defaultPrevented || !pila.length) return;
  // En un buscador con texto, Escape primero borra el texto (comportamiento nativo).
  const t = e.target as HTMLInputElement | null;
  if (t?.tagName === "INPUT" && t.type === "search" && t.value) return;
  e.preventDefault();
  pila[pila.length - 1].cerrar();
}

export function useEscape(activo: boolean, cerrar: () => void) {
  const ref = useRef(cerrar);
  ref.current = cerrar;
  useEffect(() => {
    if (!activo) return;
    const entrada = { cerrar: () => ref.current() };
    pila.push(entrada);
    if (!escuchando) {
      window.addEventListener("keydown", alTeclado);
      escuchando = true;
    }
    return () => {
      const i = pila.indexOf(entrada);
      if (i >= 0) pila.splice(i, 1);
    };
  }, [activo]);
}

// --- Deslizar hacia abajo para cerrar (pantallas táctiles) -------------------------------------------------------
const UMBRAL_PX = 60;

/** Props para la hoja: arrastrarla más de 60 px hacia abajo la cierra; menos, vuelve a su sitio. No interfiere con el
 *  desplazamiento del contenido (solo arrastra si lo que se toca ya está arriba del todo) ni con los campos de texto.
 *  Usa la propiedad CSS `translate`, así no pisa el `transform` con que se posiciona la hoja. */
export function useDeslizarParaCerrar(cerrar: () => void) {
  const ref = useRef(cerrar);
  ref.current = cerrar;
  const g = useRef<{ x: number; y: number; dy: number; arrastrando: boolean; descartado: boolean } | null>(null);

  const alEmpezar = (e: React.TouchEvent<HTMLElement>) => {
    const objetivo = e.target as HTMLElement;
    const hoja = e.currentTarget;
    if (e.touches.length !== 1 || objetivo.closest("input, textarea, select, [data-sin-deslizar]")) return;
    // Si algún contenedor entre el dedo y la hoja está desplazado, el gesto es para hacer scroll.
    for (let n: HTMLElement | null = objetivo; n && n !== hoja.parentElement; n = n.parentElement) {
      if (n.scrollTop > 0) return;
    }
    g.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dy: 0, arrastrando: false, descartado: false };
  };

  const alMover = (e: React.TouchEvent<HTMLElement>) => {
    const s = g.current;
    if (!s || s.descartado) return;
    const dx = e.touches[0].clientX - s.x;
    const dy = e.touches[0].clientY - s.y;
    if (!s.arrastrando) {
      if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
        s.descartado = true;
        return;
      }
      s.arrastrando = true;
    }
    s.dy = Math.max(0, dy);
    const hoja = e.currentTarget;
    hoja.style.transition = "none";
    hoja.style.translate = `0 ${s.dy}px`;
  };

  const alSoltar = (e: React.TouchEvent<HTMLElement>) => {
    const s = g.current;
    g.current = null;
    if (!s?.arrastrando) return;
    const hoja = e.currentTarget;
    hoja.style.transition = "translate .2s ease, opacity .2s ease";
    if (s.dy > UMBRAL_PX) {
      hoja.style.translate = "0 110%";
      hoja.style.opacity = "0";
      window.setTimeout(() => ref.current(), 180);
    } else {
      hoja.style.translate = "";
    }
  };

  return { onTouchStart: alEmpezar, onTouchMove: alMover, onTouchEnd: alSoltar, onTouchCancel: alSoltar };
}
