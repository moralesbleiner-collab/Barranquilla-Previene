import type {
  Bandeja, ConstruccionNueva, Consulta, DetalleInmueble, EntradaBitacora, Escenarios, EstadoDatos, EstadoQvac,
  EstadoReporte, EstadoZonaLluvia, Evaluacion, GeoJSONAmenazas, GeoJSONArroyos, InfoLluvia, Limpieza, LugarGuardado,
  Mensajes, Modelo, Narracion, Notificacion, Plan, PreguntaFrecuente, PuntoInmueble, RegistroNotificacion, Reporte,
  ReporteCreado, Respuesta, Sector, Seguimiento, Sesion, Visita, RespuestaPlan,
  Transcripcion, EstadoTarea, InmuebleVisita, PlanCampo, ResumenCampo, TareaCampo, RespuestaEnVivo, FuenteEnVivo,
  VistaPreviaAlerta, ResultadoDespacho, RegistroDespacho, BandejaAlertas,
} from "./tipos";

// La alcaldía y campo guardan su sesión por separado: en el mismo navegador pueden estar abiertas las dos vistas.
const CLAVE_SESION = window.location.pathname.replace(/\/+$/, "").endsWith("/campo") ? "previene.sesion.campo" : "previene.sesion";

/** Token de la sesión de funcionario o de campo (solo en esta pestaña: sessionStorage). */
export const sesion = {
  token: () => sessionStorage.getItem(CLAVE_SESION),
  guardar: (t: string) => sessionStorage.setItem(CLAVE_SESION, t),
  borrar: () => sessionStorage.removeItem(CLAVE_SESION),
};

/** Se llama cuando el servidor responde 401 a una ruta de funcionario (sesión vencida o inválida). */
let alExpirar: (() => void) | null = null;
export const alExpirarSesion = (f: () => void) => {
  alExpirar = f;
};

const autorizacion = (): Record<string, string> => {
  const t = sesion.token();
  return t ? { Authorization: `Bearer ${t}` } : {};
};

/** Error con el mensaje que devuelve la API (campo `detail`), para mostrarlo tal cual a la persona. */
async function respuesta(r: Response): Promise<Response> {
  if (!r.ok) {
    if (r.status === 401 && sesion.token() && alExpirar) alExpirar();
    let detalle = `${r.status}`;
    try {
      const j = await r.json();
      if (typeof j.detail === "string") detalle = j.detail;
    } catch {
      /* sin cuerpo JSON */
    }
    throw new Error(detalle);
  }
  return r;
}

async function pedir<T>(ruta: string, init?: RequestInit): Promise<T> {
  const r = await respuesta(await fetch(ruta, { ...init, headers: { ...autorizacion(), ...(init?.headers ?? {}) } }));
  return r.json() as Promise<T>;
}

const enviar = <T>(ruta: string, metodo: string, cuerpo: unknown) =>
  pedir<T>(ruta, { method: metodo, headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });

const punto = (lat: number, lon: number) => `lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`;

/** Descarga un archivo de una ruta protegida (el token va en la cabecera, no en la URL). */
async function descargar(ruta: string, nombre: string) {
  const r = await respuesta(await fetch(ruta, { headers: autorizacion() }));
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Imagen de una ruta protegida como URL local (el token va en la cabecera; un <img src> no puede enviarlo). */
async function imagenProtegida(ruta: string): Promise<string> {
  const r = await respuesta(await fetch(ruta, { headers: autorizacion() }));
  return URL.createObjectURL(await r.blob());
}

export type FiltrosPriorizacion = Partial<Record<"localidad" | "barrio" | "zona" | "tipo" | "nivel", string>>;

const consulta = (f: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  Object.entries(f).forEach(([k, v]) => v && p.set(k, v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const api = {
  // Público
  estado: () => pedir<EstadoDatos>("/api/estado"),
  amenazas: () => pedir<GeoJSONAmenazas>("/api/amenazas"),
  modelo: () => pedir<Modelo>("/api/modelo"),
  planPublico: () => pedir<Plan>("/api/publico/plan"),
  limpiezaPublica: () => pedir<Limpieza>("/api/publico/limpieza"),
  lluvia: () => pedir<InfoLluvia>("/api/lluvia"),
  lluviaEstado: (hora: string) =>
    pedir<{ hora: string; zonas: EstadoZonaLluvia[] }>(`/api/lluvia/estado?hora=${encodeURIComponent(hora)}`),
  serieLluvia: (estacion: string) =>
    pedir<{ hora: string; mm: number }[]>(`/api/lluvia/serie?estacion=${encodeURIComponent(estacion)}`),
  qvac: () => pedir<EstadoQvac>("/api/qvac"),
  enVivo: (hora?: string) =>
    pedir<RespuestaEnVivo>(`/api/funcionario/en-vivo${hora ? `?hora=${encodeURIComponent(hora)}` : ""}`),
  fuentes: () => pedir<{ fuentes: FuenteEnVivo[]; zonas: Record<string, unknown> }>("/api/publico/fuentes"),

  // Sesión
  ingresar: (clave: string, nombre = "") => enviar<Sesion>("/api/sesion", "POST", { clave, nombre }),
  salir: () => pedir<{ rol: string }>("/api/sesion", { method: "DELETE" }),

  // Funcionario
  inmuebles: () => pedir<PuntoInmueble[]>("/api/funcionario/inmuebles"),
  inmueble: (id: string) => pedir<DetalleInmueble>(`/api/funcionario/inmuebles/${encodeURIComponent(id)}`),
  plan: () => pedir<Plan>("/api/funcionario/plan"),
  decidirZona: (zona: string) =>
    pedir<Plan>(`/api/funcionario/plan/zonas/${encodeURIComponent(zona)}/decidir`, { method: "POST" }),
  /** La alcaldía elige una opción admisible (elegir la recomendada deshace la elección). */
  elegirOpcion: (zona: string, codigo: string) =>
    enviar<Plan>(`/api/funcionario/plan/zonas/${encodeURIComponent(zona)}/elegir`, "POST", { codigo }),
  preguntarPlan: (texto: string) => enviar<RespuestaPlan>("/api/funcionario/plan/preguntar", "POST", { texto }),
  ejemplosPlan: () => pedir<{ ejemplos: string[] }>("/api/funcionario/plan/preguntas"),
  limpieza: () => pedir<Limpieza>("/api/funcionario/limpieza"),
  nuevas: () => pedir<ConstruccionNueva[]>("/api/funcionario/construcciones-nuevas"),
  visitas: () => pedir<Visita[]>("/api/funcionario/visitas"),
  enviarCampo: (zona: string) =>
    pedir<PlanCampo>(`/api/funcionario/plan/zonas/${encodeURIComponent(zona)}/enviar-campo`, { method: "POST" }),
  campoZona: (zona: string) => pedir<PlanCampo>(`/api/funcionario/campo/${encodeURIComponent(zona)}`),
  notificar: (zona: string, mm?: number | null, motivo?: string) =>
    enviar<Notificacion>("/api/funcionario/notificaciones", "POST", { zona, mm: mm ?? null, ...(motivo ? { motivo } : {}) }),
  notificaciones: () => pedir<RegistroNotificacion[]>("/api/funcionario/notificaciones"),
  vistaPreviaAlerta: (zona: string, mm?: number | null) =>
    pedir<VistaPreviaAlerta>(`/api/alertas/vista-previa?zona=${encodeURIComponent(zona)}${mm != null ? `&mm=${mm}` : ""}`),
  despacharAlerta: (zona: string, o: { mm?: number | null; sms_real?: boolean } = {}) =>
    enviar<ResultadoDespacho>("/api/alertas/despachar", "POST", { zona, nivel: 2, mm: o.mm ?? null, sms_real: o.sms_real ?? true }),
  despachos: () => pedir<RegistroDespacho[]>("/api/funcionario/alertas/despachos"),
  // Bandeja ciudadana: alertas por zona (sin datos de hogares). `dispositivo` es un identificador aleatorio local.
  bandejaAlertas: (dispositivo: string) => pedir<BandejaAlertas>(`/api/ciudadano/notificaciones?dispositivo=${encodeURIComponent(dispositivo)}`),
  leerAlertas: (dispositivo: string, ids: number[]) =>
    enviar<{ leidas: number }>("/api/ciudadano/notificaciones/leer", "POST", { dispositivo, ids }),
  bitacora: () => pedir<EntradaBitacora[]>("/api/funcionario/bitacora"),
  descargarPriorizacion: (f: FiltrosPriorizacion) =>
    descargar(`/api/funcionario/priorizacion.csv${consulta(f)}`, "resultados_priorizacion.csv"),
  descargarPlan: () => descargar("/api/funcionario/plan.csv", "plan_por_zona.csv"),
  narrarPlan: () => pedir<Narracion>("/api/narrar/plan"),
  narrarZona: (zona: string) => pedir<Narracion>(`/api/narrar/zona?nombre=${encodeURIComponent(zona)}`),
  narrarInmueble: (id: string) => pedir<Narracion>(`/api/narrar/inmueble/${encodeURIComponent(id)}`),
  mensajes: (zona: string) => pedir<Mensajes>(`/api/narrar/mensajes?zona=${encodeURIComponent(zona)}`),
  bandeja: () => pedir<Bandeja>("/api/funcionario/reportes"),
  fotoReporte: (codigo: string, n: number) =>
    imagenProtegida(`/api/funcionario/reportes/${encodeURIComponent(codigo)}/fotos/${n}`),
  cambiarEstado: (codigo: string, estado: EstadoReporte) =>
    enviar<Reporte>(`/api/funcionario/reportes/${encodeURIComponent(codigo)}`, "PATCH", { estado }),
  vincularZona: (codigo: string, zona: string | null) =>
    enviar<Reporte>(`/api/funcionario/reportes/${encodeURIComponent(codigo)}/zona`, "PATCH", { zona }),

  // Campo
  planesCampo: () => pedir<ResumenCampo[]>("/api/campo/planes"),
  planCampo: (zona: string) => pedir<PlanCampo>(`/api/campo/planes/${encodeURIComponent(zona)}`),
  cambiarTarea: (id: number, c: { estado: EstadoTarea; nota: string; fotos: string[] }) =>
    enviar<{ tarea: TareaCampo; datos_retirados: number }>(`/api/campo/tareas/${id}`, "PATCH", c),
  fotoTarea: (id: number, n: number) => imagenProtegida(`/api/campo/tareas/${id}/fotos/${n}`),
  inmuebleCampo: (id: string) => pedir<InmuebleVisita>(`/api/campo/inmuebles/${encodeURIComponent(id)}`),
  registrarVisita: (v: Record<string, unknown>) =>
    enviar<{ visita: Visita; datos_retirados: number; antes: { puntaje: number; nivel: string; posicion: number };
      despues: { puntaje: number; nivel: string; posicion: number } }>("/api/campo/visitas", "POST", v),

  // Vista ciudadana
  sectores: () => pedir<Sector[]>("/api/ciudadano/sectores"),
  consulta: (lat: number, lon: number) => pedir<Consulta>(`/api/ciudadano/consulta?${punto(lat, lon)}`),
  explicar: (lat: number, lon: number) => pedir<Narracion>(`/api/ciudadano/explicar?${punto(lat, lon)}`),
  preguntas: () => pedir<PreguntaFrecuente[]>("/api/ciudadano/preguntas"),
  preguntar: (texto: string) => enviar<Respuesta>("/api/ciudadano/preguntar", "POST", { texto }),
  /** origen_usuario_*: ubicación GPS del celular; el servidor exige que el reporte esté a 100 m o menos (no la guarda). */
  reportar: (r: { lat: number; lon: number; origen_usuario_lat: number; origen_usuario_lng: number; tipo: string | null;
    descripcion: string; fotos: string[] }) =>
    enviar<ReporteCreado>("/api/reportes", "POST", r),
  seguimiento: (codigo: string) => pedir<Seguimiento>(`/api/reportes/${encodeURIComponent(codigo.trim())}`),
  transcribir: (audio_b64: string) => enviar<Transcripcion>("/api/reportes/transcribir", "POST", { audio_b64 }),

  // Notificaciones push: la suscripción del navegador y las celdas de ~2 km de los lugares
  clavePush: () => pedir<{ clave_publica: string }>("/api/push/clave"),
  suscribirPush: (suscripcion: PushSubscriptionJSON, lugares: LugarGuardado[]) =>
    enviar<{ celdas: number }>("/api/push/suscripcion", "POST", { suscripcion, lugares }),
  cancelarPush: (endpoint: string) => enviar<{ borrada: boolean }>("/api/push/suscripcion", "DELETE", { endpoint }),
  probarPush: (endpoint: string) => enviar<{ enviado: boolean }>("/api/push/probar", "POST", { endpoint }),

  // Avisos preventivos (los lugares se envían para evaluarlos; el servidor no los guarda)
  arroyos: () => pedir<GeoJSONArroyos>("/api/arroyos"),
  evaluar: (lugares: LugarGuardado[]) => enviar<Evaluacion>("/api/avisos/evaluar", "POST", { lugares }),
  explicarAviso: (l: LugarGuardado) => enviar<Narracion>("/api/avisos/explicar", "POST", l),
  escenarios: () => pedir<Escenarios>("/api/avisos/escenarios"),
  cambiarEscenario: (clave: string | null) => enviar<Escenarios>("/api/avisos/escenario", "PUT", { clave }),
};

export const num = (n: number, dec = 0) =>
  n.toLocaleString("es-CO", { minimumFractionDigits: dec, maximumFractionDigits: dec });

/** Pesos colombianos abreviados: «$1.540 M», «$10,2 mil M». */
export const cop = (n: number) =>
  n >= 1e9 ? `$${num(n / 1e9, 1)} mil M` : n >= 1e6 ? `$${num(n / 1e6)} M` : `$${num(n)}`;

/** Conteo público: null significa «menos de 5» (suprimido por privacidad). */
export const conteo = (n: number | null | undefined) => (n === null || n === undefined ? "<5" : num(n));

/** Solo la hora en Barranquilla: «3 p. m.». */
export const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric" });

/** Fecha y hora en Barranquilla (America/Bogota). */
export const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString("es-CO", {
    timeZone: "America/Bogota", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });

/** Fecha y hora de la serie de lluvia (hora local sin zona en los datos): «16 sep, 2 p. m.». */
export const horaLocal = (iso: string) => {
  const d = new Date(iso.length === 16 || iso.length === 19 ? `${iso}` : iso);
  return d.toLocaleString("es-CO", { day: "numeric", month: "short", hour: "numeric" });
};
