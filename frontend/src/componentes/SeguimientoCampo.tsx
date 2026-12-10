/** Piezas del seguimiento en campo que comparten la alcaldía (solo lectura) y el equipo de campo. */
import { useEffect, useState } from "react";
import { api, fechaHora, num } from "../api";
import type { EstadoPlanCampo, EstadoTarea, HistorialCampo, ResumenCampo } from "../tipos";
import "../campo/campo.css"; // estados, avance e historial: los usan la alcaldía y campo

export const NOMBRE_ESTADO_TAREA: Record<EstadoTarea, string> = {
  pendiente: "Pendiente", en_curso: "En curso", hecha: "Hecha", bloqueada: "Bloqueada",
};
export const ORDEN_ESTADOS: EstadoTarea[] = ["pendiente", "en_curso", "hecha", "bloqueada"];
const NOMBRE_ESTADO_PLAN: Record<EstadoPlanCampo, string> = {
  por_iniciar: "Por iniciar", en_ejecucion: "En ejecución", con_bloqueos: "Con bloqueos", terminado: "Terminado",
};

/** El estado siempre va escrito: el color solo acompaña. */
export function ChipTarea({ estado }: { estado: EstadoTarea | "enviado" }) {
  return <span className={`chip-tarea t-${estado}`}>{estado === "enviado" ? "Enviado" : NOMBRE_ESTADO_TAREA[estado]}</span>;
}

export function ChipPlanCampo({ estado }: { estado: EstadoPlanCampo }) {
  return <span className={`chip-tarea p-${estado}`}>{NOMBRE_ESTADO_PLAN[estado]}</span>;
}

/** Avance del plan: acciones hechas sobre el total, con el conteo por estado escrito. */
export function Avance({ r }: { r: ResumenCampo }) {
  const pct = r.total ? (100 * r.conteo.hecha) / r.total : 0;
  return (
    <div className="avance-campo">
      <div className="ac-barra" role="progressbar" aria-valuemin={0} aria-valuemax={r.total} aria-valuenow={r.conteo.hecha}
        aria-label={`${r.conteo.hecha} de ${r.total} acciones hechas`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="ac-texto">
        <b>{num(r.conteo.hecha)} de {num(r.total)}</b> acciones hechas
        {r.conteo.en_curso > 0 && ` · ${num(r.conteo.en_curso)} en curso`}
        {r.conteo.bloqueada > 0 && ` · ${num(r.conteo.bloqueada)} bloqueada${r.conteo.bloqueada > 1 ? "s" : ""}`}
      </p>
    </div>
  );
}

/** Fotos de evidencia de una acción (ruta protegida: se cargan con el token, sin metadatos). */
export function FotosTarea({ id, n }: { id: number; n: number }) {
  const [urls, setUrls] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    const hechas: string[] = [];
    Promise.all(Array.from({ length: n }, (_, i) => api.fotoTarea(id, i + 1)))
      .then((u) => { hechas.push(...u); if (vivo) setUrls(u); })
      .catch((x) => vivo && setError(String(x.message ?? x)));
    return () => {
      vivo = false;
      hechas.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [id, n]);
  if (error) return <p className="nota error-suave">No se pudieron cargar las fotos: {error}</p>;
  if (!urls.length) return <p className="nota">Cargando fotos…</p>;
  return (
    <div className="fotos-bandeja">
      {urls.map((u, i) => (
        <a key={u} href={u} target="_blank" rel="noreferrer" title="Abrir en grande">
          <img src={u} alt={`Foto ${i + 1} de evidencia`} />
        </a>
      ))}
    </div>
  );
}

export function Historial({ items }: { items: HistorialCampo[] }) {
  if (!items.length) return <p className="nota">Sin cambios todavía.</p>;
  return (
    <ol className="historial-campo">
      {items.map((h) => (
        <li key={h.id}>
          <div className="hc-cab"><ChipTarea estado={h.estado} /><span className="nota">{fechaHora(h.fecha)} · {h.por}</span></div>
          {h.texto && <p className="hc-accion">{h.texto}</p>}
          {h.nota && <p className="hc-nota">«{h.nota}»</p>}
          {h.fotos > 0 && <p className="nota">{h.fotos === 1 ? "1 foto" : `${h.fotos} fotos`} de evidencia</p>}
        </li>
      ))}
    </ol>
  );
}
