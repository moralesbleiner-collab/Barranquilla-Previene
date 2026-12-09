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
  rol: "funcionario";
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
  /** Solo público. */
  decidido_por?: "qvac" | "regla";
}

export interface DecisionZona {
  por: "qvac" | "regla";
  razon: string;
  razon_de: "qvac" | "plantilla" | "regla";
  modelo: string | null;
  latencia_s: number | null;
  motivo: string | null;
  opcion: string;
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
