import { useCallback, useEffect, useRef, useState } from "react";
import type { Punto } from "./Comunidad";

/** Un reporte activo penaliza las rutas seguras de todos: solo se reporta a 100 m o menos de donde está la persona.
 *  El servidor vuelve a comprobarlo (POST /api/reportes). */
export const RADIO_REPORTE_M = 100;

export type EstadoGps = "apagado" | "buscando" | "ok" | "denegado" | "no_disponible";

export interface Gps {
  estado: EstadoGps;
  /** Última ubicación real del celular (el punto azul). */
  p: Punto | null;
  /** Vuelve a pedir la ubicación (p. ej. después de activarla en el celular). */
  reintentar: () => void;
}

/** Distancia Haversine en metros. */
export function distanciaM(a: Punto, b: Punto): number {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** «350 m» o «4,4 km». */
export function textoDistancia(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

/** Sigue la ubicación del celular mientras `activo` (al reportar). La ubicación no se guarda: solo se usa para
 *  comprobar la cercanía al reporte y se envía con él para que el servidor haga la misma comprobación. */
export function useGps(activo: boolean): Gps {
  const [estado, setEstado] = useState<EstadoGps>("apagado");
  const [p, setP] = useState<Punto | null>(null);
  const [intento, setIntento] = useState(0);
  const tieneP = useRef(false);
  tieneP.current = !!p;

  useEffect(() => {
    if (!activo) return;
    if (!navigator.geolocation) {
      setEstado("no_disponible");
      return;
    }
    if (!tieneP.current) setEstado("buscando");
    const id = navigator.geolocation.watchPosition(
      (x) => {
        setP({ lat: x.coords.latitude, lon: x.coords.longitude });
        setEstado("ok");
      },
      (e) => {
        // Un tiempo de espera con una ubicación ya conocida no la invalida; un permiso negado sí.
        if (e.code === e.PERMISSION_DENIED) {
          setP(null);
          setEstado("denegado");
        } else if (!tieneP.current) setEstado("no_disponible");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [activo, intento]);

  const reintentar = useCallback(() => setIntento((n) => n + 1), []);
  return { estado, p, reintentar };
}

export interface Cercania {
  permitido: boolean;
  /** Por qué no se puede reportar aquí (null si se puede). */
  motivo: string | null;
  distancia: number | null;
}

export function cercania(gps: Gps, punto: Punto | null): Cercania {
  if (gps.estado === "denegado" || gps.estado === "no_disponible" || (gps.estado === "apagado" && !gps.p)) {
    return { permitido: false, motivo: "Activa tu ubicación GPS para verificar que estás en el lugar del reporte", distancia: null };
  }
  if (!gps.p) return { permitido: false, motivo: "Verificando tu ubicación GPS…", distancia: null };
  if (!punto) return { permitido: false, motivo: null, distancia: null };
  const d = distanciaM(gps.p, punto);
  if (d > RADIO_REPORTE_M) {
    return { permitido: false, distancia: d,
      motivo: `Debes estar a menos de ${RADIO_REPORTE_M} m para reportar aquí (estás a ${textoDistancia(d)})` };
  }
  return { permitido: true, motivo: null, distancia: d };
}
