export type Nivel = "bajo" | "medio" | "alto" | "critico";
export type TipoAmenaza = "inundacion" | "deslizamiento" | "incendio_forestal";
export type NivelAmenaza = "baja" | "media" | "alta";
export type Medida = "mitigar" | "reubicar" | "vigilar" | "comunicar";
export type Conteo = Record<Nivel, number>;

export const NIVELES: Nivel[] = ["bajo", "medio", "alto", "critico"];
export const NOMBRE_NIVEL: Record<Nivel, string> = { bajo: "Bajo", medio: "Medio", alto: "Alto", critico: "Crítico" };
export const TIPOS: TipoAmenaza[] = ["inundacion", "deslizamiento", "incendio_forestal"];
export const NOMBRE_TIPO: Record<TipoAmenaza, string> = {
  inundacion: "Inundación",
  deslizamiento: "Deslizamiento",
  incendio_forestal: "Incendio forestal",
};
export const NOMBRE_MEDIDA: Record<Medida, string> = {
  mitigar: "Mitigar",
  reubicar: "Reubicar",
  vigilar: "Vigilar y controlar la ocupación",
  comunicar: "Comunicar a las familias",
};

export interface EstadoQvac {
  habilitado: boolean;
  modelo: string;
  estado: "sin_iniciar" | "cargando" | "listo" | "error" | "deshabilitado";
  progreso_descarga: number | null;
  error: string | null;
  voz?: { modelo: string; estado: "sin_iniciar" | "cargando" | "listo" | "error"; error: string | null };
}

export interface Narracion {
  base: string;
  texto: string;
  generado_por: "qvac" | "determinista";
  motivo?: string;
  latencia_s?: number;
  modelo?: string;
}

export interface Mensajes {
  aviso: string;
  sms: Narracion & { caracteres: number };
  voz: Narracion;
}

export interface ResumenLimpieza {
  filas_leidas: number;
  inmuebles_validos: number;
  hogares: number;
  personas: number;
  correcciones: number;
  excluidos: number;
  vacios_marcados: number;
}

export interface EstadoDatos {
  titulo: string;
  nota: string;
  sintetico: boolean;
  fecha_corte: string;
  inmuebles: number;
  hogares: number;
  personas: number;
  zonas: number;
  limpieza: ResumenLimpieza;
  modelo: string;
  roles: Record<string, string>;
  clave_demo: boolean;
  qvac: EstadoQvac;
}

export interface Sesion {
  token: string;
  rol: "funcionario" | "campo";
  nombre: string;
  expira: string;
}

/** Lista compacta: p/n hoy, pd/nd con el plan, r reubicado, vul menores de 5 + mayores + discapacidad. */
export interface PuntoInmueble {
  id: string;
  lat: number;
  lon: number;
  d: string;   // dirección
  b: string;
  l: string;
  z: string;
  t: TipoAmenaza;
  na: NivelAmenaza;
  p: number;
  n: Nivel;
  pos: number;
  per: number;
  vul: number;
  pd: number;
  nd: Nivel;
  r: boolean;
  nueva: boolean;
  sv: boolean;
  f: boolean;
  m: Medida | null;
}

export interface Factor {
  grupo: "amenaza" | "exposicion" | "fisica" | "social";
  clave: string;
  nombre: string;
  valor: string;
  puntaje: number;
  peso: number;
  aporte: number;
  faltante: boolean;
}

export interface EvRiesgo {
  puntaje: number;
  nivel: Nivel;
  posicion: number | null;
  reubicado: boolean;
  a: number;
  e: number;
  vf: number;
  vs: number;
  explicacion: string;
  amenaza: Factor[];
  exposicion: Factor;
  factores: Factor[];
  faltantes: string[];
  sin_tope: number;
  amenaza_dominante: TipoAmenaza;
  secundaria_dominante: boolean;
  riesgos: Partial<Record<TipoAmenaza, number>>;
  confianza: "alta" | "media" | "baja" | null;
}

export interface Visita {
  id: number;
  id_inmueble: string;
  fecha: string;
  estado_estructural: string | null;
  material: string | null;
  muro_contencion: boolean | null;
  senales: string[];
  notas: string;
  datos_retirados: number;
  puntaje_antes: number;
  nivel_antes: Nivel;
  creada_en: string;
  /** Quién de campo hizo la visita (las anteriores al equipo de campo no lo tienen). */
  por?: string | null;
}

export interface DetalleInmueble {
  id: string;
  codigo_predial: string;
  direccion_aprox: string;
  barrio: string;
  localidad: string;
  lat: number;
  lon: number;
  id_zona: string;
  nombre_zona: string;
  tipo: TipoAmenaza;
  nombre_tipo: string;
  nivel_amenaza: NivelAmenaza;
  fuente_amenaza: string;
  uso: string;
  estrato: number | null;
  tipo_ocupacion: string | null;
  material: string | null;
  estado_estructural: string | null;
  num_pisos: number | null;
  anio_construccion: number | null;
  area_m2: number | null;
  alcantarillado: boolean | null;
  muro_contencion: boolean | null;
  eventos_previos: number;
  fecha_ultimo_evento: string | null;
  fecha_ultima_visita: string | null;
  personas: number;
  menores_5: number;
  adultos_mayores: number;
  personas_discapacidad: number;
  marcas: string[];
  direccion_original: string | null;
  lat_mapa: number;
  lon_mapa: number;
  ubicacion_direccion: "cruce" | "cruce_aproximado" | "calles_sin_cruce" | "coordenada_del_texto" | null;
  dist_salud_m: number | null;
  dist_via_salida_m: number | null;
  hogares: {
    id: string;
    num_personas: number;
    menores_5: number;
    adultos_mayores: number;
    personas_discapacidad: number;
    grupo_sisben: string | null;
    tenencia: string | null;
    canal: string | null;
    telefono: string | null;
    acepta_notificaciones: boolean;
  }[];
  antes: EvRiesgo;
  despues: EvRiesgo;
  total: number;
  umbral: UmbralFicha | null;
  zona: { id: string; orden: number; medida: Medida; medida_nombre: string };
  acciones_plan: { medida: Medida; medida_nombre: string; accion: string }[];
  visitas: Visita[];
}

export interface Componente {
  medida: Medida;
  medida_nombre: string;
  accion: string;
  regla: string;
  inmuebles: number | null;
  hogares: number | null;
  personas: number | null;
  vulnerables: number | null;
  costo_cop: number;
  costo_anual_cop: number;
  detalle_costo: string;
  ids?: string[];
}

export interface Alternativa {
  clave: string;
  nombre: string;
  costo_cop: number;
  criticos_que_bajan?: number;
  personas_que_salen_de_critico?: number;
  vulnerables_que_salen_de_critico?: number;
  reubicados?: number;
}

export interface Meta {
  criticos_antes: number;
  criticos_que_bajan: number;
  criticos_despues: number;
  personas_en_criticos_antes: number;
  personas_que_salen_de_critico: number;
  menores_5_que_salen_de_critico: number;
  adultos_mayores_que_salen_de_critico: number;
  discapacidad_que_salen_de_critico: number;
  inmuebles_que_bajan_de_nivel: number;
  personas_que_bajan_de_nivel: number;
  reubicados: number;
  riesgo_medio_antes: number;
  riesgo_medio_despues: number;
}

export type ConteoNulo = Record<Nivel | "reubicado", number | null>;

export interface ZonaPlan {
  /** Solo funcionario: cómo va el plan en campo (null si la alcaldía aún no lo envió). */
  campo?: ResumenCampo | null;
  orden: number;
  id: string;
  nombre: string;
  tipo: TipoAmenaza;
  nombre_tipo: string;
  localidad: string;
  barrios: string[];
  umbral_mm_h: number | null;
  medida: Medida;
  medida_nombre: string;
  inmuebles: number;
  hogares: number;
  personas: number;
  conteo_antes: ConteoNulo;
  conteo_despues: ConteoNulo;
  componentes: Componente[];
  costo_cop: number;
  costo_anual_cop: number;
  por_que: string;
  por_que_orden: string;
  meta: Partial<Meta>;
  vulnerables_en_criticos?: number;
  alternativas: Alternativa[];
  /** Solo funcionario: quién eligió la opción de la zona y todas las opciones simuladas. */
  decision?: DecisionZona;
  opciones?: OpcionZona[];
  /** Solo funcionario: plan de acción de la opción elegida (redactado por QVAC y verificado, o de plantilla). */
  plan_detallado?: PlanDetallado;
  /** Solo funcionario: hogares que autorizaron mensajes directos (acepta_notificaciones), solo conteos. */
  comunicacion?: { hogares: number; autorizan: number; por_canal: Record<string, number> };
  /** Solo público. */
  decidido_por?: "qvac" | "regla" | "alcaldia";
}

export interface DecisionZona {
  por: "qvac" | "regla" | "alcaldia";
  razon: string;
  razon_de: "qvac" | "plantilla" | "regla" | "alcaldia";
  modelo: string | null;
  latencia_s: number | null;
  motivo: string | null;
  opcion: string;
  /** Si eligió la alcaldía: la opción que recomendaron QVAC o la regla, y su razón. */
  recomendada: (Omit<DecisionZona, "opcion" | "recomendada" | "por" | "razon_de"> & {
    codigo: string; letra: string; por: "qvac" | "regla"; razon_de: "qvac" | "plantilla" | "regla" }) | null;
}

export interface PlanDetallado {
  secciones: {
    titulo: string;
    puntos: { texto: string; de: "qvac" | "plantilla"; responsable?: string; evidencia?: string; revisar?: CifraPorRevisar[] }[];
  }[];
  por: "qvac" | "plantilla";
  motivo: string | null;
  modelo: string | null;
  latencia_s: number | null;
  opcion: string;
  quitadas: { frase: string; motivo: string }[];
  /** Lo que la guía de conocimiento dice de forma fija (lo agrega el programa, no el modelo). */
  guia?: { fuente: string; fuente_roles: string; familias: string[]; por_confirmar: string[] };
}

export interface OpcionZona {
  letra: string;
  codigo: string;
  nombre: string;
  medida: Medida;
  medida_nombre: string;
  por_que: string;
  costo_cop: number;
  costo_anual_cop: number;
  costo_10_anos_cop: number;
  elegida: boolean;
  descartada_por: string | null;
  criticos_quedan: number;
  criticos_que_bajan: number;
  personas_que_salen: number;
  vulnerables_que_salen: number;
  bajan_de_nivel: number;
  altos_quedan: number;
  reubicados: number;
  hogares_reubicados: number;
  /** qvac: la diseñó el modelo combinando piezas; regla: plantilla del programa. */
  origen: "qvac" | "regla";
  enfoque: string | null;
  piezas: { codigo: string; nombre: string }[];
}

export interface CreacionPlan {
  estado: "esperando_qvac" | "creando" | "listo" | "sin_qvac" | "error";
  zona_actual: string | null;
  terminado: string | null;
  error: string | null;
  modelo: string;
  qvac: string;
  zonas?: number;
  por_qvac?: number;
  por_regla?: number;
  opciones_qvac?: number;
  opciones_qvac_admisibles?: number;
  planes_qvac?: number;
}

export interface FilaIndicador {
  inmuebles: number;
  personas: number;
  menores_5: number;
  adultos_mayores: number;
  personas_discapacidad: number;
}
export type Indicadores = Record<Nivel | "reubicado", FilaIndicador>;

export interface Plan {
  resumen: {
    inmuebles: number;
    zonas: number;
    meta: Meta;
    indicadores: { antes: Indicadores; despues: Indicadores };
    costo_cop: number;
    costo_anual_cop: number;
    medidas: Record<string, number>;
    curva: { orden: number; zona: string; costo_acumulado_cop: number; criticos_que_bajan_acumulado: number;
      personas_que_salen_acumulado: number }[];
    costos_referencia: Record<string, { nombre: string; unidad: string; valor_cop: number }>;
    creacion: CreacionPlan;
  };
  zonas: ZonaPlan[];
}

export interface Correccion {
  clave: string;
  titulo: string;
  accion: string;
  cantidad: number;
  detalle: string[];
  ids?: string[];
}

export interface Limpieza {
  resumen: ResumenLimpieza;
  correcciones: Correccion[];
  markdown?: string;
}

export interface ConstruccionNueva {
  id: string;
  barrio: string;
  localidad: string;
  zona: string;
  tipo: TipoAmenaza;
  nivel_amenaza: NivelAmenaza;
  tipo_ocupacion: string | null;
  anio: number;
  puntaje: number;
  nivel: Nivel;
  personas: number;
  fecha_ultima_visita: string | null;
  lat: number;
  lon: number;
}

export interface EntradaBitacora {
  id: number;
  fecha: string;
  rol: string;
  accion: string;
  recurso: string;
  /** Quién: el nombre en campo; «Alcaldía» en el rol funcionario (clave compartida). */
  persona: string | null;
}

export interface Notificacion {
  simulacion: boolean;
  aviso: string;
  zona: { id: string; nombre: string; umbral_mm_h: number | null };
  alerta_general: { texto: string; alcance: string };
  directos: { id_hogar: string; id_inmueble: string; nivel: Nivel; canal: string | null; telefono: string | null;
    mensaje: string }[];
  por_canal: Record<string, number>;
  hogares_sin_consentimiento: number;
  visitas_prioritarias: string[];
  regla: string;
}

export interface RegistroNotificacion {
  id: number;
  fecha: string;
  zona: string;
  motivo: string;
  directos: number;
  sin_consentimiento: number;
  por_canal: string;
}

export interface Modelo {
  version: string;
  fuente: string;
  formula: string;
  ref: number;
  peso_vf: number;
  peso_vs: number;
  umbrales: Record<string, number>;
  valor_faltante: Record<string, number>;
  amenaza: { pesos: Record<string, number>; valor_nivel: Record<string, number> } & Record<string, unknown>;
  vulnerabilidad_fisica: { pesos: Record<string, number> } & Record<string, unknown>;
  vulnerabilidad_social: { pesos: Record<string, number> } & Record<string, unknown>;
  exposicion: { formula: string };
  multiamenaza: Record<string, unknown>;
  medidas: Record<Medida, string>;
}

// --- Lluvia ---------------------------------------------------------------------------------------------------

export type EstadoLluvia = "normal" | "preaviso" | "alerta" | "sin_umbral" | "sin_dato";

export interface Episodio {
  zona: string;
  estacion: string;
  inicio: string;
  fin: string;
  horas: number;
  pico_mm: number;
  pico_hora: string;
  lluvia_total_mm: number;
  expuestos: { inmuebles: number; personas: number; menores_5: number; adultos_mayores: number;
    personas_discapacidad: number };
}

export interface ValidacionLluvia {
  periodo: { desde: string; hasta: string };
  eventos: number;
  eventos_con_alerta: number;
  personas_afectadas_con_alerta: number;
  personas_afectadas_total: number;
  episodios_de_alerta: number;
  episodios_con_evento: number;
  eventos_estacion_no_representa: number;
  hallazgo: string;
  nota: string;
  detalle: { id_evento: string; fecha: string; zona: string; tipo_evento: string; personas_afectadas: number;
    umbral_mm_h: number; pico_mm_h: number | null; estacion: string | null; lluvia_evento_24h: number | null;
    lluvia_estacion_dia: number | null; estacion_no_representa: boolean; alerta_a_tiempo: boolean }[];
}

export interface InfoLluvia {
  periodo: { desde: string | null; hasta: string | null };
  estaciones: { id: string; nombre: string; lat: number; lon: number; zonas: string[] }[];
  umbrales: Record<string, number | null>;
  regla: Record<string, string>;
  episodios: Episodio[];
  validacion: ValidacionLluvia;
}

export interface EstadoZonaLluvia {
  zona: string;
  nombre: string;
  tipo: TipoAmenaza;
  umbral_mm_h: number | null;
  estacion: string | null;
  mm: number | null;
  acumulado_3h: number | null;
  acumulado_24h: number | null;
  estado: EstadoLluvia;
  inmuebles: number;
  personas: number;
}

export type GeoJSONAmenazas = GeoJSON.FeatureCollection<
  GeoJSON.Polygon | GeoJSON.MultiPolygon | GeoJSON.LineString,
  { id: string; id_zona: string; nombre: string; tipo: TipoAmenaza; nombre_tipo: string; localidad: string;
    umbral_mm_h: number | null; nivel: NivelAmenaza | null; elemento: "zona" | "cauce" }
>;

// --- Vista ciudadana -------------------------------------------------------------------------------------------

export interface Sector {
  id: string;
  nombre: string;
  lat: number;
  lon: number;
}

export interface ConsejosTipo {
  tipo: TipoAmenaza;
  nombre_tipo: string;
  senales: string[];
  antes: string[];
  durante: string[];
}

export type ConteoPublico = Record<Nivel, number | null>;

/** Solo agregados por zona y barrio: la vista ciudadana es pública. */
export interface Consulta {
  lat: number;
  lon: number;
  amenazas: { tipo: TipoAmenaza; nombre_tipo: string; nivel: NivelAmenaza; zona: string; nombre_zona: string }[];
  sector: null | {
    id: string;
    nombre: string;
    tipo: TipoAmenaza;
    nombre_tipo: string;
    localidad: string;
    barrios: string[];
    orden: number;
    total_zonas: number;
    medida: Medida;
    medida_nombre: string;
    accion: string;
    por_que: string;
    umbral_mm_h: number | null;
    inmuebles: number;
    personas: number;
    conteo: ConteoPublico;
    aviso: string;
  };
  barrio: null | { barrio: string; localidad: string; inmuebles: number; personas: number; conteo: ConteoPublico };
  consejos: ConsejosTipo[];
  consejos_generales: string[];
}

export interface PreguntaFrecuente {
  clave: string;
  pregunta: string;
  respuesta: string;
}

export interface Respuesta {
  urgente: boolean;
  aviso_urgente: string | null;
  elegida_por: "qvac" | "palabras_clave";
  motivo: string | null;
  latencia_s: number | null;
  clave: string | null;
  pregunta: string | null;
  respuesta: string;
}

export type EstadoReporte = "recibido" | "en_revision" | "atendido" | "descartado";

export interface Seguimiento {
  codigo: string;
  tipo: string;
  nombre_tipo: string;
  estado: EstadoReporte;
  nombre_estado: string;
  creado_en: string;
  actualizado_en: string;
  sector: string | null;
  /** Cuántas fotos trae el reporte (solo la oficina puede verlas). */
  fotos: number;
}

export interface ReporteCreado extends Seguimiento {
  tipo_elegido_por: "persona" | "qvac" | "palabras_clave";
  datos_retirados: number;
  aviso_urgente: string | null;
}

export interface Reporte extends Seguimiento {
  lat: number;
  lon: number;
  tipo_elegido_por: string;
  urgente: boolean;
  descripcion: string;
  datos_retirados: number;
  amenazas: string[];
  /** Barrio aproximado del punto (solo en la bandeja). */
  barrio?: string | null;
  /** Zona de amenaza a la que la oficina vinculó el reporte. */
  zona_vinculada: string | null;
  /** Sigue activo (recibido o en revisión y dentro de su ventana de horas): solo entonces penaliza las rutas. */
  vigente?: boolean;
}

export interface Bandeja {
  reportes: Reporte[];
  por_sector: Record<string, number>;
  por_estado: Record<EstadoReporte, number>;
  tipos: Record<string, string>;
  estados: Record<EstadoReporte, string>;
  zonas: { id: string; nombre: string; tipo: TipoAmenaza }[];
}

export const TIPOS_REPORTE: Record<string, string> = {
  grieta: "Grietas en la vivienda o en el terreno",
  tierra: "Tierra, talud o muro que se mueve",
  encharcamiento: "Calle que se inunda o arroyo peligroso",
  canal: "Canal o caño con basura u obstruido",
  arbol: "Árbol o poste a punto de caer",
  humo: "Quema, humo o fuego en un lote",
  otro: "Otro problema de riesgo",
};

// --- Avisos preventivos por arroyos ---------------------------------------------------------------------------

export type EstadoAviso = "verde" | "amarillo" | "naranja" | "rojo" | "gris";

/** Guardado solo en el celular (localStorage). */
export interface LugarGuardado {
  id: string;
  nombre: string;
  lat: number;
  lon: number;
}

export interface HoraLluvia {
  hora: string;
  mm: number;
  prob: number | null;
  nubes?: number | null;   // nubosidad total en % (solo pronóstico real; no viene en simulaciones)
  dia?: boolean | null;    // hay luz de día a esa hora (Open-Meteo is_day)
}

export interface Aviso {
  id: string | null;
  nombre: string;
  lat: number;
  lon: number;
  estado: EstadoAviso;
  color: string;
  titulo: string;
  motivo: string;
  accion: string;
  recomendaciones: string[];
  ventana: null | { desde: string; hasta: string; texto: string };
  arroyo: null | {
    nombre: string;
    distancia_m: number;
    tramo: string;
    canalizacion_osm: string;
    canalizacion_osm_nombre: string;
    canalizacion_verificada: string;
  };
  exposicion: null | {
    amenaza_inundacion: NivelAmenaza | null;
    cerca_de_arroyo: boolean;
    expuesto: boolean;
    zona: string | null;
    nombre_zona: string | null;
    amenaza_tipo: TipoAmenaza | null;
    amenaza_nivel: NivelAmenaza | null;
    umbral_mm_h: number | null;
    fuente_amenaza: string;
  };
  lluvia: null | { lugar: HoraLluvia[] | null; aguas_arriba: HoraLluvia[] | null };
  alerta_oficial: null | { emisor: string; nivel: string; texto: string; alcance: string; simulada: boolean };
  fuentes: { nombre: string; actualizado_en: string | null }[];
  datos_insuficientes: boolean;
}

export interface EscenarioInfo {
  clave: string;
  nombre: string;
  descripcion: string;
}

export interface Evaluacion {
  avisos: Aviso[];
  generado_en: string;
  reglas: { version: string; modo: string; nota: string } & Record<string, unknown>;
  escenario: EscenarioInfo | null;
  error_pronostico: string | null;
}

export interface Escenarios {
  activo: string | null;
  escenarios: EscenarioInfo[];
}

export interface GeoJSONArroyos {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    geometry: { type: "LineString"; coordinates: [number, number][] };
    properties: { id: string; nombre: string; canalizacion_osm: string; canalizacion_verificada: string };
  }[];
  metadatos: { atribucion?: string; licencia?: string; fecha_datos_osm?: string; nota?: string };
}

// --- Voz ----------------------------------------------------------------------------------------------------

/** Reporte dictado: texto mejorado (sin agregar nada) y categoría SOLO de la lista del servidor, o «otro». */
export interface Transcripcion {
  texto: string;
  texto_dictado: string;
  tipo: string;
  nombre_tipo: string;
  tipo_elegido_por: "palabras_clave" | "qvac";
  mejorado_por: "qvac" | "reglas";
  motivo_mejora: string | null;
  datos_retirados: number;
  /** false si no quedó nada que reportar (silencio, ruido o una frase que Whisper inventa sola) */
  entendido: boolean;
  /** vías y nombres de barrios o arroyos corregidos con los datos de la ciudad */
  lugares_corregidos: { antes: string; despues: string }[];
  modelo: string;
  latencia_s: number;
}

// --- Preguntar al plan --------------------------------------------------------------------------------------

export interface RespuestaPlan {
  pregunta: string;
  interpretada_por: "qvac" | "palabras_clave";
  motivo: string | null;
  latencia_s: number | null;
  consulta: { filtros: { campo: string; op: string; valor: string | number }[];
    orden: { campo: string; desc: boolean } | null; limite: number | null };
  entendido: string;
  respuesta: string;
  columnas: { campo: string; nombre: string }[];
  filas: (Record<string, string | number> & { nombre: string; tipo_nombre: string; medida_nombre: string })[];
}

// --- Seguimiento en campo -----------------------------------------------------------------------------------------

export type EstadoTarea = "pendiente" | "en_curso" | "hecha" | "bloqueada";
export type EstadoPlanCampo = "por_iniciar" | "en_ejecucion" | "con_bloqueos" | "terminado";

export interface ResumenCampo {
  zona: string;
  nombre: string;
  tipo: TipoAmenaza;
  version: number;
  enviado_en: string;
  enviado_por: string;
  estado: EstadoPlanCampo;
  estado_nombre: string;
  total: number;
  conteo: Record<EstadoTarea, number>;
  ultimo_cambio: string;
  /** Código interno y nombre de la opción que se envió. */
  opcion?: string | null;
  nombre_opcion?: string | null;
  /** Solo en el plan del funcionario: false si la propuesta actual cambió y campo aún tiene la versión anterior. */
  al_dia?: boolean;
}

/** Cifra de un texto redactado que contradice los datos estructurados (el texto se conserva tal cual). */
export type CifraPorRevisar = { cita: string; nota: string };

export interface TareaCampo {
  /** Solo en la vista de la alcaldía: cifras del texto que contradicen los datos. */
  revisar?: CifraPorRevisar[];
  id: number;
  zona: string;
  version: number;
  orden: number;
  seccion: string;
  texto: string;
  responsable: string | null;
  evidencia: string | null;
  estado: EstadoTarea;
  nota: string;
  actualizado_en: string;
  actualizado_por: string;
  fotos: number;
}

export interface HistorialCampo {
  id: number;
  tarea: number | null;
  zona: string;
  fecha: string;
  estado: EstadoTarea | "enviado";
  nota: string;
  fotos: number;
  por: string;
  texto: string | null;
}

export interface InmuebleCampo {
  id: string;
  direccion_aprox: string | null;
  barrio: string;
  lat: number;
  lon: number;
  nivel: Nivel;
  puntaje: number;
  posicion: number;
  personas: number;
  construccion_nueva: boolean;
  fecha_ultima_visita: string | null;
  acciones: string[];
}

export interface PlanCampo extends ResumenCampo {
  plan: PlanDetallado & {
    nombre_zona: string; tipo: TipoAmenaza; nombre_tipo: string; localidad: string; barrios: string[];
    medida_nombre: string; nombre_opcion: string;
  };
  tareas: TareaCampo[];
  historial: HistorialCampo[];
  /** Solo en la vista de campo. */
  inmuebles?: InmuebleCampo[];
}

/** Lo que campo necesita para registrar una visita (sin datos de hogares). */
export interface InmuebleVisita {
  id: string;
  direccion_aprox: string | null;
  barrio: string;
  id_zona: string;
  tipo: TipoAmenaza;
  nombre_tipo: string;
  nivel_amenaza: string;
  material: string | null;
  estado_estructural: string | null;
  muro_contencion: boolean | null;
  num_pisos: number | null;
  personas: number;
  puntaje: number;
  nivel: Nivel;
  posicion: number;
  lat: number;
  lon: number;
  fecha_ultima_visita: string | null;
  visitas: Visita[];
}

// --- Umbral propio de cada inmueble y riesgo en vivo -------------------------------------------------------------

export type EstadoVivo = "normal" | "preaviso" | "alerta";

export interface VivoInmueble {
  intensidad: number;
  estado: EstadoVivo;
  puntaje: number;
  nivel: Nivel;
  puntaje_en_vivo: number;
  nivel_en_vivo: Nivel;
  motivo: string;
}

export interface ComponenteUmbral {
  clave: string;
  nombre: string;
  dato: string;
  valor: number;
  tipico?: number;
  peso: number;
  reduccion: number;
  mm_h?: number;
}

export interface UmbralFicha {
  umbral_zona_mm_h: number | null;
  umbral_mm_h: number | null;
  umbral_acumulado_mm: number | null;
  horas_acumulado: number;
  susceptibilidad: number;
  componentes: ComponenteUmbral[];
  /** Lluvia de ahora en la zona del inmueble (null si ninguna fuente la reporta). */
  lluvia_mm_h?: number | null;
  en_vivo: VivoInmueble | null;
}

export interface FuenteEnVivo {
  clave: string;
  nombre: string;
  tipo: string;
  estado: "pendiente" | "ok" | "sin_clave" | "apagada" | "error";
  motivo: string | null;
  consultada: string | null;
  zonas_con_dato: number;
}

export interface ConteoVivo { inmuebles: number; personas: number; vulnerables: number }

export interface RespuestaEnVivo {
  modo: "en_vivo" | "repeticion";
  hora: string | null;
  resumen: { en_alerta: ConteoVivo; en_preaviso: ConteoVivo; suben_a_critico: ConteoVivo; suben_de_nivel: ConteoVivo;
    criticos_en_vivo: ConteoVivo };
  zonas: { zona: string; nombre: string; tipo: string; umbral_zona_mm_h: number | null; mm_h: number | null;
    acumulado_72h: number | null; fuente: string | null; alerta_deslizamiento: string | null; alerta_incendio: string | null; fuente_alerta: string | null; en_alerta: number; en_preaviso: number;
    suben_a_critico: number; personas_en_alerta: number; notas?: string[] }[];
  inmuebles: ({ id: string; zona: string; barrio: string; lat: number; lon: number; personas: number; vulnerables: number;
    umbral_mm_h: number | null; umbral_zona_mm_h: number | null } & VivoInmueble)[];
  total_activos: number;
  fuentes: FuenteEnVivo[];
}

// --- Alertas tempranas (SMS Vonage + push / en la app) -------------------------------------------------------
export type NivelAlerta = 1 | 2 | 3;
export type RefugioAlerta = { id?: string; nombre: string | null; rotulo?: string; categoria?: string; lat: number; lon: number;
  distancia_m?: number; minutos_a_pie?: number };
export type ConfigSMSAlerta = { proveedor: "vonage" | "simulado"; modo: "real" | "simulado"; credenciales: boolean;
  destino_prueba: string | null };
export type TextoSMS = { texto: string; caracteres: number; maximo: number; ascii: boolean };
export type VistaPreviaAlerta = {
  zona: { id: string; nombre: string; tipo: string; umbral_mm_h: number | null }; nivel: NivelAlerta; nombre_nivel: string;
  sms: TextoSMS; push: { titulo: string; texto: string }; refugio: RefugioAlerta | null; elegibles: number;
  excluidos_sin_consentimiento: number; por_nivel: Record<string, number>; sms_config: ConfigSMSAlerta;
};
export type AlertaPublica = {
  id: number; creada_en: string; zona: string; zona_nombre?: string; zona_tipo?: string; nivel: NivelAlerta;
  nombre_nivel: string; estado: "activa" | "normalizada" | "cerrada"; origen: string; titulo: string; texto: string;
  refugio: RefugioAlerta | null; punto: { lat: number; lon: number } | null; leida?: boolean;
};
export type ResultadoDespacho = {
  zona: VistaPreviaAlerta["zona"]; nivel: NivelAlerta; nombre_nivel: string; disparo: string; nombre_disparo: string;
  fecha: string; alerta: AlertaPublica; push: { titulo: string; texto: string; suscripciones?: number };
  refugio: RefugioAlerta | null; sms: TextoSMS | null; sms_config: ConfigSMSAlerta;
  enviados_reales_vonage: { destino: string; message_id: string | null; estado: string }[];
  enviados_simulados_dataset: number; excluidos_sin_consentimiento: number; omitidos_por_enfriamiento: number;
  por_nivel?: Record<string, number>; por_canal_preferido?: Record<string, number>; telefonos_muestra?: string[];
  notas?: string[]; regla?: string;
};
export type RegistroDespacho = {
  id: number; fecha: string; zona: string; nivel: NivelAlerta; disparo: string; canal: string; destinatarios: number;
  reales: number; simulados: number; excluidos: number; omitidos: number; telefonos: string; message_ids: string;
  modo: string; texto: string; nota: string | null;
};
export type BandejaAlertas = { alertas: AlertaPublica[]; no_leidas: number; radio_reporte_m: number; simulacion: boolean };
