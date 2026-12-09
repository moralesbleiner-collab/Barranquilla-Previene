/** Plan por zona: meta de reducción, indicadores antes/después, curva de inversión y detalle de cada zona. */
import { useState } from "react";
import { api, cop, num } from "../api";
import { MensajesComunidad, Narracion } from "../componentes/Narrador";
import type { Nivel, Notificacion, Plan, ZonaPlan } from "../tipos";
import { NIVELES, NOMBRE_NIVEL } from "../tipos";
import { Cambio, ChipMedida, Cifra } from "./comunes";

function Indicadores({ plan }: { plan: Plan }) {
  const { antes, despues } = plan.resumen.indicadores;
  const cols: [keyof (typeof antes)["bajo"], string][] = [
    ["inmuebles", "Inmuebles"], ["personas", "Personas"], ["menores_5", "Menores de 5"],
    ["adultos_mayores", "Adultos mayores"], ["personas_discapacidad", "Con discapacidad"],
  ];
  return (
    <table className="tabla indicadores">
      <caption>Inmuebles y personas por nivel de riesgo: hoy → con el plan</caption>
      <thead><tr><th>Nivel</th>{cols.map(([, t]) => <th key={t}>{t}</th>)}</tr></thead>
      <tbody>
        {[...NIVELES].reverse().map((n: Nivel) => (
          <tr key={n} className={n === "critico" ? "fila-critica" : ""}>
            <th scope="row">{NOMBRE_NIVEL[n]}</th>
            {cols.map(([k]) => <td key={k}><Cambio antes={antes[n][k]} despues={despues[n][k]} /></td>)}
          </tr>
        ))}
        <tr>
          <th scope="row">Reubicados</th>
          {cols.map(([k]) => <td key={k}>{num(despues.reubicado[k])}</td>)}
        </tr>
      </tbody>
    </table>
  );
}

/** Curva de inversión: personas que salen de riesgo crítico (acumulado) a medida que se ejecutan las zonas. */
function Curva({ plan, onZona }: { plan: Plan; onZona: (id: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const c = plan.resumen.curva;
  const W = 560, H = 210, m = { i: 46, d: 16, s: 14, a: 34 };
  const maxX = Math.max(1, ...c.map((x) => x.costo_acumulado_cop));
  const maxY = Math.max(1, ...c.map((x) => x.personas_que_salen_acumulado));
  const x = (v: number) => m.i + (v / maxX) * (W - m.i - m.d);
  const y = (v: number) => H - m.a - (v / maxY) * (H - m.s - m.a);
  const pts = [{ costo_acumulado_cop: 0, personas_que_salen_acumulado: 0 }, ...c];
  const camino = pts.map((p, i) => `${i ? "L" : "M"}${x(p.costo_acumulado_cop)},${y(p.personas_que_salen_acumulado)}`).join(" ");
  const marcasY = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxY * f));
  const h = hover !== null ? c[hover] : null;
  return (
    <figure className="curva">
      <figcaption>Curva de inversión: personas que salen de riesgo crítico según el orden del plan</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Personas que salen de riesgo crítico frente al costo acumulado">
        {marcasY.map((v) => (
          <g key={v}>
            <line x1={m.i} x2={W - m.d} y1={y(v)} y2={y(v)} className="rejilla" />
            <text x={m.i - 6} y={y(v) + 4} textAnchor="end" className="eje">{num(v)}</text>
          </g>
        ))}
        <text x={m.i} y={H - 8} className="eje">$0</text>
        <text x={W - m.d} y={H - 8} textAnchor="end" className="eje">{cop(maxX)}</text>
        <text x={(W + m.i) / 2} y={H - 8} textAnchor="middle" className="eje">costo acumulado</text>
        <path d={camino} className="linea" />
        {c.map((p, i) => (
          <g key={p.zona} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
            onClick={() => onZona(p.zona)} className="punto-curva">
            <circle cx={x(p.costo_acumulado_cop)} cy={y(p.personas_que_salen_acumulado)} r={12} fill="transparent" />
            <circle cx={x(p.costo_acumulado_cop)} cy={y(p.personas_que_salen_acumulado)} r={hover === i ? 6 : 4.5}
              className="marca-curva" />
          </g>
        ))}
      </svg>
      <div className="tooltip-curva" aria-live="polite">
        {h ? <>Hasta <b>{h.zona}</b> (prioridad {h.orden}): {num(h.personas_que_salen_acumulado)} personas y{" "}
          {num(h.criticos_que_bajan_acumulado)} inmuebles fuera de riesgo crítico por {cop(h.costo_acumulado_cop)}.</>
          : "Pasa el cursor por un punto para ver la zona; clic para abrirla."}
      </div>
    </figure>
  );
}

function Notificar({ zona }: { zona: ZonaPlan }) {
  const [r, setR] = useState<Notificacion | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // En incendio forestal no hay umbral de lluvia (mm = null), pero igual se puede avisar a la zona.
  return (
    <div className="caja-notificacion">
      <button className="btn-secundario" disabled={cargando} onClick={() => {
        setCargando(true);
        setError(null);
        api.notificar(zona.id, zona.umbral_mm_h).then(setR).catch((e) => setError(String(e.message ?? e)))
          .finally(() => setCargando(false));
      }}>{cargando ? "Simulando…" : "Simular alerta a la zona"}</button>
      {error && <p className="error-suave">{error}</p>}
      {r && (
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
      )}
    </div>
  );
}

function DetalleZona({ z, total, onCerrar }: { z: ZonaPlan; total: number; onCerrar: () => void }) {
  const ref = z.alternativas.find((a) => a.clave === "propuesta");
  return (
    <div className="detalle-zona">
      <div className="ficha-cab">
        <div>
          <h2>{z.orden}. {z.id} · {z.nombre}</h2>
          <p>{z.nombre_tipo} · {z.localidad} · {z.barrios.join(", ")}
            {z.umbral_mm_h ? ` · umbral de lluvia ${z.umbral_mm_h} mm/h` : ""}</p>
        </div>
        <button className="cerrar" onClick={onCerrar} aria-label="Cerrar zona">×</button>
      </div>
      <p><ChipMedida medida={z.medida} /> {z.por_que}</p>
      <p className="nota"><b>Por qué va en el puesto {z.orden} de {total}:</b> {z.por_que_orden}</p>
      <div className="kpis">
        <Cifra valor={<Cambio antes={z.conteo_antes.critico ?? 0} despues={z.conteo_despues.critico ?? 0} />} rotulo="Inmuebles críticos" />
        <Cifra valor={num(z.meta.personas_que_salen_de_critico ?? 0)} rotulo="Personas que salen de crítico" />
        <Cifra valor={cop(z.costo_cop)} rotulo="Inversión" detalle={z.costo_anual_cop ? `+ ${cop(z.costo_anual_cop)} al año` : undefined} />
      </div>
      <h3>Acciones, a quién cubren y cuánto cuestan</h3>
      <table className="tabla">
        <thead><tr><th>Medida y acción</th><th>Inmuebles</th><th>Hogares</th><th>Personas</th><th>Costo</th></tr></thead>
        <tbody>
          {z.componentes.map((c) => (
            <tr key={c.accion}>
              <td><ChipMedida medida={c.medida} /> {c.accion}<small className="regla">{c.regla}</small>
                <small className="regla">{c.detalle_costo}</small></td>
              <td>{num(c.inmuebles ?? 0)}</td><td>{num(c.hogares ?? 0)}</td><td>{num(c.personas ?? 0)}</td>
              <td>{c.costo_cop ? cop(c.costo_cop) : "—"}{c.costo_anual_cop ? <small> + {cop(c.costo_anual_cop)}/año</small> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {z.alternativas.length > 0 && (
        <>
          <h3>Mitigar frente a reubicar</h3>
          <table className="tabla">
            <thead><tr><th>Alternativa</th><th>Costo</th><th>Críticos que bajan</th><th>Personas</th><th>Costo por persona</th></tr></thead>
            <tbody>
              {z.alternativas.map((a) => (
                <tr key={a.clave} className={a === ref ? "fila-propuesta" : ""}>
                  <td>{a.nombre}</td><td>{cop(a.costo_cop)}</td><td>{num(a.criticos_que_bajan ?? 0)}</td>
                  <td>{num(a.personas_que_salen_de_critico ?? 0)}</td>
                  <td>{a.personas_que_salen_de_critico ? cop(a.costo_cop / a.personas_que_salen_de_critico) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="nota">Personas = las que viven en inmuebles que salen de riesgo crítico. La propuesta combina obra de
            bajo costo, mejoramiento y reubicación solo de lo no mitigable; la canalización queda como alternativa a cofinanciar.</p>
        </>
      )}
      <Narracion clave={`zona:${z.id}`} pedir={() => api.narrarZona(z.id)} etiqueta="Resumir la zona (QVAC)"
        titulo="Resumen de la zona" />
      <MensajesComunidad zona={z.id} />
      <Notificar zona={z} />
    </div>
  );
}

export default function PlanZonas({ plan }: { plan: Plan }) {
  const [sel, setSel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const r = plan.resumen;
  const m = r.meta;
  const zona = plan.zonas.find((z) => z.id === sel) ?? null;
  return (
    <div className="pagina">
      <div className="pagina-cab">
        <div>
          <h2>Plan de prevención por zona</h2>
          <p className="nota">Medida principal por zona con regla explícita, orden por población vulnerable en riesgo crítico,
            meta de reducción y costo con los costos de referencia del reto.</p>
        </div>
        <div className="fila-botones">
          <button className="btn-principal" onClick={() => api.descargarPlan().catch((e) => setError(String(e.message ?? e)))}>
            Descargar plan (CSV)</button>
        </div>
      </div>
      {error && <p className="error-suave">{error}</p>}
      <div className="kpis">
        <Cifra valor={<Cambio antes={m.criticos_antes} despues={m.criticos_despues} />} rotulo="Inmuebles en riesgo crítico"
          detalle={`${num(m.criticos_que_bajan)} bajan de nivel (${num((100 * m.criticos_que_bajan) / Math.max(1, m.criticos_antes))} %)`} tono="bueno" />
        <Cifra valor={num(m.personas_que_salen_de_critico)} rotulo="Personas que salen de riesgo crítico"
          detalle={`de ${num(m.personas_en_criticos_antes)} hoy en crítico`} tono="bueno" />
        <Cifra valor={`${num(m.menores_5_que_salen_de_critico)} · ${num(m.adultos_mayores_que_salen_de_critico)} · ${num(m.discapacidad_que_salen_de_critico)}`}
          rotulo="Menores de 5 · adultos mayores · con discapacidad" detalle="que salen de riesgo crítico" />
        <Cifra valor={cop(r.costo_cop)} rotulo="Inversión del plan" detalle={`+ ${cop(r.costo_anual_cop)} al año de mantenimiento`} />
        <Cifra valor={<Cambio antes={m.riesgo_medio_antes} despues={m.riesgo_medio_despues} formato={(x) => num(x, 1)} />}
          rotulo="Riesgo medio (0-100)" detalle={`${num(m.inmuebles_que_bajan_de_nivel)} inmuebles bajan de nivel`} />
      </div>
      <Narracion clave="plan" pedir={api.narrarPlan} etiqueta="Resumir el plan (QVAC)" titulo="Resumen del plan" />
      <div className="dos-columnas">
        <Indicadores plan={plan} />
        <Curva plan={plan} onZona={setSel} />
      </div>
      <div className={zona ? "dos-columnas plan-con-detalle" : ""}>
        <table className="tabla tabla-zonas">
          <caption>Zonas en orden de intervención (clic para ver el detalle)</caption>
          <thead><tr><th>#</th><th>Zona</th><th>Medida</th><th>Inmuebles</th><th>Personas</th><th>Críticos</th>
            <th>Vulnerables en críticos</th><th>Costo</th></tr></thead>
          <tbody>
            {plan.zonas.map((z) => (
              <tr key={z.id} className={z.id === sel ? "fila-sel" : ""} onClick={() => setSel(z.id)} tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && setSel(z.id)}>
                <td>{z.orden}</td>
                <td><b>{z.id}</b><small className="regla">{z.nombre}</small></td>
                <td><ChipMedida medida={z.medida} /></td>
                <td>{num(z.inmuebles)}</td><td>{num(z.personas)}</td>
                <td><Cambio antes={z.conteo_antes.critico ?? 0} despues={z.conteo_despues.critico ?? 0} /></td>
                <td>{num(z.vulnerables_en_criticos ?? 0)}</td>
                <td>{cop(z.costo_cop)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {zona && <DetalleZona z={zona} total={plan.zonas.length} onCerrar={() => setSel(null)} />}
      </div>
      <details className="costos-ref">
        <summary>Costos de referencia usados (costos_referencia.csv)</summary>
        <ul>{Object.values(r.costos_referencia).map((c) => <li key={c.nombre}>{c.nombre}: {cop(c.valor_cop)} por {c.unidad}</li>)}</ul>
      </details>
    </div>
  );
}
