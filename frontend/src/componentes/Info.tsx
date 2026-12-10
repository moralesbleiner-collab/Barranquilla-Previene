/** Botón «?» que muestra una explicación corta solo cuando se pide (así la vista no se llena de texto).
 * La ventana se ubica sobre la pantalla (position: fixed), así no la recorta ni desborda el panel que la contiene. */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import "./info.css";

const ANCHO = 300;

export default function Info({ children, etiqueta = "¿Qué significa?", lado = "abajo" }: {
  children: ReactNode; etiqueta?: string; lado?: "abajo" | "arriba";
}) {
  const [abierto, setAbierto] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; ancho: number } | null>(null);
  const caja = useRef<HTMLSpanElement>(null);
  const boton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!abierto || !boton.current) return;
    const r = boton.current.getBoundingClientRect();
    const ancho = Math.min(ANCHO, window.innerWidth - 16);
    const left = Math.min(Math.max(8, r.left + r.width / 2 - ancho / 2), window.innerWidth - ancho - 8);
    const arriba = lado === "arriba" || r.bottom + 160 > window.innerHeight;
    setPos(arriba ? { left, bottom: window.innerHeight - r.top + 6, ancho } : { left, top: r.bottom + 6, ancho });
  }, [abierto, lado]);

  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => { if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false); };
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") setAbierto(false); };
    const cerrar = () => setAbierto(false);
    document.addEventListener("pointerdown", fuera);
    document.addEventListener("keydown", tecla);
    window.addEventListener("resize", cerrar);
    window.addEventListener("scroll", cerrar, true);
    return () => {
      document.removeEventListener("pointerdown", fuera);
      document.removeEventListener("keydown", tecla);
      window.removeEventListener("resize", cerrar);
      window.removeEventListener("scroll", cerrar, true);
    };
  }, [abierto]);

  return (
    <span className="info" ref={caja}>
      <button ref={boton} type="button" className={`info-btn${abierto ? " activo" : ""}`} aria-expanded={abierto}
        aria-label={etiqueta} onClick={(e) => { e.stopPropagation(); setAbierto(!abierto); }}>?</button>
      {abierto && pos && (
        <span role="note" className="info-pop"
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.ancho }}>{children}</span>
      )}
    </span>
  );
}
