/** Plan por zona: el ancho es para la zona activa (medida, meta, plan de trabajo). El impacto de las 14 zonas y las
 * herramientas (exportar, preguntar) se abren a pedido; «Cambiar zona» lista las zonas en el orden del motor.
 * Las cifras vienen del servidor (plan.py / main._plan_dict); aquí solo se presentan con su unidad y su alcance. */
import { useEffect, useRef, useState } from "react";
import { api, cop, num } from "../api";
import { COLOR_NIVEL } from "../componentes/Mapa";
import type { GeoJSONAmenazas, Nivel, Plan, RespuestaPlan, ZonaPlan } from "../tipos";
import { NIVELES, NOMBRE_NIVEL } from "../tipos";
import FichaZona, { type FiltroMapa } from "./FichaZona";
import Informe from "./Informe";
import { Menu, millones, Modal, plural, usePanel } from "./planComunes";
import "./plan_zona.css";

/** Inmuebles y personas por nivel hoy y con el plan (los grupos vulnerables se muestran aparte: pueden solaparse). */
function TablaNiveles({ plan }: { plan: Plan }) {
  const { antes, despues } = plan.resumen.indicadores;
  const filas: [Nivel | "reubicado", string, string][] = [
    ...[...NIVELES].reverse().map((n) => [n, NOMBRE_NIVEL[n], COLOR_NIVEL[n]] as [Nivel, string, string]),
    ["reubicado", "Reubicados", "var(--tp-sub)"],
  ];
  return (
    <div className="pz-tabla-desliza" role="region" aria-label="Impacto por nivel" tabIndex={0}>
      <table className="tabla pz-tabla pz-tabla-bloques">
        <caption className="solo-lectores">Inmuebles, personas y grupos vulnerables por nivel de riesgo, hoy y con el plan completo</caption>
        <thead>
          <tr><th rowSpan={2}>Nivel</th><th colSpan={2} className="pz-grupo">Inmuebles</th><th colSpan={2} className="pz-grupo">Personas</th>
            <th colSpan={3} className="pz-grupo">Con el plan (hoy)</th></tr>
          <tr><th className="num">Hoy</th><th className="num">Con el plan</th><th className="num">Hoy</th><th className="num">Con el plan</th>
            <th className="num">Menores de 5</th><th className="num">Adultos mayores</th><th className="num">Con discapacidad</th></tr>
        </thead>
        <tbody>
          {filas.map(([n, nombre, color]) => (
            <tr key={n}>
              <th scope="row"><span className="pz-nivel"><i style={{ background: color }} aria-hidden="true" />{nombre}</span></th>
              <td className="num" data-etq="Inmuebles hoy">{num(antes[n].inmuebles)}</td>
              <td className="num" data-etq="Inmuebles con el plan"><b>{num(despues[n].inmuebles)}</b></td>
              <td className="num" data-etq="Personas hoy">{num(antes[n].personas)}</td>
              <td className="num" data-etq="Personas con el plan"><b>{num(despues[n].personas)}</b></td>
              {([["menores_5", "Menores de 5"], ["adultos_mayores", "Adultos mayores"], ["personas_discapacidad", "Con discapacidad"]] as const).map(([k, et]) => (
                <td key={k} className="num" data-etq={`${et}, con el plan (hoy)`}>{num(despues[n][k])} <small>({num(antes[n][k])})</small></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Curva de impacto: personas que salen de riesgo crítico (acumulado) según la inversión inicial, en el orden del plan.
 * Cada punto es una zona: con clic, Enter o Espacio se abre su ficha. Debajo va la misma lectura en tabla. */
function Curva({ plan, sel, onZona }: { plan: Plan; sel: string | null; onZona: (id: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const c = plan.resumen.curva;
  const W = 760, H = 250, m = { i: 46, d: 18, s: 18, a: 34 };
  const maxX = Math.max(1, ...c.map((x) => x.costo_acumulado_cop));
  const maxY = Math.max(1, ...c.map((x) => x.personas_que_salen_acumulado));
  const x = (v: number) => m.i + (v / maxX) * (W - m.i - m.d);
  const y = (v: number) => H - m.a - (v / maxY) * (H - m.s - m.a);
  const pts = [{ costo_acumulado_cop: 0, personas_que_salen_acumulado: 0 }, ...c];
  const camino = pts.map((p, i) => `${i ? "L" : "M"}${x(p.costo_acumulado_cop)},${y(p.personas_que_salen_acumulado)}`).join(" ");
  const marcasY = [0, 0.5, 1].map((f) => Math.round(maxY * f));
  const h = hover !== null ? c[hover] : null;
  const tx = h ? Math.min(W - 200, Math.max(m.i, x(h.costo_acumulado_cop) - 100)) : 0;
  const ty = h ? Math.max(4, y(h.personas_que_salen_acumulado) - 62) : 0;
  // Lectura en texto: cuánto se logra con las primeras zonas.
  const k = Math.min(3, c.length);
  const tot = c[c.length - 1];
  return (
    <figure className="pz-curva">
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Personas que salen de riesgo crítico frente a la inversión inicial acumulada">
        {marcasY.map((v) => (
          <g key={v}>
            <line x1={m.i} x2={W - m.d} y1={y(v)} y2={y(v)} className="rejilla" />
            <text x={m.i - 8} y={y(v) + 4} textAnchor="end" className="eje">{num(v)}</text>
          </g>
        ))}
        <text x={m.i} y={H - 8} className="eje">0</text>
        <text x={W - m.d} y={H - 8} textAnchor="end" className="eje">{millones(maxX)} millones</text>
        <text x={(W + m.i) / 2} y={H - 8} textAnchor="middle" className="eje">inversión inicial acumulada (millones de COP)</text>
        <path d={camino} className="pz-linea" />
        {c.map((p, i) => {
          const activa = p.zona === sel;
          return (
            <g key={p.zona} className={`pz-punto${activa ? " activo" : ""}`} tabIndex={0} role="button" aria-pressed={activa}
              aria-label={`${p.orden}. ${p.zona}: ${num(p.personas_que_salen_acumulado)} personas acumuladas por ${millones(p.costo_acumulado_cop)} millones`}
              onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              onClick={() => onZona(p.zona)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onZona(p.zona); } }}>
              <circle cx={x(p.costo_acumulado_cop)} cy={y(p.personas_que_salen_acumulado)} r={13} fill="transparent" />
              <circle cx={x(p.costo_acumulado_cop)} cy={y(p.personas_que_salen_acumulado)} r={activa ? 7 : hover === i ? 6 : 4}
                className="pzz-marca" />
              {activa && <text x={x(p.costo_acumulado_cop)} y={y(p.personas_que_salen_acumulado) + 22} textAnchor="middle" className="pz-rotulo-svg">{p.zona}</text>}
            </g>
          );
        })}
        {h && (
          <g className="globo-curva" pointerEvents="none">
            <rect x={tx} y={ty} width={200} height={50} rx={10} />
            <text x={tx + 12} y={ty + 20} className="globo-titulo">{h.orden}. {h.zona}</text>
            <text x={tx + 12} y={ty + 38} className="globo-texto">{num(h.personas_que_salen_acumulado)} pers. · {millones(h.costo_acumulado_cop)} millones</text>
          </g>
        )}
      </svg>
      {tot && (
        <figcaption>
          Con las {k} primeras zonas ({millones(c[k - 1].costo_acumulado_cop)} millones, {num((100 * c[k - 1].costo_acumulado_cop) / Math.max(1, tot.costo_acumulado_cop))} % de
          la inversión inicial) salen de riesgo crítico {num(c[k - 1].personas_que_salen_acumulado)} personas, {num((100 * c[k - 1].personas_que_salen_acumulado) / Math.max(1, tot.personas_que_salen_acumulado))} % de
          las {num(tot.personas_que_salen_acumulado)} del plan completo. Cada punto es una zona, en el orden del plan.
        </figcaption>
      )}
      <details className="pz-lectura">
        <summary>Leer la curva como tabla</summary>
        <div className="pz-tabla-desliza" role="region" aria-label="Curva de impacto en tabla" tabIndex={0}>
          <table className="tabla pz-tabla pz-tabla-bloques">
            <thead><tr><th>Orden</th><th>Zona</th><th className="num">Inversión inicial acumulada (millones)</th>
              <th className="num">Inmuebles fuera de crítico (acum.)</th><th className="num">Personas fuera de crítico (acum.)</th></tr></thead>
            <tbody>
              {c.map((p) => (
                <tr key={p.zona} className={p.zona === sel ? "pz-fila-elegida" : ""}>
                  <td className="num" data-etq="Orden">{p.orden}</td>
                  <td className="num" data-etq="Zona"><button type="button" className="enlace" onClick={() => onZona(p.zona)}>{p.zona}</button></td>
                  <td className="num" data-etq="Inversión inicial acumulada (millones)">{millones(p.costo_acumulado_cop)}</td>
                  <td className="num" data-etq="Inmuebles fuera de crítico (acum.)">{num(p.criticos_que_bajan_acumulado)}</td>
                  <td className="num" data-etq="Personas fuera de crítico (acum.)">{num(p.personas_que_salen_acumulado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/** Panel «Impacto de las 14 zonas»: indicadores globales, grupos, costos, desglose por nivel y curva (con selección de zona). */
function ImpactoPlan({ plan, sel, onZona }: { plan: Plan; sel: string | null; onZona: (id: string) => void }) {
  const r = plan.resumen;
  const m = r.meta;
  return (
    <div className="pz-impacto-cuerpo">
      <dl className="pz-impacto-datos">
        <div><dt>Inmuebles en riesgo crítico</dt><dd><b>{num(m.criticos_antes)} <span aria-hidden="true">→</span><span className="solo-lectores"> a </span> {num(m.criticos_despues)}</b>
          <small>salen {num(m.criticos_que_bajan)} de {num(r.inmuebles)} inmuebles</small></dd></div>
        <div><dt>Personas que salen de riesgo crítico</dt><dd><b>{num(m.personas_que_salen_de_critico)}</b>
          <small>de {num(m.personas_en_criticos_antes)} hoy en crítico</small></dd></div>
        <div><dt>Bajan al menos un nivel</dt><dd><b>{num(m.inmuebles_que_bajan_de_nivel)} inmuebles</b>
          <small>{num(m.personas_que_bajan_de_nivel)} personas; riesgo promedio {num(m.riesgo_medio_antes, 1)} → {num(m.riesgo_medio_despues, 1)} pts</small></dd></div>
        <div><dt>Inversión inicial</dt><dd><b>{millones(r.costo_cop)} millones</b>
          <small>+ {millones(r.costo_anual_cop)} millones/año · {millones(r.costo_cop + 10 * r.costo_anual_cop)} millones en 10 años</small></dd></div>
      </dl>
      <p className="pz-grupos">Vulnerabilidad: entre las {num(m.personas_que_salen_de_critico)} personas que salen de crítico hay
        {" "}{num(m.menores_5_que_salen_de_critico)} menores de 5, {num(m.adultos_mayores_que_salen_de_critico)} adultos mayores y
        {" "}{num(m.discapacidad_que_salen_de_critico)} personas con discapacidad. Una persona puede estar en más de un grupo: no se suman.</p>
      <h4>Por nivel de riesgo, hoy y con el plan</h4>
      <TablaNiveles plan={plan} />
      <p className="nota">Entre paréntesis, el valor de hoy. Un inmueble cuenta como «sale de crítico» solo si cambia de nivel.</p>
      <h4>Curva de impacto <span className="pz-sub">· elija un punto para abrir esa zona</span></h4>
      <Curva plan={plan} sel={sel} onZona={onZona} />
    </div>
  );
}

/** Texto sin tildes ni mayúsculas, para buscar «ladera» o «inundacion» igual que «Ladera» o «Inundación». */
const normal = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** «Cambiar zona»: buscador y lista en el orden del motor (puesto, nombre y código). El buscador filtra por nombre,
 * código, amenaza, localidad, barrio o medida; el puesto sigue siendo el del motor. Flecha abajo pasa del buscador a la
 * lista; Enter en el buscador abre la primera coincidencia. Escape borra la búsqueda y, vacía, cierra y devuelve el foco. */
function SelectorZona({ zonas, sel, onSel }: { zonas: ZonaPlan[]; sel: string | null; onSel: (id: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState("");
  const boton = useRef<HTMLButtonElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const lista = useRef<HTMLUListElement>(null);
  const buscador = useRef<HTMLInputElement>(null);
  const cerrar = () => { setAbierto(false); setQ(""); boton.current?.focus(); };
  useEffect(() => {
    if (!abierto) return;
    buscador.current?.focus();
    lista.current?.querySelector<HTMLElement>("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
    const fuera = (e: MouseEvent) => { if (!caja.current?.contains(e.target as Node)) { setAbierto(false); setQ(""); } };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [abierto]);
  const palabras = normal(q).split(/\s+/).filter(Boolean);
  const visibles = zonas.filter((z) => {
    const texto = normal([z.nombre, z.id, z.nombre_tipo, z.localidad, z.medida_nombre, ...z.barrios].join(" "));
    return palabras.every((w) => texto.includes(w));
  });
  const elegir = (id: string) => { onSel(id); cerrar(); };
  const tecla = (e: React.KeyboardEvent) => {
    const ops = [...(lista.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
    const enBuscador = document.activeElement === buscador.current;
    const i = ops.indexOf(document.activeElement as HTMLElement);
    const ir = (k: number) => { e.preventDefault(); if (k < 0) buscador.current?.focus(); else ops[Math.min(ops.length - 1, k)]?.focus(); };
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (q) { setQ(""); buscador.current?.focus(); } else cerrar();
    } else if (e.key === "ArrowDown") ir(enBuscador ? 0 : i + 1);
    else if (e.key === "ArrowUp") ir(enBuscador ? -1 : i - 1);
    else if (e.key === "Tab") { setAbierto(false); setQ(""); }
    else if (enBuscador) {
      if (e.key === "Enter") { e.preventDefault(); if (visibles[0]) elegir(visibles[0].id); }
    } else if (e.key === "Home") ir(0);
    else if (e.key === "End") ir(ops.length - 1);
    else if ((e.key === "Enter" || e.key === " ") && i >= 0) { e.preventDefault(); elegir(ops[i].dataset.zona!); }
  };
  return (
    <div className="pz-cambiar" ref={caja}>
      <button ref={boton} type="button" className="pildora" aria-haspopup="listbox" aria-expanded={abierto}
        onClick={() => (abierto ? cerrar() : setAbierto(true))}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !abierto) { e.preventDefault(); setAbierto(true); } }}>
        Cambiar zona
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {abierto && (
        <div className="pz-cambiar-lista" onKeyDown={tecla}>
          <p className="pzz-rotulo" id="pz-cambiar-t">Orden de intervención · {zonas.length} zonas</p>
          <label className="pz-buscar">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"
              aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <span className="solo-lectores">Buscar zona</span>
            <input ref={buscador} type="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" spellCheck={false}
              placeholder="Nombre, código, barrio o amenaza" aria-controls="pz-cambiar-opciones" aria-describedby="pz-cambiar-n" />
          </label>
          <p id="pz-cambiar-n" className="solo-lectores" aria-live="polite">
            {q ? `${visibles.length} de ${zonas.length} zonas` : `${zonas.length} zonas`}</p>
          {visibles.length > 0 ? (
            <ul ref={lista} id="pz-cambiar-opciones" role="listbox" aria-labelledby="pz-cambiar-t">
              {visibles.map((z) => (
                <li key={z.id} role="option" aria-selected={z.id === sel} tabIndex={-1} data-zona={z.id}
                  className={z.id === sel ? "activa" : undefined} onClick={() => elegir(z.id)}>
                  <span className="pz-fila-n">{z.orden}</span>
                  <span className="pz-fila-nombre">{z.nombre}</span>
                  <span className="pz-fila-codigo">{z.id}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="pz-buscar-vacio">Ninguna zona coincide con «{q}». <button type="button" className="enlace"
              onClick={() => { setQ(""); buscador.current?.focus(); }}>Ver las {zonas.length}</button></p>
          )}
          <p className="pz-sub">{q && visibles.length > 0 ? `${visibles.length} de ${zonas.length} zonas; el número es su puesto en el orden del motor. `
            : "Orden del motor: condiciones de vulnerabilidad en inmuebles críticos; desempatan críticos, personas en críticos, inmuebles altos y riesgo medio."}</p>
        </div>
      )}
    </div>
  );
}

/** Nombre sin el tipo delante («Inundación San Isidro» → «San Isidro»), con mayúscula inicial. */
const sinTipo = (n: string) => {
  const x = n.replace(/^(Inundación|Deslizamiento|Incendio forestal)\s+/i, "");
  return x.charAt(0).toUpperCase() + x.slice(1);
};

/** Lista lateral de las zonas (escritorio): agrupadas por amenaza en grupos desplegables, en el orden del motor.
 *  Cada zona dice su puesto, los críticos antes → después y cómo va en campo. */
function ListaZonas({ zonas, sel, onSel }: { zonas: ZonaPlan[]; sel: string | null; onSel: (id: string) => void }) {
  const grupos = zonas.reduce<{ tipo: string; nombre: string; zs: ZonaPlan[] }[]>((gs, z) => {
    const g = gs.find((x) => x.tipo === z.tipo);
    if (g) g.zs.push(z);
    else gs.push({ tipo: z.tipo, nombre: z.nombre_tipo, zs: [z] });
    return gs;
  }, []);
  const [cerrados, setCerrados] = useState<Record<string, boolean>>({});
  return (
    <nav className="pz-zonas" aria-label="Zonas del plan">
      <p className="pzz-rotulo pz-zonas-t">Orden de intervención · {zonas.length} zonas</p>
      {grupos.map((g) => {
        const abierto = !cerrados[g.tipo];
        const criticos = g.zs.reduce((t, z) => t + (z.conteo_antes.critico ?? 0), 0);
        return (
          <section key={g.tipo} className={`pz-zg${abierto ? " abierto" : ""}`}>
            <h3 className="pz-zg-h">
              <button type="button" className="pz-zg-cab" aria-expanded={abierto} aria-controls={`zg-${g.tipo}`}
                onClick={() => setCerrados((c) => ({ ...c, [g.tipo]: abierto }))}>
                <span className="pz-zg-nombre">{g.nombre}</span>
                <span className="pz-sub">{plural(g.zs.length, "zona", "zonas")} · {plural(criticos, "crítico", "críticos")}</span>
                <svg className="pz-comp-flecha" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </button>
            </h3>
            {abierto && (
              <ul id={`zg-${g.tipo}`} className="pz-zg-lista">
                {g.zs.map((z) => {
                  const c0 = z.conteo_antes.critico, c1 = z.conteo_despues.critico;
                  const rc = z.campo;
                  return (
                    <li key={z.id}>
                      <button type="button" className={`pz-zi${z.id === sel ? " activa" : ""}`} aria-current={z.id === sel ? "true" : undefined}
                        onClick={() => onSel(z.id)}>
                        <span className="pz-zi-n">{z.orden}</span>
                        <span className="pz-zi-texto">
                          <b>{sinTipo(z.nombre)}</b>
                          <small>
                            {c0 != null && c1 != null ? <>{num(c0)} → {num(c1)} críticos</> : "Sin dato de críticos"}
                            {" · "}{rc ? `${num(rc.conteo.hecha ?? 0)}/${num(rc.total)} en campo` : "sin enviar"}
                          </small>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </nav>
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
  const nueva = () => { setR(null); setTexto(""); setError(null); };
  return (
    <div className="preguntar-plan">
      <form className="pp-buscador" onSubmit={(e) => { e.preventDefault(); preguntar(texto); }}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300} autoFocus
          placeholder="Pregunta por zonas, riesgo, personas o costos" aria-label="Pregunta sobre el plan" />
        <button className="btn-principal" disabled={cargando || texto.trim().length < 3}>{cargando ? "Consultando…" : "Preguntar"}</button>
      </form>
      {!r && !cargando && ejemplos.length > 0 && (
        <section aria-label="Preguntas de ejemplo">
          <p className="pp-rotulo">Prueba con una de estas</p>
          <div className="pp-ejemplos">
            {ejemplos.map((e) => (
              <button key={e} className="pp-ejemplo" onClick={() => preguntar(e)}>{e}<span aria-hidden="true">→</span></button>
            ))}
          </div>
        </section>
      )}
      {!r && !cargando && (
        <p className="nota">QVAC convierte la pregunta en filtros sobre los datos del plan. Las cifras de la respuesta salen de los datos, no del modelo.</p>
      )}
      {cargando && <p className="pp-cargando">Consultando el plan…</p>}
      {error && <p className="error-suave">{error}</p>}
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
          <div className="pp-pie">
            <span className="nota">{r.filas.length > 0 ? "Toca una zona para ver su detalle." : ""}</span>
            <button className="pildora" onClick={nueva}>Nueva pregunta</button>
          </div>
        </>
      )}
    </div>
  );
}

export default function PlanZonas({ plan, onPlan, amenazas, sel, onSel, onVerMapa }: {
  plan: Plan; onPlan: (p: Plan) => void; amenazas: GeoJSONAmenazas | null;
  /** La zona elegida vive en el panel: así se conserva al ir al mapa y volver. */
  sel: string | null; onSel: (id: string) => void; onVerMapa: (f: FiltroMapa) => void;
}) {
  const [pregunta, setPregunta] = useState(false);
  const [informe, setInforme] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const impacto = usePanel();
  const zona = plan.zonas.find((z) => z.id === sel) ?? plan.zonas[0] ?? null;
  useEffect(() => { if (zona && zona.id !== sel) onSel(zona.id); }, [zona, sel, onSel]);
  const n = plan.zonas.length;
  /** Desde la curva o «Preguntar al plan»: abre la zona y lleva el foco a su título. */
  const abrir = (id: string) => {
    onSel(id);
    impacto.setAbierto(false);
    window.setTimeout(() => { // después de que el panel se cierra y la zona se dibuja
      const h = document.getElementById("pz-zona-titulo");
      h?.focus({ preventScroll: true });
      h?.scrollIntoView({ behavior: "smooth", block: "nearest" }); // sin mover la página si ya está a la vista
    }, 60);
  };
  return (
    <div className="pagina plan-zonas pz">
      <header className="pz-cab">
        <div className="pz-cab-titulo">
          <h2>Plan por zona</h2>
          <p className="pz-sello">Escenario simulado · Datos del reto</p>
        </div>
        <div className="pz-cab-acciones">
          <button {...impacto.boton} className="pildora">
            {`Impacto de las ${n} zonas`}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"
              strokeLinejoin="round" aria-hidden="true" className={impacto.abierto ? "girado" : undefined}><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <Menu etiqueta="Herramientas" items={[
            { texto: "Informe del plan (PDF)", detalle: `${n} zonas · se imprime con el navegador`, onClick: () => setInforme(true) },
            { texto: "Tabla del plan (CSV)", detalle: `${n} zonas · plan_por_zona.csv`,
              onClick: () => api.descargarPlan().catch((e) => setError(`No se pudo descargar: ${String(e.message ?? e)}`)) },
            { texto: "Preguntar al plan", detalle: plan.resumen.creacion.qvac === "listo" ? "QVAC convierte la pregunta en filtros"
              : "Sin QVAC: se interpreta por palabras clave", onClick: () => setPregunta(true) },
          ]} />
        </div>
      </header>
      {error && <p className="error-suave" role="alert">{error}</p>}

      {impacto.abierto && (
        <section {...impacto.panel} className="pz-impacto" role="region" aria-label={`Impacto de las ${n} zonas`}>
          <ImpactoPlan plan={plan} sel={zona?.id ?? null} onZona={abrir} />
          <button type="button" className="enlace" onClick={impacto.cerrar}>Cerrar impacto</button>
        </section>
      )}

      {zona ? (
        <div className="pz-layout">
          <ListaZonas zonas={plan.zonas} sel={zona.id} onSel={abrir} />
          <FichaZona z={zona} plan={plan} onPlan={onPlan} onVerMapa={onVerMapa}
            cambiarZona={<SelectorZona zonas={plan.zonas} sel={zona.id} onSel={onSel} />} />
        </div>
      ) : <p className="nota">El plan no tiene zonas.</p>}

      {pregunta && (
        <Modal titulo="Preguntar al plan" onCerrar={() => setPregunta(false)} ancho>
          <PreguntarPlan onZona={(id) => { setPregunta(false); abrir(id); }} />
        </Modal>
      )}
      {informe && <Informe plan={plan} amenazas={amenazas} onCerrar={() => setInforme(false)} />}
    </div>
  );
}
