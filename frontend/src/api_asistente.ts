/** API del asistente de campo (POST /api/campo/asistente). Usa el mismo token de sesión de campo que el resto de la
 * vista (`sesion` de api.ts). */
import { sesion } from "./api";
import type { EstadoTarea } from "./tipos";

/** Propuesta de cambio que la persona confirma: vuelve tal cual al servidor en `confirmar`. */
export interface PropuestaCambio {
  tarea_id: number;
  estado: EstadoTarea;
  nota: string;
  antes: EstadoTarea;
  actualizado_en: string;
}

export type AccionSugerida =
  | { tipo: "preguntar"; etiqueta: string; texto: string }
  | { tipo: "confirmar"; etiqueta: string; confirmar: PropuestaCambio }
  | { tipo: "cancelar"; etiqueta: string };

/** Lo que el asistente pidió para completar un cambio (la nota de «hecha» o el motivo de «bloqueada»). */
export interface EsperaAsistente {
  tarea_id: number;
  estado: "hecha" | "bloqueada";
}

export interface CambioAplicado {
  tarea_id: number;
  zona: string;
  numero: number;
  estado: EstadoTarea;
  estado_nombre: string;
  nota: string;
}

export interface RespuestaAsistente {
  respuesta: string;
  acciones_sugeridas: AccionSugerida[];
  cambio_aplicado: CambioAplicado | null;
  interpretado_por: "reglas" | "qvac";
  intencion: string;
  /** Contexto para la siguiente frase: la zona y la acción de las que se habla, y lo que se pidió. */
  zona: string | null;
  tarea_id: number | null;
  espera: EsperaAsistente | null;
}

export interface MensajeAsistente {
  texto?: string;
  zona?: string | null;
  tarea_id?: number | null;
  espera?: EsperaAsistente | null;
  confirmar?: PropuestaCambio;
}

export async function hablarAsistente(m: MensajeAsistente): Promise<RespuestaAsistente> {
  const t = sesion.token();
  const r = await fetch("/api/campo/asistente", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
    body: JSON.stringify(m),
  });
  if (!r.ok) {
    let detalle = `${r.status}`;
    try {
      const j = await r.json();
      if (typeof j.detail === "string") detalle = j.detail;
    } catch {
      /* sin cuerpo JSON */
    }
    throw new Error(detalle);
  }
  return r.json() as Promise<RespuestaAsistente>;
}
