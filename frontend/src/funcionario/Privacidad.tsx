/** Privacidad y bitácora: qué ve cada rol, cómo se cuidan los datos (Ley 1581 de 2012) y quién hizo qué. */
import { useEffect, useState } from "react";
import { api, fechaHora, num } from "../api";
import type { EntradaBitacora, RegistroNotificacion } from "../tipos";

const ACCESO: { dato: string; publico: string; funcionario: string }[] = [
  { dato: "Mapa de amenazas y cauces", publico: "Sí", funcionario: "Sí" },
  { dato: "Plan por zona (medida, orden, costo, meta)", publico: "Sí, agregado", funcionario: "Sí, con inmuebles" },
  { dato: "Conteos por nivel en zona o barrio", publico: "Sí; de 1 a 4 se muestra «<5»", funcionario: "Exactos" },
  { dato: "Inmueble: puntaje, factores y posición", publico: "No", funcionario: "Sí" },
  { dato: "Hogares: personas, menores, mayores, discapacidad", publico: "No", funcionario: "Sí, sin nombres" },
  { dato: "SISBÉN y tenencia", publico: "No", funcionario: "Sí (solo para el puntaje)" },
  { dato: "Teléfono", publico: "No", funcionario: "Enmascarado (300***1234)" },
  { dato: "Nombre, cédula o edad exacta del jefe de hogar", publico: "No", funcionario: "No: no se cargan" },
];

const MEDIDAS = [
  ["Minimización", "Los campos del jefe de hogar no se cargan en memoria. Los teléfonos se muestran enmascarados."],
  ["Finalidad", "Los datos se usan solo para priorizar y planear; el modelo no decide solo: la oficina revisa la ficha."],
  ["Consentimiento", "Los mensajes directos solo van a hogares con acepta_notificaciones = sí. Los demás reciben la alerta general de su zona."],
  ["Acceso restringido", "Dos roles. El de funcionario exige clave y una sesión de 8 horas; el token va en la cabecera, nunca en la URL."],
  ["Supresión de conteos pequeños", "La vista pública no muestra conteos de 1 a 4 para que nadie identifique a una familia."],
  ["Trazabilidad", "Cada consulta de ficha, descarga, visita y notificación queda en la bitácora con fecha y rol."],
  ["Reportes ciudadanos", "Se piden sin nombre ni teléfono; si alguien escribe un número o correo, se retira antes de guardar."],
  ["Lugares del ciudadano", "«Mis lugares» se guardan solo en el celular. Al pronóstico solo viaja una celda de ~2 km."],
  ["Simulación", "Ninguna notificación se envía de verdad: no hay teléfonos reales y los datos son sintéticos."],
];

const ACCIONES: Record<string, string> = {
  ingreso: "Ingresó", ingreso_fallido: "Clave incorrecta", salida: "Salió", ver_inmueble: "Abrió la ficha",
  exportar_priorizacion: "Descargó la priorización", exportar_plan: "Descargó el plan",
  registrar_visita: "Registró visita", simular_notificacion: "Simuló notificación", cambiar_reporte: "Cambió un reporte",
};

export default function Privacidad() {
  const [bitacora, setBitacora] = useState<EntradaBitacora[]>([]);
  const [notifs, setNotifs] = useState<RegistroNotificacion[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fallo = (e: Error) => setError(String(e.message ?? e));
    api.bitacora().then(setBitacora).catch(fallo);
    api.notificaciones().then(setNotifs).catch(fallo);
  }, []);

  return (
    <div className="pagina">
      <div className="pagina-cab">
        <div>
          <h2>Privacidad y bitácora</h2>
          <p className="nota">Cómo se cumple la Ley 1581 de 2012 (protección de datos personales) con los datos del reto.</p>
        </div>
      </div>
      {error && <p className="error-suave">{error}</p>}

      <div className="dos-columnas">
        <section className="tarjeta-panel">
          <h3>Qué ve cada rol</h3>
          <table className="tabla">
            <thead><tr><th>Dato</th><th>Consulta pública</th><th>Funcionario</th></tr></thead>
            <tbody>
              {ACCESO.map((a) => (
                <tr key={a.dato}><td>{a.dato}</td><td>{a.publico}</td><td>{a.funcionario}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="tarjeta-panel">
          <h3>Medidas aplicadas</h3>
          <dl className="medidas-privacidad">
            {MEDIDAS.map(([t, d]) => (
              <div key={t}><dt>{t}</dt><dd>{d}</dd></div>
            ))}
          </dl>
        </section>
      </div>

      <div className="dos-columnas">
        <section className="tarjeta-panel">
          <h3>Bitácora de accesos ({num(bitacora.length)})</h3>
          <p className="nota">Guardada en SQLite en el servidor. Las más recientes primero.</p>
          <table className="tabla">
            <thead><tr><th>Fecha</th><th>Rol</th><th>Acción</th><th>Recurso</th></tr></thead>
            <tbody>
              {bitacora.slice(0, 80).map((b) => (
                <tr key={b.id}>
                  <td>{fechaHora(b.fecha)}</td><td>{b.rol}</td><td>{ACCIONES[b.accion] ?? b.accion}</td><td>{b.recurso}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="tarjeta-panel">
          <h3>Notificaciones simuladas ({num(notifs.length)})</h3>
          {notifs.length === 0 ? (
            <p className="nota">Todavía no hay. Se simulan desde «Alertas por lluvia» o desde una zona en «Plan por zona».</p>
          ) : (
            <table className="tabla">
              <thead><tr><th>Fecha</th><th>Zona</th><th>Motivo</th><th>Directos</th><th>Sin consentimiento</th></tr></thead>
              <tbody>
                {notifs.map((n) => (
                  <tr key={n.id}>
                    <td>{fechaHora(n.fecha)}</td><td>{n.zona}</td><td>{n.motivo}</td>
                    <td className="num">{num(n.directos)}<small className="regla">{n.por_canal}</small></td>
                    <td className="num">{num(n.sin_consentimiento)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
