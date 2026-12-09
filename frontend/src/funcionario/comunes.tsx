import type { ReactNode } from "react";
import { num } from "../api";
import { COLOR_NIVEL } from "../componentes/Mapa";
import type { Medida, Nivel } from "../tipos";
import { NOMBRE_MEDIDA, NOMBRE_NIVEL, NIVELES } from "../tipos";

/** Nivel con color y texto (nunca solo color). */
export function Chip({ nivel, puntaje }: { nivel: Nivel | "reubicado"; puntaje?: number }) {
  if (nivel === "reubicado") return <span className="chip-n chip-reubicado">Reubicado</span>;
  return (
    <span className={`chip-n n-${nivel}`}>
      <i style={{ background: COLOR_NIVEL[nivel] }} />
      {NOMBRE_NIVEL[nivel]}{puntaje !== undefined && ` · ${num(puntaje)}`}
    </span>
  );
}

export function ChipMedida({ medida }: { medida: Medida }) {
  return <span className={`chip-medida m-${medida}`}>{NOMBRE_MEDIDA[medida]}</span>;
}

export function Cifra({ valor, rotulo, detalle, tono }: { valor: ReactNode; rotulo: string; detalle?: ReactNode;
  tono?: "bueno" | "malo" }) {
  return (
    <div className={`kpi${tono ? ` kpi-${tono}` : ""}`}>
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
          <svg width="14" height="14" aria-hidden><circle cx="7" cy="7" r="6" fill={COLOR_NIVEL[n]} stroke="#fff" /></svg>
          {NOMBRE_NIVEL[n]}
        </span>
      ))}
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
