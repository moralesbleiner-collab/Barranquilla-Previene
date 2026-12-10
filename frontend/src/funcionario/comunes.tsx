import { useState, type CSSProperties, type ReactNode } from "react";
import { num } from "../api";
import { AGUA, COLOR_AMENAZA, COLOR_NIVEL, IconoAmenaza, TRAZO_TIPO } from "../componentes/Mapa";
import type { Medida, Nivel } from "../tipos";
import { NOMBRE_MEDIDA, NOMBRE_NIVEL, NOMBRE_TIPO, NIVELES, TIPOS } from "../tipos";

/** Forma además del color: triángulo = crítico, círculo con «!» = alto, círculo a medias = medio, visto = bajo. */
export function IconoNivel({ nivel }: { nivel: Nivel }) {
  const p = { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (nivel === "critico") return <svg {...p}><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4M12 17.2h.01" /></svg>;
  if (nivel === "alto") return <svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>;
  if (nivel === "medio") return <svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" /></svg>;
  return <svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
}

/** Nivel con forma, color y texto (nunca solo color): la forma va en un disco del color del nivel, la palabra en tinta. */
export function Chip({ nivel, puntaje }: { nivel: Nivel | "reubicado"; puntaje?: number }) {
  if (nivel === "reubicado") return <span className="chip-n chip-reubicado">Reubicado</span>;
  return (
    <span className={`chip-n n-${nivel}`} style={{ "--c": COLOR_NIVEL[nivel] } as CSSProperties}>
      <i style={{ background: COLOR_NIVEL[nivel] }}><IconoNivel nivel={nivel} /></i>
      <span className="chip-nombre">{NOMBRE_NIVEL[nivel]}</span>
      {puntaje !== undefined && <><span className="chip-sep"> · </span><span className="chip-puntaje">{num(puntaje)}</span></>}
    </span>
  );
}

/** Leyenda flotante del mapa; en celular se pliega en una píldora «Leyenda» abajo a la izquierda. */
export function LeyendaMapa({ children }: { children: ReactNode }) {
  // Plegable en todos los tamaños: abierta al entrar en escritorio, cerrada en el celular (tapa el mapa).
  const [abierta, setAbierta] = useState(() => typeof window === "undefined" || window.matchMedia("(min-width: 701px)").matches);
  return (
    <div className={`leyenda-mapa${abierta ? " abierta" : ""}`}>
      <button type="button" className="leyenda-boton" aria-expanded={abierta} onClick={() => setAbierta((a) => !a)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M4 6h16M4 12h16M4 18h10" /></svg>
        Leyenda
        <svg className="leyenda-flecha" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 15 6-6 6 6" /></svg>
      </button>
      <div className="leyenda-contenido">{children}</div>
    </div>
  );
}

/** Píldora de medida con una sola palabra (Mitigar, Reubicar, Vigilar, Comunicar); el nombre completo queda en el título. */
const CORTO_MEDIDA: Record<Medida, string> = { mitigar: "Mitigar", reubicar: "Reubicar", vigilar: "Vigilar", comunicar: "Comunicar" };
export function ChipMedida({ medida }: { medida: Medida }) {
  return <span className={`chip-medida m-${medida}`} title={NOMBRE_MEDIDA[medida]}>{CORTO_MEDIDA[medida]}</span>;
}

export function Cifra({ valor, rotulo, detalle, tono, titulo }: { valor: ReactNode; rotulo: string; detalle?: ReactNode;
  tono?: "bueno" | "malo"; titulo?: string }) {
  return (
    <div className={`kpi${tono ? ` kpi-${tono}` : ""}`} title={titulo}>
      <div className="kpi-valor">{valor}</div>
      <div className="kpi-rotulo">{rotulo}</div>
      {detalle && <div className="kpi-detalle">{detalle}</div>}
    </div>
  );
}

export function Leyenda() {
  return (
    <div className="leyenda-niveles">
      {NIVELES.map((n) => (
        <span key={n} className="leyenda-item">
          <svg width="14" height="14" aria-hidden><circle cx="7" cy="7" r="6" fill={COLOR_NIVEL[n]} stroke="#0C2545" strokeWidth="1.5" /></svg>
          {NOMBRE_NIVEL[n]}
        </span>
      ))}
    </div>
  );
}

/** Tipos de amenaza: color del polígono y trazo (nunca solo color). */
export function LeyendaAmenazas() {
  return (
    <div className="leyenda-niveles">
      {TIPOS.map((t) => (
        <span key={t} className="leyenda-item">
          <svg width="22" height="12" aria-hidden>
            <rect x="1" y="1" width="20" height="10" rx="3" fill={COLOR_AMENAZA[t]} fillOpacity=".2" stroke={COLOR_AMENAZA[t]}
              strokeWidth="1.6" strokeDasharray={TRAZO_TIPO[t]?.replace(" ", ",")} />
          </svg>
          <IconoAmenaza tipo={t} tam={15} />
          {NOMBRE_TIPO[t]}
        </span>
      ))}
      <span className="leyenda-item">
        <svg width="22" height="12" aria-hidden><line x1="1" y1="6" x2="21" y2="6" stroke={AGUA} strokeWidth="2" /></svg>
        Cauce
      </span>
    </div>
  );
}

/** Flecha antes → después con el cambio resaltado. */
export function Cambio({ antes, despues, formato = (x: number) => num(x) }: { antes: number; despues: number;
  formato?: (x: number) => string }) {
  return (
    <span className="cambio">
      {formato(antes)} <span aria-hidden>→</span> <b className={despues < antes ? "baja" : ""}>{formato(despues)}</b>
    </span>
  );
}

export const siNo = (v: boolean | null | undefined) => (v === null || v === undefined ? "sin dato" : v ? "sí" : "no");
