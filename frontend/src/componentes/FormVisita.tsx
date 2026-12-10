/** Formulario de visita de campo: lo que se observó en el inmueble. Al guardarla, el riesgo se recalcula.
 * Lo usa el equipo de campo (/campo). */
import { useState } from "react";
import { api, num } from "../api";
import type { TipoAmenaza } from "../tipos";

export const SENALES: Record<string, string> = {
  grietas: "Grietas", humedad: "Humedad", inclinacion: "Inclinación", socavacion: "Socavación",
  construccion_nueva: "Construcción nueva",
};

type DatosVisita = {
  id: string; tipo: TipoAmenaza; estado_estructural: string | null; material: string | null; muro_contencion: boolean | null;
};

export default function FormVisita({ d, onHecho }: { d: DatosVisita; onHecho: () => void }) {
  const [estado, setEstado] = useState(d.estado_estructural ?? "");
  const [material, setMaterial] = useState(d.material ?? "");
  const [muro, setMuro] = useState<string>(d.muro_contencion === null ? "" : d.muro_contencion ? "si" : "no");
  const [senales, setSenales] = useState<string[]>([]);
  const [notas, setNotas] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [res, setRes] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const enviar = () => {
    setEnviando(true);
    setError(null);
    api.registrarVisita({
      id_inmueble: d.id, estado_estructural: estado || null, material: material || null,
      muro_contencion: muro === "" ? null : muro === "si", senales, notas,
    }).then((r) => {
      setRes(`Visita guardada. Riesgo: ${num(r.antes.puntaje, 1)} → ${num(r.despues.puntaje, 1)} (puesto ${r.antes.posicion} → ${r.despues.posicion}).`
        + (r.datos_retirados ? " Se borraron datos personales de las notas." : ""));
      onHecho();
    }).catch((e) => setError(String(e.message ?? e))).finally(() => setEnviando(false));
  };
  return (
    <div className="form-visita">
      <label>Estado estructural
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Sin cambio</option>
          {["Bueno", "Regular", "Malo"].map((x) => <option key={x}>{x}</option>)}
        </select>
      </label>
      <label>Material predominante
        <select value={material} onChange={(e) => setMaterial(e.target.value)}>
          <option value="">Sin cambio</option>
          {["Bloque/concreto", "Mixto", "Bahareque", "Madera", "Materiales recuperados"].map((x) => <option key={x}>{x}</option>)}
        </select>
      </label>
      {d.tipo === "deslizamiento" && (
        <label>Muro de contención
          <select value={muro} onChange={(e) => setMuro(e.target.value)}>
            <option value="">Sin cambio</option><option value="si">Sí</option><option value="no">No</option>
          </select>
        </label>
      )}
      <fieldset>
        <legend>Señales observadas</legend>
        {Object.entries(SENALES).map(([k, v]) => (
          <label key={k} className="check">
            <input type="checkbox" checked={senales.includes(k)}
              onChange={() => setSenales((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))} /> {v}
          </label>
        ))}
      </fieldset>
      <label>Notas (sin nombres ni teléfonos: se borran solos)
        <textarea value={notas} maxLength={600} rows={2} onChange={(e) => setNotas(e.target.value)} />
      </label>
      <button className="btn-principal" disabled={enviando} onClick={enviar}>
        {enviando ? "Guardando…" : "Guardar visita y recalcular"}
      </button>
      {res && <p className="ok">{res}</p>}
      {error && <p className="error-suave">{error}</p>}
    </div>
  );
}
