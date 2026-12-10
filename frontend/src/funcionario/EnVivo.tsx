/** Riesgo en vivo con el umbral de lluvia propio de cada inmueble: resumen, casas que alertan primero, capa del mapa
 * y estado de las fuentes en vivo. */
import { CircleMarker, Tooltip } from "react-leaflet";
import { num } from "../api";
import Info from "../componentes/Info";
import { NOMBRE_NIVEL, type EstadoVivo, type FuenteEnVivo, type RespuestaEnVivo } from "../tipos";

// Paleta PROVISIONAL del mapa técnico (guía §8; tokens.css --tp-critical, --tp-high, --tp-low). Va en hexadecimal porque
// Leaflet la escribe como atributo SVG; solo rellena marcas del mapa y muestras, nunca texto.
export const COLOR_VIVO: Record<EstadoVivo, string> = { alerta: "#D64545", preaviso: "#E8862A", normal: "#2FA98C" };
export const NOMBRE_VIVO: Record<EstadoVivo, string> = { alerta: "Alerta propia", preaviso: "Preaviso", normal: "Normal" };

const NOMBRE_FUENTE_ESTADO: Record<FuenteEnVivo["estado"], string> = {
  ok: "Conectada", pendiente: "Consultando…", sin_clave: "Falta la clave", apagada: "Apagada", error: "Con error",
};

/** Cifras del momento: casas en alerta propia, personas, y cuántas suben a riesgo crítico con la lluvia. */
export function ResumenVivo({ r }: { r: RespuestaEnVivo }) {
  const s = r.resumen;
  return (
    <div className="vivo-resumen">
      <div><b>{num(s.en_alerta.inmuebles)}</b><span>casas en alerta propia</span><small>{num(s.en_alerta.personas)} personas</small></div>
      <div><b>{num(s.suben_a_critico.inmuebles)}</b><span>suben a crítico con esta lluvia</span>
        <small>{num(s.suben_a_critico.vulnerables)} personas vulnerables</small></div>
      <div><b>{num(s.en_preaviso.inmuebles)}</b><span>en preaviso</span><small>{num(s.en_preaviso.personas)} personas</small></div>
    </div>
  );
}

/** Las casas de una zona que alertan antes que la zona, por su umbral propio. */
export function CasasVivo({ r, zona, max = 8, onInmueble }: {
  r: RespuestaEnVivo; zona: string | null; max?: number; onInmueble?: (id: string) => void;
}) {
  const casas = r.inmuebles.filter((i) => !zona || i.zona === zona).slice(0, max);
  const total = r.inmuebles.filter((i) => !zona || i.zona === zona).length;
  if (!casas.length) return <p className="nota">Ninguna casa{zona ? ` de ${zona}` : ""} llega a su umbral propio en este momento.</p>;
  return (
    <div className="vivo-casas">
      <h3>Casas que alertan primero{zona ? ` · ${zona}` : ""}<Info etiqueta="¿Por qué alertan primero?">Cada casa tiene su
        propio umbral (cercanía al arroyo o ladera, estado de la vivienda, eventos previos). Con la lluvia, su riesgo sube
        con la misma fórmula del modelo.</Info></h3>
      <ul>
        {casas.map((c) => (
          <li key={c.id}>
            <button className="enlace" onClick={() => onInmueble?.(c.id)} disabled={!onInmueble}>
              <span className={`vivo-chip e-${c.estado}`}>{NOMBRE_VIVO[c.estado]}</span>
              <b>{c.id}</b> <span className="nota">{c.barrio}</span>
            </button>
            <span className="vivo-umbral">
              {c.umbral_mm_h !== null ? <>umbral <b>{num(c.umbral_mm_h, 1)}</b> mm/h (zona {num(c.umbral_zona_mm_h ?? 0, 0)})</> : "sin umbral de lluvia"}
            </span>
            <span className="vivo-nivel">{NOMBRE_NIVEL[c.nivel]} {num(c.puntaje, 0)} → <b>{NOMBRE_NIVEL[c.nivel_en_vivo]} {num(c.puntaje_en_vivo, 0)}</b></span>
            <small className="nota">{c.motivo} · {num(c.personas)} personas</small>
          </li>
        ))}
      </ul>
      {total > casas.length && <p className="nota">Y {num(total - casas.length)} casas más.</p>}
    </div>
  );
}

/** Puntos del mapa: casas en preaviso o alerta propia. */
export function CapaVivo({ r, onInmueble }: { r: RespuestaEnVivo; onInmueble?: (id: string) => void }) {
  return (
    <>
      {r.inmuebles.filter((c) => c.estado !== "normal").map((c) => (
        <CircleMarker key={c.id} center={[c.lat, c.lon]} radius={c.estado === "alerta" ? 6 : 4}
          pathOptions={{ color: "#0C2545", weight: 1, fillColor: COLOR_VIVO[c.estado], fillOpacity: 0.95 }}
          eventHandlers={onInmueble ? { click: () => onInmueble(c.id) } : undefined}>
          <Tooltip direction="top">
            <b>{c.id}</b> · {NOMBRE_VIVO[c.estado]}<br />
            {c.umbral_mm_h !== null ? `Umbral propio ${num(c.umbral_mm_h, 1)} mm/h (zona ${num(c.umbral_zona_mm_h ?? 0, 0)})` : "Sin umbral de lluvia"}<br />
            {NOMBRE_NIVEL[c.nivel]} {num(c.puntaje, 0)} → {NOMBRE_NIVEL[c.nivel_en_vivo]} {num(c.puntaje_en_vivo, 0)}
          </Tooltip>
        </CircleMarker>
      ))}
    </>
  );
}

/** De dónde salen las señales en vivo y si están conectadas. */
export function FuentesVivo({ fuentes }: { fuentes: FuenteEnVivo[] }) {
  return (
    <div className="vivo-fuentes">
      <h3>Fuentes en vivo</h3>
      <ul>
        {fuentes.map((f) => (
          <li key={f.clave}>
            <i className={`punto-fuente ${f.estado}`} aria-hidden="true" />
            <b>{f.nombre}</b>
            <span className="nota">{NOMBRE_FUENTE_ESTADO[f.estado]}{f.estado === "ok" ? ` · ${f.zonas_con_dato} zonas` : ""}
              {f.motivo ? ` · ${f.motivo}` : ""}</span>
          </li>
        ))}
      </ul>
      <p className="nota">A las fuentes externas solo se les envía el centro de cada zona de amenaza o el recuadro de la
        ciudad, nunca la ubicación de una casa o de una persona. Con varias fuentes, cuenta la mayor lluvia (criterio de
        precaución). NASA POWER es solo contexto (llega con unos 2 días de retraso).</p>
    </div>
  );
}
