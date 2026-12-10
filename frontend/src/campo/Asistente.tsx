/** Asistente de campo: un chat para preguntar qué falta, qué hacer primero, o contar qué acción se terminó.
 * Nunca cambia nada solo: propone el cambio y la persona lo confirma con un botón. Pensado para el celular. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../api";
import {
  type AccionSugerida, type EsperaAsistente, hablarAsistente, type MensajeAsistente, type RespuestaAsistente,
} from "../api_asistente";
import { Grabadora, MAX_SEGUNDOS, vozPosible } from "../ciudadano/voz";
import "./asistente.css";

interface Burbuja {
  id: number;
  de: "yo" | "asistente";
  texto: string;
  acciones?: AccionSugerida[];
  usadas?: boolean;        // ya se eligió un botón de esta burbuja (confirmar o cancelar no se repiten)
  error?: boolean;
  porQvac?: boolean;
}

const INICIALES: AccionSugerida[] = [
  { tipo: "preguntar", etiqueta: "¿Qué me falta?", texto: "¿Qué me falta?" },
  { tipo: "preguntar", etiqueta: "¿Qué hago primero?", texto: "¿Qué hago primero?" },
  { tipo: "preguntar", etiqueta: "Resumen de mi avance", texto: "Resumen de mi avance" },
];

let siguienteId = 1;
const nueva = (b: Omit<Burbuja, "id">): Burbuja => ({ ...b, id: siguienteId++ });

export default function Asistente({ zona, onCambio }: { zona?: string; onCambio?: () => void }) {
  const [burbujas, setBurbujas] = useState<Burbuja[]>(() => [nueva({
    de: "asistente",
    texto: "Hola. Pregúntame qué te falta o qué hacer primero, o cuéntame qué acción terminaste " +
      "(por ejemplo: «la 3 hecha: limpiamos el cauce»). Antes de cambiar algo te pido confirmar.",
    acciones: INICIALES,
  })]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  // Botón flotante: el chat se abre encima de la vista y al cerrarlo la conversación se conserva.
  const [abierto, setAbierto] = useState(false);
  const [ctx, setCtx] = useState<{ zona: string | null; tarea_id: number | null; espera: EsperaAsistente | null }>(
    { zona: zona ?? null, tarea_id: null, espera: null });
  const lista = useRef<HTMLOListElement>(null);
  const entrada = useRef<HTMLInputElement>(null);

  // Al abrir otra zona en la vista, la conversación sigue sobre esa zona.
  useEffect(() => {
    setCtx({ zona: zona ?? null, tarea_id: null, espera: null });
  }, [zona]);

  // Solo se desplaza la lista de mensajes (no la página).
  useEffect(() => {
    const l = lista.current;
    if (l) l.scrollTo({ top: l.scrollHeight, behavior: "smooth" });
  }, [burbujas, enviando, abierto]);

  useEffect(() => {
    if (!abierto) return;
    entrada.current?.focus({ preventScroll: true });
    const alTeclado = (e: KeyboardEvent) => { if (e.key === "Escape") setAbierto(false); };
    window.addEventListener("keydown", alTeclado);
    return () => window.removeEventListener("keydown", alTeclado);
  }, [abierto]);

  const agregar = (...bs: Omit<Burbuja, "id">[]) => setBurbujas((xs) => [...xs, ...bs.map(nueva)]);
  const marcarUsada = (id: number) => setBurbujas((xs) => xs.map((b) => (b.id === id ? { ...b, usadas: true } : b)));

  const recibir = (r: RespuestaAsistente) => {
    agregar({ de: "asistente", texto: r.respuesta, acciones: r.acciones_sugeridas, porQvac: r.interpretado_por === "qvac" });
    setCtx((c) => ({ zona: r.zona ?? c.zona, tarea_id: r.tarea_id, espera: r.espera }));
    if (r.cambio_aplicado) onCambio?.();
  };

  const hablar = (m: MensajeAsistente, mio: string) => {
    agregar({ de: "yo", texto: mio });
    setEnviando(true);
    hablarAsistente(m).then(recibir)
      .catch((x) => agregar({ de: "asistente", texto: `No pude responder: ${x.message ?? x}`, error: true }))
      .finally(() => {
        setEnviando(false);
        entrada.current?.focus({ preventScroll: true });
      });
  };

  const enviar = (t: string) => {
    const limpio = t.trim();
    if (!limpio || enviando) return;
    setTexto("");
    hablar({ texto: limpio, zona: ctx.zona, tarea_id: ctx.tarea_id, espera: ctx.espera }, limpio);
  };

  const elegir = (b: Burbuja, a: AccionSugerida) => {
    if (enviando) return;
    if (a.tipo === "preguntar") {
      enviar(a.texto);
    } else if (a.tipo === "confirmar") {
      marcarUsada(b.id);
      hablar({ confirmar: a.confirmar }, a.etiqueta);
    } else {
      marcarUsada(b.id);
      setCtx((c) => ({ ...c, espera: null }));
      agregar({ de: "yo", texto: a.etiqueta }, { de: "asistente", texto: "Listo, no cambié nada." });
    }
  };

  const alEnviar = (e: FormEvent) => {
    e.preventDefault();
    enviar(texto);
  };

  const voz = useDictado((t) => {
    setTexto((x) => (x ? `${x} ${t}` : t));
    entrada.current?.focus();
  });

  if (!abierto) {
    return (
      <button type="button" className="as-flotante" onClick={() => setAbierto(true)} aria-label="Abrir el asistente de campo">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" />
        </svg>
        <span>Asistente</span>
      </button>
    );
  }

  return (
    <section className="asistente" role="dialog" aria-label="Asistente de campo">
      <header className="as-cab">
        <div>
          <b>Asistente de campo</b>
          <span>{ctx.zona ? `Zona ${ctx.zona}` : "Todas tus zonas"}</span>
        </div>
        <button type="button" className="as-cerrar" onClick={() => setAbierto(false)} aria-label="Cerrar el asistente">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>
      <ol className="as-mensajes" ref={lista} aria-live="polite">
        {burbujas.map((b) => (
          <li key={b.id} className={`as-burbuja ${b.de === "yo" ? "as-yo" : "as-el"}${b.error ? " as-error" : ""}`}>
            <p>{b.texto}</p>
            {b.porQvac && <span className="as-meta">Entendido con QVAC</span>}
            {b.acciones && b.acciones.length > 0 && (
              <div className="as-acciones">
                {b.acciones.map((a, k) => (
                  <button key={k} type="button" disabled={enviando || (b.usadas && a.tipo !== "preguntar")}
                    className={a.tipo === "confirmar" ? "as-confirmar" : a.tipo === "cancelar" ? "as-cancelar" : "as-chip"}
                    onClick={() => elegir(b, a)}>{a.etiqueta}</button>
                ))}
              </div>
            )}
          </li>
        ))}
        {enviando && <li className="as-burbuja as-el as-escribiendo" aria-label="Escribiendo"><span /><span /><span /></li>}
      </ol>
      {voz.mensaje && <p className="as-aviso">{voz.mensaje}</p>}
      <form className="as-entrada" onSubmit={alEnviar}>
        <input ref={entrada} value={texto} maxLength={500} onChange={(e) => setTexto(e.target.value)}
          placeholder={ctx.espera ? (ctx.espera.estado === "hecha" ? "¿Qué se hizo?" : "¿Qué la está frenando?")
            : "Escribe aquí…"} aria-label="Mensaje para el asistente" enterKeyHint="send" />
        {voz.posible && (
          <button type="button" className={`as-mic${voz.fase === "grabando" ? " grabando" : ""}`}
            disabled={voz.fase === "transcribiendo" || enviando} onClick={voz.fase === "grabando" ? voz.parar : voz.empezar}
            aria-label={voz.fase === "grabando" ? `Detener (${voz.segundos} s)` : "Dictar"}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {voz.fase === "grabando" ? <rect x="7" y="7" width="10" height="10" rx="2" />
                : <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>}
            </svg>
          </button>
        )}
        <button className="as-enviar" disabled={!texto.trim() || enviando} aria-label="Enviar">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </button>
      </form>
    </section>
  );
}

/** Dictado con el mismo Whisper de QVAC que usa la vista ciudadana (el audio no se guarda). El texto queda en la
 * caja para revisarlo antes de enviarlo. */
function useDictado(alTexto: (t: string) => void) {
  const [fase, setFase] = useState<"listo" | "grabando" | "transcribiendo">("listo");
  const [segundos, setSegundos] = useState(0);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const grabadora = useRef<Grabadora | null>(null);
  const reloj = useRef<number | null>(null);

  const parar = async () => {
    if (reloj.current) window.clearInterval(reloj.current);
    reloj.current = null;
    const g = grabadora.current;
    grabadora.current = null;
    setFase("transcribiendo");
    setMensaje("Pasando el audio a texto…");
    const audio = g ? await g.detener().catch(() => null) : null;
    if (!audio) {
      setFase("listo");
      setMensaje("No se oyó tu voz. Habla cerca del celular y vuelve a intentarlo.");
      return;
    }
    api.transcribir(audio).then((r) => {
      if (!r.entendido || !r.texto_dictado) throw new Error("No se entendió el audio. Habla despacio o escribe.");
      alTexto(r.texto_dictado);
      setMensaje(r.datos_retirados ? `Se borraron ${r.datos_retirados} dato(s) personal(es) del dictado.` : null);
    }).catch((x) => setMensaje(String(x.message ?? x))).finally(() => setFase("listo"));
  };

  const empezar = async () => {
    setMensaje(null);
    try {
      const g = new Grabadora();
      await g.iniciar();
      grabadora.current = g;
      setSegundos(0);
      setFase("grabando");
      const ini = Date.now();
      reloj.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - ini) / 1000);
        setSegundos(s);
        if (s >= MAX_SEGUNDOS) parar();
      }, 250);
    } catch {
      setMensaje("No se pudo usar el micrófono. Revisa el permiso del navegador.");
    }
  };

  useEffect(() => () => {
    if (reloj.current) window.clearInterval(reloj.current);
    grabadora.current?.cancelar();
  }, []);

  return { posible: vozPosible(), fase, segundos, mensaje, empezar, parar };
}
