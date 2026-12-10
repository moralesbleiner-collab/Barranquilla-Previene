/** Despacho de una alerta de emergencia (nivel 2) desde «Alertas por lluvia» o «Plan por zona».
 *
 * Dos pasos dentro del mismo modal (botón × y Escape):
 * 1. Vista previa: el texto exacto del SMS (ASCII, ≤ 145 caracteres), el refugio del SafeRoutingEngine, cuántos hogares
 *    autorizaron (Ley 1581) y si Vonage está configurado. No se envía nada hasta tocar «Enviar alerta».
 * 2. Resultado: el SMS real al número de prueba (con su message-id de Vonage) y los hogares del dataset en modo
 *    simulado auditado. Todo queda en Auditoría. */
import { useEffect, useRef, useState } from "react";
import { api, num } from "../api";
import { Modal } from "./planComunes";
import type { ResultadoDespacho, VistaPreviaAlerta } from "../tipos";
import "./alertas.css";

const NIVEL_RIESGO: Record<string, string> = { critico: "Crítico", alto: "Alto", medio: "Medio", bajo: "Bajo" };
const plural = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;

function Sms({ texto, caracteres, maximo }: { texto: string; caracteres: number; maximo: number }) {
  return (
    <figure className="da-sms">
      <figcaption>Texto del SMS <span className={caracteres <= maximo ? "da-ok" : "da-mal"}>{caracteres}/{maximo} caracteres · ASCII</span></figcaption>
      <blockquote>{texto}</blockquote>
    </figure>
  );
}

export function DespachoAlerta({ zona, mm = null, onCerrar, onEnviado }: {
  zona: string; mm?: number | null; onCerrar: () => void; onEnviado?: (r: ResultadoDespacho) => void;
}) {
  const [vista, setVista] = useState<VistaPreviaAlerta | null>(null);
  const [res, setRes] = useState<ResultadoDespacho | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [smsReal, setSmsReal] = useState(true);
  const enviarRef = useRef<HTMLButtonElement>(null);
  const origen = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);

  useEffect(() => {
    api.vistaPreviaAlerta(zona, mm).then(setVista).catch((e) => setError(String(e.message ?? e)));
  }, [zona, mm]);
  useEffect(() => { if (vista && !res) enviarRef.current?.focus(); }, [vista, res]);

  const cerrar = () => { onCerrar(); setTimeout(() => origen.current?.focus(), 0); };
  const enviar = () => {
    setEnviando(true);
    setError(null);
    api.despacharAlerta(zona, { mm, sms_real: smsReal }).then((r) => { setRes(r); onEnviado?.(r); })
      .catch((e) => setError(String(e.message ?? e))).finally(() => setEnviando(false));
  };
  const cfg = (res ?? vista)?.sms_config;
  const real = cfg?.modo === "real";

  return (
    <Modal titulo={res ? `Alerta enviada · ${zona}` : `Enviar alerta de emergencia · ${zona}`} onCerrar={cerrar} ancho>
      {!vista && !error && <p className="nota">Preparando la vista previa…</p>}
      {error && <p className="error-suave" role="alert">No se pudo completar: {error}</p>}

      {vista && !res && (
        <div className="da-cuerpo">
          <p className="da-zona"><b>{vista.zona.nombre}</b> · nivel 2, emergencia{mm != null && vista.zona.umbral_mm_h
            ? ` · ${num(mm, 1)} mm/h (umbral ${vista.zona.umbral_mm_h})` : ""}</p>
          <Sms {...vista.sms} />
          <dl className="da-cifras">
            <div><dt>Hogares que autorizaron</dt><dd>{num(vista.elegibles)}</dd></div>
            <div><dt>Sin autorización (solo alerta general)</dt><dd>{num(vista.excluidos_sin_consentimiento)}</dd></div>
            <div><dt>Refugio recomendado</dt><dd className="da-texto">{vista.refugio?.nombre ?? "Sin dato"}
              {vista.refugio?.distancia_m != null && <small> · {num(vista.refugio.distancia_m)} m del centro de la zona</small>}</dd></div>
          </dl>
          {Object.keys(vista.por_nivel).length > 0 && (
            <p className="nota">Orden de envío: {["critico", "alto", "medio", "bajo"].filter((k) => vista.por_nivel[k])
              .map((k) => `${NIVEL_RIESGO[k]} ${num(vista.por_nivel[k])}`).join(" · ")}.</p>
          )}
          <div className={`da-canal ${real ? "real" : "sim"}`}>
            {real ? (
              <label className="da-check">
                <input type="checkbox" checked={smsReal} onChange={(e) => setSmsReal(e.target.checked)} />
                <span>Enviar <b>1 SMS real</b> por Vonage al número de prueba <b>{cfg?.destino_prueba}</b>. Los{" "}
                  {num(vista.elegibles)} hogares del dataset quedan como envíos simulados y auditados.</span>
              </label>
            ) : (
              <p><b>Modo simulado.</b> {cfg?.credenciales ? "Falta VONAGE_TEST_PHONE" : "Vonage no tiene credenciales"} en
                backend/.env: ningún SMS sale del servidor; los {num(vista.elegibles)} envíos quedan simulados y auditados.</p>
            )}
          </div>
          <p className="nota">También sale la alerta en la app y por push a los celulares suscritos cerca de la zona.</p>
          <div className="da-acciones">
            <button type="button" className="pildora" onClick={cerrar}>Cancelar</button>
            <button ref={enviarRef} type="button" className="btn-principal" onClick={enviar} disabled={enviando}>
              {enviando ? "Enviando…" : real && smsReal ? "Enviar alerta (SMS real + simulados)" : "Enviar alerta (simulada)"}</button>
          </div>
        </div>
      )}

      {res && (
        <div className="da-cuerpo" aria-live="polite">
          <ul className="da-resultado">
            {res.enviados_reales_vonage.map((r) => (
              <li key={r.destino} className="ok"><b>SMS real enviado a {r.destino}</b>
                {r.message_id && <small> · Vonage message-id {r.message_id}</small>}</li>
            ))}
            <li><b>{plural(res.enviados_simulados_dataset, "hogar notificado", "hogares notificados")}</b> en modo simulado,
              todos con autorización (Ley 1581){res.por_nivel && Object.keys(res.por_nivel).length > 0 && <> · {["critico", "alto", "medio", "bajo"]
                .filter((k) => res.por_nivel?.[k]).map((k) => `${NIVEL_RIESGO[k]} ${num(res.por_nivel![k])}`).join(", ")}</>}</li>
            <li>{plural(res.excluidos_sin_consentimiento, "hogar sin autorización", "hogares sin autorización")}: solo la alerta general de la zona.</li>
            {res.omitidos_por_enfriamiento > 0 && <li>{plural(res.omitidos_por_enfriamiento, "número", "números")} en espera
              (ya recibieron un SMS automático de esta zona hace menos de 120 minutos).</li>}
            <li>Push y bandeja de la app: {res.push.suscripciones ? plural(res.push.suscripciones, "celular suscrito", "celulares suscritos")
              : "ningún celular suscrito cerca"}; la alerta queda visible en la app.</li>
          </ul>
          {res.notas?.map((n) => <p key={n} className="nota da-aviso">{n}</p>)}
          {res.sms && <Sms {...res.sms} />}
          {res.telefonos_muestra && res.telefonos_muestra.length > 0 && (
            <p className="nota">Teléfonos (enmascarados): {res.telefonos_muestra.join(", ")}
              {res.enviados_simulados_dataset > res.telefonos_muestra.length ? "…" : ""}</p>
          )}
          <p className="nota">Registrado en Auditoría · {res.nombre_disparo}.</p>
          <div className="da-acciones"><button type="button" className="btn-principal" onClick={cerrar}>Listo</button></div>
        </div>
      )}
    </Modal>
  );
}
