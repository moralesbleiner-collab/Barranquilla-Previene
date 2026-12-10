import { BotonCerrar } from "./cierre";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import { api, fechaHora } from "../api";
import { NOMBRE_TIPO, type Bandeja, type EstadoReporte, type Reporte } from "../tipos";
import { categoriaDe, svgIcono, type Categoria } from "./categoriasReporte";
import Desplegable from "./Desplegable";
import { volarA } from "./Mapa";

const ORDEN_ESTADOS: EstadoReporte[] = ["recibido", "en_revision", "atendido", "descartado"];
const POR = { persona: "la persona", qvac: "QVAC", palabras_clave: "palabras clave" } as Record<string, string>;
/** Activos (titilan en el mapa): aún nadie confirmó en campo. */
/** Activo = vigente: la regla del servidor (estado y ventana de horas) con la que el motor de rutas penaliza las vías. */
export const activo = (r: Reporte) => r.vigente ?? (r.estado === "recibido" || r.estado === "en_revision");

/** «inundacion:alta» → «Inundación alta». */
const amenazaTxt = (a: string[]) => a.map((x) => {
  const [t, n] = x.split(":");
  return `${NOMBRE_TIPO[t as keyof typeof NOMBRE_TIPO] ?? t} ${n ?? ""}`.trim();
}).join(", ");

/** Lo que escribió la persona, sin el nombre de la categoría que ya se muestra aparte. */
function detalleEscrito(r: Reporte, c: Categoria): string | null {
  const d = r.descripcion.trim();
  if (!d.toLowerCase().startsWith(c.nombre.toLowerCase())) return d;
  const resto = d.slice(c.nombre.length).replace(/^[.\s]+/, "").trim();
  return !resto || resto === "(reporte rápido desde el mapa)" ? null : resto;
}

function IconoCategoria({ c, tam = 16 }: { c: Categoria; tam?: number }) {
  return (
    <span className="icono-cat" style={{ "--g1": c.gota[0], "--g2": c.gota[1] } as CSSProperties}
      dangerouslySetInnerHTML={{ __html: svgIcono(c, tam) }} />
  );
}

/** Fotos de un reporte: se piden solo al abrirlo (cada vista queda en la bitácora). Clic para verla en grande. */
function FotosReporte({ codigo, n }: { codigo: string; n: number }) {
  const [urls, setUrls] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    const hechas: string[] = [];
    Promise.all(Array.from({ length: n }, (_, i) => api.fotoReporte(codigo, i + 1)))
      .then((u) => { hechas.push(...u); if (vivo) setUrls(u); })
      .catch((x) => vivo && setError(String(x.message ?? x)));
    return () => {
      vivo = false;
      hechas.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [codigo, n]);
  if (error) return <p className="nota error-suave">No se pudieron cargar las fotos: {error}</p>;
  if (!urls.length) return <p className="nota">Cargando fotos…</p>;
  return (
    <div className="fotos-bandeja" onClick={(e) => e.stopPropagation()}>
      {urls.map((u, i) => (
        <a key={u} href={u} target="_blank" rel="noreferrer" title="Abrir en grande">
          <img src={u} alt={`Foto ${i + 1} del reporte ${codigo}`} />
        </a>
      ))}
      <p className="nota">Sin metadatos (ubicación, celular). La vista quedó en la bitácora.</p>
    </div>
  );
}

/** Bandeja de reportes ciudadanos: la oficina los revisa y cambia su estado. */
export function BandejaReportes({ bandeja, sel, onSel, onCambio, onCerrar }: {
  bandeja: Bandeja;
  sel: string | null;
  onSel: (codigo: string) => void;
  onCambio: (r: Reporte) => void;
  onCerrar: () => void;
}) {
  const [filtro, setFiltro] = useState<EstadoReporte | "todos">("todos");
  const [error, setError] = useState<string | null>(null);
  const lista = bandeja.reportes.filter((r) => filtro === "todos" || r.estado === filtro);
  const sectores = Object.entries(bandeja.por_sector).sort((a, b) => b[1] - a[1]);
  const cambiar = (codigo: string, estado: EstadoReporte) => {
    setError(null);
    api.cambiarEstado(codigo, estado).then(onCambio).catch((x) => setError(String(x.message ?? x)));
  };
  return (
    <div>
      <div className="detalle-cab">
        <div>
          <h2>Reportes ciudadanos</h2>
          <p className="nota">Llegan desde la vista ciudadana, sin nombre ni teléfono. Los nuevos aparecen solos.</p>
        </div>
        <BotonCerrar onClick={onCerrar} etiqueta="Cerrar reportes" />
      </div>

      <div className="segmentado filtros-estado" role="group" aria-label="Filtrar por estado">
        <button className={filtro === "todos" ? "activo" : ""} onClick={() => setFiltro("todos")}>
          Todos ({bandeja.reportes.length})
        </button>
        {ORDEN_ESTADOS.map((e) => (
          <button key={e} className={filtro === e ? "activo" : ""} onClick={() => setFiltro(e)}>
            {bandeja.estados[e]} ({bandeja.por_estado[e]})
          </button>
        ))}
      </div>

      {sectores.length > 0 && (
        <>
          <h4>Por sector</h4>
          <ul className="por-sector">
            {sectores.map(([s, n]) => <li key={s}><span>{s}</span><b>{n}</b></li>)}
          </ul>
        </>
      )}

      {error && <p className="nota error-suave">{error}</p>}
      {lista.length === 0 && <p className="nota">No hay reportes {filtro === "todos" ? "todavía" : "en este estado"}.</p>}
      <ul className="reportes">
        {lista.map((r) => {
          const c = categoriaDe(r);
          return (
            <li key={r.codigo} className={`reporte${r.codigo === sel ? " sel" : ""}`} onClick={() => onSel(r.codigo)}>
              <div className="reporte-cab">
                <IconoCategoria c={c} tam={14} />
                <b>{c.nombre}</b>
                {r.urgente && <span className="chip-urgente">Posible emergencia</span>}
                {r.fotos > 0 && <span className="chip-fotos">{r.fotos === 1 ? "1 foto" : `${r.fotos} fotos`}</span>}
                <span className="nota">{fechaHora(r.creado_en)}</span>
              </div>
              <div className="reporte-tipo nota">{r.codigo} · {r.barrio ?? r.sector ?? "Fuera de los sectores del plan"}</div>
              <p>{detalleEscrito(r, c) ?? <span className="nota">Reporte rápido, sin detalle escrito.</span>}</p>
              {r.fotos > 0 && r.codigo === sel && <FotosReporte codigo={r.codigo} n={r.fotos} />}
              {r.fotos > 0 && r.codigo !== sel && <p className="nota">Toca el reporte para ver las fotos.</p>}
              <div className="reporte-pie">
                <span className="nota">clasificado por {POR[r.tipo_elegido_por] ?? r.tipo_elegido_por}
                  {r.amenazas.length > 0 && ` · amenaza ${amenazaTxt(r.amenazas).toLowerCase()}`}</span>
                <Desplegable compacto value={r.estado} onChange={(v) => cambiar(r.codigo, v as EstadoReporte)} ariaLabel="Estado"
                  options={ORDEN_ESTADOS.map((e) => ({ value: e, label: bandeja.estados[e] }))} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Ficha de un reporte: categoría, hora, barrio y zona, lo que escribió la persona y acciones rápidas. */
export function FichaReporte({ r, bandeja, onCambio, onVolver }: {
  r: Reporte;
  bandeja: Bandeja;
  onCambio: () => void;
  onVolver: () => void;
}) {
  const c = categoriaDe(r);
  const detalle = detalleEscrito(r, c);
  const zonaDe = (id: string | null) => bandeja.zonas.find((z) => z.id === id);
  const sector = zonaDe(r.sector);
  const vinculada = zonaDe(r.zona_vinculada);
  const [zona, setZona] = useState(r.zona_vinculada ?? r.sector ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setZona(r.zona_vinculada ?? r.sector ?? ""), [r.codigo, r.zona_vinculada, r.sector]);

  const hacer = (p: Promise<unknown>) => {
    setOcupado(true);
    setError(null);
    p.then(onCambio).catch((x) => setError(String(x.message ?? x))).finally(() => setOcupado(false));
  };
  const estado = (e: EstadoReporte) => hacer(api.cambiarEstado(r.codigo, e));

  return (
    <div className="ficha-reporte">
      <button className="volver" onClick={onVolver}>‹ Reportes</button>
      <div className="fr-cab">
        <span className={`fr-gota${activo(r) ? " viva" : ""}`} style={{ "--g1": c.gota[0], "--g2": c.gota[1] } as CSSProperties}>
          <span dangerouslySetInnerHTML={{ __html: svgIcono(c, 22) }} />
        </span>
        <div>
          <h2>{c.nombre}</h2>
          <p className="nota">{r.codigo} · <span className={`estado-rep er-${r.estado}`}>{r.nombre_estado}</span></p>
        </div>
      </div>
      {r.urgente && <p className="chip-urgente fr-urgente">Posible emergencia: confirmar con la línea 123</p>}

      <dl className="fr-datos">
        <div><dt>Hora del reporte</dt><dd>{fechaHora(r.creado_en)}</dd></div>
        <div><dt>Barrio</dt><dd>{r.barrio ?? "Sin barrio cercano"}</dd></div>
        <div><dt>Zona</dt><dd>{sector ? `${sector.id} · ${sector.nombre}` : "Fuera de las zonas del plan"}
          {r.amenazas.length > 0 && <small>Amenaza: {amenazaTxt(r.amenazas).toLowerCase()}</small>}</dd></div>
      </dl>

      <section className="fr-descripcion">
        <h4>Lo que escribió la persona</h4>
        {detalle ? <p>«{detalle}»</p> : <p className="nota">Reporte rápido: solo tocó la categoría en el mapa.</p>}
        <p className="nota">Clasificado por {POR[r.tipo_elegido_por] ?? r.tipo_elegido_por}
          {r.datos_retirados > 0 && ` · se retiraron ${r.datos_retirados} dato(s) personal(es)`}</p>
      </section>

      <div className="fr-acciones">
        {r.estado === "recibido" && (
          <button className="pildora pildora-clara" disabled={ocupado} onClick={() => estado("en_revision")}>Validar en campo</button>
        )}
        {r.estado === "en_revision" && (
          <button className="pildora pildora-clara" disabled={ocupado} onClick={() => estado("atendido")}>Marcar como verificado</button>
        )}
        {(r.estado === "atendido" || r.estado === "descartado") && (
          <button className="pildora" disabled={ocupado} onClick={() => estado("en_revision")}>Reabrir</button>
        )}
        {r.estado !== "descartado" && r.estado !== "atendido" && (
          <button className="pildora" disabled={ocupado} onClick={() => estado("descartado")}>Descartar</button>
        )}
      </div>
      {r.estado === "en_revision" && <p className="nota">Un equipo debe confirmarlo en campo; al verificarlo deja de titilar.</p>}

      <section className="fr-vincular">
        <h4>Vincular a zona de amenaza</h4>
        {vinculada && <p className="fr-vinculo">Vinculado a <b>{vinculada.id} · {vinculada.nombre}</b> ({NOMBRE_TIPO[vinculada.tipo]})</p>}
        <div className="fr-vincular-fila">
          <Desplegable value={zona} onChange={setZona} ariaLabel="Zona de amenaza" placeholder="Elegir zona…"
            options={bandeja.zonas.map((z) => ({ value: z.id, label: `${z.id} · ${z.nombre}`,
              sub: `${NOMBRE_TIPO[z.tipo]}${z.id === r.sector ? " · el reporte está aquí" : ""}` }))} />
          <button className="pildora" disabled={ocupado || !zona || zona === r.zona_vinculada}
            onClick={() => hacer(api.vincularZona(r.codigo, zona))}>Vincular</button>
          {vinculada && <button className="pildora" disabled={ocupado}
            onClick={() => hacer(api.vincularZona(r.codigo, null))}>Quitar</button>}
        </div>
      </section>
      {error && <p className="nota error-suave">{error}</p>}
    </div>
  );
}

const CHECK = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" '
  + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

export function htmlGota(r: Reporte, nueva: boolean) {
  const c = categoriaDe(r);
  const clases = ["gota", `g-${r.estado}`, activo(r) ? "viva" : "", r.urgente ? "urgente" : "", nueva ? "nueva" : ""]
    .filter(Boolean).join(" ");
  return `<div class="${clases}" style="--g1:${c.gota[0]};--g2:${c.gota[1]}">`
    + (activo(r) ? '<span class="gota-halo"></span>' : "")
    + '<span class="gota-cuerpo"></span>'
    + `<span class="gota-icono">${svgIcono(c, 16)}</span>`
    + (r.estado === "atendido" ? `<span class="gota-check">${CHECK}</span>` : "")
    + "</div>";
}

/** Reportes en el mapa: gotas con el ícono de la categoría; las activas titilan. */
export function CapaReportes({ reportes, sel, onSel }: {
  reportes: Reporte[];
  sel: string | null;
  onSel: (codigo: string) => void;
}) {
  const mapa = useMap();
  const alTocar = useRef(onSel);
  alTocar.current = onSel;
  const marcadores = useRef(new Map<string, { m: L.Marker; base: number }>());
  const vistos = useRef<Set<string> | null>(null);

  useEffect(() => {
    const primera = vistos.current === null;
    const conocidos = vistos.current ?? new Set<string>();
    const grupo = L.layerGroup();
    marcadores.current = new Map();
    for (const r of reportes) {
      const c = categoriaDe(r);
      const base = activo(r) ? 600 : 400;
      const m = L.marker([r.lat, r.lon], {
        icon: L.divIcon({ className: "gota-marcador", html: htmlGota(r, !primera && !conocidos.has(r.codigo)),
          iconSize: [36, 44], iconAnchor: [18, 44], tooltipAnchor: [0, -40] }),
        zIndexOffset: base,
        title: `${c.nombre} · ${r.codigo} · ${r.nombre_estado}`,
        alt: `${c.nombre}, ${r.nombre_estado}`,
      });
      m.bindTooltip(`<b>${c.nombre}</b> · ${r.codigo}<br>${r.nombre_estado}${r.urgente ? " · posible emergencia" : ""}`,
        { direction: "top" });
      m.on("click", () => alTocar.current(r.codigo));
      grupo.addLayer(m);
      marcadores.current.set(r.codigo, { m, base });
      conocidos.add(r.codigo);
    }
    vistos.current = conocidos;
    grupo.addTo(mapa);
    return () => {
      grupo.remove();
    };
  }, [mapa, reportes]);

  // Selección: escala la gota sin volver a crear los marcadores (la animación no se reinicia).
  useEffect(() => {
    for (const [codigo, { m, base }] of marcadores.current) {
      const es = codigo === sel;
      m.getElement()?.querySelector(".gota")?.classList.toggle("sel", es);
      m.setZIndexOffset(es ? 1000 : base);
    }
  }, [sel, reportes]);

  useEffect(() => {
    const r = reportes.find((x) => x.codigo === sel);
    if (r) volarA(mapa, [r.lat, r.lon], Math.max(mapa.getZoom(), 16), 0.6);
  }, [mapa, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
