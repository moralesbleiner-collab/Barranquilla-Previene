/** Plan por zona: primero un resumen visual (qué logra, cuánto cuesta, quién eligió y qué sigue), luego la curva de
 * impacto o el desglose por nivel y la lista/detalle de zonas.
 * Poco texto a la vista: las explicaciones van detrás de un «?» y el texto completo del plan se abre al tocarlo. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, conteo, fechaHora, num } from "../api";
import Info from "../componentes/Info";
import { COLOR_NIVEL } from "../componentes/Mapa";
import { MensajesComunidad, Narracion } from "../componentes/Narrador";
import { Avance, ChipPlanCampo, ChipTarea, FotosTarea, Historial } from "../componentes/SeguimientoCampo";
import type {
  DecisionZona, GeoJSONAmenazas, Nivel, Notificacion, OpcionZona, Plan, PlanCampo, PlanDetallado, RespuestaPlan, ZonaPlan,
} from "../tipos";
import { NIVELES, NOMBRE_NIVEL } from "../tipos";
import { ChipMedida } from "./comunes";
import Informe from "./Informe";
import "./plan.css";

/** Pesos con la unidad escrita: «$1.540 millones», «$350.000». */
const pesos = (n: number) => {
  if (n >= 1e6) {
    const m = n / 1e6;
    const dec = m < 10 && Math.round(m * 10) % 10 !== 0 ? 1 : 0;
    return `$${num(m, dec)} ${Math.round(m * 10) === 10 ? "millón" : "millones"}`;
  }
  return `$${num(n)}`;
};
/** Igual, con «de pesos» / «pesos» al final, para las frases. */
const pesosLargo = (n: number) => (n >= 1e6 ? `${pesos(n)} de pesos` : `${pesos(n)} pesos`);
const plural = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;
const capital = (s: string) => s[0] + s.slice(1).toLowerCase();

type NombreIcono = "ok" | "alerta" | "info" | "qvac" | "regla" | "flecha" | "enviar" | "descartada" | "cerrar" | "campo";

/** Íconos en línea (nunca emoji). Siempre acompañan a un texto: el color y la forma solo refuerzan. */
function Icono({ nombre, tam = 16 }: { nombre: NombreIcono; tam?: number }) {
  const p = { width: tam, height: tam, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true, focusable: false, className: "pl-icono" };
  switch (nombre) {
    case "ok": return <svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
    case "alerta": return <svg {...p}><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4M12 17.2h.01" /></svg>;
    case "info": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.8h.01" /></svg>;
    case "qvac": return <svg {...p}><path d="M12 3v3M12 18v3M3 12h3M18 12h3" /><rect x="7" y="7" width="10" height="10" rx="2.5" /><path d="M10 12h4" /></svg>;
    case "regla": return <svg {...p}><path d="M5 5h14v14H5z" /><path d="M8.5 9h7M8.5 12h7M8.5 15h4" /></svg>;
    case "flecha": return <svg {...p}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
    case "enviar": return <svg {...p}><path d="M21 3 10 14" /><path d="M21 3 14.5 21l-4.5-7-7-4.5L21 3Z" /></svg>;
    case "descartada": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></svg>;
    case "cerrar": return <svg {...p}><path d="M6 6l12 12M18 6 6 18" /></svg>;
    case "campo": return <svg {...p}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4h6v3H9zM8.5 12l2 2 4-4M8.5 17h7" /></svg>;
  }
}

/** Control segmentado estilo iOS. */
function Segmentos<T extends string>({ opciones, valor, onCambio, etiqueta }: {
  opciones: [T, string][];
  valor: T;
  onCambio: (v: T) => void;
  etiqueta: string;
}) {
  return (
    <div className="segmentos pl-segmentos" role="tablist" aria-label={etiqueta}>
      {opciones.map(([k, t]) => (
        <button key={k} role="tab" aria-selected={valor === k} className={valor === k ? "activo" : ""} onClick={() => onCambio(k)}>{t}</button>
      ))}
    </div>
  );
}

/** Hoja modal del panel (fuera de los contenedores con desenfoque, para que quede encima de todo). */
function Modal({ titulo, onCerrar, children, ancho = false }: { titulo: string; onCerrar: () => void; children: React.ReactNode; ancho?: boolean }) {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCerrar]);
  return createPortal(
    <div className="modal-fondo" onClick={onCerrar}>
      <div className={`modal-panel pl-modal${ancho ? " modal-ancho" : ""}`} role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()}>
        <div className="ficha-cab"><h2>{titulo}</h2>
          <button className="cerrar pl-cerrar" onClick={onCerrar} aria-label="Cerrar"><Icono nombre="cerrar" tam={18} /></button></div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** «Eligió QVAC» o «Eligió la regla», con ícono y texto (no solo color). Al pasar el puntero, muestra la razón. */
function QuienEligio({ d, corto = false }: { d: DecisionZona | undefined; corto?: boolean }) {
  if (!d) return null;
  const qvac = d.por === "qvac";
  return (
    <span className={`pl-quien ${qvac ? "chip-qvac qvac" : "regla"}`} title={d.razon}>
      <Icono nombre={qvac ? "qvac" : "regla"} tam={14} />
      {corto ? (qvac ? "QVAC" : "Regla") : qvac ? "Eligió QVAC" : "Eligió la regla"}
    </span>
  );
}

/** Barra con su valor escrito: «X de Y · Z %». */
function Medidor({ valor, total, rotulo }: { valor: number; total: number; rotulo: string }) {
  const pct = total > 0 ? Math.min(100, (valor / total) * 100) : 0;
  return (
    <span className="pl-medidor" role="img" aria-label={`${num(valor)} de ${num(total)} ${rotulo}, ${num(pct)} %`}>
      <span className="pl-barra"><i style={{ width: `${pct}%` }} /></span>
      <span className="pl-medidor-texto"><b>{num(valor)}</b> de {num(total)} · {num(pct)} %</span>
    </span>
  );
}

/** Hoy → con el plan, con flecha y ambos valores escritos. */
function HoyConPlan({ hoy, conPlan }: { hoy: string; conPlan: string }) {
  return (
    <span className="pl-antes-despues" role="img" aria-label={`Hoy ${hoy}; con el plan ${conPlan}`}>
      <span><small>Hoy</small><b>{hoy}</b></span>
      <Icono nombre="flecha" tam={20} />
      <span className="pl-despues"><small>Con plan</small><b>{conPlan}</b></span>
    </span>
  );
}

/** Rótulo corto de una tarjeta, con su «?». */
function Rotulo({ texto, children }: { texto: string; children?: React.ReactNode }) {
  return <h4 className="pl-rotulo">{texto}{children && <Info etiqueta={`¿Qué es «${texto}»?`}>{children}</Info>}</h4>;
}

/** Lo primero que se lee: qué logra el plan (antes → después), cuánto cuesta y quién eligió las opciones. */
function ResumenPlan({ plan }: { plan: Plan }) {
  const r = plan.resumen;
  const m = r.meta;
  const zonas = plan.zonas;
  const porQvac = zonas.filter((z) => z.decision?.por === "qvac").length;
  const porRegla = zonas.filter((z) => z.decision?.por === "regla").length;
  const decididas = porQvac + porRegla;
  const bajaRiesgo = m.riesgo_medio_despues <= m.riesgo_medio_antes;
  const difRiesgo = num(Math.abs(m.riesgo_medio_antes - m.riesgo_medio_despues), 1);
  return (
    <section className="pl-resumen" aria-labelledby="pl-resumen-titulo">
      <p className="pl-antetitulo">Logro del plan · {plural(zonas.length, "zona", "zonas")} · cifras simuladas</p>
      <h3 id="pl-resumen-titulo"><b>{num(m.personas_que_salen_de_critico)}</b> personas salen de riesgo crítico</h3>
      <div className="pl-logros">
        <div className="pl-logro">
          <Rotulo texto="Inmuebles críticos">Solo cuenta si el inmueble cambia de nivel: uno que pasa de 90 a 85 puntos y sigue crítico no cuenta.</Rotulo>
          <HoyConPlan hoy={num(m.criticos_antes)} conPlan={num(m.criticos_despues)} />
          <p className="pl-pie-dato"><b>{num(m.criticos_que_bajan)}</b> salen de crítico</p>
        </div>
        <div className="pl-logro">
          <Rotulo texto="Personas fuera de crítico">Personas que hoy viven en inmuebles en riesgo crítico y salen de ese nivel con el plan.</Rotulo>
          <Medidor valor={m.personas_que_salen_de_critico} total={m.personas_en_criticos_antes} rotulo="personas en riesgo crítico salen" />
          <ul className="pl-grupos" aria-label="Entre ellas">
            <li><b>{num(m.menores_5_que_salen_de_critico)}</b> menores de 5</li>
            <li><b>{num(m.adultos_mayores_que_salen_de_critico)}</b> mayores</li>
            <li><b>{num(m.discapacidad_que_salen_de_critico)}</b> con discapacidad</li>
          </ul>
        </div>
        <div className="pl-logro">
          <Rotulo texto="Bajan de nivel">Personas en inmuebles que bajan al menos un nivel (de crítico a alto, de alto a medio…) o que se reubican.</Rotulo>
          <p className="pl-grande">{num(m.personas_que_bajan_de_nivel)}<small>personas</small></p>
          <p className="pl-pie-dato">en <b>{num(m.inmuebles_que_bajan_de_nivel)}</b> inmuebles</p>
        </div>
        <div className="pl-logro">
          <Rotulo texto="Riesgo promedio">{`Puntaje de 0 a 100, promedio de los ${num(r.inmuebles)} inmuebles. Más bajo es mejor.`}</Rotulo>
          <HoyConPlan hoy={num(m.riesgo_medio_antes, 1)} conPlan={num(m.riesgo_medio_despues, 1)} />
          <p className="pl-pie-dato">{bajaRiesgo ? "−" : "+"}{difRiesgo} puntos</p>
        </div>
        <div className="pl-logro pl-logro-costo">
          <Rotulo texto="Costo">Inversión total en pesos colombianos, con los costos de referencia del reto (cifras simuladas).</Rotulo>
          <p className="pl-grande">{pesos(r.costo_cop)}<small>de pesos</small></p>
          {r.costo_anual_cop ? <p className="pl-pie-dato">+{pesos(r.costo_anual_cop)} al año (mantenimiento)</p> : null}
        </div>
      </div>
      {decididas > 0 && (
        <div className="pl-quien-total">
          <Rotulo texto="Quién eligió">QVAC es la inteligencia artificial que corre en este computador. Diseña opciones por zona y elige una; si su respuesta no es válida, decide la regla de respaldo.</Rotulo>
          <span className="pl-reparto" role="img" aria-label={`QVAC eligió en ${porQvac} zonas; la regla en ${porRegla}`}>
            <i className="qvac" style={{ flexGrow: porQvac }} /><i className="regla" style={{ flexGrow: porRegla }} />
          </span>
          <span className="pl-reparto-texto">
            <span className="pl-quien chip-qvac qvac"><Icono nombre="qvac" tam={14} />QVAC {num(porQvac)}</span>
            <span className="pl-quien regla"><Icono nombre="regla" tam={14} />Regla {num(porRegla)}</span>
          </span>
        </div>
      )}
    </section>
  );
}

/** Qué debe hacer ahora el funcionario: enviar zonas a campo o revisar las que tienen bloqueos. */
function SiguientePaso({ zonas, onZona }: { zonas: ZonaPlan[]; onZona: (id: string) => void }) {
  if (!zonas.length) return null;
  const enCampo = zonas.filter((z) => z.campo);
  const bloqueadas = zonas.filter((z) => z.campo?.estado === "con_bloqueos");
  const terminadas = zonas.filter((z) => z.campo?.estado === "terminado");
  const sinEnviar = zonas.filter((z) => !z.campo);
  let estado: "alerta" | "pendiente" | "ok";
  let titulo: string;
  let destino: ZonaPlan | null = null;
  if (bloqueadas.length) {
    estado = "alerta";
    destino = bloqueadas[0];
    titulo = `${plural(bloqueadas.length, "zona", "zonas")} con bloqueos en campo`;
  } else if (sinEnviar.length) {
    estado = "pendiente";
    destino = sinEnviar[0];
    titulo = `Siguiente: enviar la zona ${destino.orden} a campo`;
  } else {
    estado = "ok";
    titulo = "Todas las zonas están en campo";
  }
  const pct = (100 * enCampo.length) / zonas.length;
  return (
    <section className={`pl-paso e-${estado}`} aria-live="polite">
      <span className="pl-paso-icono"><Icono nombre={estado === "alerta" ? "alerta" : estado === "ok" ? "ok" : "campo"} tam={18} /></span>
      <div className="pl-paso-texto">
        <h3>{titulo}</h3>
        <span className="pl-medidor" role="img" aria-label={`${enCampo.length} de ${zonas.length} zonas en campo`}>
          <span className="pl-barra"><i style={{ width: `${pct}%` }} /></span>
          <span className="pl-medidor-texto"><b>{num(enCampo.length)}</b> de {num(zonas.length)} en campo
            {terminadas.length ? ` · ${num(terminadas.length)} terminadas` : ""}{bloqueadas.length ? ` · ${num(bloqueadas.length)} con bloqueos` : ""}</span>
        </span>
      </div>
      {destino && (
        <button className="pildora pl-ir" onClick={() => onZona(destino!.id)}>
          {estado === "alerta" ? "Ver" : "Revisar"} zona {destino.orden} · {destino.nombre}<Icono nombre="flecha" /></button>
      )}
    </section>
  );
}

function Indicadores({ plan }: { plan: Plan }) {
  const { antes, despues } = plan.resumen.indicadores;
  const cols: [keyof (typeof antes)["bajo"], string][] = [
    ["inmuebles", "Inmuebles"], ["personas", "Personas"], ["menores_5", "Menores de 5"],
    ["adultos_mayores", "Mayores"], ["personas_discapacidad", "Con discapacidad"],
  ];
  return (
    <>
      <p className="pl-leyenda-tabla"><b>Grande:</b> con el plan · <span>pequeño: hoy</span></p>
      <div className="pl-tabla-desliza">
        <table className="tabla-niveles pl-tabla-niveles">
          <caption className="solo-lectores">Inmuebles y personas por nivel de riesgo con el plan; debajo, el valor de hoy</caption>
          <thead><tr><th scope="col">Nivel</th>{cols.map(([, t]) => <th key={t} scope="col">{t}</th>)}</tr></thead>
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
      </div>
    </>
  );
}

/** Curva de impacto: personas que salen de riesgo crítico (acumulado) a medida que se ejecutan las zonas. */
function Curva({ plan, onZona }: { plan: Plan; onZona: (id: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const c = plan.resumen.curva;
  if (!c.length) return <p className="nota pl-vacio">Sin zonas para dibujar la curva.</p>;
  const W = 760, H = 270, m = { i: 56, d: 18, s: 28, a: 38 };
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
  const GW = 300, GH = 76;
  const tx = h ? Math.min(W - GW - 4, Math.max(m.i, x(h.costo_acumulado_cop) - GW / 2)) : 0;
  const ty = h ? Math.max(4, y(h.personas_que_salen_acumulado) - GH - 12) : 0;
  return (
    <figure className="curva-impacto pl-curva">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Personas que salen de riesgo crítico frente a la inversión acumulada, zona por zona en el orden del plan">
        <defs>
          <linearGradient id="trazo-curva" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#7fd6c4" /><stop offset="1" stopColor="#8cc8f0" />
          </linearGradient>
          <linearGradient id="area-curva" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#8cc8f0" stopOpacity=".32" /><stop offset="1" stopColor="#8cc8f0" stopOpacity="0" />
          </linearGradient>
        </defs>
        <text x={m.i - 8} y={14} textAnchor="end" className="eje">personas</text>
        {marcasY.map((v) => (
          <g key={v}>
            <line x1={m.i} x2={W - m.d} y1={y(v)} y2={y(v)} className="rejilla" />
            <text x={m.i - 8} y={y(v) + 5} textAnchor="end" className="eje">{num(v)}</text>
          </g>
        ))}
        <text x={m.i} y={H - 10} className="eje">$0</text>
        <text x={W - m.d} y={H - 10} textAnchor="end" className="eje">{pesos(maxX)}</text>
        <text x={(W + m.i) / 2} y={H - 10} textAnchor="middle" className="eje">inversión acumulada (pesos)</text>
        <path d={area} fill="url(#area-curva)" />
        <path d={camino} className="linea-suave" stroke="url(#trazo-curva)" />
        {h && <line x1={x(h.costo_acumulado_cop)} x2={x(h.costo_acumulado_cop)} y1={m.s} y2={y(0)} className="guia-curva" />}
        {c.map((p, i) => {
          const zp = plan.zonas.find((z) => z.id === p.zona);
          return (
            <g key={p.zona} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} role="button"
              aria-label={`Zona ${p.orden}, ${p.zona}${zp ? ` ${zp.nombre}` : ""}: acumulado ${num(p.personas_que_salen_acumulado)} personas por ${pesosLargo(p.costo_acumulado_cop)}. Abrir la zona.`}
              onClick={() => onZona(p.zona)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onZona(p.zona)} className="punto-curva">
              <circle cx={x(p.costo_acumulado_cop)} cy={y(p.personas_que_salen_acumulado)} r={14} fill="transparent" />
              <circle cx={x(p.costo_acumulado_cop)} cy={y(p.personas_que_salen_acumulado)} r={hover === i ? 6.5 : 4.5}
                className="marca-curva" />
            </g>
          );
        })}
        {h && (
          <g className="globo-curva" pointerEvents="none">
            <rect x={tx} y={ty} width={GW} height={GH} rx={12} />
            <text x={tx + 12} y={ty + 22} className="globo-titulo">Zona {h.orden} · {h.zona}{zh ? ` · cuesta ${pesos(zh.costo_cop)}` : ""}</text>
            <text x={tx + 12} y={ty + 44} className="globo-texto">Acumulado: {num(h.personas_que_salen_acumulado)} personas · {num(h.criticos_que_bajan_acumulado)} inmuebles</text>
            <text x={tx + 12} y={ty + 64} className="globo-texto">Inversión acumulada: {pesos(h.costo_acumulado_cop)}</text>
          </g>
        )}
      </svg>
      <figcaption className="nota">Toque un punto para abrir la zona.</figcaption>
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
  if (error) return <p className="error-suave" role="alert">No se pudo simular la alerta: {error}</p>;
  if (!r) return <p className="cargando" role="status">Simulando la alerta…</p>;
  return (
    <div className="resultado-notif">
      <p className="sello-sim">{r.aviso}</p>
      <h4>Alerta general · {r.alerta_general.alcance}</h4>
      <p className="mensaje-sim">{r.alerta_general.texto}</p>
      <h4>Mensajes directos ({num(r.directos.length)} hogares que aceptaron)</h4>
      <p>{Object.entries(r.por_canal).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
      <p>{num(r.hogares_sin_consentimiento)} hogares no aceptaron mensajes: solo alerta general.
        {r.visitas_prioritarias.length > 0 && ` ${r.visitas_prioritarias.length} en inmuebles críticos: visita prioritaria.`}</p>
      <details className="pl-details">
        <summary>Primeros mensajes (teléfonos enmascarados)</summary>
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

/** Comparación visual de las opciones admisibles: barra de costo y barra de personas. Tocar una la resalta y abre su ficha. */
function BarrasOpciones({ ops, foco, onFoco }: { ops: OpcionZona[]; foco: string | null; onFoco: (c: string) => void }) {
  const maxC = Math.max(1, ...ops.map((o) => o.costo_cop));
  const maxP = Math.max(1, ...ops.map((o) => o.personas_que_salen));
  return (
    <div className="pl-barras" role="group" aria-label="Comparar opciones: inversión y personas que salen de riesgo crítico">
      <div className="pl-barras-cab" aria-hidden="true"><span>Opción</span><span>Inversión</span><span>Personas fuera de crítico</span></div>
      {ops.map((o) => (
        <button key={o.codigo} className={`pl-op${foco === o.codigo ? " activa" : ""}${o.elegida ? " elegida" : ""}`}
          aria-pressed={foco === o.codigo} onClick={() => onFoco(o.codigo)}
          aria-label={`Opción ${o.letra}: ${o.nombre}. ${pesosLargo(o.costo_cop)}; ${num(o.personas_que_salen)} personas salen de crítico${o.elegida ? ". Elegida" : ""}`}>
          <span className="pl-op-nombre">
            <span className="pl-op-letra">{o.letra || "·"}</span>
            <span className="pl-op-texto">{o.nombre}</span>
            {o.elegida && <span className="pl-op-elegida"><Icono nombre="ok" tam={14} />Elegida</span>}
          </span>
          <span className="pl-op-barra costo"><span><i style={{ width: `${(o.costo_cop / maxC) * 100}%` }} /></span><b>{pesos(o.costo_cop)}</b></span>
          <span className="pl-op-barra personas"><span><i style={{ width: `${(o.personas_que_salen / maxP) * 100}%` }} /></span><b>{num(o.personas_que_salen)}</b></span>
        </button>
      ))}
    </div>
  );
}

/** Quién decidió la zona y todas las opciones que se simularon, con las descartadas y su regla. */
function OpcionesZona({ z }: { z: ZonaPlan }) {
  const d = z.decision;
  const ops = z.opciones ?? [];
  const admisibles = ops.filter((o) => !o.descartada_por);
  const descartadas = ops.filter((o) => o.descartada_por);
  const elegida = ops.find((o) => o.elegida);
  const [foco, setFoco] = useState<string | null>(elegida?.codigo ?? admisibles[0]?.codigo ?? null);
  const enFoco = admisibles.find((o) => o.codigo === foco) ?? null;
  const fila = (o: OpcionZona) => (
    <div key={o.codigo} className={`alt-fila pl-opcion${o.elegida ? " recomendada" : ""}${o.descartada_por ? " descartada" : ""}`}>
      <div className="alt-nombre">
        <b>{o.letra ? `Opción ${o.letra}: ` : ""}{o.nombre}</b>
        {o.elegida && (
          <span className="badge-optima pl-badge"><Icono nombre="ok" tam={14} />{d?.por === "qvac" ? "Elegida por QVAC" : "Elegida por la regla"}</span>
        )}
        <span className={`badge-origen pl-badge ${o.origen}`}>{o.origen === "qvac" ? "Diseñada por QVAC" : "Propuesta por la regla"}</span>
      </div>
      {o.enfoque && <p className="alt-enfoque">{o.enfoque}</p>}
      {o.piezas.length > 0 && (
        <ul className="alt-piezas" aria-label="Acciones que combina">
          {o.piezas.map((p) => <li key={p.codigo}>{p.nombre}</li>)}
          <li>Comunicación con las familias</li>
        </ul>
      )}
      {o.descartada_por ? (
        <p className="pl-descartada"><Icono nombre="descartada" /><span><b>Descartada:</b> {o.descartada_por}</span></p>
      ) : (
        <div className="alt-datos pl-datos">
          <span><small>Inversión</small>{pesos(o.costo_cop)}{o.costo_anual_cop ? <small>+{pesos(o.costo_anual_cop)} al año</small> : null}</span>
          <span><small>Costo en 10 años</small>{pesos(o.costo_10_anos_cop)}</span>
          <span><small>Críticos que quedan</small>{num(o.criticos_quedan)}</span>
          <span><small>Personas fuera de crítico</small>{num(o.personas_que_salen)}</span>
          <span><small>Inmuebles que bajan</small>{num(o.bajan_de_nivel)}</span>
          <span><small>Hogares trasladados</small>{num(o.hogares_reubicados)}</span>
        </div>
      )}
    </div>
  );
  if (!ops.length && !d) {
    return <p className="nota pl-vacio">Sin opciones todavía. Use «Crear con QVAC».</p>;
  }
  return (
    <div className="comparativa opciones-zona">
      {d && (
        <div className={`decision-zona pl-decision ${d.por}`}>
          <span className="pl-decision-icono"><Icono nombre={d.por === "qvac" ? "qvac" : "regla"} tam={18} /></span>
          <div>
            <p className="pl-decision-titulo">
              {d.por === "qvac" ? `Eligió QVAC (${nombreModelo(d.modelo)})` : "Eligió la regla"} · opción {d.opcion}
              <Info etiqueta="¿Cómo se eligen las opciones?">
                QVAC diseña opciones combinando las acciones posibles en la zona; el programa las simula con el modelo de riesgo y
                los costos de referencia del reto (cifras simuladas) y descarta las que incumplen las reglas de seguridad, las de
                QVAC y las de la regla por igual. Para elegir, QVAC solo ve las admisibles; si responde una que no existe, que
                cuesta más del doble sin sacar a más personas de riesgo, o la justifica con algo falso, decide la regla.
                {d.por === "qvac" && d.latencia_s ? ` Decidido en este equipo en ${num(d.latencia_s, 1)} segundos; los datos de los hogares no salieron del computador.` : ""}
              </Info>
            </p>
            <p className="pl-razon">{d.razon}</p>
            {d.motivo && <p className="nota">{d.motivo}</p>}
          </div>
        </div>
      )}
      {admisibles.length > 0 && (
        <>
          <p className="pl-conteo-opciones">
            <Icono nombre="ok" tam={14} />{plural(admisibles.length, "admisible", "admisibles")}
            {descartadas.length > 0 && <><Icono nombre="descartada" tam={14} />{plural(descartadas.length, "descartada", "descartadas")}</>}
            <span className="nota">Toque una para ver su ficha.</span>
          </p>
          <BarrasOpciones ops={admisibles} foco={foco} onFoco={setFoco} />
        </>
      )}
      {enFoco && fila(enFoco)}
      {descartadas.length > 0 && (
        <details className="descartadas pl-details">
          <summary>Descartadas por las reglas de seguridad ({descartadas.length})</summary>
          {descartadas.map(fila)}
        </details>
      )}
    </div>
  );
}

/** Plan de acción de la opción elegida: primero las etapas con su conteo; el texto completo se abre al tocar cada una. */
function PlanAccion({ p, z }: { p: PlanDetallado; z: ZonaPlan }) {
  const opcion = z.opciones?.find((o) => o.codigo === p.opcion);
  const mixto = p.por === "qvac" && p.secciones.some((s) => s.puntos.some((x) => x.de === "plantilla"));
  return (
    <div className="plan-accion">
      <p className={`pa-origen pl-origen ${p.por}`}>
        <Icono nombre={p.por === "qvac" ? "qvac" : "regla"} />
        <span>
          {p.por === "qvac" ? `Redactado por QVAC (${nombreModelo(p.modelo)})` : "Plan de plantilla"}
          {opcion ? ` · opción ${opcion.letra}: ${opcion.nombre}` : ""}
          {p.por === "qvac" && p.latencia_s ? ` · ${num(p.latencia_s, 1)} s` : ""}
        </span>
        <Info etiqueta="¿Cómo se verifica el plan?">
          El programa revisa cada frase: solo cifras de los datos de la zona, sin promesas, sin obras que la opción no trae y
          nombrando todas sus acciones. Cifras simuladas.
          {p.guia ? ` Responsables, evidencias, pendientes y consejos para las familias salen de la guía de conocimiento (${p.guia.fuente.split("/").slice(-2).join("/")}), no del modelo.` : ""}
        </Info>
      </p>
      {p.motivo && <p className="nota">{p.motivo}</p>}
      <ol className="pl-etapas">
        {p.secciones.map((s, i) => (
          <li key={s.titulo}>
            <details className="pl-etapa">
              <summary>
                <span className="pl-etapa-num" aria-hidden="true">{i + 1}</span>
                <span className="pl-etapa-nombre">{capital(s.titulo)}</span>
                <span className="pl-etapa-cuenta">{plural(s.puntos.length, "acción", "acciones")}</span>
                <svg className="pl-flecha" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </summary>
              <ul>
                {s.puntos.map((x) => (
                  <li key={x.texto} className={x.de}>{x.texto}
                    {mixto && x.de === "plantilla" && <span className="pa-marca" title="QVAC no cubrió este punto; se completó con la plantilla">plantilla</span>}
                    {x.responsable && (
                      <small className="pa-rol" title={p.guia ? `Sugerido por la guía (${p.guia.fuente_roles})` : undefined}>
                        Responsable: {x.responsable}{x.evidencia ? ` · Evidencia: ${x.evidencia}` : ""}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ol>
      {p.guia && p.guia.por_confirmar.length > 0 && (
        <details className="pl-details pl-guia">
          <summary><Icono nombre="alerta" tam={14} />Falta confirmar antes de ejecutar ({p.guia.por_confirmar.length})</summary>
          <ul>{p.guia.por_confirmar.map((t) => <li key={t}>{t}</li>)}</ul>
        </details>
      )}
      {p.guia && p.guia.familias.length > 0 && (
        <details className="pl-details pl-guia">
          <summary>Para las familias ({p.guia.familias.length})</summary>
          <ul>{p.guia.familias.map((t) => <li key={t}>{t}</li>)}</ul>
        </details>
      )}
      {p.quitadas.length > 0 && (
        <details className="pa-quitadas pl-details">
          <summary>Frases de QVAC que no pasaron la verificación ({p.quitadas.length})</summary>
          <ul>{p.quitadas.map((q) => <li key={q.frase}>«{q.frase}» <small>— {q.motivo}</small></li>)}</ul>
        </details>
      )}
    </div>
  );
}

type Herramienta = "resumir" | "mensajes" | "alerta";

/** Críticos que quedan con el plan, solo si bajan (si no hay cambio no se muestra nada). */
const bajanA = (z: ZonaPlan) => ((z.conteo_despues.critico ?? 0) < (z.conteo_antes.critico ?? 0) ? z.conteo_despues.critico ?? 0 : null);

/** Cómo va el plan de la zona en campo: estado de cada acción, evidencias e historial (solo lectura). */
function EnCampo({ z }: { z: ZonaPlan }) {
  const [p, setP] = useState<PlanCampo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const marca = z.campo?.ultimo_cambio;
  useEffect(() => {
    let vivo = true;
    api.campoZona(z.id).then((x) => vivo && setP(x)).catch((e) => vivo && setError(String(e.message ?? e)));
    return () => { vivo = false; };
  }, [z.id, marca]);
  if (error) return <p className="error-suave" role="alert">No se pudo cargar el avance: {error}</p>;
  if (!p) return <p className="cargando" role="status">Cargando el avance en campo…</p>;
  const secciones = [...new Set(p.tareas.map((t) => t.seccion))];
  return (
    <div className="en-campo">
      <p className="pl-campo-cab"><ChipPlanCampo estado={p.estado} />
        <span className="nota">Versión {p.version} · enviada {fechaHora(p.enviado_en)} · último cambio {fechaHora(p.ultimo_cambio)}</span>
        <Info etiqueta="¿Cómo se actualiza el avance?">
          El equipo de campo marca el avance desde su vista (/campo). Si QVAC vuelve a crear el plan de la zona, lo enviado a campo
          no cambia hasta que se actualice; las acciones con el mismo texto conservan su estado.
        </Info>
      </p>
      <Avance r={p} />
      {secciones.map((s) => (
        <section key={s}>
          <h4 className="pl-etapa-titulo">{capital(s)}</h4>
          <ul className="ec-tareas">
            {p.tareas.filter((t) => t.seccion === s).map((t) => (
              <li key={t.id} className={`t-${t.estado}`}>
                <div className="ec-fila"><ChipTarea estado={t.estado} /><span>{t.texto}</span></div>
                {t.nota && <p className="hc-nota">«{t.nota}»</p>}
                {t.fotos > 0 && <FotosTarea id={t.id} n={t.fotos} />}
                {t.estado !== "pendiente" && <p className="nota">{fechaHora(t.actualizado_en)} · {t.actualizado_por}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <details className="ec-historial pl-details">
        <summary>Historial ({p.historial.length})</summary>
        <Historial items={p.historial} />
      </details>
    </div>
  );
}

function DetalleZona({ z, total, onPlan }: { z: ZonaPlan; total: number; onPlan: (p: Plan) => void }) {
  const [vista, setVista] = useState<"plan" | "campo" | "acciones" | "opciones" | "comparar">("plan");
  const [enviando, setEnviando] = useState(false);
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  const [herramienta, setHerramienta] = useState<Herramienta | null>(null);
  const [decidiendo, setDecidiendo] = useState(false);
  const [errorQvac, setErrorQvac] = useState<string | null>(null);
  useEffect(() => {
    setVista("plan");
    setHerramienta(null);
    setErrorQvac(null);
    setErrorCampo(null);
  }, [z.id]);
  const enviarCampo = () => {
    if (z.campo && !window.confirm("¿Actualizar el plan en campo? Las acciones con el mismo texto conservan su estado; las que "
      + "cambiaron empiezan como pendientes.")) return;
    setEnviando(true);
    setErrorCampo(null);
    api.enviarCampo(z.id).then(() => api.plan()).then((p) => { onPlan(p); setVista("campo"); })
      .catch((e) => setErrorCampo(String(e.message ?? e))).finally(() => setEnviando(false));
  };
  const decidir = () => {
    setDecidiendo(true);
    setErrorQvac(null);
    api.decidirZona(z.id).then((p) => { onPlan(p); setVista("plan"); })
      .catch((e) => setErrorQvac(String(e.message ?? e))).finally(() => setDecidiendo(false));
  };
  const porPersona = (a: ZonaPlan["alternativas"][number]) =>
    a.personas_que_salen_de_critico ? a.costo_cop / a.personas_que_salen_de_critico : null;
  const ref = z.alternativas.find((a) => a.clave === "propuesta");
  const minimo = Math.min(...z.alternativas.map((a) => porPersona(a) ?? Infinity));
  const optima = ref && porPersona(ref) !== null && porPersona(ref)! <= minimo;
  const maxAlt = Math.max(1, ...z.alternativas.map((a) => a.costo_cop));
  const d = z.decision;
  const elegida = z.opciones?.find((o) => o.elegida);
  const nAdmisibles = (z.opciones ?? []).filter((o) => !o.descartada_por).length;
  const bloqueada = z.campo?.estado === "con_bloqueos";
  const estadoPaso = !z.campo ? "pendiente" : bloqueada ? "alerta" : z.campo.estado === "terminado" ? "ok" : "curso";
  return (
    <section className="detalle-zona pl-detalle" aria-label={`Zona ${z.orden}: ${z.nombre}`}>
      <header className="dz-cab">
        <div className="pl-cab-texto">
          <p className="pl-antetitulo">Zona {z.orden} de {total} · prioridad</p>
          <h2>{z.nombre} <span className="pl-codigo">{z.id}</span></h2>
          <p className="pl-cab-datos">{z.nombre_tipo} · {z.localidad}
            {z.umbral_mm_h ? <> · Umbral {z.umbral_mm_h} mm/h<Info etiqueta="¿Qué es el umbral?">Lluvia en milímetros por hora a partir de la cual esta zona entra en alerta.</Info></> : null}</p>
        </div>
        <span className="pl-cab-accion">
          <button className="pildora pildora-qvac dz-decidir pl-boton" onClick={decidir} disabled={decidiendo}
            title="QVAC diseña opciones para esta zona, elige una y redacta el plan de acción; el programa verifica cada paso.">
            <Icono nombre="qvac" />{decidiendo ? "QVAC creando el plan…" : "Crear con QVAC"}</button>
          <Info etiqueta="¿Qué hace «Crear con QVAC»?" lado="abajo">QVAC diseña opciones para esta zona, elige una y redacta el plan de acción; el programa verifica cada paso.</Info>
        </span>
      </header>
      {decidiendo && <p className="cargando" role="status">QVAC está creando el plan de esta zona…</p>}
      {errorQvac && <p className="error-suave" role="alert">QVAC no pudo crear el plan: {errorQvac}</p>}

      <div className="pl-zona-resumen">
        <div className="pl-bloque">
          <Rotulo texto="Inmuebles críticos">Inmuebles de la zona en riesgo crítico hoy y con el plan.</Rotulo>
          <HoyConPlan hoy={conteo(z.conteo_antes.critico ?? 0)} conPlan={conteo(z.conteo_despues.critico ?? 0)} />
          {bajanA(z) !== null && <span className="badge-baja pl-baja"><Icono nombre="ok" tam={12} />Bajan a {num(bajanA(z)!)}</span>}
          <ul className="pl-grupos">
            <li><b>{num(z.meta.personas_que_salen_de_critico ?? 0)}</b> personas salen</li>
            <li title="Inmuebles que bajan al menos un nivel (o se reubican) y las personas que viven en ellos">
              <b>{num(z.meta.inmuebles_que_bajan_de_nivel ?? 0)}</b> inmuebles bajan · {num(z.meta.personas_que_bajan_de_nivel ?? 0)} personas</li>
          </ul>
        </div>
        <div className="pl-bloque">
          <Rotulo texto="Costo">{`Inversión de la zona en pesos colombianos (cifras simuladas). Cubre ${num(z.inmuebles)} inmuebles, ${num(z.hogares)} hogares y ${num(z.personas)} personas.`}</Rotulo>
          <p className="pl-grande">{pesos(z.costo_cop)}<small>de pesos</small></p>
          {z.costo_anual_cop ? <p className="pl-pie-dato">+{pesos(z.costo_anual_cop)} al año</p> : null}
          <ul className="pl-grupos">
            <li><b>{num(z.inmuebles)}</b> inmuebles</li><li><b>{num(z.hogares)}</b> hogares</li><li><b>{num(z.personas)}</b> personas</li>
          </ul>
        </div>
        <div className="pl-bloque">
          <Rotulo texto="Opción elegida">{d ? `Por qué: ${d.razon}` : "Opción que el plan ejecuta en esta zona."}</Rotulo>
          {d || elegida ? (
            <>
              <p className="pl-elegida">{elegida ? `${elegida.letra}) ${elegida.nombre}` : `Opción ${d!.opcion}`}</p>
              <QuienEligio d={d} />
            </>
          ) : <p className="nota">Sin elegir todavía.</p>}
          {(z.opciones ?? []).length > 0 && (
            <button className="btn-enlace pl-enlace" onClick={() => setVista("opciones")}>
              Comparar {plural(nAdmisibles, "opción", "opciones")}<Icono nombre="flecha" tam={14} /></button>
          )}
        </div>
      </div>

      <div className={`pl-paso pl-paso-zona e-${estadoPaso}`}>
        <span className="pl-paso-icono"><Icono nombre={!z.campo ? "enviar" : bloqueada ? "alerta" : estadoPaso === "ok" ? "ok" : "campo"} tam={18} /></span>
        <div className="pl-paso-texto">
          {!z.campo ? (
            <h3>Siguiente: enviar a campo
              <Info etiqueta="¿Qué pasa al enviar?">Envía el plan de acción de esta zona al equipo de campo para que lo ejecute y marque el avance.</Info></h3>
          ) : (
            <>
              <h3><ChipPlanCampo estado={z.campo.estado} /></h3>
              <Medidor valor={z.campo.conteo.hecha} total={z.campo.total} rotulo="acciones hechas" />
            </>
          )}
        </div>
        <div className="pl-paso-botones">
          {z.campo && <button className="pildora pl-boton" onClick={() => setVista("campo")}>Ver avance</button>}
          <button className={`${z.campo ? "pildora" : "btn-principal pl-principal"} pl-boton`} onClick={enviarCampo} disabled={enviando}
            title="Envía el plan de acción de esta zona al equipo de campo para que lo ejecute y marque el avance.">
            <Icono nombre="enviar" />{enviando ? "Enviando…" : z.campo ? "Actualizar en campo" : "Enviar a campo"}</button>
        </div>
      </div>
      {errorCampo && <p className="error-suave" role="alert">No se pudo enviar a campo: {errorCampo}</p>}

      <details className="dz-porque">
        <summary>
          <ChipMedida medida={z.medida} />
          {z.decision?.por === "qvac" && <span className="chip-qvac">Elegida por QVAC</span>}
          <span className="dz-porque-texto">¿Por qué esta medida y el puesto {z.orden}?</span>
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
        opciones={[["plan", "Plan de acción"],
          ...(z.campo ? [["campo", `En campo · ${z.campo.conteo.hecha}/${z.campo.total}`] as ["campo", string]] : []),
          ["acciones", `Acciones (${z.componentes.length})`],
          ["opciones", `Opciones (${nAdmisibles})`],
          ...(z.alternativas.length > 0 ? [["comparar", "Mitigar o reubicar"] as ["comparar", string]] : [])]} />

      {vista === "acciones" && (
        z.componentes.length ? (
          <ul className="acciones-zona">
            {z.componentes.map((c) => (
              <li key={c.accion} title={`${c.regla}
Costo: ${c.detalle_costo}`}>
                <div className="az-texto">
                  <div className="az-principal"><ChipMedida medida={c.medida} /><b className="az-titulo">{c.accion}</b></div>
                  <div className="az-cobertura">{num(c.inmuebles ?? 0)} inmuebles · {num(c.hogares ?? 0)} hogares · {num(c.personas ?? 0)} personas</div>
                </div>
                <span className="az-costo">{c.costo_cop ? pesos(c.costo_cop) : "—"}
                  {c.costo_anual_cop ? <small>+{pesos(c.costo_anual_cop)} al año</small> : null}</span>
              </li>
            ))}
          </ul>
        ) : <p className="nota pl-vacio">Sin acciones en esta zona.</p>
      )}

      {vista === "plan" && (z.plan_detallado ? <PlanAccion p={z.plan_detallado} z={z} />
        : <p className="nota pl-vacio">Sin plan redactado. Use «Crear con QVAC».</p>)}

      {vista === "campo" && z.campo && <EnCampo z={z} />}

      {vista === "opciones" && <OpcionesZona key={z.id} z={z} />}

      {vista === "comparar" && (
        <div className="comparativa">
          <p className="pl-conteo-opciones">Costo y personas por alternativa
            <Info etiqueta="¿Qué se compara?">Personas = las que viven en inmuebles que salen de riesgo crítico. La propuesta es la opción elegida para la zona (ver «Opciones»).</Info></p>
          {z.alternativas.map((a) => {
            const pp = porPersona(a);
            return (
              <div key={a.clave} className={`alt-fila${a === ref ? " recomendada" : ""}`}>
                <div className="alt-nombre">
                  <b>{a.nombre}</b>
                  {a === ref && <span className="badge-optima pl-badge"><Icono nombre="ok" tam={14} />{optima ? "Óptima" : "Recomendada"}{pp ? ` · ${pesos(pp)} por persona` : ""}</span>}
                </div>
                <span className="pl-op-barra costo pl-alt-barra" role="img" aria-label={`Costo ${pesosLargo(a.costo_cop)}`}>
                  <span><i style={{ width: `${(a.costo_cop / maxAlt) * 100}%` }} /></span><b>{pesos(a.costo_cop)}</b></span>
                <div className="alt-datos pl-datos">
                  <span><small>Costo</small>{pesos(a.costo_cop)}</span>
                  <span><small>Críticos que bajan</small>{num(a.criticos_que_bajan ?? 0)}</span>
                  <span><small>Personas</small>{num(a.personas_que_salen_de_critico ?? 0)}</span>
                  <span><small>Por persona</small>{pp ? pesos(pp) : "—"}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="dz-pie pl-pie">
        <span className="pl-pie-rotulo">Herramientas QVAC</span>
        {([["resumir", "Resumir zona"], ["mensajes", "Redactar mensajes"], ["alerta", "Simular alerta"]] as [Herramienta, string][]).map(([k, t]) => (
          <button key={k} className={`pildora pl-boton${herramienta === k ? " activo" : ""}`} aria-pressed={herramienta === k}
            onClick={() => setHerramienta(herramienta === k ? null : k)}>{t}</button>
        ))}
      </div>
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
      : campo.endsWith("_millones") ? pesos(Number(v) * 1e6) : typeof v === "number" ? num(v) : v;
  const nueva = () => { setR(null); setTexto(""); setError(null); };
  return (
    <div className="preguntar-plan">
      <form className="pp-buscador" onSubmit={(e) => { e.preventDefault(); preguntar(texto); }}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300} autoFocus
          placeholder="Zonas, riesgo, personas o costos" aria-label="Pregunta sobre el plan" />
        <button className="btn-principal" disabled={cargando || texto.trim().length < 3}>{cargando ? "Consultando…" : "Preguntar"}</button>
      </form>
      {!r && !cargando && ejemplos.length > 0 && (
        <section aria-label="Preguntas de ejemplo">
          <p className="pp-rotulo">Ejemplos
            <Info etiqueta="¿Cómo responde?">QVAC convierte la pregunta en filtros sobre los datos del plan. Las cifras de la respuesta salen de los datos, no del modelo.</Info></p>
          <div className="pp-ejemplos">
            {ejemplos.map((e) => (
              <button key={e} className="pp-ejemplo" onClick={() => preguntar(e)}>{e}<span><Icono nombre="flecha" /></span></button>
            ))}
          </div>
        </section>
      )}
      {cargando && <p className="pp-cargando" role="status">Consultando el plan…</p>}
      {error && <p className="error-suave" role="alert">No se pudo responder: {error}</p>}
      {r && (
        <>
          <div className="pp-respuesta-caja">
            <p className="pp-respuesta">{r.respuesta}</p>
            <p className="pp-entendido">
              {r.interpretada_por === "qvac"
                ? <span className="chip-qvac">QVAC{r.latencia_s ? ` · ${num(r.latencia_s, 1)} s` : ""}</span>
                : <span className="chip-base">Palabras clave</span>}
              <span>{r.interpretada_por !== "qvac" && r.motivo ? `${r.motivo} ` : ""}Se entendió: <b>{r.entendido}</b></span>
            </p>
          </div>
          {r.filas.length > 0 ? (
            <div className="pp-tabla">
              <table className="tabla">
                <thead><tr>{r.columnas.map((c) => <th key={c.campo} scope="col" className={c.campo === "zona" || c.campo === "medida" ? "" : "num"}>{c.nombre}</th>)}</tr></thead>
                <tbody>
                  {r.filas.map((f) => (
                    <tr key={String(f.zona)}>
                      {r.columnas.map((c) => (
                        <td key={c.campo} className={c.campo === "zona" || c.campo === "medida" ? "" : "num"}>
                          {c.campo === "zona"
                            ? <button className="enlace pl-enlace-zona" onClick={() => onZona(String(f.zona))}><b>{f.zona}</b> {f.nombre}</button>
                            : valor(c.campo, f[c.campo], f)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="nota">Ninguna zona coincide.</p>}
          <div className="pp-pie">
            <span className="nota">{r.filas.length > 0 ? "Toque una zona para abrirla." : ""}</span>
            <button className="pildora pl-boton" onClick={nueva}>Nueva pregunta</button>
          </div>
        </>
      )}
    </div>
  );
}

/** Fila de la lista de zonas: puesto, nombre (y código), medida, quién eligió, costo, impacto y estado en campo. */
function FilaZona({ z, activa, onClick }: { z: ZonaPlan; activa: boolean; onClick: () => void }) {
  const criticos = z.conteo_antes.critico ?? 0;
  return (
    <button className={`fila-zona pl-fila${activa ? " activa" : ""}`} aria-current={activa} onClick={onClick}>
      <span className="pl-fila-cab">
        <span className="pl-orden" aria-label={`Puesto ${z.orden}`}>{z.orden}</span>
        <span className="pl-fila-nombre"><b>{z.nombre}</b><small>{z.id} · {z.nombre_tipo}</small></span>
      </span>
      <span className="pl-fila-medida">
        <ChipMedida medida={z.medida} />
        <QuienEligio d={z.decision} corto />
        <b className="pl-fila-costo">{pesos(z.costo_cop)}</b>
      </span>
      <span className="pl-fila-impacto">
        Críticos <b>{conteo(z.conteo_antes.critico ?? 0)}</b>
        {bajanA(z) !== null && <> → <b className="pl-mejor">{num(bajanA(z)!)}</b></>}
        {criticos > 0 && <> · <b>{num(z.meta.personas_que_salen_de_critico ?? 0)}</b> personas salen</>}
      </span>
      <span className="pl-fila-campo">
        {z.campo ? <><ChipPlanCampo estado={z.campo.estado} /><span>{num(z.campo.conteo.hecha)}/{num(z.campo.total)} hechas</span></>
          : <span className="pl-sin-enviar">Sin enviar</span>}
      </span>
    </button>
  );
}

export default function PlanZonas({ plan, onPlan, amenazas }: { plan: Plan; onPlan: (p: Plan) => void; amenazas: GeoJSONAmenazas | null }) {
  const [sel, setSel] = useState<string | null>(plan.zonas[0]?.id ?? null);
  const [central, setCentral] = useState<"curva" | "niveles">("curva");
  const [pregunta, setPregunta] = useState(false);
  const [informe, setInforme] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const detalleRef = useRef<HTMLDivElement>(null);
  const r = plan.resumen;
  const zona = plan.zonas.find((z) => z.id === sel) ?? null;
  const abrirZona = (id: string) => {
    setSel(id);
    const quieto = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    detalleRef.current?.scrollIntoView({ behavior: quieto ? "auto" : "smooth", block: "start" });
  };
  return (
    <div className="pagina plan-zonas">
      <div className="pagina-cab">
        <div>
          <h2>Plan por zona
            <Info etiqueta="¿Cómo se arma el plan?">Medida por zona elegida por QVAC entre opciones simuladas, orden por población
              vulnerable en riesgo crítico y costos de referencia del reto (cifras simuladas).</Info></h2>
          <p className="nota">Qué hacer, dónde, en qué orden y cuánto cuesta.</p>
        </div>
        <div className="acciones-cab">
          <button className="pildora pildora-qvac pl-boton" onClick={() => setPregunta(true)}><Icono nombre="qvac" />Preguntar al plan</button>
          <button className="pildora pl-boton" onClick={() => setInforme(true)}>Informe para el concejo (PDF)</button>
          <button className="pildora pl-boton" onClick={() => api.descargarPlan().catch((e) => setError(String(e.message ?? e)))}>
            Descargar plan (CSV)</button>
        </div>
      </div>
      {error && <p className="error-suave" role="alert">No se pudo descargar: {error}</p>}

      <ResumenPlan plan={plan} />
      <SiguientePaso zonas={plan.zonas} onZona={abrirZona} />

      <section className="tarjeta-central">
        <div className="tc-cab">
          <h3>{central === "curva" ? "Personas fuera de crítico según inversión" : "Inmuebles y personas por nivel"}
            <Info etiqueta="¿Cómo se lee?">{central === "curva"
              ? "Cada punto es una zona, en el orden del plan: personas e inmuebles que salen de riesgo crítico sumando esa zona y las anteriores."
              : "Cuántos inmuebles y personas quedan en cada nivel de riesgo con el plan, frente a hoy."}</Info></h3>
          <Segmentos etiqueta="Vista del plan" valor={central} onCambio={setCentral}
            opciones={[["curva", "Curva de impacto"], ["niveles", "Por nivel"]]} />
        </div>
        {central === "curva" ? <Curva plan={plan} onZona={abrirZona} /> : <Indicadores plan={plan} />}
      </section>

      <div className="maestro-detalle" ref={detalleRef}>
        <nav className="lista-zonas" aria-label="Zonas en orden de intervención">
          <div className="lista-zonas-desliza">
            <h3 className="pl-lista-titulo">Orden de intervención
              <Info etiqueta="¿Por qué este orden?">La zona 1 va primero: tiene más población vulnerable en riesgo crítico.</Info></h3>
            {plan.zonas.length === 0 && <p className="nota pl-vacio">El plan no tiene zonas.</p>}
            {plan.zonas.map((z) => (
              <FilaZona key={z.id} z={z} activa={z.id === sel} onClick={() => setSel(z.id)} />
            ))}
          </div>
        </nav>
        {zona ? <DetalleZona z={zona} total={plan.zonas.length} onPlan={onPlan} />
          : <p className="nota pl-vacio">Elija una zona de la lista.</p>}
      </div>

      <details className="costos-ref">
        <summary>Costos de referencia (costos_referencia.csv)</summary>
        <ul>{Object.values(r.costos_referencia).map((c) => <li key={c.nombre}>{c.nombre}: {pesosLargo(c.valor_cop)} por {c.unidad}</li>)}</ul>
      </details>

      {pregunta && (
        <Modal titulo="Preguntar al plan" onCerrar={() => setPregunta(false)} ancho>
          <PreguntarPlan onZona={(id) => { setPregunta(false); abrirZona(id); }} />
        </Modal>
      )}
      {informe && <Informe plan={plan} amenazas={amenazas} onCerrar={() => setInforme(false)} />}
    </div>
  );
}
