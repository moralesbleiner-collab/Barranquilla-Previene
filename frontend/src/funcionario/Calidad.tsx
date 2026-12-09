/** Calidad de datos: reporte de limpieza, construcciones nuevas sin visita, visitas de campo y supuestos del modelo. */
import { useEffect, useState } from "react";
import { api, fechaHora, num } from "../api";
import type { ConstruccionNueva, Limpieza, Modelo, Nivel, TipoAmenaza, Visita } from "../tipos";
import { NOMBRE_TIPO } from "../tipos";
import { Chip, Cifra } from "./comunes";

const pct = (x: number) => `${num(x * 100)} %`;

function Pesos({ titulo, pesos }: { titulo: string; pesos: Record<string, number> }) {
  return (
    <div className="pesos">
      <h4>{titulo}</h4>
      <ul>
        {Object.entries(pesos).map(([k, v]) => (
          <li key={k}><span>{k.replace(/_/g, " ")}</span><b>{pct(v)}</b></li>
        ))}
      </ul>
    </div>
  );
}

function Supuestos({ m }: { m: Modelo }) {
  return (
    <section className="tarjeta-panel">
      <h3>Supuestos del modelo ({m.version})</h3>
      <p className="formula">{m.formula}</p>
      <p className="nota">A = amenaza, E = exposición (personas), Vf = vulnerabilidad física, Vs = vulnerabilidad social.
        Cada factor va de 0 a 1; un dato vacío vale {num(m.valor_faltante, 1)} y queda marcado en la ficha. Niveles:
        {" "}{Object.entries(m.umbrales).map(([k, v]) => `${k} desde ${v}`).join(", ")}.</p>
      <div className="rejilla-pesos">
        <Pesos titulo="Amenaza (A)" pesos={m.amenaza.pesos} />
        {(Object.keys(m.vulnerabilidad_fisica.pesos) as TipoAmenaza[]).map((t) => (
          <Pesos key={t} titulo={`Vulnerabilidad física · ${NOMBRE_TIPO[t]}`} pesos={m.vulnerabilidad_fisica.pesos[t]} />
        ))}
        <Pesos titulo="Vulnerabilidad social (Vs)" pesos={m.vulnerabilidad_social.pesos} />
      </div>
      <ul className="lista-supuestos">
        {Object.entries(m.amenaza.cercania).map(([t, c]) => (
          <li key={t}><b>{NOMBRE_TIPO[t as TipoAmenaza] ?? t}:</b> {c.nombre} ({c.variable}: 0 en {num(c.valor_0_en)}, 1 en
            {" "}{num(c.valor_1_en)}).</li>
        ))}
        <li><b>Historial:</b> {m.amenaza.historial}.</li>
        <li><b>Exposición:</b> {m.exposicion.formula}; una vivienda reubicada queda en 0.</li>
      </ul>
    </section>
  );
}

export default function Calidad({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [limpieza, setLimpieza] = useState<Limpieza | null>(null);
  const [nuevas, setNuevas] = useState<ConstruccionNueva[]>([]);
  const [visitas, setVisitas] = useState<Visita[]>([]);
  const [modelo, setModelo] = useState<Modelo | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fallo = (e: Error) => setError(String(e.message ?? e));
    api.limpieza().then(setLimpieza).catch(fallo);
    api.nuevas().then(setNuevas).catch(fallo);
    api.visitas().then(setVisitas).catch(fallo);
    api.modelo().then(setModelo).catch(fallo);
  }, []);

  const descargarReporte = () => {
    if (!limpieza?.markdown) return;
    const url = URL.createObjectURL(new Blob([limpieza.markdown], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "reporte_limpieza.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  if (error) return <p className="error-suave pagina">{error}</p>;
  if (!limpieza) return <p className="cargando pagina">Cargando el reporte de limpieza…</p>;
  const r = limpieza.resumen;
  const sinVisita = nuevas.filter((n) => !n.fecha_ultima_visita);
  const enAlta = sinVisita.filter((n) => n.nivel_amenaza === "alta");

  return (
    <div className="pagina">
      <div className="pagina-cab">
        <div>
          <h2>Calidad de datos</h2>
          <p className="nota">Qué se encontró en los datos del reto, qué se hizo con cada problema y qué supuestos usa el
            modelo. Nada se borra en silencio: cada corrección queda listada con los registros afectados.</p>
        </div>
        <button className="btn-secundario" onClick={descargarReporte}>Descargar reporte de limpieza (.md)</button>
      </div>

      <div className="kpis">
        <Cifra valor={num(r.filas_leidas)} rotulo="filas leídas" />
        <Cifra valor={num(r.inmuebles_validos)} rotulo="inmuebles válidos" detalle={`${num(r.excluidos)} excluidos`} />
        <Cifra valor={num(r.correcciones)} rotulo="correcciones aplicadas" />
        <Cifra valor={num(r.vacios_marcados)} rotulo="datos vacíos marcados" detalle="valen 0,5 y se señalan" />
        <Cifra valor={num(r.hogares)} rotulo="hogares" detalle={`${num(r.personas)} personas`} />
      </div>

      <div className="dos-columnas">
        <section className="tarjeta-panel">
          <h3>Problemas encontrados y qué se hizo</h3>
          <table className="tabla">
            <thead><tr><th>Problema</th><th>Cantidad</th><th>Acción</th></tr></thead>
            <tbody>
              {limpieza.correcciones.map((c) => (
                <tr key={c.clave}>
                  <td>
                    <button className="enlace" onClick={() => setAbierta(abierta === c.clave ? null : c.clave)}
                      aria-expanded={abierta === c.clave}>{c.titulo}</button>
                    {abierta === c.clave && (
                      <ul className="detalle-correccion">
                        {c.detalle.slice(0, 12).map((d) => <li key={d}>{d}</li>)}
                        {c.detalle.length > 12 && <li>… y {num(c.detalle.length - 12)} más (ver el reporte .md).</li>}
                      </ul>
                    )}
                  </td>
                  <td className="num">{num(c.cantidad)}</td>
                  <td>{c.accion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="tarjeta-panel">
          <h3>Construcciones nuevas (2026) sin visita</h3>
          <p className="nota"><b>{num(sinVisita.length)}</b> de {num(nuevas.length)} construcciones de 2026 nunca han sido
            visitadas; <b>{num(enAlta.length)}</b> están en amenaza alta. Son prioridad de inspección: el plan las pone en
            «Vigilar y controlar la ocupación». Toque una para abrir su ficha.</p>
          <table className="tabla">
            <thead><tr><th>Inmueble</th><th>Zona</th><th>Amenaza</th><th>Personas</th><th>Riesgo</th></tr></thead>
            <tbody>
              {sinVisita.slice(0, 40).map((n) => (
                <tr key={n.id} className={n.nivel_amenaza === "alta" ? "fila-critica" : ""}>
                  <td><button className="enlace" onClick={() => onAbrir(n.id)}>{n.id}</button>
                    <small className="regla">{n.barrio} · {n.tipo_ocupacion ?? "ocupación sin dato"}</small></td>
                  <td>{n.zona}<small className="regla">{NOMBRE_TIPO[n.tipo]}</small></td>
                  <td>{n.nivel_amenaza}</td>
                  <td className="num">{num(n.personas)}</td>
                  <td><Chip nivel={n.nivel as Nivel} puntaje={n.puntaje} /></td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Visitas de campo registradas</h3>
          {visitas.length === 0 ? (
            <p className="nota">Todavía no hay visitas. Se registran desde la ficha de un inmueble («Registrar visita de
              campo»); al guardar, el puntaje se recalcula con lo observado.</p>
          ) : (
            <table className="tabla">
              <thead><tr><th>Fecha</th><th>Inmueble</th><th>Observado</th><th>Antes</th></tr></thead>
              <tbody>
                {visitas.map((v) => (
                  <tr key={v.id}>
                    <td>{fechaHora(v.creada_en)}</td>
                    <td><button className="enlace" onClick={() => onAbrir(v.id_inmueble)}>{v.id_inmueble}</button></td>
                    <td>{[v.estado_estructural, v.material, v.muro_contencion === null ? null : v.muro_contencion
                      ? "con muro" : "sin muro", ...v.senales].filter(Boolean).join(" · ") || "—"}</td>
                    <td><Chip nivel={v.nivel_antes} puntaje={v.puntaje_antes} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      {modelo && <Supuestos m={modelo} />}
    </div>
  );
}
