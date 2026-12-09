export type Nivel = "bajo" | "medio" | "alto" | "critico";
export type TipoAmenaza = "inundacion" | "deslizamiento" | "incendio";
export type Medida = "mitigar" | "reubicar" | "vigilar" | "comunicar";
export type Conteo = Record<Nivel, number>;

export const NIVELES: Nivel[] = ["bajo", "medio", "alto", "critico"];
export const NOMBRE_NIVEL: Record<Nivel, string> = { bajo: "Bajo", medio: "Medio", alto: "Alto", critico: "Crítico" };
export const NOMBRE_TIPO: Record<TipoAmenaza, string> = {
  inundacion: "Inundación",
  deslizamiento: "Deslizamiento",
  incendio: "Incendio de cobertura vegetal",
};
export const NOMBRE_MEDIDA: Record<Medida, string> = {
  mitigar: "Mitigar",
  reubicar: "Reubicar",
  vigilar: "Vigilar",
  comunicar: "Comunicar",
};

export interface EstadoQvac {
  habilitado: boolean;
  modelo: string;
  estado: "sin_iniciar" | "cargando" | "listo" | "error" | "deshabilitado";
  progreso_descarga: number | null;
  error: string | null;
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

export interface EstadoDatos {
  origen: string;
  es_demo: boolean;
  parcial: boolean;
  titulo: string | null;
  nota: string | null;
  generado_en: string | null;
  zonas_amenaza: number;
  inmuebles: number;
  fuera_de_amenaza: number;
  hogares: number;
  avisos: string[];
  qvac: EstadoQvac;
}

/** Lista compacta para el mapa: p/n = hoy, pd/nd = con el plan, r = reubicado. */
export interface PuntoInmueble {
  id: string;
  lat: number;
  lon: number;
  zona: string;
  t: TipoAmenaza;
  p: number;
  n: Nivel;
  pd: number;
  nd: Nivel;
  r: boolean;
}

export interface Factor {
  grupo: "fisica" | "social";
  clave: string;
  nombre: string;
  valor: string;
  puntaje: number;
  peso: number;
  aporte: number;
  faltante: boolean;
}

export interface Evaluacion {
  puntaje: number;
  nivel: Nivel;
  tipo_dominante: TipoAmenaza;
  reubicado: boolean;
  explicacion: string;
  por_tipo: {
    tipo: TipoAmenaza;
    nombre_tipo: string;
    nivel_amenaza: string;
    a: number;
    vf: number;
    vs: number;
    puntaje: number;
    factores: Factor[];
  }[];
}

export interface DetalleInmueble {
  id: string;
  zona: string;
  uso: string;
  material: string | null;
  estado: string | null;
  pisos: number | null;
  ocupacion_informal: boolean | null;
  amenazas: { tipo: TipoAmenaza; nombre_tipo: string; nivel: string; zona_amenaza: string }[];
  hogares: {
    personas: number | null;
    menores_5: number | null;
    mayores_65: number | null;
    personas_discapacidad: number | null;
    pobreza: boolean | null;
  }[];
  antes: Evaluacion;
  medida_zona: { clave: Medida; nombre: string };
  despues: Evaluacion;
}

export interface ComparacionMedida {
  medida: Medida;
  nombre: string;
  aplicable: boolean;
  nota: string;
  criticos_que_bajan: number | null;
  criticos_siguen_altos: number | null;
  inmuebles_que_bajan: number | null;
  riesgo_medio_despues: number | null;
  reubicados: number | null;
}

export interface ZonaPlan {
  orden: number;
  zona: string;
  tipo_dominante: TipoAmenaza;
  nombre_tipo: string;
  inmuebles: number;
  personas: number;
  conteo_antes: Conteo;
  conteo_despues: Conteo;
  riesgo_medio_antes: number;
  riesgo_medio_despues: number;
  medida: Medida;
  medida_nombre: string;
  accion: string;
  por_que: string;
  por_que_orden: string;
  criticos_que_bajan: number;
  inmuebles_que_bajan: number;
  reubicados: number;
  comparacion: ComparacionMedida[];
  criticos_que_bajan_acumulado: number;
}

export interface Plan {
  resumen: {
    inmuebles: number;
    zonas: number;
    conteo_antes: Conteo;
    conteo_despues: Conteo;
    criticos_antes: number;
    criticos_que_bajan: number;
    reubicados: number;
    personas_en_criticos_antes: number;
    personas_en_criticos_despues: number;
    riesgo_medio_antes: number;
    riesgo_medio_despues: number;
    medidas: Partial<Record<Medida, number>>;
  };
  zonas: ZonaPlan[];
}

export interface Supuestos {
  formula: string;
  valor_amenaza: Record<string, number>;
  valor_material: Record<string, number>;
  valor_estado: Record<string, number>;
  valor_pisos: Record<string, number>;
  valor_informal: Record<string, number>;
  valor_faltante: number;
  pesos_fisica: Record<TipoAmenaza, Record<string, number>>;
  pesos_social: Record<string, number>;
  umbrales: Record<string, number>;
  umbral_no_mitigable: number;
  medidas: Record<Medida, { nombre: string; descripcion: string; efecto: string; factor_amenaza?: Record<string, number>; factor_social?: number }>;
}

export type GeoJSONAmenazas = GeoJSON.FeatureCollection<
  GeoJSON.Polygon | GeoJSON.MultiPolygon,
  { id: string; nombre: string; tipo: TipoAmenaza; nombre_tipo: string; nivel: "baja" | "media" | "alta" }
>;

// --- Vista ciudadana -------------------------------------------------------------------------------------------

export interface Sector {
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

/** Sin datos de hogares: la vista ciudadana es pública. */
export interface Consulta {
  lat: number;
  lon: number;
  amenazas: { tipo: TipoAmenaza; nombre_tipo: string; nivel: "baja" | "media" | "alta"; zona: string }[];
  inmueble: null | {
    distancia_m: number;
    nivel: Nivel;
    puntaje: number;
    tipo_dominante: TipoAmenaza;
    pisos: number | null;
    material: string | null;
    estado: string | null;
    factores_construccion: { nombre: string; valor: string; faltante: boolean }[];
    con_propuesta: { nivel: Nivel; puntaje: number; reasentamiento: boolean };
  };
  sector: null | {
    nombre: string;
    prioridad: number;
    medida: Medida;
    medida_nombre: string;
    accion: string;
    aviso: string;
  };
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
}

export interface Bandeja {
  reportes: Reporte[];
  por_sector: Record<string, number>;
  por_estado: Record<EstadoReporte, number>;
  tipos: Record<string, string>;
  estados: Record<EstadoReporte, string>;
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
