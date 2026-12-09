/** Plan por zona: 4 indicadores, una tarjeta central (curva de impacto o desglose por nivel) y lista/detalle de zonas.
 * Divulgación progresiva: todos los datos del plan siguen aquí, pero cada bloque se abre solo cuando se pide. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, cop, num } from "../api";
import { COLOR_NIVEL } from "../componentes/Mapa";
import { MensajesComunidad, Narracion } from "../componentes/Narrador";
import type { GeoJSONAmenazas, Nivel, Notificacion, OpcionZona, Plan, RespuestaPlan, ZonaPlan } from "../tipos";
import { NIVELES, NOMBRE_NIVEL } from "../tipos";
import { ChipMedida, Cifra } from "./comunes";
import Informe from "./Informe";

/** Control segmentado estilo iOS. */
function Segmentos<T extends string>({ opciones, valor, onCambio, etiqueta }: {
  opciones: [T, string][];
  valor: T;
  onCambio: (v: T) => void;
  etiqueta: string;
}) {
  return (
    <div className="segmentos" role="tablist" aria-label={etiqueta}>
      {opciones.map(([k, t]) => (
        <button key={k} role="tab" aria-selected={valor === k} className={valor === k ? "activo" : ""} onClick={() => onCambio(k)}>{t}</button>
      ))}
    </div>
  );
}

/** Hoja modal del panel (fuera de los contenedores con desenfoque, para que quede encima de todo). */
function Modal({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCerrar]);
  return createPortal(
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()}>
        <div className="ficha-cab"><h2>{titulo}</h2><button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button></div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function Indicadores({ plan }: { plan: Plan }) {
  const { antes, despues } = plan.resumen.indicadores;
  const cols: [keyof (typeof antes)["bajo"], string][] = [
    ["inmuebles", "Inmuebles"], ["personas", "Personas"], ["menores_5", "Menores de 5"],
    ["adultos_mayores", "Adultos mayores"], ["personas_discapacidad", "Con discapacidad"],
  ];
  return (
    <table className="tabla-niveles">
      <caption className="solo-lectores">Inmuebles y personas por nivel de riesgo con el plan; debajo, el valor de hoy</caption>
      <thead><tr><th>Nivel</th>{cols.map(([, t]) => <th key={t}>{t}</th>)}</tr></thead>
      <tbody>
        {[...NIVELES].reverse().map((n: Nivel) => (
          <tr key={n}>
            <th scope="row"><span className="pildora-nivel"><span className="punto" style={{ background: COLOR_NIVEL[n] }} />{NOMBRE_NIVEL[n]}</span></th>
            {cols.map(([k]) => <td key={k}><span className="celda-plan"><b>{num(despues[n][k])}</b><small>hoy {num(antes[n][k])}</small></span></td>)}
          </tr>
        ))}
        <tr>
          <th scope="row"><span className="pildora-nivel"><span className="punto" style={{ background: "var(--tp-sub)" }} />Reubicados</span></th>
          {cols.map(([k]) => <td key={k}>{num(despues.reubicado[k])}</td>)}
        </tr>
      </tbody>
    </table>
  );
}

/** Curva de impacto: personas que salen de riesgo crítico (acumulado) a medida que se ejecutan las zonas. */
function Curva({ plan, onZona }: { plan: Plan; onZona: (id: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const c = plan.resumen.curva;
  const W = 760, H = 260, m = { i: 46, d: 18, s: 18, a: 34 };
  const maxX = Math.max(1, ...c.map((x) => x.costo_acumulado_cop));
  const maxY = Math.max(1, ...c.map((x) => x.personas_que_salen_acumulado));
  const x = (v: number) => m.i + (v / maxX) * (W - m.i - m.d);
  const y = (v: number) => H - m.a - (v / maxY) * (H - m.s - m.a);
  const pts = [{ costo_acumulado_cop: 0, personas_que_salen_acumulado: 0 }, ...c];
  const camino = pts.map((p, i) => `${i ? "L" : "M"}${x(p.costo_acumulado_cop)},${y(p.personas_que_salen_acumulado)}`).join(" ");
  const ultimo = pts[pts.length - 1];
  const area = `${camino} L${x(ultimo.costo_acumulado_cop)},${y(0)} L${x(0)},${y(0)} Z`;
  const marcasY = [0, 0.5, 1].map((f) => Math.round(maxY * f));
  const h = hover !== null ? c[hover] : null;
  const zh = h ? plan.zonas.find((z) => z.id === h.zona) : null;
  const tx = h ? Math.min(W - 190, Math.max(m.i, x(h.costo_acumulado_cop) - 95)) : 0;
  const ty = h ? Math.max(4, y(h.personas_que_salen_acumulado) - 66) : 0;
  return (
    <figure className="curva-impacto">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Personas que salen de riesgo crítico frente al costo acumulado">
        <defs>
          <linearGradient id="trazo-curva" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#7fd6c4" /><stop offset="1" stopColor="#8cc8f0" />
          </linearGradient>
          <linearGradient id="area-curva" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#8cc8f0" stopOpacity=".32" /><stop offset="1" stopColor="#8cc8f0" stopOpacity="0" />
          </linearGradient>
        </defs>
        {marcasY.map((v) => (
          <g key={v}>
            <line x1={m.i} x2={W - m.d} y1={y(v)} y2={y(v)} className="rejilla" />
            <text x={m.i - 8} y={y(v) + 4} textAnchor="end" className="eje">{num(v)}</text>
          </g>
        ))}
        <text x={m.i} y={H - 8} className="eje">$0</text>
        <text x={W - m.d} y={H - 8} textAnchor="end" className="eje">{cop(maxX)}</text>
        <text x={(W + m.i) / 2} y={H - 8} textAnchor="middle" className="eje">costo acumulado</text>
        <path d={area} fill="url(#area-curva)" />
        <path d={camino} className="linea-suave" stroke="url(#trazo-curva)" />
        {h && <line x1={x(h.costo_acumulado_cop)} x2={x(h.costo_acumulado_cop)} y1={m.s} y2={y(0)} className="guia-curva" />}
        {c.map((p, i) => (
          <g key={p.zona} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} role="button"
            aria-label={`${p.zona}: ${num(p.personas_que_salen_acumulado)} personas por ${cop(p.costo_acumulado_cop)}`}
            onClick={() => onZona(p.zona)} onKeyDown={(e) => e.key === "Enter" && onZona(p.zona)} className="punto-curva">
            <circle cx={x(p.costo_acumulado_cop)} cy={y(p.personas_que_salen_acumulado)} r={13} fill="transparent" />
            <circle cx={x(p.costo_acumulado_cop)} cy={y(p.personas_que_salen_acumulado)} r={hover === i ? 6 : 3.5}
              className="marca-curva" />
          </g>
        ))}
        {h && (
          <g className="globo-curva" pointerEvents="none">
            <rect x={tx} y={ty} width={190} height={54} rx={12} />
            <text x={tx + 12} y={ty + 20} className="globo-titulo">{h.orden}. {h.zona}{zh ? ` · ${cop(zh.costo_cop)}` : ""}</text>
            <text x={tx + 12} y={ty + 40} className="globo-texto">{num(h.personas_que_salen_acumulado)} pers. · {num(h.criticos_que_bajan_acumulado)} inm. · {cop(h.costo_acumulado_cop)}</text>
          </g>
        )}
      </svg>
      <figcaption className="nota">Acumulado según el orden del plan: personas e inmuebles que salen de riesgo crítico. Clic en un punto para abrir la zona.</figcaption>
    </figure>
  );
}

function Notificar({ zona }: { zona: ZonaPlan }) {
  const [r, setR] = useState<Notificacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Se dispara al mostrarse (ya se tocó «Simular alerta»). En incendio forestal no hay umbral de lluvia, pero igual se avisa.
  useEffect(() => {
    setR(null);
    setError(null);
    api.notificar(zona.id, zona.umbral_mm_h).then(setR).catch((e) => setError(String(e.message ?? e)));
  }, [zona.id, zona.umbral_mm_h]);
  if (error) return <p className="error-suave">{error}</p>;
  if (!r) return <p className="cargando">Simulando…</p>;
  return (
    <div className="resultado-notif">
      <p className="sello-sim">{r.aviso}</p>
      <h4>Alerta general · {r.alerta_general.alcance}</h4>
      <p className="mensaje-sim">{r.alerta_general.texto}</p>
      <h4>Mensajes directos ({num(r.directos.length)} hogares que aceptaron)</h4>
      <p>{Object.entries(r.por_canal).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
      <p>{num(r.hogares_sin_consentimiento)} hogares no aceptaron mensajes: reciben solo la alerta general.
        {r.visitas_prioritarias.length > 0 && ` ${r.visitas_prioritarias.length} de ellos están en inmuebles críticos: visita prioritaria.`}</p>
      <details>
        <summary>Ver los primeros mensajes (teléfonos enmascarados)</summary>
        <ul className="lista-mensajes">
          {r.directos.slice(0, 8).map((d) => (
            <li key={d.id_hogar}><b>{d.canal}</b> {d.telefono ?? "(visita)"} · {NOMBRE_NIVEL[d.nivel]}<br />{d.mensaje}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

const NOMBRE_MODELO: Record<string, string> = { QWEN3_1_7B_INST_Q4: "Qwen3 1.7B" };
const nombreModelo = (m: string | null | undefined) => (m ? NOMBRE_MODELO[m] ?? m : "QVAC");

/** Quién decidió la zona y todas las opciones que se simularon, con las descartadas y su regla. */
function OpcionesZona({ z }: { z: ZonaPlan }) {
  const d = z.decision;
  const ops = z.opciones ?? [];
  const fila = (o: OpcionZona) => (
    <div key={o.codigo} className={`alt-fila${o.elegida ? " recomendada" : ""}${o.descartada_por ? " descartada" : ""}`}>
      <div className="alt-nombre">
        <b>{o.letra ? `${o.letra}) ` : ""}{o.nombre}</b>
        {o.elegida && <span className="badge-optima">{d?.por === "qvac" ? "Elegida por QVAC" : "Elegida por la regla"}</span>}
      </div>
      {o.descartada_por ? <p className="nota">Descartada: {o.descartada_por}</p> : (
        <div className="alt-datos">
          <span><small>Inversión</small>{cop(o.costo_cop)}{o.costo_anual_cop ? <small>+{cop(o.costo_anual_cop)}/año</small> : null}</span>
          <span><small>Costo en 10 años</small>{cop(o.costo_10_anos_cop)}</span>
          <span><small>Críticos que quedan</small>{num(o.criticos_quedan)}</span>
          <span><small>Personas fuera de crítico</small>{num(o.personas_que_salen)}</span>
          <span><small>Bajan de nivel</small>{num(o.bajan_de_nivel)}</span>
          <span><small>Hogares trasladados</small>{num(o.hogares_reubicados)}</span>
        </div>
      )}
    </div>
  );
  return (
    <div className="comparativa opciones-zona">
      {d && (
        <div className={`decision-zona ${d.por}`}>
          <h4>{d.por === "qvac" ? `Decisión de QVAC (${nombreModelo(d.modelo)}) · opción ${d.opcion}` : `Decisión de la regla · opción ${d.opcion}`}</h4>
          <p>{d.razon}</p>
          {d.por === "qvac" && d.latencia_s ? <p className="nota">Decidido en este equipo en {num(d.latencia_s, 1)} s; los datos de los hogares no salieron del computador.</p> : null}
          {d.motivo && <p className="nota">{d.motivo}</p>}
        </div>
      )}
      {ops.filter((o) => !o.descartada_por).map(fila)}
      {ops.some((o) => o.descartada_por) && (
        <details className="descartadas">
          <summary>Opciones descartadas por las reglas de seguridad ({ops.filter((o) => o.descartada_por).length})</summary>
          {ops.filter((o) => o.descartada_por).map(fila)}
        </details>
      )}
      <p className="nota">Cifras simuladas con el modelo de riesgo y los costos de referencia del reto. QVAC solo ve las opciones
        que cumplen las reglas; si responde una opción que no existe, decide la regla.</p>
    </div>
  );
}

type Herramienta = "resumir" | "mensajes" | "alerta";

/** Críticos que quedan con el plan, solo si bajan (si no hay cambio no se muestra nada). */
const bajanA = (z: ZonaPlan) => ((z.conteo_despues.critico ?? 0) < (z.conteo_antes.critico ?? 0) ? z.conteo_despues.critico ?? 0 : null);

function DetalleZona({ z, total, onPlan }: { z: ZonaPlan; total: number; onPlan: (p: Plan) => void }) {
  const [vista, setVista] = useState<"acciones" | "opciones" | "comparar">("acciones");
  const [herramienta, setHerramienta] = useState<Herramienta | null>(null);
  const [decidiendo, setDecidiendo] = useState(false);
  const [errorQvac, setErrorQvac] = useState<string | null>(null);
  useEffect(() => {
    setVista("acciones");
    setHerramienta(null);
    setErrorQvac(null);
  }, [z.id]);
  const admisibles = (z.opciones ?? []).filter((o) => !o.descartada_por).length;
  const decidir = () => {
    setDecidiendo(true);
    setErrorQvac(null);
    api.decidirZona(z.id).then((p) => { onPlan(p); setVista("opciones"); })
      .catch((e) => setErrorQvac(String(e.message ?? e))).finally(() => setDecidiendo(false));
  };
  const porPersona = (a: ZonaPlan["alternativas"][number]) =>
    a.personas_que_salen_de_critico ? a.costo_cop / a.personas_que_salen_de_critico : null;
  const ref = z.alternativas.find((a) => a.clave === "propuesta");
  const minimo = Math.min(...z.alternativas.map((a) => porPersona(a) ?? Infinity));
  const optima = ref && porPersona(ref) !== null && porPersona(ref)! <= minimo;
  return (
    <section className="detalle-zona" aria-label={`Zona ${z.id}`}>
      <header className="dz-cab">
        <div>
          <h2>{z.orden}. {z.id} · {z.nombre}</h2>
          <p>{z.nombre_tipo} · {z.localidad}{z.umbral_mm_h ? ` · Umbral ${z.umbral_mm_h} mm/h` : ""}</p>
        </div>
        <button className="pildora pildora-qvac dz-decidir" onClick={decidir} disabled={decidiendo || admisibles < 2}
          title={admisibles < 2 ? "Solo una opción cumple las reglas de seguridad: no hay nada que elegir."
            : "QVAC compara las opciones de esta zona y elige una; el programa verifica su respuesta."}>
          {decidiendo ? "QVAC decidiendo…" : "Decidir con QVAC"}</button>
      </header>
      <div className="dz-kpis">
        <div><span className="dz-valor">{num(z.conteo_antes.critico ?? 0)}</span>
          <span>Críticos{bajanA(z) !== null && <span className="badge-baja">Bajan a {num(bajanA(z)!)}</span>}</span></div>
        <div><span className="dz-valor">{num(z.meta.personas_que_salen_de_critico ?? 0)}</span><span>Personas</span></div>
        <div><span className="dz-valor">{cop(z.costo_cop)}</span><span>Inversión{z.costo_anual_cop ? ` · +${cop(z.costo_anual_cop)}/año` : ""}</span></div>
      </div>
      <details className="dz-porque">
        <summary>
          <ChipMedida medida={z.medida} />
          {z.decision?.por === "qvac" && <span className="chip-qvac">Elegida por QVAC</span>}
          <span className="dz-porque-texto">Por qué esta medida y el puesto {z.orden} de {total}</span>
          <svg className="ac-flecha" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
        </summary>
        {z.decision?.por === "qvac" && <p><b>QVAC:</b> {z.decision.razon}</p>}
        <p>{z.por_que}</p>
        <p>{z.por_que_orden}</p>
        <p className="nota">Barrios: {z.barrios.join(", ")} · {num(z.inmuebles)} inmuebles · {num(z.personas)} personas ·
          {" "}{num(z.vulnerables_en_criticos ?? 0)} vulnerables en inmuebles críticos.</p>
      </details>

      <Segmentos etiqueta="Detalle de la zona" valor={vista} onCambio={setVista}
        opciones={[["acciones", `Acciones (${z.componentes.length})`],
          ["opciones", `Opciones evaluadas (${(z.opciones ?? []).filter((o) => !o.descartada_por).length})`],
          ...(z.alternativas.length > 0 ? [["comparar", "Mitigar vs. Reubicar"] as ["comparar", string]] : [])]} />

      {vista === "acciones" && (
        <ul className="acciones-zona">
          {z.componentes.map((c) => (
            <li key={c.accion} title={`${c.regla}
Costo: ${c.detalle_costo}`}>
              <div className="az-texto">
                <div className="az-principal"><ChipMedida medida={c.medida} /><b className="az-titulo">{c.accion}</b></div>
                <div className="az-cobertura">{num(c.inmuebles ?? 0)} inmuebles · {num(c.hogares ?? 0)} hogares · {num(c.personas ?? 0)} personas</div>
              </div>
              <span className="az-costo">{c.costo_cop ? cop(c.costo_cop) : "—"}
                {c.costo_anual_cop ? <small>+{cop(c.costo_anual_cop)}/año</small> : null}</span>
            </li>
          ))}
        </ul>
      )}

      {vista === "opciones" && <OpcionesZona z={z} />}

      {vista === "comparar" && (
        <div className="comparativa">
          {z.alternativas.map((a) => {
            const pp = porPersona(a);
            return (
              <div key={a.clave} className={`alt-fila${a === ref ? " recomendada" : ""}`}>
                <div className="alt-nombre">
                  <b>{a.nombre}</b>
                  {a === ref && <span className="badge-optima">{optima ? "Óptima" : "Recomendada"}{pp ? ` · ${cop(pp)}/persona` : ""}</span>}
                </div>
                <div className="alt-datos">
                  <span><small>Costo</small>{cop(a.costo_cop)}</span>
                  <span><small>Críticos que bajan</small>{num(a.criticos_que_bajan ?? 0)}</span>
                  <span><small>Personas</small>{num(a.personas_que_salen_de_critico ?? 0)}</span>
                  <span><small>Por persona</small>{pp ? cop(pp) : "—"}</span>
                </div>
              </div>
            );
          })}
          <p className="nota">Personas = las que viven en inmuebles que salen de riesgo crítico. La propuesta es la opción elegida para la zona (ver «Opciones evaluadas»).</p>
        </div>
      )}

      <div className="dz-pie">
        {([["resumir", "Resumir zona"], ["mensajes", "Redactar mensajes"], ["alerta", "Simular alerta"]] as [Herramienta, string][]).map(([k, t]) => (
          <button key={k} className={`pildora${herramienta === k ? " activo" : ""}`} aria-pressed={herramienta === k}
            onClick={() => setHerramienta(herramienta === k ? null : k)}>{t}</button>
        ))}
      </div>
      {errorQvac && <p className="error-suave">{errorQvac}</p>}
      {herramienta === "resumir" && <Narracion auto clave={`zona:${z.id}`} pedir={() => api.narrarZona(z.id)}
        etiqueta="Resumir la zona (QVAC)" titulo="Resumen de la zona" />}
      {herramienta === "mensajes" && <MensajesComunidad auto zona={z.id} />}
      {herramienta === "alerta" && <Notificar zona={z} />}
    </section>
  );
}

/** Preguntarle al plan: QVAC traduce la pregunta a filtros y orden sobre campos fijos; la tabla sale de los datos. */
function PreguntarPlan({ onZona }: { onZona: (id: string) => void }) {
  const [texto, setTexto] = useState("");
  const [ejemplos, setEjemplos] = useState<string[]>([]);
  const [r, setR] = useState<RespuestaPlan | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.ejemplosPlan().then((e) => setEjemplos(e.ejemplos)).catch(() => undefined);
  }, []);
  const preguntar = (q: string) => {
    if (q.trim().length < 3) return;
    setTexto(q);
    setCargando(true);
    setError(null);
    api.preguntarPlan(q).then(setR).catch((x) => setError(String(x.message ?? x))).finally(() => setCargando(false));
  };
  const valor = (campo: string, v: string | number, f: RespuestaPlan["filas"][number]) =>
    campo === "medida" ? f.medida_nombre : campo === "tipo" ? f.tipo_nombre
      : campo.endsWith("_millones") ? cop(Number(v) * 1e6) : typeof v === "number" ? num(v) : v;
  return (
    <div className="preguntar-plan">
      <form className="pp-form" onSubmit={(e) => { e.preventDefault(); preguntar(texto); }}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300} autoFocus
          placeholder="Ej.: ¿qué zonas tienen más niños en riesgo crítico y cuestan menos de 500 millones?" aria-label="Pregunta sobre el plan" />
        <button className="btn-principal" disabled={cargando || texto.trim().length < 3}>{cargando ? "Consultando…" : "Preguntar"}</button>
      </form>
      {!r && !cargando && (
        <div className="pp-ejemplos">{ejemplos.map((e) => <button key={e} className="pildora" onClick={() => preguntar(e)}>{e}</button>)}</div>
      )}
      {error && <p className="error-suave">{error}</p>}
      {r && (
        <>
          <p className="pp-respuesta">{r.respuesta}</p>
          <p className="nota">
            {r.interpretada_por === "qvac"
              ? <><span className="chip-qvac">QVAC</span> entendió{r.latencia_s ? ` (en ${num(r.latencia_s, 1)} s)` : ""}: </>
              : <><span className="chip-base">Palabras clave</span> {r.motivo ? `${r.motivo} ` : ""}Se entendió: </>}
            <b>{r.entendido}</b> La respuesta sale de los datos del plan, no la escribe el modelo.
          </p>
          {r.filas.length > 0 && (
            <div className="pp-tabla">
              <table className="tabla">
                <thead><tr>{r.columnas.map((c) => <th key={c.campo} className={c.campo === "zona" || c.campo === "medida" ? "" : "num"}>{c.nombre}</th>)}</tr></thead>
                <tbody>
                  {r.filas.map((f) => (
                    <tr key={String(f.zona)}>
                      {r.columnas.map((c) => (
                        <td key={c.campo} className={c.campo === "zona" || c.campo === "medida" ? "" : "num"}>
                          {c.campo === "zona"
                            ? <button className="enlace" onClick={() => onZona(String(f.zona))}><b>{f.zona}</b> {f.nombre}</button>
                            : valor(c.campo, f[c.campo], f)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function PlanZonas({ plan, onPlan, amenazas }: { plan: Plan; onPlan: (p: Plan) => void; amenazas: GeoJSONAmenazas | null }) {
  const [sel, setSel] = useState<string | null>(plan.zonas[0]?.id ?? null);
  const [central, setCentral] = useState<"curva" | "niveles">("curva");
  const [resumen, setResumen] = useState(false);
  const [pregunta, setPregunta] = useState(false);
  const [informe, setInforme] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const detalleRef = useRef<HTMLDivElement>(null);
  const r = plan.resumen;
  const m = r.meta;
  const zona = plan.zonas.find((z) => z.id === sel) ?? null;
  const abrirZona = (id: string) => {
    setSel(id);
    detalleRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <div className="pagina plan-zonas">
      <div className="pagina-cab">
        <div>
          <h2>Plan por zona</h2>
          <p className="nota">Medida por zona elegida por QVAC entre opciones simuladas, orden por población vulnerable en riesgo crítico y costos de referencia del reto.</p>
        </div>
        <div className="acciones-cab">
          <button className="pildora pildora-qvac" onClick={() => setPregunta(true)}>Preguntar al plan</button>
          <button className="pildora pildora-qvac" onClick={() => setResumen(true)}>Resumir el plan (QVAC)</button>
          <button className="pildora" onClick={() => setInforme(true)}>Informe para el concejo (PDF)</button>
          <button className="pildora pildora-clara" onClick={() => api.descargarPlan().catch((e) => setError(String(e.message ?? e)))}>
            Descargar plan (CSV)</button>
        </div>
      </div>
      {error && <p className="error-suave">{error}</p>}

      <div className="kpis kpis-plan">
        <Cifra valor={num(m.criticos_antes)} rotulo="Críticos resueltos" tono="bueno"
          titulo={`${num(m.criticos_que_bajan)} inmuebles críticos bajan de nivel`}
          detalle={`Bajan a ${num(m.criticos_despues)} críticos (${num((100 * m.criticos_que_bajan) / Math.max(1, m.criticos_antes))} %)`} />
        <Cifra valor={num(m.personas_que_salen_de_critico)} rotulo="Personas protegidas" tono="bueno"
          titulo={`De ${num(m.personas_en_criticos_antes)} personas hoy en riesgo crítico`}
          detalle={`${num(m.menores_5_que_salen_de_critico)} niños · ${num(m.adultos_mayores_que_salen_de_critico)} mayores · ${num(m.discapacidad_que_salen_de_critico)} disc.`} />
        <Cifra valor={cop(r.costo_cop)} rotulo="Inversión total" detalle={`+${cop(r.costo_anual_cop)}/año mant.`} />
        <Cifra valor={num(m.riesgo_medio_despues, 1)} rotulo="Riesgo promedio"
          titulo={`${num(m.inmuebles_que_bajan_de_nivel)} inmuebles bajan de nivel`}
          detalle={`${m.riesgo_medio_despues <= m.riesgo_medio_antes ? "−" : "+"}${num(Math.abs(m.riesgo_medio_antes - m.riesgo_medio_despues), 1)} pts respecto a hoy (${num(m.riesgo_medio_antes, 1)})`} />
      </div>

      <section className="tarjeta-central">
        <div className="tc-cab">
          <h3>{central === "curva" ? "Personas que salen de riesgo crítico según la inversión" : "Inmuebles y personas por nivel con el plan"}</h3>
          <Segmentos etiqueta="Vista del plan" valor={central} onCambio={setCentral}
            opciones={[["curva", "Curva de impacto"], ["niveles", "Desglose por nivel"]]} />
        </div>
        {central === "curva" ? <Curva plan={plan} onZona={abrirZona} /> : <Indicadores plan={plan} />}
      </section>

      <div className="maestro-detalle" ref={detalleRef}>
        <nav className="lista-zonas" aria-label="Zonas en orden de intervención">
          <div className="lista-zonas-desliza">
          <h3>Zonas · orden de intervención</h3>
          {plan.zonas.map((z) => (
            <button key={z.id} className={`fila-zona${z.id === sel ? " activa" : ""}`} aria-current={z.id === sel} onClick={() => setSel(z.id)}>
              <span className="fz-titulo"><b>{z.orden} · {z.id}</b> {z.nombre}</span>
              <span className="fz-medida"><ChipMedida medida={z.medida} />
                {z.decision?.por === "qvac" && <span className="chip-qvac" title={z.decision.razon}>QVAC</span>}<b>{cop(z.costo_cop)}</b></span>
              <span className="fz-impacto">
                {num(z.conteo_antes.critico ?? 0)} críticos{(z.conteo_antes.critico ?? 0) > 0 && ` · ${num(z.meta.personas_que_salen_de_critico ?? 0)} pers.`}
                {bajanA(z) !== null && <span className="badge-baja">Bajan a {num(bajanA(z)!)}</span>}
              </span>
            </button>
          ))}
          </div>
        </nav>
        {zona ? <DetalleZona z={zona} total={plan.zonas.length} onPlan={onPlan} />
          : <p className="nota">Elige una zona para ver su detalle.</p>}
      </div>

      <details className="costos-ref">
        <summary>Costos de referencia usados (costos_referencia.csv)</summary>
        <ul>{Object.values(r.costos_referencia).map((c) => <li key={c.nombre}>{c.nombre}: {cop(c.valor_cop)} por {c.unidad}</li>)}</ul>
      </details>

      {pregunta && (
        <Modal titulo="Preguntar al plan" onCerrar={() => setPregunta(false)}>
          <PreguntarPlan onZona={(id) => { setPregunta(false); abrirZona(id); }} />
        </Modal>
      )}
      {informe && <Informe plan={plan} amenazas={amenazas} onCerrar={() => setInforme(false)} />}
      {resumen && (
        <Modal titulo="Resumen del plan" onCerrar={() => setResumen(false)}>
          <Narracion auto clave="plan" pedir={api.narrarPlan} etiqueta="Resumir el plan (QVAC)" titulo="Resumen del plan" />
        </Modal>
      )}
    </div>
  );
}
