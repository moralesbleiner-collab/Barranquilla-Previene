import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "leaflet/dist/leaflet.css";
import "./tokens.css";
import "./estilos.css";
import Panel from "./funcionario/Panel";
import Ciudadano from "./Ciudadano";
import Campo from "./campo/Campo";
import { registrarServiceWorker } from "./ciudadano/lugares";

// Tres vistas: "/" para la comunidad, "/alcaldia" para planear y "/campo" para ejecutar y seguir los planes.
const ruta = window.location.pathname.replace(/\/+$/, "");
const vista = ruta.endsWith("/alcaldia") ? <Panel /> : ruta.endsWith("/campo") ? <Campo /> : <Ciudadano />;

// El service worker guarda la app para abrirla sin señal (modo campo) y recibe las notificaciones push.
registrarServiceWorker();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {vista}
  </StrictMode>,
);
