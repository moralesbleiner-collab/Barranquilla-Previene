import type { Supuestos as TSupuestos, TipoAmenaza } from "../tipos";
import { NOMBRE_TIPO } from "../tipos";
import { num } from "../api";

const NOMBRE_FACTOR: Record<string, string> = {
  material: "Material",
  estado: "Estado",
  pisos: "Pisos",
  informal: "Ocupación informal",
  dependientes: "Menores de 5 y mayores de 65",
  discapacidad: "Discapacidad",
  pobreza: "Pobreza",
  personas: "Personas expuestas",
};

const pct = (x: number) => `${num(x * 100)} %`;

export default function Supuestos({ s, onCerrar }: { s: TSupuestos; onCerrar: () => void }) {
  const tipos = Object.keys(s.pesos_fisica) as TipoAmenaza[];
  return (
    <div className="modal-fondo" onClick={onCerrar}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Supuestos del modelo"
        onClick={(e) => e.stopPropagation()}>
        <div className="detalle-cab">
          <h2>Supuestos del modelo</h2>
          <button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button>
        </div>
        <p className="formula">{s.formula}</p>
        <p className="nota">
          Todos los valores son supuestos declarados, no datos medidos. Se pueden ajustar con el equipo de gestión del
          riesgo; las medidas se cambian sin tocar código con <code>medidas.json</code>.
        </p>

        <h3>Amenaza (A)</h3>
        <p>Baja {num(s.valor_amenaza.baja, 1)} · media {num(s.valor_amenaza.media, 1)} · alta {num(s.valor_amenaza.alta, 1)}</p>

        <h3>Vulnerabilidad física (Vf): pesos por amenaza</h3>
        <table className="comparacion">
          <thead>
            <tr><th>Factor</th>{tipos.map((t) => <th key={t}>{NOMBRE_TIPO[t]}</th>)}</tr>
          </thead>
          <tbody>
            {["material", "estado", "pisos", "informal"].map((f) => (
              <tr key={f}>
                <td>{NOMBRE_FACTOR[f]}</td>
                {tipos.map((t) => <td key={t}>{s.pesos_fisica[t][f] ? pct(s.pesos_fisica[t][f]) : "—"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="nota">
          Material: precario 1 · bahareque 0,75 · bloque o ladrillo 0,5 · confinado o concreto 0,2. Estado: malo 1 ·
          regular 0,5 · bueno 0,1. Pisos: 1 → 1 · 2 → 0,5 · 3 o más → 0,2. Informal: sí 1 · no 0,2.
        </p>

        <h3>Vulnerabilidad social (Vs)</h3>
        <p>
          {Object.entries(s.pesos_social).map(([k, v]) => `${NOMBRE_FACTOR[k]} ${pct(v)}`).join(" · ")}
        </p>
        <p className="nota">Dato faltante: se usa {num(s.valor_faltante, 1)} y la ficha lo marca como «sin dato».</p>

        <h3>Niveles</h3>
        <p>Bajo &lt; {s.umbrales.medio} · medio &lt; {s.umbrales.alto} · alto &lt; {s.umbrales.critico} · crítico ≥ {s.umbrales.critico}</p>

        <h3>Medidas y sus efectos</h3>
        <ul className="lista-medidas">
          {Object.entries(s.medidas).map(([k, m]) => (
            <li key={k}>
              <b>{m.nombre}:</b> {m.descripcion} {m.efecto}
              {m.factor_amenaza && ` (${Object.entries(m.factor_amenaza).map(([t, f]) => `${NOMBRE_TIPO[t as TipoAmenaza].toLowerCase()} ×${num(f, 2)}`).join(", ")})`}
              {m.factor_social !== undefined && ` (×${num(m.factor_social, 2)})`}
            </li>
          ))}
        </ul>
        <h3>Cómo se elige la medida</h3>
        <ol className="lista-medidas">
          <li>Con inmuebles críticos se simula mitigar. Si aun así más del {pct(s.umbral_no_mitigable)} de los críticos
            sigue en riesgo alto o crítico, y la amenaza es inundación o deslizamiento, el riesgo no es mitigable: reubicar.
            Si no, mitigar.</li>
          <li>Sin críticos pero con inmuebles en riesgo alto: vigilar.</li>
          <li>Solo riesgo medio o bajo: comunicar.</li>
        </ol>
        <p className="nota">Orden: más críticos primero; luego más inmuebles en riesgo alto; luego mayor riesgo medio.</p>
      </div>
    </div>
  );
}
