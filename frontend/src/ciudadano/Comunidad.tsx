/** Piezas de la vista ciudadana: riesgo permanente del lugar, preguntas, reportes y seguimiento. */
import { useEffect, useState } from "react";
import { api, conteo as conteoTxt, fechaHora, num } from "../api";
import { COLOR_NIVEL, TRAZO_TIPO } from "../componentes/Mapa";
import { Narracion } from "../componentes/Narrador";
import type { Consulta, ConteoPublico, PreguntaFrecuente, ReporteCreado, Respuesta, Seguimiento } from "../tipos";
import { NIVELES, NOMBRE_NIVEL, TIPOS_REPORTE } from "../tipos";

export type Punto = { lat: number; lon: number };

// --- Mi riesgo -------------------------------------------------------------------------------------------------

export function NivelChip({ nivel, puntaje }: { nivel: keyof typeof COLOR_NIVEL; puntaje?: number }) {
  return (
    <span className="nivel-chip">
      <span className="punto" style={{ background: COLOR_NIVEL[nivel] }} />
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
          <li key={n}><span><span className="punto" style={{ background: COLOR_NIVEL[n] }} /> {NOMBRE_NIVEL[n]}</span>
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
  if (cargando) return <p className="cargando">Consultando el lugar…</p>;
  if (error) return <p className="nota error-suave">{error}</p>;
  if (!consulta) return null;
  const { sector } = consulta;
  return (
    <div className="resultado">
      <h2>En el lugar que elegiste</h2>
      {consulta.amenazas.length ? (
        <ul className="amenazas-lugar">
          {consulta.amenazas.map((a) => (
            <li key={a.tipo}>
              <svg width="22" height="10" aria-hidden>
                <line x1="1" y1="5" x2="21" y2="5" stroke="#1d3349" strokeWidth="2.4"
                  strokeDasharray={TRAZO_TIPO[a.tipo]?.replace(" ", ",") ?? undefined} />
              </svg>
              Amenaza <b>{a.nivel}</b> de {a.nombre_tipo.toLowerCase()}
            </li>
          ))}
        </ul>
      ) : (
        <p className="nota">
          Este punto no está dentro de las zonas de amenaza cargadas. Eso no descarta todo riesgo: los estudios
          tienen límites y las lluvias fuertes pueden afectar otras calles.
        </p>
      )}

      {(sector || consulta.barrio) && (
        <div className="tarjeta">
          <div className="tarjeta-cab">
            <span>Cuántas viviendas hay en cada nivel</span>
          </div>
          {sector && <Conteos titulo={`Zona ${sector.id} · ${sector.nombre}`} total={sector.inmuebles}
            personas={sector.personas} conteo={sector.conteo} />}
          {consulta.barrio && <Conteos titulo={`Barrio ${consulta.barrio.barrio}`} total={consulta.barrio.inmuebles}
            personas={consulta.barrio.personas} conteo={consulta.barrio.conteo} />}
          <p className="nota">
            Por privacidad no se muestra ninguna vivienda ni familia: solo totales. Si un nivel tiene de 1 a 4 viviendas
            se escribe «&lt;5».
          </p>
        </div>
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
          <p className="nota">{sector.por_que}</p>
          {sector.umbral_mm_h && <p className="nota">Esta zona entra en alerta cuando llueven <b>{sector.umbral_mm_h} mm en una
            hora</b> o más.</p>}
          <p className="nota">{sector.aviso}</p>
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

export function Preguntas({ preguntas }: { preguntas: PreguntaFrecuente[] }) {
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
      <h2>Pregúntale a la app</h2>
      <form className="form-pregunta" onSubmit={preguntar}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300}
          placeholder="Ej.: ¿qué hago si se me agrieta la pared?" aria-label="Tu pregunta" />
        <button className="btn-principal" disabled={cargando || texto.trim().length < 3}>
          {cargando ? "Buscando…" : "Preguntar"}
        </button>
      </form>
      <p className="nota">
        Las respuestas están escritas y revisadas de antemano: la app solo elige cuál corresponde, primero por
        palabras clave y, si no reconoce ninguna, con QVAC en este equipo. Tu pregunta no se guarda.
      </p>
      {error && <p className="nota error-suave">{error}</p>}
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
      <h3>Preguntas frecuentes</h3>
      {preguntas.map((p) => (
        <details key={p.clave} className="consejo">
          <summary>{p.pregunta}</summary>
          <p>{p.respuesta}</p>
        </details>
      ))}
    </div>
  );
}

// --- Reportar --------------------------------------------------------------------------------------------------

/** `ubicacion` es el selector de dónde está el problema (lo pone la vista que contiene el formulario). */
export function Reportar({ punto, ubicacion, onCreado }: {
  punto: Punto | null;
  ubicacion: React.ReactNode;
  onCreado: (codigo: string) => void;
}) {
  const [tipo, setTipo] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [creado, setCreado] = useState<ReporteCreado | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (creado) {
    return (
      <div className="tarjeta reporte-creado">
        {creado.aviso_urgente && <p className="alerta-urgente">{creado.aviso_urgente}</p>}
        <span className="nota">Tu código de reporte</span>
        <div className="codigo">{creado.codigo}</div>
        <p>Guárdalo para ver en qué va tu reporte en «Más → Mi reporte».</p>
        <ul className="datos-construccion">
          <li><span>Tipo</span><b>{creado.nombre_tipo}</b></li>
          <li><span>Clasificado por</span><b>{creado.tipo_elegido_por === "persona" ? "Ti"
            : creado.tipo_elegido_por === "qvac" ? "QVAC (local)" : "Palabras clave"}</b></li>
          {creado.sector && <li><span>Sector</span><b>{creado.sector}</b></li>}
          <li><span>Recibido</span><b>{fechaHora(creado.creado_en)}</b></li>
        </ul>
        {creado.datos_retirados > 0 && (
          <p className="nota">
            Se retiraron {creado.datos_retirados} dato(s) personal(es) de la descripción (teléfonos, correos o
            documentos) antes de guardarla.
          </p>
        )}
        <div className="fila-botones">
          <button className="btn-secundario" onClick={() => onCreado(creado.codigo)}>Ver estado</button>
          <button className="btn-secundario" onClick={() => {
            setCreado(null);
            setDescripcion("");
            setTipo("");
          }}>Hacer otro reporte</button>
        </div>
      </div>
    );
  }

  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!punto) return;
    setEnviando(true);
    setError(null);
    api.reportar({ lat: punto.lat, lon: punto.lon, tipo: tipo || null, descripcion })
      .then(setCreado).catch((x) => setError(String(x.message ?? x))).finally(() => setEnviando(false));
  };

  return (
    <form className="form-reporte" onSubmit={enviar}>
      <h2>Reportar un problema</h2>
      {ubicacion}
      <label>
        ¿Qué pasa?
        <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">No sé: que la app lo clasifique (QVAC)</option>
          {Object.entries(TIPOS_REPORTE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label>
        Cuéntalo con tus palabras
        <textarea value={descripcion} onChange={(e) => setDescripcion(e.target.value)} maxLength={600} rows={4}
          placeholder="Ej.: el caño de la esquina está lleno de basura y cuando llueve se rebosa." />
        <span className="contador">{descripcion.length}/600</span>
      </label>
      <p className="nota">
        No pedimos tu nombre ni tu teléfono. Si escribes alguno, se borra antes de guardar. Esto no es una línea de
        emergencias: si hay personas en peligro, llama al 123.
      </p>
      {error && <p className="nota error-suave">{error}</p>}
      <button className="btn-principal" disabled={!punto || enviando || descripcion.trim().length < 5}>
        {enviando ? "Enviando…" : "Enviar reporte"}
      </button>
    </form>
  );
}

// --- Seguimiento -----------------------------------------------------------------------------------------------

const PASOS = ["recibido", "en_revision", "atendido"] as const;

export function MiReporte({ codigoInicial }: { codigoInicial: string }) {
  const [codigo, setCodigo] = useState(codigoInicial);
  const [s, setS] = useState<Seguimiento | null>(null);
  const [error, setError] = useState<string | null>(null);
  const buscar = (c: string) => {
    setError(null);
    setS(null);
    api.seguimiento(c).then(setS).catch((x) => setError(String(x.message ?? x)));
  };
  useEffect(() => {
    if (codigoInicial) buscar(codigoInicial);
  }, [codigoInicial]);
  const paso = s ? PASOS.indexOf(s.estado as (typeof PASOS)[number]) : -1;
  return (
    <div>
      <h2>¿En qué va mi reporte?</h2>
      <form className="form-pregunta" onSubmit={(e) => {
        e.preventDefault();
        buscar(codigo);
      }}>
        <input value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} placeholder="R-XXXXXX"
          aria-label="Código del reporte" maxLength={10} />
        <button className="btn-principal" disabled={codigo.trim().length < 4}>Buscar</button>
      </form>
      {error && <p className="nota error-suave">{error}</p>}
      {s && (
        <div className="tarjeta">
          <div className="tarjeta-cab"><b>{s.codigo}</b><span>{s.nombre_tipo}</span></div>
          {s.estado === "descartado" ? (
            <p>La oficina revisó el reporte y lo marcó como descartado.</p>
          ) : (
            <ol className="pasos">
              {PASOS.map((p, i) => (
                <li key={p} className={i <= paso ? "hecho" : ""}>
                  {p === "recibido" ? "Recibido" : p === "en_revision" ? "En revisión" : "Atendido"}
                </li>
              ))}
            </ol>
          )}
          <p className="nota">Enviado: {fechaHora(s.creado_en)} · Última actualización: {fechaHora(s.actualizado_en)}</p>
        </div>
      )}
    </div>
  );
}
