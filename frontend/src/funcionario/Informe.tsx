/** Informe para el concejo en un clic: mapa de zonas, plan, curva de impacto y resumen de QVAC.
 * Se arma con los datos del servidor y se imprime con el navegador («Guardar como PDF»). Siempre fondo claro. */
import { BotonCerrar, useEscape } from "../componentes/cierre";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, cop, fechaHora, num } from "../api";
import type { EstadoDatos, GeoJSONAmenazas, Narracion, Plan } from "../tipos";

// Colores de impresión por medida (claros para relleno, con texto siempre en negro).
const RELLENO: Record<string, string> = { mitigar: "#9fd8c6", reubicar: "#f2a8a3", vigilar: "#f4d98c", comunicar: "#b9cfe6" };
const NOMBRE: Record<string, string> = { mitigar: "Mitigar", reubicar: "Reubicar", vigilar: "Vigilar", comunicar: "Comunicar" };

type Pos = GeoJSON.Position;

function MapaZonas({ amenazas, plan }: { amenazas: GeoJSONAmenazas; plan: Plan }) {
  const medida = Object.fromEntries(plan.zonas.map((z) => [z.id, z.medida]));
  const W = 520, H = 330, M = 14;
  const anillos = (g: GeoJSON.Geometry): Pos[][] =>
    g.type === "Polygon" ? g.coordinates : g.type === "MultiPolygon" ? g.coordinates.flat() : g.type === "LineString" ? [g.coordinates] : [];
  const todos = amenazas.features.flatMap((f) => anillos(f.geometry).flat());
  const lons = todos.map((p) => p[0]), lats = todos.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  const k = Math.cos((((y0 + y1) / 2) * Math.PI) / 180);
  const esc = Math.min((W - 2 * M) / ((x1 - x0) * k || 1), (H - 2 * M) / (y1 - y0 || 1));
  const px = (p: Pos) => `${M + (p[0] - x0) * k * esc},${H - M - (p[1] - y0) * esc}`;
  const ruta = (a: Pos[], cerrar: boolean) => `M${a.map(px).join("L")}${cerrar ? "Z" : ""}`;
  const zonas = amenazas.features.filter((f) => f.properties.elemento === "zona")
    .sort((a, b) => (a.properties.nivel === "alta" ? 1 : 0) - (b.properties.nivel === "alta" ? 1 : 0));
  const rotulos = new Map<string, Pos>();
  for (const f of zonas) {
    if (f.properties.nivel !== "alta" || rotulos.has(f.properties.id_zona)) continue;
    const a = anillos(f.geometry)[0];
    rotulos.set(f.properties.id_zona, [a.reduce((s, p) => s + p[0], 0) / a.length, a.reduce((s, p) => s + p[1], 0) / a.length]);
  }
  return (
    <figure className="inf-mapa">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Mapa de las zonas del plan, coloreadas por medida">
        <rect width={W} height={H} fill="#f7f9fb" />
        {zonas.map((f, i) => (
          <path key={`${f.properties.id}-${i}`} d={anillos(f.geometry).map((a) => ruta(a, true)).join(" ")}
            fill={RELLENO[medida[f.properties.id_zona]] ?? "#ddd"} fillOpacity={f.properties.nivel === "alta" ? 0.95 : 0.45}
            stroke="#333" strokeWidth={f.properties.nivel === "alta" ? 0.9 : 0.4} />
        ))}
        {amenazas.features.filter((f) => f.properties.elemento === "cauce").map((f, i) => (
          <path key={`c${i}`} d={anillos(f.geometry).map((a) => ruta(a, false)).join(" ")} fill="none" stroke="#2f7fb8" strokeWidth={1.2} />
        ))}
        {[...rotulos].map(([id, p]) => {
          const [x, y] = px(p).split(",").map(Number);
          return <text key={id} x={x} y={y - 6} textAnchor="middle" fontSize="9" fontWeight="700" fill="#111"
            stroke="#fff" strokeWidth="2.5" paintOrder="stroke">{id}</text>;
        })}
      </svg>
      <figcaption>
        {Object.entries(NOMBRE).map(([k2, n]) => (
          <span key={k2}><i style={{ background: RELLENO[k2] }} />{n}</span>
        ))}
        <span>Relleno fuerte: amenaza alta · suave: media · línea azul: cauce</span>
      </figcaption>
    </figure>
  );
}

function CurvaImpresa({ plan }: { plan: Plan }) {
  const c = plan.resumen.curva;
  const W = 520, H = 210, m = { i: 44, d: 12, s: 10, a: 30 };
  const maxX = Math.max(1, ...c.map((p) => p.costo_acumulado_cop));
  const maxY = Math.max(1, ...c.map((p) => p.personas_que_salen_acumulado));
  const x = (v: number) => m.i + (v / maxX) * (W - m.i - m.d);
  const y = (v: number) => H - m.a - (v / maxY) * (H - m.s - m.a);
  const pts = [{ costo_acumulado_cop: 0, personas_que_salen_acumulado: 0, zona: "" }, ...c];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="inf-curva" role="img" aria-label="Curva de impacto del plan">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={m.i} x2={W - m.d} y1={y(maxY * f)} y2={y(maxY * f)} stroke="#ddd" strokeWidth={0.8} />
          <text x={m.i - 6} y={y(maxY * f) + 3} textAnchor="end" fontSize="8" fill="#555">{num(Math.round(maxY * f))}</text>
        </g>
      ))}
      <path d={pts.map((p, i) => `${i ? "L" : "M"}${x(p.costo_acumulado_cop)},${y(p.personas_que_salen_acumulado)}`).join(" ")}
        fill="none" stroke="#1f6f8b" strokeWidth={2} />
      {c.map((p) => <circle key={p.zona} cx={x(p.costo_acumulado_cop)} cy={y(p.personas_que_salen_acumulado)} r={2.6} fill="#1f6f8b" />)}
      <text x={m.i} y={H - 8} fontSize="8" fill="#555">$0</text>
      <text x={W - m.d} y={H - 8} fontSize="8" fill="#555" textAnchor="end">{cop(maxX)}</text>
      <text x={(W + m.i) / 2} y={H - 8} fontSize="8" fill="#555" textAnchor="middle">personas (eje vertical) frente al costo acumulado</text>
    </svg>
  );
}

function Contenido({ plan, narracion, estado, amenazas }: {
  plan: Plan; narracion: Narracion | null; estado: EstadoDatos | null; amenazas: GeoJSONAmenazas | null;
}) {
  const r = plan.resumen, m = r.meta;
  const qvac = r.creacion;
  return (
    <div className="imprimible informe-concejo">
      <header>
        <div>
          <h1>Plan de prevención del riesgo de Barranquilla</h1>
          <p>Informe para el Concejo Distrital · generado el {fechaHora(new Date().toISOString())} (hora de Bogotá)</p>
        </div>
        {estado?.sintetico && <span className="sello">DEMOSTRACIÓN</span>}
      </header>

      <div className="imp-fila imp-4">
        <div><small>Inmuebles críticos</small><b>{num(m.criticos_antes)} → {num(m.criticos_despues)}</b>
          <span>{num(m.criticos_que_bajan)} bajan de nivel con el plan</span></div>
        <div><small>Personas fuera de riesgo crítico</small><b>{num(m.personas_que_salen_de_critico)}</b>
          <span>{num(m.menores_5_que_salen_de_critico)} niños · {num(m.adultos_mayores_que_salen_de_critico)} mayores · {num(m.discapacidad_que_salen_de_critico)} con discapacidad</span></div>
        <div><small>Inversión</small><b>{cop(r.costo_cop)}</b><span>+{cop(r.costo_anual_cop)} al año de mantenimiento</span></div>
        <div><small>Riesgo promedio</small><b>{num(m.riesgo_medio_antes, 1)} → {num(m.riesgo_medio_despues, 1)}</b>
          <span>sobre 100 · {num(r.inmuebles)} inmuebles en {num(r.zonas)} zonas</span></div>
      </div>

      <h2>Resumen</h2>
      <p className="inf-resumen">{narracion?.texto ?? "—"}</p>
      <p className="imp-aviso">
        {narracion?.generado_por === "qvac"
          ? `Redactado por QVAC (${narracion.modelo ?? "modelo local"}) a partir de las cifras del plan; las cifras se verificaron contra los datos.`
          : "Texto armado por reglas a partir de las cifras del plan (QVAC no estaba disponible o su texto no pasó la verificación)."}
        {qvac.opciones_qvac ? ` QVAC diseñó ${qvac.opciones_qvac} opciones (${qvac.opciones_qvac_admisibles ?? 0} cumplen las reglas de seguridad).` : ""}
        {" "}Medida de cada zona: {qvac.por_qvac} elegidas por QVAC entre opciones simuladas y {qvac.por_regla} por la regla
        (cuando solo había una opción admisible o QVAC no respondió).
        {qvac.planes_qvac ? ` Planes de acción redactados por QVAC y verificados: ${qvac.planes_qvac} de ${qvac.zonas}.` : ""}
      </p>

      <div className="inf-dos">
        <div>
          <h2>Zonas y medida propuesta</h2>
          {amenazas ? <MapaZonas amenazas={amenazas} plan={plan} /> : <p>Mapa no disponible.</p>}
        </div>
        <div>
          <h2>Curva de impacto</h2>
          <CurvaImpresa plan={plan} />
          <p className="imp-aviso">Personas que salen de riesgo crítico a medida que se invierte, zona por zona, en el orden del
            plan (primero donde hay más niños, adultos mayores y personas con discapacidad en riesgo crítico).</p>
        </div>
      </div>

      <h2>Plan por zona</h2>
      <table className="inf-tabla">
        <thead><tr><th>#</th><th>Zona</th><th>Medida</th><th>Decidió</th><th>Críticos hoy</th><th>Personas protegidas</th>
          <th>Inversión</th><th>Mant./año</th></tr></thead>
        <tbody>
          {plan.zonas.map((z) => (
            <tr key={z.id}>
              <td>{z.orden}</td><td><b>{z.id}</b> {z.nombre}</td><td>{z.medida_nombre}</td>
              <td>{z.decision?.por === "qvac" ? "QVAC" : z.decision?.por === "alcaldia" ? "Alcaldía" : "Regla"}</td>
              <td className="num">{num(z.conteo_antes.critico ?? 0)}</td>
              <td className="num">{num(z.meta.personas_que_salen_de_critico ?? 0)}</td>
              <td className="num">{cop(z.costo_cop)}</td><td className="num">{cop(z.costo_anual_cop)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <footer>
        Barranquilla Previene · modelo de riesgo {estado?.modelo ?? ""} (amenaza × exposición × vulnerabilidad, por inmueble) ·
        costos de referencia del reto · {estado?.nota ?? ""} No contiene datos personales: solo agregados por zona.
      </footer>
    </div>
  );
}

/** Carga los datos (el resumen de QVAC puede tardar unos segundos) y abre el diálogo de impresión. */
export default function Informe({ plan, amenazas, onCerrar }: { plan: Plan; amenazas: GeoJSONAmenazas | null; onCerrar: () => void }) {
  const [narracion, setNarracion] = useState<Narracion | null>(null);
  const [estado, setEstado] = useState<EstadoDatos | null>(null);
  const [listo, setListo] = useState(false);
  const cerrar = useRef(onCerrar);
  cerrar.current = onCerrar;
  useEscape(true, onCerrar);

  useEffect(() => {
    Promise.allSettled([
      api.narrarPlan().then(setNarracion),
      api.estado().then(setEstado),
    ]).then(() => setListo(true));
  }, []);

  useEffect(() => {
    if (!listo) return;
    const t = setTimeout(() => window.print(), 300);
    const despues = () => cerrar.current();
    window.addEventListener("afterprint", despues);
    return () => {
      clearTimeout(t);
      window.removeEventListener("afterprint", despues);
    };
  }, [listo]);

  return (
    <>
      {createPortal(
        <div className="modal-fondo" onClick={onCerrar}>
          <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Informe para el concejo" onClick={(e) => e.stopPropagation()}>
            <div className="ficha-cab"><h2>Informe para el concejo</h2>
              <BotonCerrar onClick={onCerrar} /></div>
            <p className="nota">{listo ? "Listo. En el diálogo de impresión elige «Guardar como PDF»."
              : "Preparando el informe: QVAC está redactando el resumen…"}</p>
            {listo && <button className="btn-principal" onClick={() => window.print()}>Imprimir o guardar como PDF</button>}
          </div>
        </div>, document.body)}
      {listo && createPortal(<Contenido plan={plan} narracion={narracion} estado={estado} amenazas={amenazas} />,
        document.body)}
    </>
  );
}
