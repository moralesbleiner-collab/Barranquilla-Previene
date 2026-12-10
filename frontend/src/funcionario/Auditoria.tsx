/** Auditoría: limpieza de datos (qué se encontró y qué se hizo), bitácora de accesos (quién hizo qué) y cómo se
 * protegen los datos (Ley 1581 de 2012). Solo lectura. Poco texto a la vista: las explicaciones van tras «?». */
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { api, fechaHora, num } from "../api";
import type {
  ConstruccionNueva, EntradaBitacora, Limpieza, Modelo, Nivel, NivelAmenaza, RegistroDespacho, RegistroNotificacion, Visita,
} from "../tipos";
import { NIVELES, NOMBRE_TIPO } from "../tipos";
import Info from "../componentes/Info";
import { Chip, Cifra } from "./comunes";
import "./auditoria.css";

type Seccion = "limpieza" | "bitacora" | "privacidad";
const pct = (x: number) => `${num(x * 100)} %`;

const ACCIONES: Record<string, string> = {
  ingreso: "Ingresó", ingreso_fallido: "Clave incorrecta", salida: "Salió", ver_inmueble: "Abrió la ficha de un inmueble",
  exportar_priorizacion: "Descargó la priorización", exportar_plan: "Descargó el plan", registrar_visita: "Registró una visita",
  simular_notificacion: "Simuló una notificación", despachar_alerta: "Despachó una alerta", cambiar_reporte: "Cambió el estado de un reporte",
  ver_foto_reporte: "Vio una foto de un reporte", decidir_zona: "Pidió a QVAC crear el plan de una zona",
  preguntar_plan: "Preguntó al plan", enviar_plan_campo: "Envió un plan a campo", ver_plan_campo: "Abrió un plan en campo",
  avance_plan_campo: "Cambió el estado de una acción", ver_foto_campo: "Vio una foto de evidencia",
};
const ROLES: Record<string, string> = { funcionario: "Alcaldía", campo: "Campo", publico: "Público" };

const ACCESO: { dato: string; publico: string; alcaldia: string; campo: string }[] = [
  { dato: "Mapa de amenazas y cauces", publico: "Sí", alcaldia: "Sí", campo: "—" },
  { dato: "Plan por zona (medida, orden, costo, meta)", publico: "Sí, agregado", alcaldia: "Sí, con inmuebles", campo: "Solo los planes enviados" },
  { dato: "Conteos por nivel en zona o barrio", publico: "Sí; de 1 a 4 se muestra «<5»", alcaldia: "Exactos", campo: "—" },
  { dato: "Inmueble: puntaje, nivel y posición", publico: "No", alcaldia: "Sí, con factores", campo: "Solo los de sus zonas" },
  { dato: "Dirección aproximada y ubicación", publico: "No", alcaldia: "Sí", campo: "Sí, para llegar" },
  { dato: "Hogares: personas, menores, mayores, discapacidad", publico: "No", alcaldia: "Sí, sin nombres", campo: "Solo cuántas personas" },
  { dato: "SISBÉN y tenencia", publico: "No", alcaldia: "Sí (solo para el puntaje)", campo: "No" },
  { dato: "Teléfono", publico: "No", alcaldia: "Enmascarado (300***1234)", campo: "No" },
  { dato: "Fotos de reportes ciudadanos", publico: "No", alcaldia: "Sí, sin metadatos", campo: "No" },
  { dato: "Nombre, cédula o edad exacta del jefe de hogar", publico: "No", alcaldia: "No: no se cargan", campo: "No" },
];

const MEDIDAS = [
  ["Minimización", "Los campos del jefe de hogar no se cargan en memoria. Los teléfonos se muestran enmascarados. Campo no recibe datos de hogares."],
  ["Finalidad", "Los datos se usan solo para priorizar, planear y ejecutar el plan; el modelo no decide solo: la oficina revisa la ficha."],
  ["Consentimiento", "Los mensajes directos solo van a los hogares que aceptaron recibir notificaciones (acepta_notificaciones = sí). Los demás reciben la alerta general de su zona."],
  ["Acceso restringido", "Tres roles. Alcaldía y campo exigen cada uno su clave y una sesión de 8 horas; la credencial de la sesión viaja oculta en la petición, nunca en la dirección web."],
  ["Supresión de conteos pequeños", "La vista pública no muestra conteos de 1 a 4 para que nadie identifique a una familia."],
  ["Trazabilidad", "Cada consulta de ficha, descarga, visita, envío a campo, cambio de estado y notificación queda en la bitácora con fecha, rol y, en campo, el nombre de la persona."],
  ["Reportes y notas", "Se piden sin nombre ni teléfono; si alguien escribe un número, correo o cédula, se retira antes de guardar. Igual con las notas de campo."],
  ["Fotos", "Se redibujan en el celular y el servidor les vuelve a quitar la ubicación GPS, el modelo del celular y la fecha."],
  ["Lugares del ciudadano", "«Mis lugares» se guardan solo en el celular. Al pronóstico solo viaja una celda de unos 2 km."],
  ["Simulación", "Los hogares del dataset no reciben mensajes: sus teléfonos vienen enmascarados y los datos son sintéticos. El único SMS real va al número de prueba verificado en Vonage (VONAGE_TEST_PHONE), y solo si hay credenciales."],
  ["Antispam", "Un mismo número no recibe más de un SMS automático cada 120 minutos para la misma zona; el envío manual de la alcaldía no espera. Los teléfonos siempre salen enmascarados (57300***6368)."],
];

/** Nombres llanos de los factores del modelo (los mismos rótulos que usa la ficha del inmueble). */
const NOMBRE_FACTOR: Record<string, string> = {
  nivel: "Amenaza de la zona", fisica: "Cauce, pendiente o vegetación", eventos: "Eventos en el inmueble",
  zona: "Historial de la zona", material: "Material", estado: "Estado estructural", informal: "Ocupación informal",
  especifica: "Sin alcantarillado o muro", composicion: "Niños, mayores, discapacidad", sisben: "Grupo SISBÉN",
  tenencia: "Tenencia", hacinamiento: "Hacinamiento (m²/persona)", acceso_salud: "Distancia a salud",
  acceso_via: "Distancia a vía de salida",
};
const NOMBRE_FALTANTE: Record<string, string> = { material: "material", estado: "estado estructural" };
const NOMBRE_AMENAZA: Record<NivelAmenaza, string> = { alta: "Alta", media: "Media", baja: "Baja" };

// --- Íconos: forma además del color --------------------------------------------------------------------------
type NombreIcono = "ok" | "info" | "aviso" | "alerta" | "no" | "parcial" | "guion" | "escudo" | "flecha" | "error" | "reloj"
  | "casa" | "descarga";
function Icono({ nombre, tam = 16 }: { nombre: NombreIcono; tam?: number }) {
  const p = { width: tam, height: tam, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true, focusable: false };
  switch (nombre) {
    case "ok": return <svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
    case "info": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5h.01" /></svg>;
    case "aviso":
    case "parcial": return <svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" /></svg>;
    case "alerta": return <svg {...p}><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4M12 17.2h.01" /></svg>;
    case "error": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>;
    case "no": return <svg {...p}><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg>;
    case "escudo": return <svg {...p}><path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6L12 3Z" /><path d="M8.8 12.2l2.2 2.2 4.2-4.4" /></svg>;
    case "flecha": return <svg {...p}><path d="M9 6l6 6-6 6" /></svg>;
    case "reloj": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case "casa": return <svg {...p}><path d="M4 11.5 12 5l8 6.5V20H4v-8.5Z" /><path d="M10 20v-5h4v5" /></svg>;
    case "descarga": return <svg {...p}><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" /></svg>;
    default: return <svg {...p}><path d="M6 12h12" /></svg>;
  }
}

/** Mostrar u ocultar un bloque (tablas y detalle): primero el resumen, el detalle al pulsar. */
function Desplegable({ etiqueta, cuenta, children }: { etiqueta: string; cuenta?: number; children: ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const id = useId();
  return (
    <div className="au-desp">
      <button type="button" className="au-desp-btn" aria-expanded={abierto} aria-controls={id} onClick={() => setAbierto(!abierto)}>
        <span className={`au-chevron${abierto ? " abierto" : ""}`}><Icono nombre="flecha" tam={14} /></span>
        {abierto ? "Ocultar" : "Ver"} {etiqueta}
        {cuenta !== undefined && <span className="au-cuenta">{num(cuenta)}</span>}
      </button>
      <div id={id} hidden={!abierto}>{abierto && children}</div>
    </div>
  );
}

/** Encabezado de tarjeta: título corto + «?» + acciones. */
function Cabeza({ id, titulo, ayuda, children }: { id: string; titulo: ReactNode; ayuda?: ReactNode; children?: ReactNode }) {
  return (
    <div className="au-cab">
      <h3 id={id}>{titulo}{ayuda && <Info etiqueta={`¿Qué es «${typeof titulo === "string" ? titulo : "esta sección"}»?`}>{ayuda}</Info>}</h3>
      {children}
    </div>
  );
}

/** Tarjeta de resumen: ícono + frase corta + cifras grandes. Lo primero que se lee. */
function Resumen({ tono, icono, titulo, linea, ayuda, cifras }: {
  tono: "ok" | "info" | "aviso" | "error"; icono: NombreIcono; titulo: ReactNode; linea?: ReactNode; ayuda?: ReactNode;
  cifras?: { rotulo: string; valor: ReactNode; icono?: NombreIcono }[];
}) {
  return (
    <section className={`au-resumen t-${tono}`} aria-live="polite">
      <span className="au-resumen-icono"><Icono nombre={icono} tam={18} /></span>
      <div className="au-resumen-texto">
        <h3>{titulo}{ayuda && <Info etiqueta="Más detalle">{ayuda}</Info>}</h3>
        {linea && <p>{linea}</p>}
      </div>
      {cifras && cifras.length > 0 && (
        <dl className="au-conteo">
          {cifras.map((c) => (
            <div key={c.rotulo}>
              <dt>{c.icono && <Icono nombre={c.icono} tam={13} />}{c.rotulo}</dt><dd>{c.valor}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function Cargando({ texto }: { texto: string }) {
  return <p className="au-estado cargando" role="status"><span className="au-girador" aria-hidden="true" />{texto}</p>;
}

function ErrorCarga({ texto }: { texto: string }) {
  return (
    <p className="au-estado au-error" role="alert">
      <Icono nombre="error" /><span><b>No se pudo cargar.</b> {texto}</span>
    </p>
  );
}

function Vacio({ children }: { children: ReactNode }) {
  return <p className="au-vacio"><Icono nombre="info" /><span>{children}</span></p>;
}

function PastillaAmenaza({ nivel }: { nivel: NivelAmenaza }) {
  const icono: NombreIcono = nivel === "alta" ? "alerta" : nivel === "media" ? "aviso" : "guion";
  return <span className={`au-pastilla a-${nivel}`}><Icono nombre={icono} tam={13} />{NOMBRE_AMENAZA[nivel] ?? nivel}</span>;
}

// --- Supuestos del modelo --------------------------------------------------------------------------------------
function Pesos({ sigla, titulo, ayuda, pesos }: { sigla: string; titulo: string; ayuda?: ReactNode; pesos: Record<string, number> }) {
  return (
    <div className="pesos au-pesos">
      <h4><span className="au-sigla">{sigla}</span>{titulo}{ayuda && <Info etiqueta={`¿Qué es ${titulo}?`}>{ayuda}</Info>}</h4>
      <ul>
        {Object.entries(pesos).map(([k, v]) => (
          <li key={k} title={k.replace(/_/g, " ")}>
            <span className="au-peso-nombre">{NOMBRE_FACTOR[k] ?? k.replace(/_/g, " ")}</span>
            <span className="au-peso-barra" aria-hidden="true"><i style={{ width: `${Math.min(100, v * 100)}%` }} /></span>
            <b>{pct(v)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Termino({ sigla, nombre, ayuda, children }: { sigla: string; nombre: string; ayuda: ReactNode; children?: ReactNode }) {
  return (
    <div className="au-termino">
      <span className="au-sigla grande">{sigla}</span>
      <span className="au-termino-nombre">{nombre}<Info etiqueta={`¿Qué es ${sigla}, ${nombre}?`}>{ayuda}</Info></span>
      {children}
    </div>
  );
}

function Supuestos({ m }: { m: Modelo }) {
  const a = m.amenaza as Modelo["amenaza"] & { eventos_previos?: string; historial_zona?: string };
  const faltante = Object.entries(m.valor_faltante).map(([k, v]) => `${NOMBRE_FALTANTE[k] ?? k} ${num(v, 2)}`).join(", ");
  const umbral = (n: Nivel) => m.umbrales[n];
  return (
    <section className="tarjeta-panel au-supuestos" aria-labelledby="au-supuestos-titulo">
      <Cabeza id="au-supuestos-titulo" titulo="Supuestos del modelo"
        ayuda={<>Puntaje de 0 a 100 para ordenar visitas. El modelo no decide solo: la oficina revisa la ficha.</>} />
      <div className="au-ecuacion" role="group" aria-label="Riesgo = Amenaza × Vulnerabilidad × Exposición">
        <Termino sigla="A" nombre="Amenaza" ayuda={<>Peligro del lugar: inundación, deslizamiento o incendio forestal.</>} />
        <span className="au-op" aria-hidden="true">×</span>
        <div className="au-termino">
          <span className="au-sigla grande">V</span>
          <span className="au-termino-nombre">Vulnerabilidad</span>
          <span className="au-mezcla">
            <span><abbr title="Vulnerabilidad física">Vf</abbr> física <b>{pct(m.peso_vf)}</b>
              <Info etiqueta="¿Qué es Vf?">Vulnerabilidad física: cómo está construida la vivienda.</Info></span>
            <span><abbr title="Vulnerabilidad social">Vs</abbr> social <b>{pct(m.peso_vs)}</b>
              <Info etiqueta="¿Qué es Vs?">Vulnerabilidad social: fragilidad del hogar (niños, mayores, discapacidad, SISBÉN, tenencia).</Info></span>
          </span>
        </div>
        <span className="au-op" aria-hidden="true">×</span>
        <Termino sigla="E" nombre="Exposición" ayuda={<>Personas en la vivienda: más personas, más riesgo. Vivienda reubicada = 0.</>} />
        <span className="au-op" aria-hidden="true">=</span>
        <div className="au-termino resultado">
          <span className="au-sigla grande">0–100</span>
          <span className="au-termino-nombre">Puntaje</span>
        </div>
      </div>
      <div className="au-fila-niveles">
        <span className="au-rotulo">Niveles</span>
        <ul className="au-niveles">
          {NIVELES.map((n) => {
            const desde = umbral(n);
            const texto = desde !== undefined ? `desde ${num(desde)}`
              : n === "bajo" && umbral("medio") !== undefined ? `menos de ${num(umbral("medio"))}` : null;
            return texto ? <li key={n}><Chip nivel={n} /><span>{texto}</span></li> : null;
          })}
        </ul>
        <span className="au-chip">
          <Icono nombre="info" tam={13} />Datos vacíos: sin inventar
          <Info etiqueta="¿Qué pasa con los datos vacíos?">
            Cada factor va de 0 a 1. Si falta un dato se usa un valor de referencia ({faltante || "no declarado"}) y la
              ficha lo marca «sin dato» para pedirlo en visita.
          </Info>
        </span>
      </div>
      <div className="rejilla-pesos">
        <Pesos sigla="A" titulo="Amenaza" pesos={m.amenaza.pesos} />
        <Pesos sigla="Vf" titulo="Vulnerabilidad física" pesos={m.vulnerabilidad_fisica.pesos} />
        <Pesos sigla="Vs" titulo="Vulnerabilidad social" pesos={m.vulnerabilidad_social.pesos}
          ayuda={<>SISBÉN: encuesta del Estado que clasifica hogares en grupos A a D (A, el más pobre).</>} />
      </div>
      <Desplegable etiqueta={`fórmula técnica (versión ${m.version})`}>
        <p className="formula">{m.formula}</p>
        <ul className="lista-supuestos">
          {a.eventos_previos && <li><b>Eventos previos:</b> {a.eventos_previos}.</li>}
          {a.historial_zona && <li><b>Historial de la zona:</b> {a.historial_zona}.</li>}
          <li><b>Exposición:</b> {m.exposicion.formula}; una vivienda reubicada queda en 0.</li>
          <li><b>Niveles:</b> {Object.entries(m.umbrales).map(([k, v]) => `${k} desde ${v}`).join(", ")}.</li>
          {m.fuente && <li><b>Fuente:</b> {m.fuente}.</li>}
        </ul>
      </Desplegable>
    </section>
  );
}

// --- Limpieza de datos -----------------------------------------------------------------------------------------
function LimpiezaDatos({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [limpieza, setLimpieza] = useState<Limpieza | null>(null);
  const [nuevas, setNuevas] = useState<ConstruccionNueva[]>([]);
  const [visitas, setVisitas] = useState<Visita[]>([]);
  const [modelo, setModelo] = useState<Modelo | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const fallo = (e: Error) => setError(String(e.message ?? e));
    api.limpieza().then(setLimpieza).catch(fallo);
    api.nuevas().then(setNuevas).catch(fallo);
    api.visitas().then(setVisitas).catch(fallo);
    api.modelo().then(setModelo).catch(fallo);
  }, []);
  const descargar = () => {
    if (!limpieza?.markdown) return;
    const url = URL.createObjectURL(new Blob([limpieza.markdown], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "reporte_limpieza.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  if (error) return <ErrorCarga texto={error} />;
  if (!limpieza) return <Cargando texto="Cargando la limpieza…" />;
  const r = limpieza.resumen;
  const sinVisita = nuevas.filter((n) => !n.fecha_ultima_visita);
  const enAlta = sinVisita.filter((n) => n.nivel_amenaza === "alta");
  return (
    <>
      <Resumen tono="ok" icono="ok" titulo={`${num(r.inmuebles_validos)} inmuebles listos para el análisis`}
        linea="Nada se borra en silencio."
        ayuda={<>De {num(r.filas_leidas)} filas leídas se excluyeron {num(r.excluidos)} y se aplicaron{" "}
          {num(r.correcciones)} correcciones. Los datos vacíos no se rellenan: se marcan en la ficha.</>} />
      <div className="kpis au-kpis">
        <Cifra valor={num(r.filas_leidas)} rotulo="Filas leídas" />
        <Cifra valor={num(r.inmuebles_validos)} rotulo="Inmuebles válidos" detalle={`${num(r.excluidos)} excluidos`} />
        <Cifra valor={num(r.correcciones)} rotulo="Correcciones" />
        <Cifra valor={num(r.vacios_marcados)} rotulo="Vacíos marcados" detalle="sin inventar" />
        <Cifra valor={num(r.hogares)} rotulo="Hogares" detalle={`${num(r.personas)} personas`} />
      </div>
      <div className="dos-columnas">
        <section className="tarjeta-panel" aria-labelledby="au-problemas">
          <Cabeza id="au-problemas" titulo="Problemas y acción"
            ayuda={<>Pulse un problema para ver ejemplos. El reporte .md (texto) trae la lista completa.</>}>
            <button className="btn-secundario au-boton" onClick={descargar} disabled={!limpieza.markdown}>
              <Icono nombre="descarga" />Reporte (.md)
            </button>
          </Cabeza>
          {limpieza.correcciones.length === 0 ? (
            <Vacio>Sin problemas en los datos.</Vacio>
          ) : (
            <div className="au-tabla-caja" tabIndex={0} role="region" aria-label="Problemas encontrados">
              <table className="tabla au-tabla">
                <thead><tr><th scope="col">Problema</th><th scope="col" className="num">Registros</th>
                  <th scope="col">Acción</th></tr></thead>
                <tbody>
                  {limpieza.correcciones.map((c) => (
                    <tr key={c.clave}>
                      <td>
                        <button className="enlace au-desplegar" onClick={() => setAbierta(abierta === c.clave ? null : c.clave)}
                          aria-expanded={abierta === c.clave}>
                          <span className={`au-chevron${abierta === c.clave ? " abierto" : ""}`}><Icono nombre="flecha" tam={14} /></span>
                          {c.titulo}
                        </button>
                        {abierta === c.clave && (
                          c.detalle.length === 0 ? <p className="au-detalle-vacio">Sin ejemplos.</p> : (
                            <ul className="detalle-correccion au-detalle">
                              {c.detalle.slice(0, 12).map((d) => <li key={d}>{d}</li>)}
                              {c.detalle.length > 12 && <li>… y {num(c.detalle.length - 12)} más (ver el reporte .md).</li>}
                            </ul>
                          )
                        )}
                      </td>
                      <td className="num"><span className="au-cuenta">{num(c.cantidad)}</span></td>
                      <td>{c.accion}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="tarjeta-panel" aria-labelledby="au-nuevas">
          <Cabeza id="au-nuevas" titulo="Construcciones 2026 sin visita"
            ayuda={<>Nunca visitadas. El plan las pone en «Vigilar y controlar la ocupación». Pulse un código para abrir
              su ficha.</>} />
          <dl className="au-datos">
            <div><dt><Icono nombre="casa" tam={13} />Sin visita</dt><dd>{num(sinVisita.length)}</dd>
              <dd className="au-de">de {num(nuevas.length)} nuevas</dd></div>
            <div className={enAlta.length ? "t-aviso" : undefined}><dt><Icono nombre="alerta" tam={13} />Amenaza alta</dt>
              <dd>{num(enAlta.length)}</dd><dd className="au-de">sin visita</dd></div>
          </dl>
          {sinVisita.length === 0 ? (
            <Vacio>{nuevas.length === 0 ? "Sin construcciones nuevas." : "Todas tienen visita."}</Vacio>
          ) : (
            <Desplegable etiqueta="lista" cuenta={sinVisita.length}>
              <div className="au-tabla-caja" tabIndex={0} role="region" aria-label="Construcciones nuevas sin visita">
                <table className="tabla au-tabla">
                  <thead><tr><th scope="col">Inmueble</th><th scope="col">Zona</th><th scope="col">Amenaza</th>
                    <th scope="col" className="num">Personas</th><th scope="col">Riesgo (0–100)</th></tr></thead>
                  <tbody>
                    {sinVisita.slice(0, 40).map((n) => (
                      <tr key={n.id} className={n.nivel_amenaza === "alta" ? "fila-critica" : ""}>
                        <td><button className="enlace" onClick={() => onAbrir(n.id)}
                          aria-label={`Abrir la ficha del inmueble ${n.id}`}>{n.id}</button>
                          <small className="regla">{n.barrio} · {n.tipo_ocupacion ?? "ocupación sin dato"}</small></td>
                        <td>{n.zona}<small className="regla">{NOMBRE_TIPO[n.tipo]}</small></td>
                        <td><PastillaAmenaza nivel={n.nivel_amenaza} /></td>
                        <td className="num">{num(n.personas)}</td>
                        <td><Chip nivel={n.nivel as Nivel} puntaje={n.puntaje} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {sinVisita.length > 40 && <p className="au-pie">Primeras 40 de {num(sinVisita.length)}.</p>}
            </Desplegable>
          )}
          <Cabeza id="au-visitas" titulo="Visitas de campo"
            ayuda={<>Las registra el equipo de campo (/campo). Al guardar, el puntaje se recalcula con lo observado.
              «Antes» es el riesgo previo a la visita.</>}>
            <span className="au-chip"><b>{num(visitas.length)}</b> registradas</span>
          </Cabeza>
          {visitas.length === 0 ? (
            <Vacio>Todavía no hay visitas.</Vacio>
          ) : (
            <Desplegable etiqueta="visitas" cuenta={visitas.length}>
              <div className="au-tabla-caja" tabIndex={0} role="region" aria-label="Visitas de campo registradas">
                <table className="tabla au-tabla">
                  <thead><tr><th scope="col">Fecha</th><th scope="col">Inmueble</th><th scope="col">Quién</th>
                    <th scope="col">Observado</th><th scope="col">Antes</th></tr></thead>
                  <tbody>
                    {[...visitas].reverse().map((v) => (
                      <tr key={v.id}>
                        <td className="au-fecha">{fechaHora(v.creada_en)}</td>
                        <td><button className="enlace" onClick={() => onAbrir(v.id_inmueble)}
                          aria-label={`Abrir la ficha del inmueble ${v.id_inmueble}`}>{v.id_inmueble}</button></td>
                        <td>{v.por ?? "—"}</td>
                        <td>{[v.estado_estructural, v.material, v.muro_contencion === null ? null : v.muro_contencion
                          ? "con muro" : "sin muro", ...v.senales].filter(Boolean).join(" · ") || "—"}</td>
                        <td><Chip nivel={v.nivel_antes} puntaje={v.puntaje_antes} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Desplegable>
          )}
        </section>
      </div>
      {modelo ? <Supuestos m={modelo} /> : <Cargando texto="Cargando el modelo…" />}
    </>
  );
}

// --- Bitácora y notificaciones simuladas -----------------------------------------------------------------------
function Bitacora() {
  const [bitacora, setBitacora] = useState<EntradaBitacora[] | null>(null);
  const [notifs, setNotifs] = useState<RegistroNotificacion[] | null>(null);
  const [despachos, setDespachos] = useState<RegistroDespacho[] | null>(null);
  const [rol, setRol] = useState("todos");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const fallo = (e: Error) => setError(String(e.message ?? e));
    api.bitacora().then(setBitacora).catch(fallo);
    api.notificaciones().then(setNotifs).catch(fallo);
    api.despachos().then(setDespachos).catch(fallo);
  }, []);
  const filas = useMemo(() => (bitacora ?? []).filter((b) => rol === "todos" || b.rol === rol), [bitacora, rol]);
  const ultima = bitacora?.[0];
  const porRol = (r: string) => (r === "todos" ? bitacora ?? [] : (bitacora ?? []).filter((b) => b.rol === r)).length;
  const totalDirectos = (notifs ?? []).reduce((s, n) => s + n.directos, 0);
  return (
    <>
      {error && <ErrorCarga texto={error} />}
      <Resumen tono="info" icono="reloj"
        titulo={bitacora === null ? (error ? "Bitácora no disponible" : "Cargando la bitácora…")
          : bitacora.length === 0 ? "Sin acciones registradas" : `${num(bitacora.length)} acciones recientes`}
        linea={ultima && <>Última: <b>{fechaHora(ultima.fecha)}</b> · {ultima.persona ?? ROLES[ultima.rol] ?? ultima.rol} ·{" "}
          {ACCIONES[ultima.accion] ?? ultima.accion}</>}
        ayuda={<>Cada ficha abierta, descarga, visita, envío a campo y notificación simulada queda anotada.</>}
        cifras={bitacora && bitacora.length > 0 ? [
          { rotulo: "Alcaldía", valor: num(porRol("funcionario")) },
          { rotulo: "Campo", valor: num(porRol("campo")) },
          { rotulo: "Público", valor: num(porRol("publico")) },
        ] : undefined} />
      <section className="tarjeta-panel" aria-labelledby="au-bitacora">
        <Cabeza id="au-bitacora" titulo="Bitácora de accesos"
          ayuda={<>Las {num(bitacora?.length ?? 0)} entradas más recientes, guardadas en el servidor; primero las últimas.
            Campo anota el nombre de la persona; la alcaldía usa una clave compartida.</>}>
          <div className="au-filtro" role="group" aria-label="Filtrar por rol">
            {(["todos", "funcionario", "campo", "publico"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={rol === k} className={rol === k ? "activo" : ""}
                onClick={() => setRol(k)}>
                {k === "todos" ? "Todos" : ROLES[k]}<span className="au-cuenta">{num(porRol(k))}</span>
              </button>
            ))}
          </div>
        </Cabeza>
        {bitacora === null ? (error ? null : <Cargando texto="Cargando la bitácora…" />)
          : filas.length === 0 ? (
            <Vacio>{rol === "todos" ? "Sin acciones todavía." : `Sin acciones de ${ROLES[rol] ?? rol}.`}</Vacio>
          ) : (
            <>
              <div className="au-tabla-caja" tabIndex={0} role="region" aria-label="Bitácora de accesos">
                <table className="tabla au-tabla">
                  <thead><tr><th scope="col">Fecha</th><th scope="col">Rol</th><th scope="col">Quién</th>
                    <th scope="col">Acción</th><th scope="col">Sobre qué</th></tr></thead>
                  <tbody>
                    {filas.slice(0, 120).map((b) => (
                      <tr key={b.id}>
                        <td className="au-fecha">{fechaHora(b.fecha)}</td>
                        <td><span className={`au-rol r-${b.rol}`}>{ROLES[b.rol] ?? b.rol}</span></td>
                        <td>{b.persona ?? "—"}</td>
                        <td className={b.accion === "ingreso_fallido" ? "au-accion-fallida" : undefined}>
                          {b.accion === "ingreso_fallido" && <Icono nombre="alerta" tam={13} />}
                          {ACCIONES[b.accion] ?? b.accion}
                        </td>
                        <td className="au-recurso">{b.recurso || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {filas.length > 120 && <p className="au-pie">Primeras 120 de {num(filas.length)}.</p>}
            </>
          )}
      </section>
      <Despachos despachos={despachos} error={!!error} />
      <section className="tarjeta-panel" aria-labelledby="au-notifs">
        <Cabeza id="au-notifs" titulo="Notificaciones simuladas"
          ayuda={<>Se simulan desde «Alertas por lluvia» o desde una zona en «Plan por zona». «Directos»: hogares que
            aceptaron mensajes. «Sin consentimiento»: solo reciben la alerta general de su zona.</>}>
          <span className="au-chip"><b>{num(notifs?.length ?? 0)}</b> simulaciones</span>
          <span className="au-chip"><b>{num(totalDirectos)}</b> directos</span>
        </Cabeza>
        <p className="au-destacado t-simulacion">
          <Icono nombre="escudo" />
          <span><b>Ningún mensaje real enviado</b> · sin teléfonos reales, datos sintéticos</span>
        </p>
        {notifs === null ? (error ? null : <Cargando texto="Cargando las notificaciones…" />)
          : notifs.length === 0 ? (
            <Vacio>Todavía no hay simulaciones.</Vacio>
          ) : (
            <Desplegable etiqueta="registro" cuenta={notifs.length}>
              <div className="au-tabla-caja" tabIndex={0} role="region" aria-label="Notificaciones simuladas">
                <table className="tabla au-tabla">
                  <thead><tr><th scope="col">Fecha</th><th scope="col">Zona</th><th scope="col">Motivo</th>
                    <th scope="col" className="num">Directos</th>
                    <th scope="col" className="num">Sin consentimiento</th></tr></thead>
                  <tbody>
                    {notifs.map((n) => (
                      <tr key={n.id}>
                        <td className="au-fecha">{fechaHora(n.fecha)}</td><td>{n.zona}</td><td>{n.motivo}</td>
                        <td className="num">{num(n.directos)}{n.por_canal && <small className="regla">{n.por_canal}</small>}</td>
                        <td className="num">{num(n.sin_consentimiento)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Desplegable>
          )}
      </section>
    </>
  );
}

// --- Despachos de alertas (SMS Vonage y push) ------------------------------------------------------------------
const NOMBRE_DISPARO: Record<string, string> = {
  automatico: "Automático por umbral", manual: "Manual Alcaldía", reporte: "Reporte ciudadano validado",
  campo: "Evento crítico en campo", normalizacion: "Normalización",
};
const NOMBRE_NIVEL: Record<number, string> = { 1: "Preventiva", 2: "Emergencia", 3: "Normalizada" };

function Despachos({ despachos, error }: { despachos: RegistroDespacho[] | null; error: boolean }) {
  const sms = (despachos ?? []).filter((d) => d.canal === "SMS Vonage");
  const reales = sms.reduce((s, d) => s + d.reales, 0);
  const simulados = sms.reduce((s, d) => s + d.simulados, 0);
  return (
    <section className="tarjeta-panel" aria-labelledby="au-despachos">
      <Cabeza id="au-despachos" titulo="Despachos de alertas"
        ayuda={<>Cada alerta despachada, por canal. «SMS Vonage»: 1 SMS real al número de prueba (si Vonage está configurado) y los
          hogares del dataset que autorizaron, en modo simulado. «Push»: aviso en la app y a los celulares suscritos cerca de la zona.
          Los teléfonos siempre salen enmascarados.</>}>
        <span className="au-chip"><b>{num(reales)}</b> SMS reales</span>
        <span className="au-chip"><b>{num(simulados)}</b> simulados</span>
      </Cabeza>
      {despachos === null ? (error ? null : <Cargando texto="Cargando los despachos…" />)
        : despachos.length === 0 ? (
          <Vacio>Todavía no hay despachos. Se envían desde «Alertas por lluvia» o desde una zona en «Plan por zona».</Vacio>
        ) : (
          <div className="au-tabla-caja" tabIndex={0} role="region" aria-label="Despachos de alertas">
            <table className="tabla au-tabla">
              <thead><tr><th scope="col">Fecha</th><th scope="col">Zona</th><th scope="col">Disparo</th><th scope="col">Canal</th>
                <th scope="col" className="num">Destinatarios</th><th scope="col">Teléfonos (enmascarados)</th></tr></thead>
              <tbody>
                {despachos.slice(0, 80).map((d) => (
                  <tr key={d.id}>
                    <td className="au-fecha">{fechaHora(d.fecha)}</td>
                    <td>{d.zona}<small className="regla">{NOMBRE_NIVEL[d.nivel] ?? d.nivel}</small></td>
                    <td>{NOMBRE_DISPARO[d.disparo] ?? d.disparo}</td>
                    <td>{d.canal}<small className="regla">{d.modo}</small></td>
                    <td className="num">{num(d.destinatarios)}
                      {d.canal === "SMS Vonage" && <small className="regla">{num(d.reales)} real · {num(d.simulados)} simulados
                        {d.excluidos ? ` · ${num(d.excluidos)} sin autorización` : ""}{d.omitidos ? ` · ${num(d.omitidos)} en espera` : ""}</small>}</td>
                    <td className="au-recurso">{d.telefonos || "—"}
                      {d.message_ids && <small className="regla">Vonage: {d.message_ids}</small>}
                      {d.nota && <small className="regla">{d.nota}</small>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </section>
  );
}

// --- Privacidad ------------------------------------------------------------------------------------------------
type Permiso = "si" | "parcial" | "no" | "na";
const ROTULO_PERMISO: Record<Permiso, string> = { si: "Lo ve", parcial: "Con límites", no: "No lo ve", na: "No aplica" };
const ICONO_PERMISO: Record<Permiso, NombreIcono> = { si: "ok", parcial: "parcial", no: "no", na: "guion" };
function permiso(texto: string): Permiso {
  if (texto === "—") return "na";
  if (texto.startsWith("No")) return "no";
  if (texto === "Sí" || texto === "Exactos") return "si";
  return "parcial";
}

function Celda({ texto }: { texto: string }) {
  const p = permiso(texto);
  return (
    <td className={`au-permiso p-${p}`} title={ROTULO_PERMISO[p]}>
      <span className="au-permiso-icono"><Icono nombre={ICONO_PERMISO[p]} tam={13} /></span>
      <span>{texto}{p === "na" && <span className="au-oculto"> ({ROTULO_PERMISO.na})</span>}</span>
    </td>
  );
}

function Medidas() {
  const [abiertas, setAbiertas] = useState<Set<string>>(() => new Set(["Simulación"]));
  const alternar = (t: string) => setAbiertas((s) => {
    const n = new Set(s);
    if (n.has(t)) n.delete(t); else n.add(t);
    return n;
  });
  return (
    <ul className="au-medidas">
      {MEDIDAS.map(([t, d]) => {
        const abierta = abiertas.has(t);
        const clave = t === "Simulación";
        return (
          <li key={t} className={`${clave ? "clave" : ""}${abierta ? " abierta" : ""}`}>
            <button type="button" aria-expanded={abierta} onClick={() => alternar(t)} title={d}>
              <span className="au-medida-icono"><Icono nombre={clave ? "escudo" : "ok"} tam={14} /></span>
              <span className="au-medida-titulo">{t}</span>
              <span className={`au-chevron${abierta ? " abierto" : ""}`}><Icono nombre="flecha" tam={14} /></span>
            </button>
            {abierta && <p>{d}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function Privacidad() {
  return (
    <>
      <Resumen tono="ok" icono="escudo" titulo="Cada rol ve solo lo necesario"
        linea={<>Ley 1581 de 2012 · <b>SMS real solo al número de prueba; hogares del dataset, simulados</b></>}
        ayuda={<>Público: sin datos de hogares ni inmuebles. Alcaldía: lo necesario, sin nombres ni cédulas. Campo: solo
          los planes enviados.</>}
        cifras={[
          { rotulo: "Roles", valor: "3" },
          { rotulo: "Medidas", valor: num(MEDIDAS.length), icono: "ok" },
        ]} />
      <div className="dos-columnas">
        <section className="tarjeta-panel" aria-labelledby="au-roles">
          <Cabeza id="au-roles" titulo="Qué ve cada rol"
            ayuda={<>SISBÉN: encuesta del Estado que clasifica hogares en grupos A a D. Tenencia: propia, arriendo o
              posesión sin título. «&lt;5» = menos de 5.</>} />
          <ul className="au-leyenda" aria-label="Leyenda">
            {(["si", "parcial", "no", "na"] as Permiso[]).map((p) => (
              <li key={p} className={`p-${p}`}><span className="au-permiso-icono"><Icono nombre={ICONO_PERMISO[p]} tam={13} /></span>
                {ROTULO_PERMISO[p]}</li>
            ))}
          </ul>
          <div className="au-tabla-caja" tabIndex={0} role="region" aria-label="Qué ve cada rol">
            <table className="tabla au-tabla">
              <thead><tr><th scope="col">Dato</th><th scope="col">Público</th><th scope="col">Alcaldía</th>
                <th scope="col">Campo</th></tr></thead>
              <tbody>
                {ACCESO.map((a) => (
                  <tr key={a.dato}><th scope="row" className="au-dato">{a.dato}</th><Celda texto={a.publico} />
                    <Celda texto={a.alcaldia} /><Celda texto={a.campo} /></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="tarjeta-panel" aria-labelledby="au-medidas">
          <Cabeza id="au-medidas" titulo="Medidas aplicadas"
            ayuda={<>Exigidas por la Ley 1581 de 2012 de protección de datos. Pulse una medida para ver qué hace.</>} />
          <Medidas />
        </section>
      </div>
    </>
  );
}

export default function Auditoria({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [seccion, setSeccion] = useState<Seccion>("limpieza");
  const secciones = [["limpieza", "Limpieza de datos"], ["bitacora", "Bitácora"], ["privacidad", "Privacidad"]] as const;
  return (
    <div className="pagina au">
      <div className="pagina-cab">
        <div>
          <h2>Auditoría</h2>
          <p className="nota">Datos limpiados, quién hizo qué y protección de datos. Solo lectura.</p>
        </div>
      </div>
      <div className="segmentos au-segmentos" role="tablist" aria-label="Secciones de la auditoría">
        {secciones.map(([k, t]) => (
          <button key={k} id={`au-tab-${k}`} role="tab" aria-selected={seccion === k} aria-controls="au-panel"
            className={seccion === k ? "activo" : ""} onClick={() => setSeccion(k)}>{t}</button>
        ))}
      </div>
      <div className="auditoria-cuerpo" id="au-panel" role="tabpanel" aria-labelledby={`au-tab-${seccion}`}>
        {seccion === "limpieza" && <LimpiezaDatos onAbrir={onAbrir} />}
        {seccion === "bitacora" && <Bitacora />}
        {seccion === "privacidad" && <Privacidad />}
      </div>
    </div>
  );
}
