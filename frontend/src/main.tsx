import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "leaflet/dist/leaflet.css";
import "./tokens.css";
import "./estilos.css";
import Panel from "./funcionario/Panel";
import Ciudadano from "./Ciudadano";

// "/" es la vista pública para la comunidad; "/alcaldia", la herramienta de planeación.
const esAlcaldia = window.location.pathname.replace(/\/+$/, "").endsWith("/alcaldia");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {esAlcaldia ? <Panel /> : <Ciudadano />}
  </StrictMode>,
);
