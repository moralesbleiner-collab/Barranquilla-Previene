import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Aviso, EstadoAviso, Evaluacion, LugarGuardado } from "../tipos";

const CLAVE_LUGARES = "previene.lugares";
const CLAVE_ULTIMOS = "previene.ultimos-estados";
export const MAX_LUGARES = 10;
const CADA_MS = 60_000; // vuelve a evaluar cada minuto mientras la app está abierta

const ORDEN: EstadoAviso[] = ["verde", "amarillo", "naranja", "rojo"];
export const rango = (e: EstadoAviso) => ORDEN.indexOf(e);

function leer<T>(clave: string, defecto: T): T {
  try {
    const v = localStorage.getItem(clave);
    return v ? (JSON.parse(v) as T) : defecto;
  } catch {
    return defecto;
  }
}

/** Mis lugares: viven solo en este celular. El servidor los recibe para evaluarlos y no los guarda. */
export function useLugares() {
  const [lugares, setLugares] = useState<LugarGuardado[]>(() => leer(CLAVE_LUGARES, []));
  useEffect(() => {
    localStorage.setItem(CLAVE_LUGARES, JSON.stringify(lugares));
  }, [lugares]);
  const agregar = useCallback((l: Omit<LugarGuardado, "id">) => {
    const nuevo = { ...l, id: `l${Date.now().toString(36)}` };
    setLugares((ls) => [...ls, nuevo].slice(-MAX_LUGARES));
    return nuevo;
  }, []);
  const quitar = useCallback((id: string) => setLugares((ls) => ls.filter((l) => l.id !== id)), []);
  const renombrar = useCallback((id: string, nombre: string) =>
    setLugares((ls) => ls.map((l) => (l.id === id ? { ...l, nombre } : l))), []);
  return { lugares, agregar, quitar, renombrar };
}

// --- Notificaciones ----------------------------------------------------------------------------------------------

export async function registrarServiceWorker() {
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("/sw.js");
    } catch {
      /* sin service worker: solo avisos dentro de la app */
    }
  }
}

export const notificacionesPosibles = () => "Notification" in window && window.isSecureContext;

export async function notificar(titulo: string, cuerpo: string, etiqueta: string) {
  if (!notificacionesPosibles() || Notification.permission !== "granted") return false;
  const opciones = { body: cuerpo, tag: etiqueta, icon: "/icono.svg", badge: "/icono.svg" };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(titulo, opciones);
    else new Notification(titulo, opciones);
    return true;
  } catch {
    return false;
  }
}

/**
 * Evalúa los lugares cada minuto. Si un lugar sube de nivel (por ejemplo, de amarillo a naranja), avisa:
 * con una notificación del sistema si hay permiso y, siempre, con un cartel dentro de la app.
 * Repetir el mismo estado no vuelve a avisar; una escalada sí.
 */
export function useAvisos(lugares: LugarGuardado[]) {
  const [evaluacion, setEvaluacion] = useState<Evaluacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [cartel, setCartel] = useState<Aviso | null>(null);
  const ultimos = useRef<Record<string, EstadoAviso>>(leer(CLAVE_ULTIMOS, {}));

  const evaluar = useCallback(async () => {
    if (!lugares.length) {
      setEvaluacion(null);
      return;
    }
    setCargando(true);
    try {
      const ev = await api.evaluar(lugares);
      setEvaluacion(ev);
      setError(null);
      for (const a of ev.avisos) {
        const antes = a.id ? ultimos.current[a.id] : undefined;
        if (a.id && antes && rango(a.estado) > rango(antes) && rango(a.estado) >= 1) {
          setCartel(a);
          const sim = ev.escenario ? "[SIMULACIÓN] " : "";
          notificar(`${sim}${a.color} — ${a.titulo} | ${a.nombre}`, `${a.motivo} ${a.accion}`, `aviso-${a.id}`);
        }
        if (a.id) ultimos.current[a.id] = a.estado;
      }
      localStorage.setItem(CLAVE_ULTIMOS, JSON.stringify(ultimos.current));
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setCargando(false);
    }
  }, [lugares]);

  useEffect(() => {
    evaluar();
    const t = setInterval(evaluar, CADA_MS);
    const alVolver = () => document.visibilityState === "visible" && evaluar();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [evaluar]);

  return { evaluacion, error, cargando, cartel, cerrarCartel: () => setCartel(null), evaluar };
}
