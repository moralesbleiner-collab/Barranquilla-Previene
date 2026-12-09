import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "leaflet/dist/leaflet.css";
import "./tokens.css";
import "./estilos.css";
import Panel from "./funcionario/Panel";
import Ciudadano from "./Ciudadano";
import { registrarServiceWorker } from "./ciudadano/lugares";

// "/" es la vista pública para la comunidad; "/alcaldia", la herramienta de planeación.
const ruta = window.location.pathname.replace(/\/+$/, "");
const esAlcaldia = ruta.endsWith("/alcaldia");

// El service worker guarda la app para abrirla sin señal (modo campo) y recibe las notificaciones push.
registrarServiceWorker();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {esAlcaldia ? <Panel /> : <Ciudadano />}
  </StrictMode>,
);
