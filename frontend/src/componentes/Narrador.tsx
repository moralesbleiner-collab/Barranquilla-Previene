import { useEffect, useState } from "react";
import type { EstadoQvac, Mensajes, Narracion as TNarracion } from "../tipos";
import { api, num } from "../api";

/** Texto con los marcadores [entre corchetes] resaltados: son lo que la entidad debe llenar. */
function ConMarcadores({ texto }: { texto: string }) {
  const partes = texto.split(/(\[[^\]]+\])/g);
  return <>{partes.map((p, i) => (p.startsWith("[") ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>))}</>;
}

function Origen({ n }: { n: TNarracion }) {
  const [verBase, setVerBase] = useState(false);
  if (n.generado_por === "qvac") {
    return (
      <div className="origen">
        <span className="chip-qvac">QVAC · local</span>
        Redactado en este equipo en {num(n.latencia_s ?? 0, 1)} s a partir de los datos.{" "}
        <button className="enlace" onClick={() => setVerBase(!verBase)}>{verBase ? "Ocultar" : "Ver"} texto base</button>
        {verBase && <p className="texto-base">{n.base}</p>}
      </div>
    );
  }
  return (
    <div className="origen">
      <span className="chip-base">Texto base</span>
      {n.motivo?.startsWith("texto de QVAC rechazado")
        ? "QVAC propuso un texto que no pasó la verificación de datos; se muestra el texto calculado."
        : `QVAC no está disponible (${n.motivo ?? "sin motivo"}); se muestra el texto calculado.`}
    </div>
  );
}

function Copiar({ texto }: { texto: string }) {
  const [hecho, setHecho] = useState(false);
  return (
    <button className="btn-mini" onClick={() => navigator.clipboard?.writeText(texto).then(() => {
      setHecho(true);
      setTimeout(() => setHecho(false), 1500);
    })}>
      {hecho ? "Copiado" : "Copiar"}
    </button>
  );
}

/** Botón que pide una narración y la muestra con su origen. Se reinicia cuando cambia `clave`. */
export function Narracion({ clave, pedir, etiqueta, titulo, auto }: {
  auto?: boolean;
  clave: string;
  pedir: () => Promise<TNarracion>;
  etiqueta: string;
  titulo: string;
}) {
  const [n, setN] = useState<TNarracion | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setN(null);
    setError(null);
  }, [clave]);
  const leer = () => {
    setCargando(true);
    setError(null);
    pedir().then(setN).catch((e) => setError(String(e))).finally(() => setCargando(false));
  };
  // `auto`: pide la explicación al abrir (cuando ya se tocó un botón para verla).
  useEffect(() => {
    if (auto) leer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, clave]);
  return (
    <div className="narracion">
      {!n && (
        <button className="btn-narrar" onClick={leer} disabled={cargando}>
          {cargando ? "Redactando…" : etiqueta}
        </button>
      )}
      {error && <p className="nota">No se pudo redactar: {error}</p>}
      {n && (
        <div className="caja-narracion">
          <div className="caja-cab">
            <strong>{titulo}</strong>
            <Copiar texto={n.texto} />
          </div>
          <p>{n.texto}</p>
          <Origen n={n} />
        </div>
      )}
    </div>
  );
}

export function MensajesComunidad({ zona, auto }: { zona: string; auto?: boolean }) {
  const [m, setM] = useState<Mensajes | null>(null);
  const [cargando, setCargando] = useState(false);
  useEffect(() => {
    setM(null);
    // `auto`: redacta al mostrarse (ya se tocó un botón para pedirlo).
    if (auto) {
      setCargando(true);
      api.mensajes(zona).then(setM).finally(() => setCargando(false));
    }
  }, [zona, auto]);
  if (!m) {
    return (
      <button className="btn-narrar secundario" disabled={cargando}
        onClick={() => {
          setCargando(true);
          api.mensajes(zona).then(setM).finally(() => setCargando(false));
        }}>
        {cargando ? "Redactando…" : "Redactar mensajes para la comunidad"}
      </button>
    );
  }
  return (
    <div className="caja-narracion">
      <div className="caja-cab"><strong>Mensajes para la comunidad</strong></div>
      <p className="nota">{m.aviso}</p>
      <h4>SMS · {m.sms.caracteres}/160 caracteres</h4>
      <div className="mensaje">
        <p><ConMarcadores texto={m.sms.texto} /></p>
        <Copiar texto={m.sms.texto} />
      </div>
      {m.sms.caracteres > 160 && <p className="nota alerta">Pasa de 160 caracteres: acórtalo antes de enviarlo.</p>}
      <Origen n={m.sms} />
      <h4>Perifoneo o nota de voz</h4>
      <div className="mensaje">
        <p><ConMarcadores texto={m.voz.texto} /></p>
        <Copiar texto={m.voz.texto} />
      </div>
      <Origen n={m.voz} />
    </div>
  );
}

export function EstadoQVAC() {
  const [q, setQ] = useState<EstadoQvac | null>(null);
  useEffect(() => {
    let vivo = true;
    let t: ReturnType<typeof setTimeout>;
    const mirar = () =>
      api.qvac().then((r) => {
        if (!vivo) return;
        setQ(r);
        if (r.estado === "cargando" || r.estado === "sin_iniciar") t = setTimeout(mirar, 3000);
      }).catch(() => undefined);
    mirar();
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, []);
  if (!q) return null;
  const texto = {
    listo: "QVAC listo",
    cargando: `QVAC cargando${q.progreso_descarga ? ` ${num(q.progreso_descarga)} %` : ""}`,
    sin_iniciar: "QVAC sin iniciar",
    error: "QVAC no disponible",
    deshabilitado: "QVAC apagado",
  }[q.estado];
  return (
    <div className={`estado-qvac e-${q.estado}`}
      title={`IA local (${q.modelo}). Redacta textos a partir de los datos calculados; no calcula riesgo ni elige medidas. Los datos de hogares no salen de este equipo.${q.error ? ` Error: ${q.error}` : ""}`}>
      <i />
      {texto}
    </div>
  );
}
