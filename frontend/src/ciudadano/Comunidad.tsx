/** Piezas de la vista ciudadana: riesgo permanente del lugar, preguntas, reportes y seguimiento. */
import { useEffect, useMemo, useRef, useState } from "react";
import { BotonCerrar } from "../componentes/cierre";
import { api, conteo as conteoTxt, fechaHora, num } from "../api";
import { type COLOR_NIVEL, TRAZO_TIPO } from "../componentes/Mapa";
import { Narracion } from "../componentes/Narrador";
import Info from "../componentes/Info";
import type { Consulta, ConteoPublico, PreguntaFrecuente, Reporte, ReporteCreado, Respuesta, Seguimiento, Transcripcion } from "../tipos";
import { NIVELES, NOMBRE_NIVEL } from "../tipos";
import { type FotoLista, MAX_FOTOS, prepararFoto } from "./fotos";
import { RAPIDAS, avisarReporteNuevo } from "../componentes/categoriasReporte";
import { Grabadora, MAX_SEGUNDOS, vozPosible } from "./voz";

export type Punto = { lat: number; lon: number };

// --- Mi riesgo -------------------------------------------------------------------------------------------------

/** «Amenaza alta» dicho en palabras de todos los días: «peligro alto» (mismo nivel, solo cambia la palabra). */
export const PELIGRO: Record<string, string> = { baja: "bajo", media: "medio", alta: "alto" };

export function NivelChip({ nivel, puntaje }: { nivel: keyof typeof COLOR_NIVEL; puntaje?: number }) {
  return (
    <span className="nivel-chip">
      Riesgo {NOMBRE_NIVEL[nivel].toLowerCase()}{puntaje !== undefined && <b> · {puntaje} de 100</b>}
    </span>
  );
}

export function Consejos({ c }: { c: Consulta }) {
  return (
    <>
      {c.consejos.map((k, i) => (
        <details key={k.tipo} className="consejo" open={i === 0}>
          <summary>Qué hacer: {k.nombre_tipo.toLowerCase()}</summary>
          <h4>Señales de alerta</h4>
          <ul>{k.senales.map((s) => <li key={s}>{s}</li>)}</ul>
          <h4>Prepárate desde ya</h4>
          <ul>{k.antes.map((s) => <li key={s}>{s}</li>)}</ul>
          <h4>Si pasa</h4>
          <ul>{k.durante.map((s) => <li key={s}>{s}</li>)}</ul>
        </details>
      ))}
      <details className="consejo" open={c.consejos.length === 0}>
        <summary>Para cualquier emergencia</summary>
        <ul>{c.consejos_generales.map((s) => <li key={s}>{s}</li>)}</ul>
      </details>
    </>
  );
}

function Conteos({ titulo, total, personas, conteo }: { titulo: string; total: number; personas: number;
  conteo: ConteoPublico }) {
  return (
    <div className="conteos-publicos">
      <b>{titulo}</b> <small>{num(total)} viviendas · {num(personas)} personas</small>
      <ul className="datos-construccion">
        {[...NIVELES].reverse().map((n) => (
          <li key={n}><span>{NOMBRE_NIVEL[n]}</span>
            <b>{conteoTxt(conteo[n])}</b></li>
        ))}
      </ul>
    </div>
  );
}

export function MiRiesgo({ consulta, cargando, error, onReportar }: {
  consulta: Consulta | null;
  cargando: boolean;
  error: string | null;
  onReportar: () => void;
}) {
  if (cargando) return <p className="cz-espera-linea" role="status"><span className="cz-gira-punto" aria-hidden />Consultando el lugar…</p>;
  if (error) {
    return (
      <p className="nota error-suave" role="alert">No se pudo consultar el lugar.
        <Info etiqueta="Ver el error">{error}</Info></p>
    );
  }
  if (!consulta) return null;
  const { sector } = consulta;
  return (
    <div className="resultado">
      <h3 className="tp-etiqueta">Peligros mapeados aquí
        <Info etiqueta="¿Qué es un peligro mapeado?">
          Los mapas de la ciudad lo llaman «amenaza»: qué tan probable es que el agua, un deslizamiento o el fuego afecten
          esta zona. Baja, media o alta.
        </Info>
      </h3>
      {consulta.amenazas.length ? (
        <ul className="amenazas-lugar">
          {consulta.amenazas.map((a) => (
            <li key={a.tipo}>
              <svg width="22" height="10" aria-hidden>
                <line x1="1" y1="5" x2="21" y2="5" stroke="currentColor" strokeWidth="2.4"
                  strokeDasharray={TRAZO_TIPO[a.tipo]?.replace(" ", ",") ?? undefined} />
              </svg>
              Peligro <b>{PELIGRO[a.nivel] ?? a.nivel}</b> de {a.nombre_tipo.toLowerCase()}
            </li>
          ))}
        </ul>
      ) : (
        <p className="nota">
          Fuera de las zonas de peligro mapeadas, pero eso no descarta todo riesgo.
          <Info etiqueta="¿Por qué?">Los estudios tienen límites y las lluvias fuertes pueden afectar otras calles.</Info>
        </p>
      )}

      {/* Muchas cifras juntas: detrás de un desplegable cerrado (guía §1, «una cifra por bloque»). */}
      {(sector || consulta.barrio) && (
        <details className="consejo">
          <summary>Viviendas en cada nivel</summary>
          <p className="nota">Por privacidad solo se muestran totales.
            <Info etiqueta="¿Por qué solo totales?">
              No se muestra ninguna vivienda ni familia. Si un nivel tiene de 1 a 4 viviendas se escribe «&lt;5».
            </Info>
          </p>
          {sector && <Conteos titulo={`Zona ${sector.id} · ${sector.nombre}`} total={sector.inmuebles}
            personas={sector.personas} conteo={sector.conteo} />}
          {consulta.barrio && <Conteos titulo={`Barrio ${consulta.barrio.barrio}`} total={consulta.barrio.inmuebles}
            personas={consulta.barrio.personas} conteo={consulta.barrio.conteo} />}
        </details>
      )}

      {sector && (
        <div className="tarjeta propuesta">
          <div className="tarjeta-cab">
            <span>Tu zona: <b>{sector.id}</b> · prioridad {sector.orden} de {sector.total_zonas}</span>
            <span className={`medida m-${sector.medida}`}>{sector.medida_nombre}</span>
          </div>
          <p>
            {sector.medida === "reubicar"
              ? "La herramienta propone que la alcaldía estudie el reasentamiento de los hogares en mayor riesgo."
              : <>La herramienta propone: {sector.accion.charAt(0).toLowerCase() + sector.accion.slice(1)}</>}
          </p>
          {sector.umbral_mm_h && (
            <p className="nota">Alerta con <b>{sector.umbral_mm_h} mm</b> de lluvia en una hora.
              <Info etiqueta="¿Qué es un milímetro de lluvia?">
                Es la altura que tendría el agua de lluvia en el piso si no corriera. Con esa lluvia en una hora o más, esta
                zona entra en alerta.
              </Info>
            </p>
          )}
          <details className="cz-ver-mas">
            <summary>Ver más</summary>
            <p className="nota">{sector.por_que}</p>
            <p className="nota">{sector.aviso}</p>
          </details>
        </div>
      )}

      <Narracion clave={`${consulta.lat},${consulta.lon}`} pedir={() => api.explicar(consulta.lat, consulta.lon)}
        etiqueta="Explícamelo fácil (QVAC)" titulo="En palabras sencillas" />

      <Consejos c={consulta} />

      <button className="btn-secundario" onClick={onReportar}>¿Ves un problema aquí? Repórtalo</button>
    </div>
  );
}

// --- Preguntas -------------------------------------------------------------------------------------------------

/** Filas visibles de una lista (guía §1: 5 como máximo); el resto queda detrás de «Ver más». */
const MAX_FILAS = 5;

export function Preguntas({ preguntas }: { preguntas: PreguntaFrecuente[] }) {
  const [todas, setTodas] = useState(false);
  const [texto, setTexto] = useState("");
  const [r, setR] = useState<Respuesta | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preguntar = (e: React.FormEvent) => {
    e.preventDefault();
    if (texto.trim().length < 3) return;
    setCargando(true);
    setError(null);
    api.preguntar(texto).then(setR).catch((x) => setError(String(x.message ?? x))).finally(() => setCargando(false));
  };
  return (
    <div>
      <h3 className="tp-etiqueta">Pregúntale a la app</h3>
      <form className="form-pregunta" onSubmit={preguntar}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300}
          placeholder="Ej.: ¿qué hago si se me agrieta la pared?" aria-label="Tu pregunta" />
        <button className="tp-button-secondary" disabled={cargando || texto.trim().length < 3}>
          {cargando ? "Buscando…" : "Preguntar"}
        </button>
      </form>
      <p className="nota">Respuestas revisadas de antemano. Tu pregunta no se guarda.
        <Info etiqueta="¿Cómo responde?">
          Las respuestas están escritas y revisadas de antemano: la app solo elige cuál corresponde, primero por
          palabras clave y, si no reconoce ninguna, con QVAC en este equipo.
        </Info>
      </p>
      {error && <p className="nota error-suave" role="alert">{error}</p>}
      {r && (
        <div className="tarjeta respuesta">
          {r.aviso_urgente && <p className="alerta-urgente">{r.aviso_urgente}</p>}
          {r.pregunta && <strong>{r.pregunta}</strong>}
          <p>{r.respuesta}</p>
          <div className="origen">
            {r.elegida_por === "qvac" && r.clave
              ? <><span className="chip-qvac">QVAC · local</span> reconoció el tema de tu pregunta{r.latencia_s ? ` en ${r.latencia_s.toLocaleString("es-CO")} s` : ""}.</>
              : r.clave
                ? <><span className="chip-base">Palabras clave</span> La respuesta se encontró por las palabras de tu pregunta.</>
                : <><span className="chip-base">Sin coincidencia</span> {r.motivo ?? "No se reconoció el tema."}</>}
          </div>
        </div>
      )}
      <h3 className="tp-etiqueta">Preguntas frecuentes</h3>
      {(todas ? preguntas : preguntas.slice(0, MAX_FILAS)).map((p) => (
        <details key={p.clave} className="consejo">
          <summary>{p.pregunta}</summary>
          <p>{p.respuesta}</p>
        </details>
      ))}
      {!todas && preguntas.length > MAX_FILAS && (
        <button type="button" className="tp-button-text" onClick={() => setTodas(true)}>
          Ver más preguntas ({preguntas.length - MAX_FILAS})</button>
      )}
    </div>
  );
}

// --- Reportar (rápido, tipo Waze) y Mis reportes -------------------------------------------------------------

const ICONO_GRANDE = { width: 30, height: 30, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

/** Seis botones grandes. Varios van al mismo tipo del servidor; el nombre del botón queda en la descripción.
 *  Íconos compartidos con los marcadores del panel (componentes/categoriasReporte.ts), sin color: la guía reserva
 *  el semáforo para el bloque de estado. */
const RAPIDOS = RAPIDAS.map((c) => ({
  k: c.clave, tipo: c.tipo, nombre: c.nombre,
  icono: <svg {...ICONO_GRANDE} dangerouslySetInnerHTML={{ __html: c.icono }} />,
}));

/** Solo en este celular: el punto y la categoría permiten dibujar las gotas propias en el mapa. No se comparten. */
type ReporteGuardado = { codigo: string; nombre: string; creado_en: string; lat?: number; lon?: number };
const CLAVE_REPORTES = "bp-mis-reportes";

function leerReportes(): ReporteGuardado[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_REPORTES) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Códigos de los reportes enviados desde este celular (solo el código, el tipo y la fecha). */
export function useMisReportes() {
  const [lista, setLista] = useState<ReporteGuardado[]>(leerReportes);
  const agregar = (r: ReporteGuardado) => setLista((l) => {
    const nueva = [r, ...l.filter((x) => x.codigo !== r.codigo)].slice(0, 30);
    localStorage.setItem(CLAVE_REPORTES, JSON.stringify(nueva));
    window.dispatchEvent(new Event(CLAVE_REPORTES));
    return nueva;
  });
  return { lista, agregar };
}

/** Gotas de los reportes propios (los de este celular) con su estado público; se actualiza cada 30 s. */
export function useGotasPropias(): Reporte[] {
  const [guardados, setGuardados] = useState<ReporteGuardado[]>(leerReportes);
  const [estados, setEstados] = useState<Record<string, Seguimiento>>({});
  useEffect(() => {
    const leer = () => setGuardados(leerReportes());
    window.addEventListener(CLAVE_REPORTES, leer);
    window.addEventListener("storage", leer);
    return () => {
      window.removeEventListener(CLAVE_REPORTES, leer);
      window.removeEventListener("storage", leer);
    };
  }, []);
  const conPunto = guardados.filter((g) => typeof g.lat === "number" && typeof g.lon === "number");
  const codigos = conPunto.map((g) => g.codigo).join(",");
  useEffect(() => {
    if (!codigos) return;
    const consultar = () => {
      if (document.hidden) return;
      codigos.split(",").forEach((c) => api.seguimiento(c).then((x) => setEstados((e) => ({ ...e, [c]: x }))).catch(() => {}));
    };
    consultar();
    const t = window.setInterval(consultar, 30000);
    return () => window.clearInterval(t);
  }, [codigos]);
  return useMemo(() => conPunto.flatMap((g): Reporte[] => {
    const e = estados[g.codigo];
    if (!e) return [];
    return [{ ...e, lat: g.lat!, lon: g.lon!, descripcion: g.nombre, urgente: false, tipo_elegido_por: "persona",
      datos_retirados: 0, amenazas: [], zona_vinculada: null }];
  }), [codigos, estados]);
}

const PASOS = ["recibido", "en_revision", "atendido"] as const;
const NOMBRE_ESTADO: Record<string, string> = {
  recibido: "Recibido", en_revision: "En revisión", atendido: "Atendido", descartado: "Descartado",
};

function MisReportes({ lista, onAgregar }: { lista: ReporteGuardado[]; onAgregar: (r: ReporteGuardado) => void }) {
  const [estados, setEstados] = useState<Record<string, Seguimiento | "error">>({});
  const [abierto, setAbierto] = useState<string | null>(null);
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    lista.forEach((r) => api.seguimiento(r.codigo)
      .then((s) => setEstados((e) => ({ ...e, [r.codigo]: s })))
      .catch(() => setEstados((e) => ({ ...e, [r.codigo]: "error" }))));
  }, [lista]);
  const buscar = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    api.seguimiento(codigo).then((s) => {
      onAgregar({ codigo: s.codigo, nombre: s.nombre_tipo, creado_en: s.creado_en });
      setCodigo("");
      setAbierto(s.codigo);
    }).catch((x) => setError(String(x.message ?? x)));
  };
  return (
    <div className="mis-reportes">
      {lista.length === 0 && <p className="vacio-reportes">Aún no has enviado reportes desde este celular.</p>}
      {lista.length > 0 && (
        <ul className="lista-reportes">
          {lista.map((r) => {
            const s = estados[r.codigo];
            const estado = s && s !== "error" ? s.estado : null;
            const paso = estado ? PASOS.indexOf(estado as (typeof PASOS)[number]) : -1;
            return (
              <li key={r.codigo}>
                <button className="fila-reporte" onClick={() => setAbierto(abierto === r.codigo ? null : r.codigo)}
                  aria-expanded={abierto === r.codigo}>
                  <span className="fr-texto"><b>{r.nombre}</b>
                    <small>{r.codigo} · {fechaHora(r.creado_en)}</small></span>
                  <span className="estado-reporte">
                    {s === "error" ? "Sin conexión" : estado ? NOMBRE_ESTADO[estado] ?? estado : "…"}</span>
                </button>
                {abierto === r.codigo && s && s !== "error" && (
                  s.estado === "descartado" ? <p className="nota">La oficina revisó el reporte y lo marcó como descartado.</p> : (
                    <ol className="pasos">
                      {PASOS.map((p, i) => <li key={p} className={i <= paso ? "hecho" : ""}>{NOMBRE_ESTADO[p]}</li>)}
                    </ol>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
      <form className="buscar-codigo" onSubmit={buscar}>
        <input value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} placeholder="¿Tienes un código? R-XXXXXX"
          aria-label="Código del reporte" maxLength={10} />
        <button className="tp-button-secondary" disabled={codigo.trim().length < 4}>Buscar</button>
      </form>
      {error && <p className="nota error-suave">{error}</p>}
    </div>
  );
}

/** Hoja de reportar sobre el mapa: «Nuevo reporte» en dos toques o «Mis reportes». */
/** gps: ubicación real del celular (se envía para que el servidor compruebe los 100 m; no se guarda).
 *  bloqueo: por qué no se puede enviar todavía (sin GPS, o el punto a más de 100 m), o null. */
export function HojaReportar({ punto, ubicacion, gps, bloqueo, onCerrar }: {
  punto: Punto | null; ubicacion: React.ReactNode; gps: Punto | null; bloqueo: string | null; onCerrar: () => void;
}) {
  const { lista, agregar } = useMisReportes();
  const [vista, setVista] = useState<"nuevo" | "mios">("nuevo");
  const [elegido, setElegido] = useState<(typeof RAPIDOS)[number] | null>(null);
  const [verNota, setVerNota] = useState(false);
  const [nota, setNota] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [creado, setCreado] = useState<ReporteCreado | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Categoría puesta por la voz: siempre una de la lista del servidor (o «otro»). Tocar un botón la reemplaza.
  const [dictado, setDictado] = useState<Transcripcion | null>(null);
  const [fotos, setFotos] = useState<FotoLista[]>([]);
  const [preparando, setPreparando] = useState(false);
  // Si la nota es solo el dictado anterior (p. ej. salió mal y se vuelve a dictar), el nuevo dictado la reemplaza.
  const ultimoDictado = useRef("");
  const voz = useDictado((r) => {
    setNota((n) => (n.trim() && n.trim() !== ultimoDictado.current ? `${n} ${r.texto}` : r.texto).slice(0, 500));
    ultimoDictado.current = r.texto;
    setVerNota(true);
    setDictado(r);
    setElegido(null);
  });

  const quitarFoto = (url: string) => setFotos((l) => {
    URL.revokeObjectURL(url);
    return l.filter((f) => f.url !== url);
  });
  const agregarFotos = async (lista: FileList | null) => {
    if (!lista?.length) return;
    setError(null);
    setPreparando(true);
    const nuevas: FotoLista[] = [];
    try {
      for (const archivo of Array.from(lista).slice(0, MAX_FOTOS - fotos.length)) nuevas.push(await prepararFoto(archivo));
      if (lista.length > MAX_FOTOS - fotos.length) setError(`Se pueden adjuntar hasta ${MAX_FOTOS} fotos.`);
    } catch (x) {
      setError(String((x as Error).message ?? x));
    } finally {
      setFotos((l) => [...l, ...nuevas].slice(0, MAX_FOTOS));
      setPreparando(false);
    }
  };
  // Al cerrar la hoja se liberan las vistas previas.
  const fotosVivas = useRef(fotos);
  fotosVivas.current = fotos;
  useEffect(() => () => fotosVivas.current.forEach((f) => URL.revokeObjectURL(f.url)), []);

  const reiniciar = () => {
    fotos.forEach((f) => URL.revokeObjectURL(f.url));
    setFotos([]);
    setCreado(null);
    setElegido(null);
    setDictado(null);
    setNota("");
    setVerNota(false);
    setError(null);
  };
  const enviar = () => {
    if (!punto || !gps || bloqueo || (!elegido && !dictado)) return;
    setEnviando(true);
    setError(null);
    // Con botón, la categoría es la del botón. Con la voz se envía sin tipo: el servidor la vuelve a asignar con la
    // misma lista cerrada (si nada encaja, «otro»), así nunca entra una categoría que no exista.
    const pedido = elegido
      ? { tipo: elegido.tipo, descripcion: nota.trim() ? `${elegido.nombre}. ${nota.trim()}` : `${elegido.nombre} (reporte rápido desde el mapa)` }
      : { tipo: null, descripcion: nota.trim() || dictado!.texto };
    api.reportar({ lat: punto.lat, lon: punto.lon, origen_usuario_lat: gps.lat, origen_usuario_lng: gps.lon, ...pedido,
      fotos: fotos.map((f) => f.b64) })
      .then((c) => {
        setCreado(c);
        agregar({ codigo: c.codigo, nombre: elegido?.nombre ?? c.nombre_tipo, creado_en: c.creado_en, lat: punto.lat, lon: punto.lon });
        avisarReporteNuevo(c.codigo);
      })
      .catch((x) => setError(String(x.message ?? x))).finally(() => setEnviando(false));
  };

  return (
    <div className="reporte-rapido">
      <div className="reporte-cab">
        <div className="cz-pestanas cz-pestanas--hoja" role="tablist" aria-label="Reportes">
          <button role="tab" aria-selected={vista === "nuevo"} className={vista === "nuevo" ? "activo" : ""} onClick={() => setVista("nuevo")}>
            Nuevo reporte</button>
          <button role="tab" aria-selected={vista === "mios"} className={vista === "mios" ? "activo" : ""} onClick={() => setVista("mios")}>
            Mis reportes{lista.length > 0 && ` (${lista.length})`}</button>
        </div>
        <BotonCerrar onClick={onCerrar} etiqueta="Cerrar el reporte" />
      </div>

      {vista === "mios" && <MisReportes lista={lista} onAgregar={agregar} />}

      {vista === "nuevo" && creado && (
        <div className="reporte-enviado">
          <span className="cz-estado-icono cz-caja--hecho" aria-hidden>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"
              strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
          </span>
          <h2>Reporte enviado</h2>
          {creado.aviso_urgente && <p className="alerta-urgente">{creado.aviso_urgente}</p>}
          <p className="nota">Código <b className="codigo-corto">{creado.codigo}</b> · {creado.nombre_tipo}
            {creado.sector && ` · zona ${creado.sector}`}
            {creado.fotos > 0 && ` · ${creado.fotos === 1 ? "1 foto" : `${creado.fotos} fotos`}`}</p>
          {creado.datos_retirados > 0 && <p className="nota">Se borraron {creado.datos_retirados} dato(s) personal(es) de la nota.</p>}
          <div className="fila-botones">
            <button className="tp-button-secondary" onClick={() => { reiniciar(); setVista("mios"); }}>Ver mis reportes</button>
            <button className="tp-button-text" onClick={reiniciar}>Otro reporte</button>
          </div>
        </div>
      )}

      {vista === "nuevo" && !creado && (
        <>
          {ubicacion}
          {vozPosible() && <BotonDictar voz={voz} />}
          <div className="rejilla-rapida" role="radiogroup" aria-label="Qué pasa">
            {RAPIDOS.map((r) => (
              <button key={r.k} role="radio" aria-checked={elegido?.k === r.k}
                className={`boton-rapido${elegido?.k === r.k ? " activo" : ""}`} onClick={() => { setElegido(r); setDictado(null); }}>
                <span className="br-icono">{r.icono}</span>
                <span className="br-nombre">{r.nombre}</span>
              </button>
            ))}
          </div>
          {dictado && !elegido && (
            <div className="categoria-voz" role="status">
              <span className="cv-rotulo">Categoría</span>
              <b>{dictado.tipo === "otro" ? "Otro" : dictado.nombre_tipo}
                <Info etiqueta="¿Cómo se eligió?">
                  {dictado.tipo === "otro"
                    ? "No reconocimos en lo que dijiste un problema de nuestras categorías: se registra como «Otro». " +
                      "Si el texto de abajo no es lo que dijiste, vuelve a dictarlo despacio y cerca del celular, o corrígelo."
                    : `Asignada por ${dictado.tipo_elegido_por === "qvac" ? "QVAC" : "palabras clave"} entre nuestras categorías.`}
                </Info>
              </b>
              <small>¿No es correcta? Toca uno de los botones.</small>
            </div>
          )}
          {(elegido || dictado) && (
            <div className="envio-rapido">
              {dictado && (
                <div className="nota">
                  Revisa el texto antes de enviar.
                  <Info etiqueta="¿Qué cambió en lo que dije?">
                    {dictado.mejorado_por === "qvac" ? "QVAC ordenó y corrigió lo que dijiste, sin agregar nada." : "Se limpió lo que dijiste (muletillas y repeticiones)."}
                    {dictado.lugares_corregidos.length > 0 && (" Lugares corregidos con los datos de la ciudad: " +
                      dictado.lugares_corregidos.map((l) => `«${l.antes}» → «${l.despues}»`).join(", ") + ".")}
                  </Info>
                  <details className="dictado-original"><summary>Ver lo que dictaste</summary>{dictado.texto_dictado}</details>
                </div>
              )}
              {verNota ? (
                <textarea value={nota} onChange={(e) => setNota(e.target.value)} maxLength={500} rows={2} autoFocus
                  placeholder="Detalle opcional. Sin nombres ni teléfonos." aria-label="Detalle opcional" />
              ) : (
                <button className="tp-button-text" onClick={() => setVerNota(true)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                    <path d="M12 5v14M5 12h14" /></svg>
                  Agregar detalle</button>
              )}
              <div className="fotos-reporte">
                {fotos.map((f, i) => (
                  <figure key={f.url}>
                    <img src={f.url} alt={`Foto ${i + 1} del reporte`} />
                    <button type="button" onClick={() => quitarFoto(f.url)} aria-label={`Quitar la foto ${i + 1}`}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
                        <path d="M6 6l12 12M18 6 6 18" /></svg>
                    </button>
                  </figure>
                ))}
                {fotos.length < MAX_FOTOS && (
                  <label className={`agregar-foto${preparando ? " ocupado" : ""}`}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
                      strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
                    </svg>
                    {preparando ? "Preparando…" : fotos.length ? "Otra foto" : "Agregar foto"}
                    <input type="file" accept="image/*" multiple disabled={preparando} className="input-foto"
                      onChange={(e) => { agregarFotos(e.target.files); e.target.value = ""; }} />
                  </label>
                )}
              </div>
              {fotos.length > 0 && (
                <p className="nota">Evita que salgan caras, placas o documentos.
                  <Info etiqueta="¿Quién ve las fotos?">
                    Solo la oficina de gestión del riesgo ve las fotos. Se les quita la ubicación y los datos del celular.
                  </Info>
                </p>
              )}
              {error && <p className="nota error-suave" role="alert">{error}</p>}
              <button className="tp-button-primary" disabled={!punto || !!bloqueo || enviando || preparando} onClick={enviar}>
                {enviando ? "Enviando…" : !punto ? "Toca el mapa para marcar el lugar"
                  : !bloqueo ? "Enviar reporte" : !gps ? (bloqueo.startsWith("Verificando") ? "Verificando tu ubicación…" : "Activa tu GPS para enviar")
                    : "Acércate al lugar para enviar"}
              </button>
            </div>
          )}
          <p className="nota nota-123">Si hay personas en peligro, llama al <b>123</b>.</p>
        </>
      )}
    </div>
  );
}

// --- Reportar con la voz -----------------------------------------------------------------------------------------

type Dictado = ReturnType<typeof useDictado>;

/** Graba hasta 30 s, manda el audio a Whisper (QVAC, en el servidor de la app) y devuelve el texto y el tipo sugerido. */
function useDictado(alTexto: (r: Transcripcion) => void) {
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
    const audio = g ? await g.detener().catch(() => null) : null;
    const avisoMic = g?.cortes
      ? " Tu micrófono está cortando la voz (deja huecos de silencio entre palabras): desactiva el filtro de ruido del " +
        "equipo o de los audífonos (p. ej. «Purified Voice» o «cancelación de ruido con IA») y vuelve a dictar."
      : "";
    if (!audio) {
      setFase("listo");
      setMensaje("No se oyó tu voz. Habla cerca del celular, sin ruido de fondo, y vuelve a intentarlo.");
      return;
    }
    api.transcribir(audio).then((r) => {
      if (!r.texto || !r.entendido) {
        throw new Error("No se entendió el audio. Habla despacio y cerca del celular, o escribe el detalle." + avisoMic);
      }
      alTexto(r);
      setMensaje(`Listo: QVAC (Whisper) lo pasó a texto en ${r.latencia_s.toLocaleString("es-CO")} s. El audio no se guarda.` +
        (r.datos_retirados ? ` Se borraron ${r.datos_retirados} dato(s) personal(es).` : "") + avisoMic);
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

  return { fase, segundos, mensaje, empezar, parar };
}

function BotonDictar({ voz }: { voz: Dictado }) {
  return (
    <div className="dictar">
      <button className={`tp-button-secondary btn-dictar${voz.fase === "grabando" ? " grabando" : ""}`} disabled={voz.fase === "transcribiendo"}
        onClick={voz.fase === "grabando" ? voz.parar : voz.empezar}
        aria-label={voz.fase === "grabando" ? "Detener y transcribir" : "Dictar el reporte"}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden>
          {voz.fase === "grabando" ? <rect x="7" y="7" width="10" height="10" rx="2" />
            : <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>}
        </svg>
        {voz.fase === "grabando" ? `Detener (${voz.segundos} s de ${MAX_SEGUNDOS})`
          : voz.fase === "transcribiendo" ? "Pasando a texto…" : "Dictar el reporte"}
      </button>
      {voz.mensaje && <p className="nota" role="status">{voz.mensaje}</p>}
    </div>
  );
}
