/** Pantalla principal al estilo de una app del tiempo: el aviso del lugar elegido en grande y, debajo, tarjetas. */
import { useState } from "react";
import { api, fechaHora, hora } from "../api";
import { Narracion } from "../componentes/Narrador";
import type { Aviso, EstadoAviso, Evaluacion, HoraLluvia, LugarGuardado } from "../tipos";
import { NOMBRE_TIPO } from "../tipos";

export function Icono({ estado, tam = 56 }: { estado: EstadoAviso | "vacio"; tam?: number }) {
  const comun = { width: tam, height: tam, viewBox: "0 0 48 48", fill: "none", stroke: "currentColor",
    strokeWidth: 3, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (estado) {
    case "verde": // escudo con visto bueno
      return <svg {...comun}><path d="M24 5 9 11v11c0 10 6.5 17.5 15 21 8.5-3.5 15-11 15-21V11z" /><path d="m17 24 5 5 9-10" /></svg>;
    case "amarillo": // ojo: infórmate
      return <svg {...comun}><path d="M4 24s7-12 20-12 20 12 20 12-7 12-20 12S4 24 4 24z" /><circle cx="24" cy="24" r="5" /></svg>;
    case "naranja": // triángulo de advertencia
      return <svg {...comun}><path d="M24 6 3 42h42z" /><path d="M24 19v10M24 35v.5" /></svg>;
    case "rojo": // sirena
      return <svg {...comun}><path d="M13 38V26a11 11 0 0 1 22 0v12" /><path d="M8 38h32M24 5v5M8 13l3.5 3.5M40 13l-3.5 3.5" /></svg>;
    case "gris": // nube con signo de pregunta
      return <svg {...comun}><path d="M14 36h20a8 8 0 0 0 1-16 11 11 0 0 0-21 2 7 7 0 0 0 0 14z" /><path d="M21 24a3 3 0 1 1 4 3v2M25 32v.5" /></svg>;
    default: // ondas de agua (logo)
      return <svg {...comun}><path d="M6 18c4-3.5 8-3.5 12 0s8 3.5 12 0 8-3.5 12 0M6 30c4-3.5 8-3.5 12 0s8 3.5 12 0 8-3.5 12 0" /></svg>;
  }
}

const NOMBRE_COLOR: Record<EstadoAviso, string> = {
  verde: "Verde", amarillo: "Amarillo", naranja: "Naranja", rojo: "Rojo", gris: "Gris",
};

export function SelectorLugares({ lugares, sel, avisos, onSel, onAgregar }: {
  lugares: LugarGuardado[];
  sel: string | null;
  avisos: Aviso[];
  onSel: (id: string) => void;
  onAgregar: () => void;
}) {
  return (
    <nav className="selector-lugares" aria-label="Mis lugares">
      {lugares.map((l) => {
        const a = avisos.find((x) => x.id === l.id);
        return (
          <button key={l.id} className={l.id === sel ? "activo" : ""} onClick={() => onSel(l.id)}
            aria-current={l.id === sel}>
            {l.nombre}
            {a && a.estado !== "verde" && <span className={`mini-estado e-${a.estado}`}>{NOMBRE_COLOR[a.estado]}</span>}
          </button>
        );
      })}
      <button className="agregar" onClick={onAgregar} aria-label="Agregar un lugar">＋ Lugar</button>
    </nav>
  );
}

export function Heroe({ a, evaluacion }: { a: Aviso; evaluacion: Evaluacion }) {
  return (
    <section className="heroe" aria-live="polite">
      <div className="heroe-lugar">{a.nombre}</div>
      {a.arroyo && <div className="heroe-sub">Cerca del {a.arroyo.nombre}</div>}
      <div className="heroe-icono"><Icono estado={a.estado} tam={64} /></div>
      <div className="heroe-color">{a.color}</div>
      <div className="heroe-titulo">{a.titulo}</div>
      <p className="heroe-motivo">{a.motivo}</p>
      {a.ventana && <p className="heroe-ventana">Según el pronóstico, {a.ventana.texto}</p>}
      <div className="heroe-marcas">
        {evaluacion.escenario
          ? <span className="marca-sim">SIMULACIÓN · {evaluacion.escenario.nombre}</span>
          : <span className="marca-demo">Pronóstico real · reglas de demostración sin validar</span>}
      </div>
    </section>
  );
}

function Barras({ horas }: { horas: HoraLluvia[] }) {
  const max = Math.max(10, ...horas.map((h) => h.mm));
  return (
    <div className="horas" role="list">
      {horas.map((h, i) => (
        <div key={h.hora} className="hora" role="listitem"
          aria-label={`${i === 0 ? "Ahora" : hora(h.hora)}: ${h.mm.toLocaleString("es-CO")} milímetros`}>
          <span className="hora-et">{i === 0 ? "Ahora" : hora(h.hora)}</span>
          <span className="hora-pista"><span className="hora-barra" style={{ height: `${(h.mm / max) * 100}%` }} /></span>
          <span className="hora-mm">{h.mm > 0 ? h.mm.toLocaleString("es-CO", { maximumFractionDigits: 1 }) : "–"}</span>
          {h.prob !== null && <span className="hora-prob">{h.prob}%</span>}
        </div>
      ))}
    </div>
  );
}

export function TarjetaLluvia({ a }: { a: Aviso }) {
  const hayArriba = !!a.lluvia?.aguas_arriba;
  const [ver, setVer] = useState<"lugar" | "aguas_arriba">("lugar");
  const serie = (ver === "aguas_arriba" ? a.lluvia?.aguas_arriba : a.lluvia?.lugar) ?? null;
  return (
    <section className="tarjeta-clima">
      <header className="tc-cab">
        <h3>Lluvia prevista · próximas 24 h</h3>
        {hayArriba && (
          <div className="mini-seg" role="group" aria-label="Dónde">
            <button className={ver === "lugar" ? "activo" : ""} onClick={() => setVer("lugar")}>En tu sector</button>
            <button className={ver === "aguas_arriba" ? "activo" : ""} onClick={() => setVer("aguas_arriba")}>Aguas arriba</button>
          </div>
        )}
      </header>
      {serie && serie.length ? <Barras horas={serie} /> : <p className="tc-nota">Sin pronóstico disponible.</p>}
      <p className="tc-nota">
        Milímetros por hora y probabilidad. {ver === "aguas_arriba" && a.arroyo
          ? `Cabecera del ${a.arroyo.nombre}: el agua que cae allí baja por el cauce.`
          : "Pronóstico en una cuadrícula de unos 2 km: puede no captar aguaceros muy locales."}
      </p>
    </section>
  );
}

function Widget({ titulo, valor, detalle }: { titulo: string; valor: string; detalle?: string }) {
  return (
    <section className="widget">
      <h3>{titulo}</h3>
      <div className="widget-valor">{valor}</div>
      {detalle && <p className="widget-detalle">{detalle}</p>}
    </section>
  );
}

export function Widgets({ a }: { a: Aviso }) {
  const e = a.exposicion;
  const tipo = e?.amenaza_tipo ? NOMBRE_TIPO[e.amenaza_tipo].toLowerCase() : null;
  const exposicion = !e ? "Sin dato"
    : e.zona && tipo ? `Zona ${e.zona}: amenaza ${e.amenaza_nivel ?? ""} de ${tipo}`
      : e.amenaza_inundacion ? `Amenaza ${e.amenaza_inundacion} de inundación`
        : e.cerca_de_arroyo ? "Cerca de un arroyo" : "Sin exposición registrada";
  const detalleExp = !e ? undefined
    : `${e.umbral_mm_h ? `Alerta de la zona desde ${e.umbral_mm_h} mm en una hora. ` : ""}Zonas de amenaza: ${e.fuente_amenaza}.`;
  const ultima = a.fuentes.map((f) => f.actualizado_en).filter(Boolean).sort().at(-1);
  return (
    <div className="widgets">
      <Widget titulo="Arroyo cercano" valor={a.arroyo ? a.arroyo.nombre : "Ninguno a menos de 500 m"}
        detalle={a.arroyo ? `A ${a.arroyo.distancia_m.toLocaleString("es-CO")} m del cauce` : undefined} />
      <Widget titulo="Canalización" valor={a.arroyo ? "Desconocida" : "—"}
        detalle={a.arroyo ? `Sin verificar. OpenStreetMap lo marca como ${a.arroyo.canalizacion_osm_nombre}.` : undefined} />
      <Widget titulo="Exposición" valor={exposicion} detalle={detalleExp} />
      <Widget titulo="Actualizado" valor={ultima ? fechaHora(ultima) : "—"}
        detalle={a.fuentes.map((f) => f.nombre).join(" · ")} />
    </div>
  );
}

export function QueHacer({ a }: { a: Aviso }) {
  const [abierto, setAbierto] = useState(a.estado === "naranja" || a.estado === "rojo");
  return (
    <section className="tarjeta-clima">
      <h3>Qué hacer</h3>
      <p className="accion">{a.accion}</p>
      {a.alerta_oficial && (
        <p className="alerta-oficial">
          <b>{a.alerta_oficial.emisor}</b> · {a.alerta_oficial.texto} Alcance: {a.alerta_oficial.alcance}.
        </p>
      )}
      <button className="btn-vidrio" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>
        {abierto ? "Ocultar recomendaciones" : "Ver recomendaciones"}
      </button>
      {abierto && <ul className="recomendaciones">{a.recomendaciones.map((r) => <li key={r}>{r}</li>)}</ul>}
    </section>
  );
}

export function Explicacion({ l, a, clave }: { l: LugarGuardado; a: Aviso; clave: string }) {
  return (
    <section className="tarjeta-clima narrador-clima">
      <Narracion clave={`${clave}:${a.estado}:${a.motivo}`} pedir={() => api.explicarAviso(l)}
        etiqueta="Explícamelo fácil (QVAC)" titulo="En palabras sencillas" />
    </section>
  );
}

export function Bienvenida({ onAgregar }: { onAgregar: () => void }) {
  return (
    <section className="heroe bienvenida">
      <div className="heroe-icono"><Icono estado="vacio" tam={64} /></div>
      <div className="heroe-titulo">Anticipa, infórmate y protégete</div>
      <ol className="pasos-bienvenida">
        <li><b>Registra tus lugares:</b> tu casa, tu trabajo, el colegio.</li>
        <li><b>La app revisa</b> la lluvia prevista en tu sector y aguas arriba de los arroyos cercanos.</li>
        <li><b>Te avisa</b> si la situación cambia y te dice qué hacer.</li>
      </ol>
      <button className="btn-blanco" onClick={onAgregar}>Agregar mi primer lugar</button>
      <p className="heroe-ventana">Tus lugares se guardan solo en este celular.</p>
    </section>
  );
}
