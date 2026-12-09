import type {
  Bandeja, Consulta, DetalleInmueble, EstadoDatos, EstadoQvac, EstadoReporte, GeoJSONAmenazas, Mensajes,
  Narracion, Plan, PreguntaFrecuente, PuntoInmueble, Reporte, ReporteCreado, Respuesta, Sector, Seguimiento,
  Supuestos,
} from "./tipos";

/** Error con el mensaje que devuelve la API (campo `detail`), para mostrarlo tal cual a la persona. */
async function pedir<T>(ruta: string, init?: RequestInit): Promise<T> {
  const r = await fetch(ruta, init);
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
  return r.json() as Promise<T>;
}

const enviar = <T>(ruta: string, metodo: string, cuerpo: unknown, cabeceras: Record<string, string> = {}) =>
  pedir<T>(ruta, {
    method: metodo,
    headers: { "Content-Type": "application/json", ...cabeceras },
    body: JSON.stringify(cuerpo),
  });

const punto = (lat: number, lon: number) => `lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`;

/** Clave opcional de la bandeja (si el servidor define PREVIENE_CLAVE_ALCALDIA). */
const claveAlcaldia = (): Record<string, string> => {
  const c = sessionStorage.getItem("clave-alcaldia");
  return c ? { "X-Clave": c } : {};
};

export const api = {
  estado: () => pedir<EstadoDatos>("/api/estado"),
  amenazas: () => pedir<GeoJSONAmenazas>("/api/amenazas"),
  inmuebles: () => pedir<PuntoInmueble[]>("/api/inmuebles"),
  inmueble: (id: string) => pedir<DetalleInmueble>(`/api/inmuebles/${encodeURIComponent(id)}`),
  plan: () => pedir<Plan>("/api/plan"),
  supuestos: () => pedir<Supuestos>("/api/supuestos"),
  qvac: () => pedir<EstadoQvac>("/api/qvac"),
  narrarPlan: () => pedir<Narracion>("/api/narrar/plan"),
  narrarZona: (zona: string) => pedir<Narracion>(`/api/narrar/zona?nombre=${encodeURIComponent(zona)}`),
  narrarInmueble: (id: string) => pedir<Narracion>(`/api/narrar/inmueble/${encodeURIComponent(id)}`),
  mensajes: (zona: string) => pedir<Mensajes>(`/api/narrar/mensajes?zona=${encodeURIComponent(zona)}`),

  // Vista ciudadana
  sectores: () => pedir<Sector[]>("/api/ciudadano/sectores"),
  consulta: (lat: number, lon: number) => pedir<Consulta>(`/api/ciudadano/consulta?${punto(lat, lon)}`),
  explicar: (lat: number, lon: number) => pedir<Narracion>(`/api/ciudadano/explicar?${punto(lat, lon)}`),
  preguntas: () => pedir<PreguntaFrecuente[]>("/api/ciudadano/preguntas"),
  preguntar: (texto: string) => enviar<Respuesta>("/api/ciudadano/preguntar", "POST", { texto }),
  reportar: (r: { lat: number; lon: number; tipo: string | null; descripcion: string }) =>
    enviar<ReporteCreado>("/api/reportes", "POST", r),
  seguimiento: (codigo: string) => pedir<Seguimiento>(`/api/reportes/${encodeURIComponent(codigo.trim())}`),

  // Bandeja de la alcaldía
  bandeja: () => pedir<Bandeja>("/api/alcaldia/reportes", { headers: claveAlcaldia() }),
  cambiarEstado: (codigo: string, estado: EstadoReporte) =>
    enviar<Reporte>(`/api/alcaldia/reportes/${encodeURIComponent(codigo)}`, "PATCH", { estado }, claveAlcaldia()),
};

export const num = (n: number, dec = 0) =>
  n.toLocaleString("es-CO", { minimumFractionDigits: dec, maximumFractionDigits: dec });

/** Fecha y hora en Barranquilla (America/Bogota). */
export const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString("es-CO", {
    timeZone: "America/Bogota", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });
