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

// --- Copia para el service worker ------------------------------------------------------------------------------
// El service worker no puede leer localStorage: los lugares y los últimos estados se copian en IndexedDB, en este
// mismo celular, para que al llegar un push los evalúe aunque la app esté cerrada.

function abrirKV(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open("previene", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}

export async function guardarKV(clave: string, valor: unknown) {
  try {
    const db = await abrirKV();
    await new Promise<void>((ok, mal) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(valor, clave);
      tx.oncomplete = () => ok();
      tx.onerror = () => mal(tx.error);
    });
    db.close();
  } catch {
    /* sin IndexedDB: los push no podrán evaluar los lugares */
  }
}

export async function leerKV<T>(clave: string): Promise<T | undefined> {
  try {
    const db = await abrirKV();
    const v = await new Promise<T | undefined>((ok, mal) => {
      const r = db.transaction("kv").objectStore("kv").get(clave);
      r.onsuccess = () => ok(r.result as T | undefined);
      r.onerror = () => mal(r.error);
    });
    db.close();
    return v;
  } catch {
    return undefined;
  }
}

/** Mis lugares: viven solo en este celular. El servidor los recibe para evaluarlos y no los guarda. */
export function useLugares() {
  const [lugares, setLugares] = useState<LugarGuardado[]>(() => leer(CLAVE_LUGARES, []));
  useEffect(() => {
    localStorage.setItem(CLAVE_LUGARES, JSON.stringify(lugares));
    guardarKV("lugares", lugares);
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
      // Si el service worker ya avisó de un cambio con la app cerrada, no se repite al abrirla.
      ultimos.current = { ...ultimos.current, ...((await leerKV<Record<string, EstadoAviso>>("ultimos")) ?? {}) };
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
      guardarKV("ultimos", ultimos.current);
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

// --- Notificaciones push (con la app cerrada) --------------------------------------------------------------------

const CLAVE_PUSH = "previene.push";
export const pushPosible = () =>
  notificacionesPosibles() && "serviceWorker" in navigator && "PushManager" in window;

function claveBinaria(b64: string) {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/**
 * Suscripción push sin teléfono: el navegador da una dirección anónima de notificación y el servidor guarda solo
 * esa dirección y las celdas de ~2 km de los lugares. Si cambian los lugares, se actualizan las celdas.
 */
export function usePush(lugares: LugarGuardado[]) {
  const [activo, setActivo] = useState(() => localStorage.getItem(CLAVE_PUSH) === "1");
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);

  const suscripcion = useCallback(async () => {
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }, []);

  const activar = useCallback(async () => {
    setOcupado(true);
    setMensaje(null);
    try {
      if (!lugares.length) throw new Error("Primero agrega al menos un lugar.");
      const permiso = await Notification.requestPermission();
      if (permiso !== "granted") throw new Error("El navegador no dio permiso para notificaciones.");
      const reg = await navigator.serviceWorker.ready;
      const { clave_publica } = await api.clavePush();
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: claveBinaria(clave_publica),
      });
      const r = await api.suscribirPush(sub.toJSON(), lugares);
      localStorage.setItem(CLAVE_PUSH, "1");
      setActivo(true);
      setMensaje(`Listo. El servidor guardó solo ${r.celdas} ${r.celdas === 1 ? "celda" : "celdas"} de unos 2 km, sin tus lugares exactos.`);
    } catch (e) {
      setMensaje(String((e as Error).message ?? e));
    } finally {
      setOcupado(false);
    }
  }, [lugares]);

  const desactivar = useCallback(async () => {
    setOcupado(true);
    try {
      const sub = await suscripcion();
      if (sub) {
        await api.cancelarPush(sub.endpoint).catch(() => undefined);
        await sub.unsubscribe();
      }
      localStorage.removeItem(CLAVE_PUSH);
      setActivo(false);
      setMensaje("Desactivadas. El servidor borró la suscripción.");
    } finally {
      setOcupado(false);
    }
  }, [suscripcion]);

  const probar = useCallback(async () => {
    setMensaje(null);
    try {
      const sub = await suscripcion();
      if (!sub) throw new Error("No hay suscripción en este navegador.");
      await api.probarPush(sub.endpoint);
      setMensaje("Enviada desde el servidor. Puedes cerrar la app y probar de nuevo.");
    } catch (e) {
      setMensaje(String((e as Error).message ?? e));
    }
  }, [suscripcion]);

  // Si cambian los lugares con push activo, se actualizan las celdas en el servidor.
  const huella = lugares.map((l) => `${l.lat.toFixed(3)},${l.lon.toFixed(3)}`).join("|");
  useEffect(() => {
    if (!activo || !pushPosible() || !lugares.length) return;
    suscripcion().then((sub) => sub && api.suscribirPush(sub.toJSON(), lugares)).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activo, huella]);

  return { activo, ocupado, mensaje, activar, desactivar, probar };
}
