import { useEffect, useRef, useState } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import { api, fechaHora } from "../api";
import type { Bandeja, EstadoReporte, Reporte } from "../tipos";

const ORDEN_ESTADOS: EstadoReporte[] = ["recibido", "en_revision", "atendido", "descartado"];
const POR = { persona: "la persona", qvac: "QVAC", palabras_clave: "palabras clave" } as Record<string, string>;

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
          <p className="nota">Llegan desde la vista ciudadana, sin nombre ni teléfono.</p>
        </div>
        <button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button>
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
        {lista.map((r) => (
          <li key={r.codigo} className={`reporte${r.codigo === sel ? " sel" : ""}`} onClick={() => onSel(r.codigo)}>
            <div className="reporte-cab">
              <b>{r.codigo}</b>
              {r.urgente && <span className="chip-urgente">Posible emergencia</span>}
              {r.fotos > 0 && <span className="chip-fotos">{r.fotos === 1 ? "1 foto" : `${r.fotos} fotos`}</span>}
              <span className="nota">{fechaHora(r.creado_en)}</span>
            </div>
            <div className="reporte-tipo">{r.nombre_tipo}
              <span className="nota"> · clasificado por {POR[r.tipo_elegido_por] ?? r.tipo_elegido_por}</span>
            </div>
            <p>{r.descripcion}</p>
            {r.fotos > 0 && r.codigo === sel && <FotosReporte codigo={r.codigo} n={r.fotos} />}
            {r.fotos > 0 && r.codigo !== sel && <p className="nota">Toca el reporte para ver las fotos.</p>}
            <div className="reporte-pie">
              <span className="nota">{r.sector ?? "Fuera de los sectores del plan"}
                {r.amenazas.length > 0 && ` · amenaza ${r.amenazas.map((a) => a.replace(":", " ")).join(", ")}`}</span>
              <select value={r.estado} onClick={(e) => e.stopPropagation()}
                onChange={(e) => cambiar(r.codigo, e.target.value as EstadoReporte)} aria-label="Estado">
                {ORDEN_ESTADOS.map((e) => <option key={e} value={e}>{bandeja.estados[e]}</option>)}
              </select>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Reportes en el mapa: rombos oscuros (forma distinta de los círculos de riesgo). */
export function CapaReportes({ reportes, sel, onSel }: {
  reportes: Reporte[];
  sel: string | null;
  onSel: (codigo: string) => void;
}) {
  const mapa = useMap();
  const alTocar = useRef(onSel);
  alTocar.current = onSel;
  useEffect(() => {
    const grupo = L.layerGroup();
    for (const r of reportes) {
      const clases = ["rombo-reporte", r.urgente ? "urgente" : "", r.codigo === sel ? "sel" : "",
        r.estado === "atendido" || r.estado === "descartado" ? "cerrado" : ""].join(" ");
      const m = L.marker([r.lat, r.lon], {
        icon: L.divIcon({ className: "", html: `<span class="${clases}"></span>`, iconSize: [18, 18], iconAnchor: [9, 9] }),
        zIndexOffset: r.codigo === sel ? 1000 : 500,
        keyboard: false,
      });
      m.bindTooltip(`<b>${r.codigo}</b> · ${r.nombre_tipo}<br>${r.nombre_estado}`, { direction: "top", offset: [0, -8] });
      m.on("click", () => alTocar.current(r.codigo));
      grupo.addLayer(m);
    }
    grupo.addTo(mapa);
    return () => {
      grupo.remove();
    };
  }, [mapa, reportes, sel]);
  useEffect(() => {
    const r = reportes.find((x) => x.codigo === sel);
    if (r) mapa.flyTo([r.lat, r.lon], Math.max(mapa.getZoom(), 16), { duration: 0.5 });
  }, [mapa, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
