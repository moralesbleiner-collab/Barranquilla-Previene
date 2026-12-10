"""API de Barranquilla Previene (documentación interactiva en /docs).

Dos roles (Ley 1581 de 2012):
- consulta pública (sin clave): /api/publico/*, /api/amenazas, /api/lluvia*, /api/modelo, /api/ciudadano/*,
  /api/avisos/*, /api/push/*, /api/reportes*. Solo agregados por zona o barrio; los conteos de 1 a 4 se suprimen.
- funcionario (sesión con clave): /api/funcionario/*. Inmuebles, priorización, hogares minimizados, visitas,
  notificaciones simuladas. Cada acceso a datos de un inmueble o de hogares queda en la bitácora.
"""
from __future__ import annotations

import asyncio
import copy
import os
import threading
from collections import Counter
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import alertas_notificaciones as AL
from . import avisos as AV
from . import carga as K
from . import config_mapa as CM
from . import db as DB
from . import ciudadano as C
from . import consultas as Q
from . import entregables as ENT
from . import fotos as FT
from . import integridad as IG
from . import narrador as N
from . import operacion as O
from . import planificador as PL
from . import push as PU
from . import ruta_segura as RS
from . import rutas_asistente
from .rutas_ayuda import crear_router as router_ayuda
from . import seguimiento as SG
from . import fuentes_ideam as FI
from . import fuentes_nasa as FN
from . import senales as SE
from . import umbral as U
from . import voz as VZ
from . import vigencia_reportes as VR
from .geo import distancia_m
from .lluvia import Lluvia, expuestos, simular_notificaciones
from .modelo import NIVELES, Evaluacion, Factor, Modelo, explicar, parametros, priorizar
from .plan import ALERTAS, MEDIDAS, NOMBRE_PIEZA, Plan, PlanZona, conteo, meta, planificar

# backend/.env o .env en la raíz del repositorio; antes de crear nada que lea variables de entorno (QVAC incluido).
CM.cargar_env(Path(__file__).resolve().parents[1] / ".env", Path(__file__).resolve().parents[2] / ".env")
MOTOR = N.MotorQVAC()
SESIONES = O.Sesiones()
# Señales en vivo por zona (lluvia, deslizamientos, fuego, alertas oficiales). Ver senales.py.
# Señales en vivo: lluvia (Open-Meteo, estaciones IDEAM, NASA IMERG), focos de calor (NASA FIRMS), alertas
# oficiales del IDEAM y contexto (NASA POWER). Las claves van en backend/.env (ver app/__init__.py).
TABLERO = SE.Tablero([SE.OpenMeteoZonas(), FI.LluviaIdeam(), FN.ImergNasa(), FN.FirmsNasa(),
                      FI.AlertasIdeam(), FN.PowerNasa()])
K_MIN = 5  # conteos públicos de 1 a 4 se suprimen


@asynccontextmanager
async def ciclo_de_vida(_app: FastAPI):
    MOTOR.iniciar_en_segundo_plano()  # carga el modelo en segundo plano; mientras tanto, texto determinista
    # Cuando QVAC esté listo, crea el plan zona por zona; mientras tanto se sirve el plan de la regla.
    tarea = asyncio.create_task(CREADOR.bucle(lambda: estado().plan))
    # Notificaciones push: revisa el pronóstico de las celdas suscritas cada 10 minutos.
    tarea_push = asyncio.create_task(servicio_push().bucle(_series_push, _escenario))
    # Señales en vivo: cada fuente se consulta a su ritmo; solo se envían centros y cajas de las zonas.
    tarea_senales = (asyncio.create_task(TABLERO.bucle(SE.info_zonas(estado().datos)))
                     if os.environ.get("PREVIENE_SENALES", "1") != "0" else None)
    # Alertas tempranas: la lluvia en vivo de cada zona contra su umbral, cada 5 minutos (ver alertas_notificaciones).
    tarea_alertas = (asyncio.create_task(_vigia_alertas()) if tarea_senales is not None
                     and os.environ.get("PREVIENE_ALERTAS_AUTO", "1") != "0" else None)
    yield
    if tarea_senales:
        tarea_senales.cancel()
    if tarea_alertas:
        tarea_alertas.cancel()
    tarea.cancel()
    tarea_push.cancel()
    await MOTOR.cerrar()


app = FastAPI(title="Barranquilla Previene", version="1.0.0", lifespan=ciclo_de_vida,
              description="Priorización del riesgo por inmueble, plan de prevención por zona y alertas por lluvia. "
                          "Roles: consulta pública, alcaldía (funcionario) y equipo de campo.")

# --- Estado -------------------------------------------------------------------------------------------------

_RAIZ = Path(__file__).resolve().parents[1]
CREADOR = PL.CreadorPlan(MOTOR, PL.ruta_defecto(_RAIZ))


# Con DATABASE_URL (PostgreSQL) bitácora, visitas, campo, alertas, reportes y suscripciones van a la base; si no, a
# los SQLite de backend/reportes (o a las rutas PREVIENE_*). La clave VAPID del push sigue siendo un archivo.
@lru_cache(maxsize=1)
def operacion() -> O.Operacion:
    if DB.activo():
        return O.Operacion(DB.conexion())
    return O.Operacion(os.environ.get("PREVIENE_OPERACION") or _RAIZ / "reportes" / "operacion.sqlite")


@lru_cache(maxsize=1)
def servicio_push() -> PU.ServicioPush:
    return PU.ServicioPush.en(Path(os.environ.get("PREVIENE_PUSH") or _RAIZ / "reportes"),
                              DB.conexion() if DB.activo() else None)


@dataclass
class Estado:
    datos: K.Datos
    modelo: Modelo
    antes: dict[str, Evaluacion]
    orden: list[Evaluacion]
    plan: Plan
    lluvia: Lluvia
    por_id: dict[str, K.Inmueble]
    umbrales: dict[str, U.UmbralInmueble] = field(default_factory=dict)  # umbral de lluvia propio


_ESTADO: dict[str, Estado] = {}
_LOCK = threading.Lock()


def estado() -> Estado:
    s = _ESTADO.get("s")
    if s is None:
        with _LOCK:
            s = _ESTADO.get("s")
            if s is None:
                # PREVIENE_DATOS manda; si no, PostgreSQL (si está activo) o la entrega del equipo de datos.
                d = K.cargar(Path(os.environ["PREVIENE_DATOS"]) if os.environ.get("PREVIENE_DATOS") else None)
                O.aplicar_visitas(d.inmuebles, operacion().visitas())
                m = Modelo(d)
                antes = {i.id: m.evaluar(i) for i in d.inmuebles}
                orden = priorizar(antes)
                plan = planificar(d, m, antes)
                CREADOR.aplicar_cache(plan)  # decisiones de QVAC ya tomadas con estos mismos datos
                s = _ESTADO["s"] = Estado(d, m, antes, orden, plan, Lluvia(d), d.por_id, U.umbrales(d, antes))
                _guardar_riesgo(antes)
    return s


def _guardar_riesgo(evaluaciones: dict[str, Evaluacion]) -> None:
    """Deja en la base el puntaje, el nivel y la posición vigentes (los lee la vista pública por zona)."""
    if not DB.activo() or os.environ.get("PREVIENE_DATOS"):
        return
    try:
        from .db.repositorio import guardar_riesgo
        guardar_riesgo(DB.motor(), evaluaciones)
    except Exception as e:  # la app sigue sirviendo aunque no pueda escribir el riesgo
        import logging
        logging.getLogger(__name__).warning("no se pudo guardar el riesgo en PostgreSQL: %s", type(e).__name__)


def recalcular() -> None:
    """Tras una visita de campo: se recargan los datos, se aplican las visitas y se recalcula todo."""
    with _LOCK:
        _ESTADO.clear()
    _consulta.cache_clear()
    CREADOR.despertar()  # las zonas cuyos datos cambiaron vuelven a pasar por QVAC


def inmueble_o_404(inmueble_id: str) -> K.Inmueble:
    i = estado().por_id.get(inmueble_id)
    if i is None:
        raise HTTPException(404, "Inmueble no encontrado")
    return i


def suprimir(n: int) -> int | None:
    """Conteo público: 0 o 5 en adelante se muestran; de 1 a 4 se ocultan (None = «menos de 5»)."""
    return n if n == 0 or n >= K_MIN else None


# --- Roles --------------------------------------------------------------------------------------------------

def _token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    return authorization.removeprefix("Bearer ").strip() or None


def rol_actual(authorization: str | None = Header(default=None)) -> str:
    return SESIONES.rol(_token(authorization))


def solo_funcionario(rol: str = Depends(rol_actual)) -> str:
    if rol != "funcionario":
        raise HTTPException(401, "Esta información requiere una sesión de funcionario.")
    return rol


def quien(authorization: str | None = Header(default=None)) -> str:
    """Nombre de quien tiene la sesión: el de la persona en campo; «Alcaldía» en el rol funcionario (clave compartida)."""
    return SESIONES.nombre(_token(authorization))


def solo_campo(rol: str = Depends(rol_actual)) -> str:
    if rol != "campo":
        raise HTTPException(401, "Esta información requiere una sesión del equipo de campo.")
    return rol


def campo_o_funcionario(rol: str = Depends(rol_actual)) -> str:
    if rol not in ("campo", "funcionario"):
        raise HTTPException(401, "Esta información requiere una sesión de la alcaldía o del equipo de campo.")
    return rol


class Ingreso(BaseModel):
    clave: str = Field(min_length=1, max_length=200)
    nombre: str = Field(default="", max_length=80)


@app.post("/api/sesion")
def api_ingresar(i: Ingreso) -> dict:
    try:
        s = SESIONES.crear(i.clave, i.nombre)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    if s is None:
        operacion().registrar("publico", "ingreso_fallido", "sesion")
        raise HTTPException(401, "Clave incorrecta")
    operacion().registrar(s["rol"], "ingreso", "sesion", s["nombre"])
    return s


@app.get("/api/sesion")
def api_sesion(rol: str = Depends(rol_actual), authorization: str | None = Header(default=None)) -> dict:
    return {"rol": rol, "nombre": SESIONES.nombre(_token(authorization)), "roles": O.ROLES}


@app.delete("/api/sesion")
def api_salir(authorization: str | None = Header(default=None)) -> dict:
    t = _token(authorization)
    if t and (rol := SESIONES.rol(t)) in ("funcionario", "campo"):
        operacion().registrar(rol, "salida", "sesion", SESIONES.nombre(t))
    if t:
        SESIONES.cerrar(t)
    return {"rol": "publico"}


# --- Serialización ------------------------------------------------------------------------------------------

def _factor(f: Factor) -> dict:
    return {"grupo": f.grupo, "clave": f.clave, "nombre": f.nombre, "valor": f.valor, "puntaje": round(f.puntaje, 3),
            "peso": f.peso, "aporte": round(f.aporte, 2), "faltante": f.faltante}


def _ev(e: Evaluacion, i: K.Inmueble) -> dict:
    return {
        "puntaje": e.puntaje, "nivel": e.nivel, "posicion": e.posicion, "reubicado": e.reubicado,
        "a": round(e.a, 3), "e": round(e.e, 3), "vf": round(e.vf, 3), "vs": round(e.vs, 3),
        "explicacion": explicar(e, i),
        "amenaza": [_factor(f) for f in e.amenaza], "exposicion": _factor(e.exposicion),
        "factores": [_factor(f) for f in e.factores], "faltantes": e.faltantes,
        "sin_tope": round(e.sin_tope, 1), "amenaza_dominante": e.amenaza_dominante,
        "secundaria_dominante": e.secundaria_dominante, "riesgos": e.riesgos, "confianza": e.confianza,
    }


def _conteo_niveles(evs) -> dict[str, int]:
    c = Counter(e.nivel for e in evs if not e.reubicado)
    out = {n: c.get(n, 0) for n in NIVELES}
    out["reubicado"] = sum(1 for e in evs if e.reubicado)
    return out


def _zona_dict(z: PlanZona, s: Estado, funcionario: bool) -> dict:
    por_id = s.por_id
    inms = [por_id[k] for k in z.inmuebles]
    m = meta(z.antes, z.despues, por_id)
    antes, despues = _conteo_niveles(z.antes.values()), _conteo_niveles(z.despues.values())
    sup = (lambda n: n) if funcionario else suprimir
    comps = []
    for c in z.componentes:
        x = {"medida": c.medida, "medida_nombre": MEDIDAS[c.medida], "accion": c.accion, "regla": c.regla,
             "inmuebles": len(c.inmuebles), "hogares": c.hogares, "personas": c.personas,
             "vulnerables": sup(c.vulnerables), "costo_cop": round(c.costo_cop), "costo_anual_cop": round(c.costo_anual_cop),
             "detalle_costo": c.detalle_costo}
        if funcionario:
            x["ids"] = c.inmuebles
        else:
            x["inmuebles"], x["hogares"], x["personas"] = sup(len(c.inmuebles)), sup(c.hogares), sup(c.personas)
        comps.append(x)
    d = {
        "orden": z.orden, "id": z.zona.id, "nombre": z.zona.nombre, "tipo": z.zona.tipo,
        "nombre_tipo": K.NOMBRE_TIPO[z.zona.tipo], "localidad": z.zona.localidad, "barrios": z.zona.barrios,
        "umbral_mm_h": z.zona.umbral_lluvia_mm_h, "medida": z.medida, "medida_nombre": MEDIDAS[z.medida],
        "inmuebles": len(inms), "hogares": sum(len(i.hogares) for i in inms),
        "personas": sum(i.num_personas for i in inms),
        "conteo_antes": {k: sup(v) for k, v in antes.items()},
        "conteo_despues": {k: sup(v) for k, v in despues.items()},
        "componentes": comps,
        "costo_cop": round(z.costo_cop), "costo_anual_cop": round(z.costo_anual_cop),
    }
    if funcionario:
        d.update({
            "por_que": z.por_que, "por_que_orden": z.por_que_orden, "meta": m,
            "vulnerables_en_criticos": z.llave_orden[0] if z.llave_orden else 0,
            "alternativas": [a.__dict__ | {"costo_cop": round(a.costo_cop)} for a in z.alternativas],
            "decision": _decision_dict(z),
            "opciones": [{
                "letra": o.letra, "codigo": o.codigo, "nombre": o.nombre, "medida": o.medida,
                "medida_nombre": MEDIDAS[o.medida], "por_que": o.por_que, "costo_cop": round(o.costo_cop),
                "costo_anual_cop": round(o.costo_anual_cop), "costo_10_anos_cop": round(o.costo_horizonte_cop),
                "elegida": o.codigo == z.elegida,
                "descartada_por": o.descartada_por or None,
                "origen": o.origen, "enfoque": o.enfoque or None,
                "piezas": [{"codigo": k, "nombre": NOMBRE_PIEZA[k]} for k in o.piezas],
                **{k: v for k, v in o.metricas.items() if k != "criticos_alta_quedan"},
            } for o in z.opciones],
            "plan_detallado": PL.con_guia(z.plan_detallado or PL.plan_plantilla(z), z),
            "comunicacion": _comunicacion(inms),
        })
        # Cifras del texto redactado que contradicen los datos: se señalan sin cambiar el texto (copia: no toca el plan).
        d["plan_detallado"] = IG.anotar_plan(copy.deepcopy(d["plan_detallado"]), IG.hechos_zona(d))
    else:
        d.update({
            "decidido_por": z.decision.por,
            "por_que": POR_QUE_PUBLICO[z.medida], "por_que_orden": "Orden según el plan: primero las zonas con más "
                                                                    "niños, adultos mayores y personas con discapacidad en riesgo crítico.",
            "meta": {"criticos_antes": sup(m["criticos_antes"]), "criticos_que_bajan": sup(m["criticos_que_bajan"]),
                     "personas_que_salen_de_critico": sup(m["personas_que_salen_de_critico"])},
            "alternativas": [{"clave": a.clave, "nombre": a.nombre, "costo_cop": round(a.costo_cop)}
                             for a in z.alternativas],
        })
    return d


def _comunicacion(inms: list[K.Inmueble]) -> dict:
    """Cuántos hogares de la zona autorizaron mensajes directos (acepta_notificaciones) y por qué canal. Solo conteos."""
    hogares = [h for i in inms for h in i.hogares]
    autorizan = [h for h in hogares if h.acepta_notificaciones]
    return {"hogares": len(hogares), "autorizan": len(autorizan),
            "por_canal": dict(Counter(h.canal_contacto or "Sin canal" for h in autorizan).most_common())}


def _decision_dict(z: PlanZona) -> dict:
    x = z.decision
    d = {"por": x.por, "razon": x.razon, "razon_de": x.razon_de, "modelo": x.modelo, "latencia_s": x.latencia_s,
         "motivo": x.motivo, "opcion": z.opcion(z.elegida).letra if z.opcion(z.elegida) else "", "recomendada": None}
    o, p = (z.opcion(x.recomendada) if x.recomendada else None), x.previa
    if x.por == "alcaldia" and o is not None and p is not None:  # lo que recomendaron QVAC o la regla, y por qué
        d["recomendada"] = {"codigo": o.codigo, "letra": o.letra, "por": p.por, "razon": p.razon, "razon_de": p.razon_de,
                            "modelo": p.modelo, "latencia_s": p.latencia_s, "motivo": p.motivo}
    return d


POR_QUE_PUBLICO = {
    "mitigar": "La zona tiene viviendas en riesgo crítico que pueden bajar de nivel con obras y mejoramiento.",
    "reubicar": "En la zona hay viviendas cuyo riesgo no baja con obras: se propone estudiar su reasentamiento.",
    "vigilar": "La zona no tiene viviendas en riesgo crítico, pero sí riesgo alto o construcciones nuevas.",
    "comunicar": "La zona tiene riesgo medio o bajo: la prioridad es preparar a las familias.",
}


def _plan_dict(funcionario: bool) -> dict:
    s = estado()
    p, por_id = s.plan, s.por_id
    zonas = [_zona_dict(z, s, funcionario) for z in p.zonas]
    if funcionario:  # cómo va cada zona en campo (None si la alcaldía aún no envió su plan)
        en_campo = {x["zona"]: x for x in operacion().seguimiento.planes()}
        vigentes = operacion().seguimiento.acciones_vigentes()
        for z, d in zip(p.zonas, zonas):
            d["campo"] = en_campo.get(d["id"])
            if d["campo"] is not None:  # ¿lo que tiene campo es lo que se enviaría hoy? (si no, hay propuesta nueva)
                d["campo"]["al_dia"] = SG.acciones_de(_plan_para_campo(z)) == vigentes.get(d["id"], [])
    curva, costo, crit, per = [], 0.0, 0, 0
    for z in p.zonas:
        m = meta(z.antes, z.despues, por_id)
        costo += z.costo_cop
        crit += m["criticos_que_bajan"]
        per += m["personas_que_salen_de_critico"]
        curva.append({"orden": z.orden, "zona": z.zona.id, "costo_acumulado_cop": round(costo),
                      "criticos_que_bajan_acumulado": crit, "personas_que_salen_acumulado": per})
    return {
        "resumen": {
            "inmuebles": len(p.antes), "zonas": len(p.zonas),
            "meta": meta(p.antes, p.despues, por_id),
            "indicadores": {"antes": conteo(p.antes, por_id), "despues": conteo(p.despues, por_id)},
            "costo_cop": round(sum(z.costo_cop for z in p.zonas)),
            "costo_anual_cop": round(sum(z.costo_anual_cop for z in p.zonas)),
            "medidas": dict(Counter(MEDIDAS[z.medida] for z in p.zonas)),
            "curva": curva,
            "costos_referencia": {c.clave: {"nombre": c.nombre, "unidad": c.unidad, "valor_cop": c.valor_cop}
                                  for c in s.datos.costos.values()},
            "creacion": CREADOR.info(p),
        },
        "zonas": zonas,
    }


# --- Público ------------------------------------------------------------------------------------------------

@app.get("/api/config")
def api_config() -> dict:
    """Configuración pública para el navegador: motor del mapa y token público de Mapbox (si hay). Del SMS solo dice
    si el proveedor está activo; nunca la clave ni el número de prueba."""
    sms = AL.ConfigSMS.desde_entorno()
    return {"mapa": CM.config_mapa(), "alertas": {"sms": "vonage" if sms.proveedor == "vonage" else "simulado",
                                                  "modo": sms.modo}}


@app.get("/api/estado")
def api_estado() -> dict:
    s = estado()
    d = s.datos
    return {
        **d.metadatos,
        "origen": "datos del reto",
        "inmuebles": len(d.inmuebles), "hogares": d.resumen_limpieza["hogares"],
        "personas": d.resumen_limpieza["personas"], "zonas": len(d.zonas),
        "limpieza": d.resumen_limpieza, "modelo": parametros()["version"],
        "roles": O.ROLES, "clave_demo": O.clave_es_demo(),
        "qvac": MOTOR.info(),
    }


@app.get("/api/amenazas")
def api_amenazas() -> dict:
    """Zonas de amenaza (núcleo alto y anillo medio) y cauces, en GeoJSON."""
    feats = []
    for z in estado().datos.zonas.values():
        props = {"id_zona": z.id, "id": z.id, "nombre": z.nombre, "tipo": z.tipo, "nombre_tipo": K.NOMBRE_TIPO[z.tipo],
                 "localidad": z.localidad, "umbral_mm_h": z.umbral_lluvia_mm_h}
        for p in sorted(z.poligonos, key=lambda q: K.NIVELES_AMENAZA.index(q.nivel)):
            feats.append({"type": "Feature", "geometry": p.geometria,
                          "properties": {**props, "nivel": p.nivel, "elemento": "zona"}})
        if z.cauce:
            feats.append({"type": "Feature", "geometry": {"type": "LineString", "coordinates": z.cauce},
                          "properties": {**props, "nivel": None, "elemento": "cauce"}})
    feats.sort(key=lambda f: (f["properties"]["elemento"] == "cauce",
                              K.NIVELES_AMENAZA.index(f["properties"]["nivel"] or "baja")))
    return {"type": "FeatureCollection", "features": feats}


@app.get("/api/modelo")
def api_modelo() -> dict:
    return {**parametros(), "medidas": MEDIDAS, "umbral_inmueble": U.parametros()}


@app.get("/api/publico/plan")
def api_plan_publico() -> dict:
    return _plan_dict(funcionario=False)


@app.get("/api/publico/zonas")
def api_zonas_publico() -> list[dict]:
    return [_zona_publica(z.zona.id) for z in estado().plan.zonas]


def _resumen_publico(ids: list[str], s: Estado) -> dict:
    por_id = s.por_id
    evs = [s.antes[k] for k in ids]
    return {"inmuebles": len(ids), "personas": sum(por_id[k].num_personas for k in ids),
            "conteo": {k: suprimir(v) for k, v in _conteo_niveles(evs).items() if k != "reubicado"}}


def _zona_publica(zona_id: str) -> dict | None:
    s = estado()
    z = next((z for z in s.plan.zonas if z.zona.id == zona_id), None)
    if z is None:
        return None
    principal = next((c for c in z.componentes if c.medida == z.medida), None) or \
        next((c for c in z.componentes if c.medida != "comunicar"), None)
    return {
        "id": z.zona.id, "nombre": z.zona.nombre, "tipo": z.zona.tipo, "nombre_tipo": K.NOMBRE_TIPO[z.zona.tipo],
        "localidad": z.zona.localidad, "barrios": z.zona.barrios, "orden": z.orden, "total_zonas": len(s.plan.zonas),
        "medida": z.medida, "medida_nombre": MEDIDAS[z.medida],
        "accion": principal.accion if principal else f"Plan familiar de emergencia y {ALERTAS[z.zona.tipo]}",
        "por_que": POR_QUE_PUBLICO[z.medida], "umbral_mm_h": z.zona.umbral_lluvia_mm_h,
        **_resumen_publico(z.inmuebles, s), "aviso": C.AVISO_PROPUESTA,
    }


@app.get("/api/publico/barrios")
def api_barrios_publico() -> list[dict]:
    s = estado()
    grupos: dict[tuple[str, str], list[str]] = {}
    for i in s.datos.inmuebles:
        grupos.setdefault((i.barrio, i.localidad), []).append(i.id)
    por_id = s.por_id
    return sorted(({"barrio": b, "localidad": l, "zonas": sorted({por_id[k].id_zona for k in ids}),
                    **_resumen_publico(ids, s)} for (b, l), ids in grupos.items()), key=lambda x: x["barrio"])


def _barrio_publico(lat: float, lon: float, radio_m: float = 300) -> dict | None:
    """Barrio más frecuente entre los inmuebles a menos de radio_m del punto (no hay polígonos de barrio)."""
    s = estado()
    cerca = Counter((i.barrio, i.localidad) for i in s.datos.inmuebles
                    if abs(i.lat - lat) < 0.004 and abs(i.lon - lon) < 0.004
                    and distancia_m(lat, lon, i.lat, i.lon) <= radio_m)
    if not cerca:
        return None
    (barrio, localidad), _ = cerca.most_common(1)[0]
    ids = [i.id for i in s.datos.inmuebles if i.barrio == barrio and i.localidad == localidad]
    return {"barrio": barrio, "localidad": localidad, **_resumen_publico(ids, s)}


@app.get("/api/publico/resumen-zonas")
def api_resumen_zonas_publico() -> list[dict]:
    """Indicadores agregados por zona y nivel de riesgo (vw_resumen_publico_zonas). Con PostgreSQL se leen con el
    rol previene_publico, que solo puede ver esa vista; sin base se calculan igual desde los datos en memoria.
    Conteos de 1 a 4 ocultos (None)."""
    s = estado()
    if DB.activo() and not os.environ.get("PREVIENE_DATOS"):
        from .db.repositorio import resumen_publico
        return resumen_publico(DB.motor())
    grupos: dict[tuple[str, str], list[K.Inmueble]] = {}
    for i in s.datos.inmuebles:
        grupos.setdefault((i.id_zona, s.antes[i.id].nivel), []).append(i)
    out = []
    for (zid, nivel), lista in sorted(grupos.items()):
        z = s.datos.zonas[zid]
        out.append({"id_zona": zid, "nombre_zona": z.nombre, "tipo_amenaza": z.tipo, "localidad": z.localidad,
                    "umbral_mm_h": z.umbral_lluvia_mm_h, "nivel_riesgo": nivel,
                    **{k: suprimir(sum(f(i) for i in lista)) for k, f in (
                        ("inmuebles", lambda i: 1), ("personas", lambda i: i.num_personas),
                        ("menores_5", lambda i: i.menores_5), ("adultos_mayores", lambda i: i.adultos_mayores),
                        ("personas_discapacidad", lambda i: i.personas_discapacidad))}})
    return out


@app.get("/api/publico/limpieza")
def api_limpieza_publica() -> dict:
    d = estado().datos
    return {"resumen": d.resumen_limpieza,
            "correcciones": [{"clave": c.clave, "titulo": c.titulo, "accion": c.accion, "cantidad": c.cantidad,
                              "detalle": c.detalle} for c in d.limpieza]}


@app.get("/api/publico/indicadores")
def api_indicadores_publicos() -> dict:
    s = estado()
    return ENT.indicadores(s.plan, s.datos)


# --- Lluvia -------------------------------------------------------------------------------------------------

@app.get("/api/lluvia")
def api_lluvia() -> dict:
    s = estado()
    l = s.lluvia
    return {
        "periodo": {"desde": l.desde.isoformat() if l.desde else None, "hasta": l.hasta.isoformat() if l.hasta else None},
        "estaciones": [{"id": e.id, "nombre": e.nombre, "lat": e.lat, "lon": e.lon, "zonas": e.zonas}
                       for e in s.datos.estaciones],
        "umbrales": {z.id: z.umbral_lluvia_mm_h for z in s.datos.zonas.values()},
        "regla": {"alerta": "lluvia horaria ≥ umbral de la zona", "preaviso": "lluvia horaria ≥ 75 % del umbral"},
        "episodios": [{"zona": e.zona, "estacion": e.estacion, "inicio": e.inicio.isoformat(), "fin": e.fin.isoformat(),
                       "horas": e.horas, "pico_mm": e.pico_mm, "pico_hora": e.pico_hora.isoformat(),
                       "lluvia_total_mm": e.lluvia_total_mm,
                       "expuestos": {k: v for k, v in expuestos(s.datos, s.antes, e.zona).items() if k != "por_nivel"}}
                      for e in l.episodios],
        "validacion": l.validar(),
    }


@app.get("/api/lluvia/estado")
def api_lluvia_estado(hora: datetime) -> dict:
    s = estado()
    zonas = s.lluvia.estado_zonas(hora.replace(tzinfo=None, minute=0, second=0, microsecond=0))
    for z in zonas:
        e = expuestos(s.datos, s.antes, z["zona"])
        z["inmuebles"], z["personas"] = e["inmuebles"], e["personas"]
    return {"hora": hora.isoformat(), "zonas": zonas, "simulacion": True}


@app.get("/api/lluvia/serie")
def api_lluvia_serie(estacion: str) -> list[dict]:
    serie = estado().datos.lluvia.get(estacion)
    if serie is None:
        raise HTTPException(404, "Estación no encontrada")
    return [{"hora": t.isoformat(), "mm": mm} for t, mm in serie]


# --- Funcionario --------------------------------------------------------------------------------------------

@app.get("/api/funcionario/inmuebles")
def api_inmuebles(rol: str = Depends(solo_funcionario)) -> list[dict]:
    """Lista compacta para el mapa y la lista priorizada."""
    s = estado()
    medida = {z.zona.id: z.medida for z in s.plan.zonas}
    out = []
    for e in s.orden:
        i = s.por_id[e.id]
        dsp = s.plan.despues[e.id]
        out.append({"id": i.id, "lat": i.lat_mapa, "lon": i.lon_mapa, "d": i.direccion_aprox, "b": i.barrio, "l": i.localidad, "z": i.id_zona,
                    "t": i.tipo_amenaza, "na": i.nivel_amenaza, "p": e.puntaje, "n": e.nivel, "pos": e.posicion,
                    "per": i.num_personas, "vul": i.vulnerables, "pd": dsp.puntaje, "nd": dsp.nivel,
                    "r": dsp.reubicado, "nueva": i.construccion_nueva, "sv": i.fecha_ultima_visita is None,
                    "f": bool(e.faltantes), "m": medida.get(i.id_zona)})
    return out


@app.get("/api/funcionario/inmuebles/{inmueble_id}")
def api_inmueble(inmueble_id: str, rol: str = Depends(solo_funcionario)) -> dict:
    operacion().registrar(rol, "ver_inmueble", inmueble_id)
    return detalle_inmueble(inmueble_id)


def detalle_inmueble(inmueble_id: str) -> dict:
    s = estado()
    i = inmueble_o_404(inmueble_id)
    z = next(z for z in s.plan.zonas if z.zona.id == i.id_zona)
    return {
        "id": i.id, "codigo_predial": i.codigo_predial, "direccion_aprox": i.direccion_aprox, "barrio": i.barrio,
        "localidad": i.localidad, "lat": i.lat, "lon": i.lon, "id_zona": i.id_zona, "nombre_zona": z.zona.nombre,
        "tipo": i.tipo_amenaza, "nombre_tipo": K.NOMBRE_TIPO[i.tipo_amenaza], "nivel_amenaza": i.nivel_amenaza,
        "fuente_amenaza": i.fuente_amenaza, "uso": i.uso, "estrato": i.estrato, "tipo_ocupacion": i.tipo_ocupacion,
        "material": i.material, "estado_estructural": i.estado_estructural, "num_pisos": i.num_pisos,
        "anio_construccion": i.anio_construccion, "area_m2": i.area_m2, "alcantarillado": i.alcantarillado,
        "muro_contencion": i.muro_contencion, "eventos_previos": i.eventos_previos,
        "fecha_ultimo_evento": i.fecha_ultimo_evento.isoformat() if i.fecha_ultimo_evento else None,
        "fecha_ultima_visita": i.fecha_ultima_visita.isoformat() if i.fecha_ultima_visita else None,
        "personas": i.num_personas, "menores_5": i.menores_5, "adultos_mayores": i.adultos_mayores,
        "personas_discapacidad": i.personas_discapacidad, "marcas": i.marcas,
        "direccion_original": i.direccion_original, "lat_mapa": i.lat_mapa, "lon_mapa": i.lon_mapa,
        "ubicacion_direccion": i.ubicacion_direccion, "dist_salud_m": i.dist_salud_m,
        "dist_via_salida_m": i.dist_via_salida_m,
        "hogares": [{"id": h.id, "num_personas": h.num_personas, "menores_5": h.menores_5,
                     "adultos_mayores": h.adultos_mayores, "personas_discapacidad": h.personas_discapacidad,
                     "grupo_sisben": h.grupo_sisben, "tenencia": h.tenencia, "canal": h.canal_contacto,
                     "telefono": h.telefono_enmascarado, "acepta_notificaciones": h.acepta_notificaciones}
                    for h in i.hogares],
        "antes": _ev(s.antes[i.id], i), "despues": _ev(s.plan.despues[i.id], i),
        "total": len(s.antes),
        "umbral": _umbral_dict(s, i.id),
        "zona": {"id": z.zona.id, "orden": z.orden, "medida": z.medida, "medida_nombre": MEDIDAS[z.medida]},
        "acciones_plan": [{"medida": c.medida, "medida_nombre": MEDIDAS[c.medida], "accion": c.accion}
                          for c in z.componentes if i.id in c.inmuebles],
        "visitas": operacion().visitas(i.id),
    }


@app.get("/api/funcionario/priorizacion.csv")
def api_priorizacion_csv(localidad: str | None = None, barrio: str | None = None, zona: str | None = None,
                         tipo: str | None = None, nivel: str | None = None,
                         rol: str = Depends(solo_funcionario)) -> Response:
    s = estado()
    evs = ENT.filtrar(s.datos, s.orden, localidad, barrio, zona, tipo, nivel)
    operacion().registrar(rol, "exportar_priorizacion", f"{len(evs)} inmuebles")
    texto = ENT.csv_texto(ENT.filas_priorizacion(s.datos, evs, s.plan), ENT.COLUMNAS_PRIORIZACION)
    return Response(texto, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="resultados_priorizacion.csv"'})


@app.get("/api/funcionario/plan")
def api_plan(rol: str = Depends(solo_funcionario)) -> dict:
    return _plan_dict(funcionario=True)


@app.post("/api/funcionario/plan/zonas/{zona_id}/decidir")
async def api_decidir_zona(zona_id: str, rol: str = Depends(solo_funcionario)) -> dict:
    """Pide a QVAC, ahora, que vuelva a elegir la opción de una zona. Devuelve el plan completo actualizado."""
    s = await asyncio.to_thread(estado)
    z = next((z for z in s.plan.zonas if z.zona.id == zona_id), None)
    if z is None:
        raise HTTPException(404, "Zona no encontrada")
    if MOTOR.estado != "listo":
        raise HTTPException(409, f"QVAC no está listo ({MOTOR.estado}): la zona sigue con la regla.")
    if not await CREADOR.decidir_zona(s.plan, z):
        raise HTTPException(504, "QVAC no respondió a tiempo; la zona sigue como estaba.")
    operacion().registrar(rol, "decidir_zona", f"{zona_id}: {z.decision.por} · opción {z.opcion(z.elegida).letra}")
    return _plan_dict(funcionario=True)


class EleccionZona(BaseModel):
    codigo: str = Field(min_length=1, max_length=40)


@app.post("/api/funcionario/plan/zonas/{zona_id}/elegir")
async def api_elegir_zona(zona_id: str, e: EleccionZona, rol: str = Depends(solo_funcionario)) -> dict:
    """La alcaldía elige una de las opciones que cumplen las reglas de seguridad. Cambia la propuesta, no lo enviado
    a campo. Elegir la recomendada deshace la elección. Devuelve el plan completo actualizado."""
    s = await asyncio.to_thread(estado)
    z = next((z for z in s.plan.zonas if z.zona.id == zona_id), None)
    if z is None:
        raise HTTPException(404, "Zona no encontrada")
    try:
        CREADOR.elegir_alcaldia(s.plan, z, e.codigo)
    except KeyError:
        raise HTTPException(404, "Opción no encontrada en esta zona") from None
    except ValueError as err:
        raise HTTPException(409, f"Esta opción no cumple las reglas de seguridad: {err}") from None
    o = z.opcion(z.elegida)
    operacion().registrar(rol, "elegir_opcion", f"{zona_id}: opción {o.letra} «{o.nombre}» · {z.decision.por}")
    CREADOR.despertar()  # si QVAC está listo, redacta en segundo plano el plan de acción de la opción elegida
    return _plan_dict(funcionario=True)


class PreguntaPlan(BaseModel):
    texto: str = Field(min_length=3, max_length=300)


@app.post("/api/funcionario/plan/preguntar")
async def api_preguntar_plan(p: PreguntaPlan, rol: str = Depends(solo_funcionario)) -> dict:
    """QVAC traduce la pregunta a una consulta (filtros y orden sobre campos fijos); la respuesta sale de los datos."""
    s = await asyncio.to_thread(estado)
    r = await Q.preguntar(MOTOR, " ".join(p.texto.split()), s.plan, s.datos)
    operacion().registrar(rol, "preguntar_plan", f"{r['interpretada_por']}: {len(r['filas'])} zonas")
    return r


@app.get("/api/funcionario/plan/preguntas")
def api_preguntas_plan(rol: str = Depends(solo_funcionario)) -> dict:
    return {"ejemplos": Q.EJEMPLOS_PREGUNTAS, "campos": {k: v[0] for k, v in Q.CAMPOS.items()}}


@app.get("/api/funcionario/plan.csv")
def api_plan_csv(rol: str = Depends(solo_funcionario)) -> Response:
    s = estado()
    operacion().registrar(rol, "exportar_plan", f"{len(s.plan.zonas)} zonas")
    texto = ENT.csv_texto(ENT.filas_plan(s.plan, s.datos), ENT.COLUMNAS_PLAN)
    return Response(texto, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="plan_por_zona.csv"'})


@app.get("/api/funcionario/limpieza")
def api_limpieza(rol: str = Depends(solo_funcionario)) -> dict:
    d = estado().datos
    return {"resumen": d.resumen_limpieza, "correcciones": [c.__dict__ for c in d.limpieza],
            "markdown": ENT.reporte_limpieza_md(d)}


@app.get("/api/funcionario/construcciones-nuevas")
def api_nuevas(rol: str = Depends(solo_funcionario)) -> list[dict]:
    s = estado()
    nuevas = [i for i in s.datos.inmuebles if i.construccion_nueva]
    nuevas.sort(key=lambda i: (-K.NIVELES_AMENAZA.index(i.nivel_amenaza), i.fecha_ultima_visita is not None,
                               -s.antes[i.id].puntaje))
    return [{"id": i.id, "barrio": i.barrio, "localidad": i.localidad, "zona": i.id_zona, "tipo": i.tipo_amenaza,
             "nivel_amenaza": i.nivel_amenaza, "tipo_ocupacion": i.tipo_ocupacion, "anio": i.anio_construccion,
             "puntaje": s.antes[i.id].puntaje, "nivel": s.antes[i.id].nivel, "personas": i.num_personas,
             "fecha_ultima_visita": i.fecha_ultima_visita.isoformat() if i.fecha_ultima_visita else None,
             "lat": i.lat_mapa, "lon": i.lon_mapa} for i in nuevas]


class NuevaVisita(BaseModel):
    id_inmueble: str = Field(max_length=20)
    fecha: date | None = None
    estado_estructural: Literal["Bueno", "Regular", "Malo"] | None = None
    material: Literal["Bloque/concreto", "Mixto", "Bahareque", "Madera", "Materiales recuperados"] | None = None
    muro_contencion: bool | None = None
    senales: list[Literal["grietas", "humedad", "inclinacion", "socavacion", "construccion_nueva"]] = Field(
        default_factory=list, max_length=5)
    notas: str = Field(default="", max_length=600)


@app.post("/api/campo/visitas", status_code=201)
def api_crear_visita(v: NuevaVisita, rol: str = Depends(solo_campo), persona: str = Depends(quien)) -> dict:
    """Visita de campo: la registra el equipo de campo; la alcaldía la ve en la ficha del inmueble."""
    s = estado()
    i = inmueble_o_404(v.id_inmueble)
    antes = s.antes[i.id]
    notas, retirados = C.retirar_datos_personales(" ".join(v.notas.split()))
    visita = operacion().crear_visita(
        id_inmueble=i.id, fecha=(v.fecha or date.today()).isoformat(), estado_estructural=v.estado_estructural,
        material=v.material, muro_contencion=None if v.muro_contencion is None else int(v.muro_contencion),
        senales=",".join(v.senales), notas=notas, datos_retirados=int(bool(retirados)),
        puntaje_antes=antes.puntaje, nivel_antes=antes.nivel, por=persona)
    operacion().registrar(rol, "registrar_visita", i.id, persona)
    recalcular()
    nuevo = estado().antes[i.id]
    # Evento crítico confirmado en campo: estructura en mal estado, inclinación o socavación, y el inmueble queda crítico.
    if v.estado_estructural == "Malo" and nuevo.nivel == "critico" and {"inclinacion", "socavacion"} & set(v.senales):
        try:
            s2 = estado()
            alertas().evento_campo(s2.datos, s2.antes, i.id_zona, rol=rol)
        except Exception:  # noqa: BLE001  (la visita ya quedó guardada; la alerta no debe tumbarla)
            pass
    return {"visita": visita, "datos_retirados": retirados,
            "antes": {"puntaje": antes.puntaje, "nivel": antes.nivel, "posicion": antes.posicion},
            "despues": {"puntaje": nuevo.puntaje, "nivel": nuevo.nivel, "posicion": nuevo.posicion}}


@app.get("/api/funcionario/visitas")
def api_visitas(rol: str = Depends(solo_funcionario)) -> list[dict]:
    return operacion().visitas()


# --- Campo: ejecución y seguimiento de los planes ----------------------------------------------------------

def _plan_para_campo(z: PlanZona) -> dict:
    """Copia del plan de acción que se envía a campo: el plan (con lo de la guía) y los datos de la zona."""
    o = z.opcion(z.elegida)
    return {**PL.con_guia(z.plan_detallado or PL.plan_plantilla(z), z),
            "nombre_zona": z.zona.nombre, "tipo": z.zona.tipo, "nombre_tipo": K.NOMBRE_TIPO[z.zona.tipo],
            "localidad": z.zona.localidad, "barrios": z.zona.barrios, "medida_nombre": MEDIDAS[z.medida],
            "nombre_opcion": o.nombre if o else MEDIDAS[z.medida]}


@app.post("/api/funcionario/plan/zonas/{zona_id}/enviar-campo")
def api_enviar_campo(zona_id: str, rol: str = Depends(solo_funcionario)) -> dict:
    """La alcaldía envía (o actualiza) el plan de acción de una zona al equipo de campo."""
    z = next((z for z in estado().plan.zonas if z.zona.id == zona_id), None)
    if z is None:
        raise HTTPException(404, "Zona no encontrada")
    try:
        p = operacion().seguimiento.enviar(zona_id, _plan_para_campo(z), "Alcaldía", O.Operacion.ahora())
    except SG.CambioNoValido as e:
        raise HTTPException(409, str(e)) from e
    operacion().registrar(rol, "enviar_plan_campo", f"{zona_id} versión {p['version']}")
    return p


@app.get("/api/funcionario/campo")
def api_campo_resumen(rol: str = Depends(solo_funcionario)) -> list[dict]:
    return operacion().seguimiento.planes()


@app.get("/api/funcionario/campo/{zona_id}")
def api_campo_zona_funcionario(zona_id: str, rol: str = Depends(solo_funcionario)) -> dict:
    p = operacion().seguimiento.plan(zona_id)
    if p is None:
        raise HTTPException(404, "Este plan no se ha enviado a campo")
    # La versión enviada se conserva tal cual; solo se señalan las cifras de sus textos que contradicen los datos.
    s = estado()
    z = next((z for z in s.plan.zonas if z.zona.id == zona_id), None)
    if z is not None:
        hechos = IG.hechos_zona(_zona_dict(z, s, True))
        for t in p.get("tareas", []):
            if r := IG.revisar(t.get("texto", ""), hechos):
                t["revisar"] = r
        IG.anotar_plan(p.get("plan"), hechos)
    return p


def _inmuebles_campo(zona_id: str) -> list[dict]:
    """Inmuebles de la zona para ubicarlos y visitarlos: sin datos de hogares (solo cuántas personas viven)."""
    s = estado()
    z = next(z for z in s.plan.zonas if z.zona.id == zona_id)
    acciones: dict[str, list[str]] = {}
    for c in z.componentes:
        if c.medida != "comunicar":
            for k in c.inmuebles:
                acciones.setdefault(k, []).append(c.accion)
    out = []
    for e in s.orden:
        i = s.por_id[e.id]
        if i.id_zona != zona_id:
            continue
        out.append({"id": i.id, "direccion_aprox": i.direccion_aprox, "barrio": i.barrio, "lat": i.lat, "lon": i.lon,
                    "nivel": e.nivel, "puntaje": e.puntaje, "posicion": e.posicion, "personas": i.num_personas,
                    "construccion_nueva": i.construccion_nueva,
                    "fecha_ultima_visita": i.fecha_ultima_visita.isoformat() if i.fecha_ultima_visita else None,
                    "acciones": acciones.get(i.id, [])})
    return out


@app.get("/api/campo/planes")
def api_campo_planes(rol: str = Depends(solo_campo)) -> list[dict]:
    return operacion().seguimiento.planes()


@app.get("/api/campo/planes/{zona_id}")
def api_campo_plan(zona_id: str, rol: str = Depends(solo_campo), persona: str = Depends(quien)) -> dict:
    p = operacion().seguimiento.plan(zona_id)
    if p is None:
        raise HTTPException(404, "La alcaldía no ha enviado el plan de esta zona")
    operacion().registrar(rol, "ver_plan_campo", zona_id, persona)
    return {**p, "inmuebles": _inmuebles_campo(zona_id)}


class CambioTarea(BaseModel):
    estado: Literal["pendiente", "en_curso", "hecha", "bloqueada"]
    nota: str = Field(default="", max_length=600)
    fotos: list[Annotated[str, Field(max_length=2_100_000)]] = Field(default_factory=list, max_length=FT.MAX_FOTOS)


@app.patch("/api/campo/tareas/{tarea_id}")
def api_campo_tarea(tarea_id: int, c: CambioTarea, rol: str = Depends(solo_campo),
                    persona: str = Depends(quien)) -> dict:
    nota, retirados = C.retirar_datos_personales(" ".join(c.nota.split()))
    try:
        fotos = FT.decodificar(c.fotos)
    except FT.FotoNoValida as e:
        raise HTTPException(422, f"No se pudo adjuntar: {e}") from e
    try:
        t = operacion().seguimiento.actualizar(tarea_id, c.estado, nota, fotos, persona, O.Operacion.ahora())
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except SG.CambioNoValido as e:
        raise HTTPException(422, str(e)) from e
    operacion().registrar(rol, "avance_plan_campo", f"{t['zona']} acción {tarea_id}: {c.estado}", persona)
    return {"tarea": t, "datos_retirados": retirados}


@app.get("/api/campo/tareas/{tarea_id}/fotos/{n}")
def api_campo_foto(tarea_id: int, n: int, rol: str = Depends(campo_o_funcionario),
                   persona: str = Depends(quien)) -> Response:
    jpeg = operacion().seguimiento.foto(tarea_id, n)
    if jpeg is None:
        raise HTTPException(404, "No hay una foto con ese número en esa acción")
    operacion().registrar(rol, "ver_foto_campo", f"acción {tarea_id} foto {n}", persona)
    return Response(jpeg, media_type="image/jpeg", headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@app.get("/api/campo/inmuebles/{inmueble_id}")
def api_campo_inmueble(inmueble_id: str, rol: str = Depends(solo_campo), persona: str = Depends(quien)) -> dict:
    """Lo que campo necesita para la visita: lo observado hoy y las visitas anteriores (sin datos de hogares)."""
    i = inmueble_o_404(inmueble_id)
    e = estado().antes[i.id]
    operacion().registrar(rol, "ver_inmueble", inmueble_id, persona)
    return {"id": i.id, "direccion_aprox": i.direccion_aprox, "barrio": i.barrio, "id_zona": i.id_zona,
            "tipo": i.tipo_amenaza, "nombre_tipo": K.NOMBRE_TIPO[i.tipo_amenaza], "nivel_amenaza": i.nivel_amenaza,
            "material": i.material, "estado_estructural": i.estado_estructural, "muro_contencion": i.muro_contencion,
            "num_pisos": i.num_pisos, "personas": i.num_personas, "puntaje": e.puntaje, "nivel": e.nivel,
            "posicion": e.posicion, "lat": i.lat, "lon": i.lon,
            "fecha_ultima_visita": i.fecha_ultima_visita.isoformat() if i.fecha_ultima_visita else None,
            "visitas": operacion().visitas(i.id)}


class PedidoNotificacion(BaseModel):
    zona: str = Field(max_length=10)
    mm: float | None = Field(default=None, ge=0, le=300)
    motivo: str = Field(default="Lluvia sobre el umbral de la zona", max_length=120)


@app.post("/api/funcionario/notificaciones")
def api_notificar(p: PedidoNotificacion, rol: str = Depends(solo_funcionario)) -> dict:
    s = estado()
    if p.zona not in s.datos.zonas:
        raise HTTPException(404, "Zona no encontrada")
    r = simular_notificaciones(s.datos, s.antes, p.zona, p.mm)
    operacion().registrar_notificacion(p.zona, p.motivo, len(r["directos"]), r["hogares_sin_consentimiento"],
                                       r["por_canal"])
    operacion().registrar(rol, "simular_notificacion", p.zona)
    return r


@app.get("/api/funcionario/notificaciones")
def api_notificaciones(rol: str = Depends(solo_funcionario)) -> list[dict]:
    return operacion().notificaciones()


@app.get("/api/funcionario/bitacora")
def api_bitacora(rol: str = Depends(solo_funcionario)) -> list[dict]:
    return operacion().bitacora()


# --- Alertas tempranas: despacho (alcaldía), bitácora y bandeja ciudadana ------------------------------------

def _centro_zona(d: K.Datos, zona: str) -> tuple[float, float]:
    inms = [i for i in d.inmuebles if i.id_zona == zona]
    if inms:
        return sum(i.lat for i in inms) / len(inms), sum(i.lon for i in inms) / len(inms)
    caja = d.zonas[zona].poligonos[0].caja
    return (caja[1] + caja[3]) / 2, (caja[0] + caja[2]) / 2


_REFUGIOS: dict[str, dict | None] = {}


def _refugio_zona(d: K.Datos, zona: str) -> dict | None:
    """Refugio seguro más cercano al centro de la zona, fuera de toda zona de amenaza (SafeRoutingEngine)."""
    if zona not in _REFUGIOS:
        lat, lon = _centro_zona(d, zona)
        pts = RS.refugios_cercanos(lat, lon, list(d.poligonos), 1, RS.CATEGORIAS_REFUGIO)
        _REFUGIOS[zona] = ({k: pts[0].get(k) for k in ("id", "nombre", "rotulo", "categoria", "lat", "lon",
                                                        "distancia_m", "minutos_a_pie")} if pts else None)
    return _REFUGIOS[zona]


def _push_alerta(a: dict) -> dict:
    d = estado().datos
    lat, lon = (a["lat"], a["lon"]) if a.get("lat") is not None else _centro_zona(d, a["zona"])
    carga = {"tipo": "alerta_zona", "id": a["id"], "nivel": a["nivel"], "titulo": a["titulo"], "texto": a["texto"],
             "zona": a["zona"]}
    return servicio_push().enviar_alerta(carga, lat, lon)


@lru_cache(maxsize=1)
def alertas() -> AL.MotorAlertas:
    return AL.MotorAlertas(operacion().alertas, refugio_de=_refugio_zona, push=_push_alerta)


async def _vigia_alertas() -> None:
    await asyncio.sleep(60)  # deja que las fuentes en vivo traigan su primera lectura
    while True:
        try:
            s = estado()
            senales = _senales_actuales(s)
            for z in s.datos.zonas.values():
                sz = senales.get(z.id)
                if z.umbral_lluvia_mm_h and sz and sz.mm_h is not None:
                    await asyncio.to_thread(alertas().evaluar_lluvia, s.datos, s.antes, z.id, sz.mm_h)
        except Exception:  # noqa: BLE001  (una vuelta fallida no detiene el vigía)
            pass
        await asyncio.sleep(300)


class PedidoDespacho(BaseModel):
    zona: str = Field(max_length=10)
    nivel: Literal[1, 2, 3] = 2
    mm: float | None = Field(default=None, ge=0, le=300)
    situacion: str | None = Field(default=None, max_length=60)
    sms_real: bool = True  # False: todo queda simulado aunque Vonage esté configurado


def _zona_o_404(zona: str) -> None:
    if zona not in estado().datos.zonas:
        raise HTTPException(404, "Zona no encontrada")


@app.get("/api/alertas/vista-previa")
def api_alertas_vista_previa(zona: str, mm: float | None = None, rol: str = Depends(solo_funcionario)) -> dict:
    """Texto exacto del SMS, conteos por consentimiento y modo de Vonage, sin enviar nada."""
    _zona_o_404(zona)
    s = estado()
    return alertas().vista_previa(s.datos, s.antes, zona, mm=mm)


@app.post("/api/alertas/despachar")
def api_alertas_despachar(p: PedidoDespacho, rol: str = Depends(solo_funcionario)) -> dict:
    """Despacho manual de la alcaldía. Nivel 2: 1 SMS real al número de prueba (si Vonage está configurado) y los
    hogares del dataset con acepta_notificaciones = True en modo simulado auditado; más push y bandeja."""
    _zona_o_404(p.zona)
    s = estado()
    r = alertas().despachar(s.datos, s.antes, p.zona, nivel=p.nivel, disparo="manual", situacion=p.situacion,
                            mm=p.mm, sms_real=p.sms_real, origen="manual", rol=rol)
    operacion().registrar(rol, "despachar_alerta", f"{p.zona} · {AL.NOMBRE_NIVEL[p.nivel]}")
    return r


@app.get("/api/funcionario/alertas/despachos")
def api_despachos(rol: str = Depends(solo_funcionario)) -> list[dict]:
    return operacion().alertas.despachos()


def _dispositivo(d: str | None) -> str | None:
    import re as _re
    return d if d and _re.fullmatch(r"[A-Za-z0-9_-]{8,64}", d) else None


@app.get("/api/ciudadano/notificaciones")
def api_bandeja(dispositivo: str | None = None) -> dict:
    """Alertas activas y de las últimas 24 h, por zona. Sin datos de hogares ni teléfonos. `dispositivo` es un
    identificador aleatorio del navegador para recordar qué alertas ya se leyeron."""
    return alertas().bandeja(estado().datos, _dispositivo(dispositivo))


class Lectura(BaseModel):
    dispositivo: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    ids: list[int] = Field(max_length=100)


@app.post("/api/ciudadano/notificaciones/leer")
def api_bandeja_leer(l: Lectura) -> dict:
    operacion().alertas.marcar_leidas(l.dispositivo, l.ids)
    return {"leidas": len(l.ids)}


# --- Narrador QVAC ------------------------------------------------------------------------------------------

RAIZ_MEDIDA = {"mitigar": "mitig", "reubicar": "reubic", "vigilar": "vigil", "comunicar": "comunic"}


@app.get("/api/qvac")
def api_qvac() -> dict:
    return MOTOR.info()


@app.get("/api/narrar/plan")
async def narrar_plan(rol: str = Depends(solo_funcionario)) -> dict:
    plan = _plan_dict(funcionario=True)
    r, zonas = plan["resumen"], plan["zonas"]
    base = " ".join(N.lineas_plan(plan))
    obligatorios: list = [N.alternativas_nombre(z["id"]) for z in zonas[:3]]
    obligatorios += [RAIZ_MEDIDA[z["medida"]] for z in zonas[:1]]
    obligatorios += [str(r["meta"]["criticos_antes"]), str(r["meta"]["criticos_que_bajan"])]
    res = await MOTOR.redactar(N.TAREAS["plan"], base, obligatorios, clave_cache=f"plan:{base}")
    return {"base": base, **res.dict()}


def _zona_o_404(zona_id: str) -> tuple[dict, int]:
    plan = _plan_dict(funcionario=True)
    z = next((z for z in plan["zonas"] if z["id"] == zona_id), None)
    if z is None:
        raise HTTPException(404, "Zona no encontrada")
    return z, len(plan["zonas"])


@app.get("/api/narrar/zona")
async def narrar_zona(nombre: str, rol: str = Depends(solo_funcionario)) -> dict:
    z, total = _zona_o_404(nombre)
    base = " ".join(N.lineas_zona(z, total))
    obligatorios = [N.alternativas_nombre(z["id"]), RAIZ_MEDIDA[z["medida"]], str(z["conteo_antes"]["critico"])]
    res = await MOTOR.redactar(N.TAREAS["zona"], base, obligatorios, clave_cache=f"zona:{base}")
    return {"base": base, **res.dict()}


@app.get("/api/narrar/inmueble/{inmueble_id}")
async def narrar_inmueble(inmueble_id: str, rol: str = Depends(solo_funcionario)) -> dict:
    d = detalle_inmueble(inmueble_id)
    base = " ".join(N.lineas_inmueble(d))
    obligatorios = [str(round(d["antes"]["puntaje"])), N.NOMBRE_NIVEL[d["antes"]["nivel"]]]
    # Los datos del hogar no entran al texto: la ficha es para la familia y solo habla de la vivienda.
    res = await MOTOR.redactar(N.TAREAS["inmueble"], base, obligatorios, clave_cache=f"inm:{base}")
    return {"base": base, **res.dict()}


@app.get("/api/narrar/mensajes")
async def narrar_mensajes(zona: str, rol: str = Depends(solo_funcionario)) -> dict:
    z, _ = _zona_o_404(zona)
    niveles = [estado().por_id[k].nivel_amenaza for c in z["componentes"] for k in c.get("ids", [])]
    nivel = max(niveles, key=K.NIVELES_AMENAZA.index) if niveles else "media"
    sms_base, voz_base = N.texto_sms(z, nivel), N.texto_voz(z, nivel)
    nombre = N.alternativas_nombre(z["id"])
    sms = await MOTOR.redactar(N.TAREAS["sms"], sms_base, [nombre], clave_cache=f"sms:{sms_base}")
    voz = await MOTOR.redactar(N.TAREAS["voz"], voz_base, [nombre], clave_cache=f"voz:{voz_base}")
    return {
        "aviso": "Borradores para revisar. Llena lo que está entre corchetes antes de enviar.",
        "sms": {"base": sms_base, **sms.dict(), "caracteres": len(sms.texto)},
        "voz": {"base": voz_base, **voz.dict()},
    }


# --- Vista ciudadana ----------------------------------------------------------------------------------------

@lru_cache(maxsize=1)
def reportes() -> C.Reportes:
    if DB.activo():
        return C.Reportes(DB.conexion())
    return C.Reportes(os.environ.get("PREVIENE_REPORTES") or _RAIZ / "reportes" / "reportes.sqlite")


def _punto_valido(lat: float, lon: float) -> None:
    if not C.en_area(lat, lon):
        raise HTTPException(422, "La ubicación está fuera del área de Barranquilla")


@lru_cache(maxsize=2048)
def _consulta(lat: float, lon: float) -> dict:
    return C.consultar(estado().datos.poligonos, lat, lon, _zona_publica, _barrio_publico)


def consulta_ciudadana(lat: float, lon: float) -> dict:
    _punto_valido(lat, lon)
    return _consulta(round(lat, 5), round(lon, 5))


@app.get("/api/ciudadano/sectores")
def api_sectores() -> list[dict]:
    """Zonas del plan con un punto central (centro del núcleo de amenaza alta), para buscar «mi zona»."""
    out = []
    for z in estado().datos.zonas.values():
        c = z.poligonos[0].caja
        out.append({"nombre": f"{z.id} · {z.nombre}", "id": z.id, "lat": round((c[1] + c[3]) / 2, 6),
                    "lon": round((c[0] + c[2]) / 2, 6)})
    return sorted(out, key=lambda x: x["id"])


@app.get("/api/ciudadano/consulta")
def api_consulta(lat: float, lon: float) -> dict:
    return consulta_ciudadana(lat, lon)


@app.get("/api/ciudadano/explicar")
async def api_explicar_ciudadano(lat: float, lon: float) -> dict:
    c = consulta_ciudadana(lat, lon)
    base = " ".join(C.lineas_ciudadano(c))
    obligatorios: list = []
    if c["amenazas"]:
        obligatorios.append(c["amenazas"][0]["nivel"])
    if c["sector"]:
        obligatorios += [RAIZ_MEDIDA[c["sector"]["medida"]], "propuesta"]
    res = await MOTOR.redactar(N.TAREAS["ciudadano"], base, obligatorios, clave_cache=f"ciu:{base}")
    return {"base": base, **res.dict()}


@app.get("/api/ciudadano/preguntas")
def api_preguntas() -> list[dict]:
    return [{"clave": p.clave, "pregunta": p.pregunta, "respuesta": p.respuesta} for p in C.PREGUNTAS]


class Pregunta(BaseModel):
    texto: str = Field(min_length=3, max_length=300)


@app.post("/api/ciudadano/preguntar")
async def api_preguntar(p: Pregunta) -> dict:
    # La pregunta no se guarda ni se registra.
    return await C.responder(MOTOR, p.texto)


# Un reporte activo penaliza las rutas seguras de todos: solo se acepta a 100 m o menos de donde está la persona.
RADIO_REPORTE_MAX_M = 100.0


def _texto_distancia(m: float) -> str:
    return f"{round(m)} m" if m < 1000 else f"{m / 1000:.1f} km".replace(".", ",")


def _validar_cercania(r: "NuevoReporte") -> None:
    """La ubicación GPS del celular solo se usa para esta comprobación: no se guarda ni se registra."""
    if r.origen_usuario_lat is None or r.origen_usuario_lng is None:
        raise HTTPException(400, "Activa tu ubicación GPS para verificar que estás en el lugar del reporte.")
    d = distancia_m(r.origen_usuario_lat, r.origen_usuario_lng, r.lat, r.lon)
    if d > RADIO_REPORTE_MAX_M:
        raise HTTPException(400, f"Debes estar a menos de {RADIO_REPORTE_MAX_M:.0f} m para reportar aquí "
                                 f"(estás a {_texto_distancia(d)}).")


class NuevoReporte(BaseModel):
    lat: float
    lon: float
    # Ubicación GPS real del celular al enviar (no se guarda): el reporte debe estar a 100 m o menos.
    origen_usuario_lat: float | None = Field(default=None, ge=-90, le=90)
    origen_usuario_lng: float | None = Field(default=None, ge=-180, le=180)
    tipo: str | None = None          # None: que lo clasifique QVAC (o las palabras clave)
    descripcion: str = Field(min_length=5, max_length=600)
    # JPEG en base64, redibujados por el celular (hasta 1.600 px); el servidor les vuelve a quitar los metadatos.
    fotos: list[Annotated[str, Field(max_length=2_100_000)]] = Field(default_factory=list, max_length=FT.MAX_FOTOS)


@app.post("/api/reportes", status_code=201)
async def api_crear_reporte(r: NuevoReporte) -> dict:
    _punto_valido(r.lat, r.lon)
    if r.tipo is not None and r.tipo not in C.TIPOS_REPORTE:
        raise HTTPException(422, "Tipo de reporte no válido")
    _validar_cercania(r)
    try:
        fotos = FT.decodificar(r.fotos)
    except FT.FotoNoValida as e:
        raise HTTPException(422, f"No se pudo adjuntar: {e}. Toma la foto de nuevo o envía el reporte sin ella.") from None
    descripcion, retirados = C.retirar_datos_personales(" ".join(r.descripcion.split()))
    if r.tipo:
        tipo, por = r.tipo, "persona"
    else:
        tipo, por = await C.clasificar_reporte(MOTOR, descripcion)
    c = consulta_ciudadana(r.lat, r.lon)
    urgente = C.es_urgente(r.descripcion)
    nuevo = reportes().crear(lat=r.lat, lon=r.lon, tipo=tipo, tipo_elegido_por=por, urgente=urgente,
                             descripcion=descripcion, datos_retirados=retirados,
                             sector=c["sector"]["id"] if c["sector"] else None,
                             amenazas=[f"{a['tipo']}:{a['nivel']}" for a in c["amenazas"]], fotos=fotos)
    return {
        **C.seguimiento_publico(nuevo),
        "tipo_elegido_por": por,
        "datos_retirados": retirados,
        "aviso_urgente": (f"Este reporte no es una línea de emergencias. Si hay personas en peligro, llama ya al "
                          f"{C.LINEA_EMERGENCIAS}." if urgente else None),
    }


@app.get("/api/reportes/{codigo}")
def api_seguimiento(codigo: str) -> dict:
    r = reportes().obtener(codigo)
    if r is None:
        raise HTTPException(404, "No hay un reporte con ese código")
    return C.seguimiento_publico(r)


@app.get("/api/funcionario/reportes")
def api_bandeja(rol: str = Depends(solo_funcionario)) -> dict:
    lista = reportes().listar()
    ahora_utc = datetime.now(timezone.utc)
    for r in lista:  # barrio aproximado del punto (agregado público, en caché por coordenada)
        # La misma regla con la que el motor de rutas decide si el reporte penaliza una ruta.
        r["vigente"] = VR.vigente(r, ahora_utc)
        b = _consulta(round(r["lat"], 5), round(r["lon"], 5))["barrio"] if C.en_area(r["lat"], r["lon"]) else None
        r["barrio"] = b["barrio"] if b else None
    return {
        "reportes": lista,
        "por_sector": dict(Counter(r["sector"] or "Fuera de las zonas del plan" for r in lista)),
        "por_estado": {e: sum(r["estado"] == e for r in lista) for e in C.ESTADOS_REPORTE},
        "tipos": C.TIPOS_REPORTE,
        "estados": C.NOMBRE_ESTADO,
        "zonas": [{"id": z.id, "nombre": z.nombre, "tipo": z.tipo} for z in sorted(estado().datos.zonas.values(),
                                                                                key=lambda z: z.id)],
    }


@app.get("/api/funcionario/reportes/{codigo}/fotos/{n}")
def api_foto_reporte(codigo: str, n: int, rol: str = Depends(solo_funcionario)) -> Response:
    """Foto de un reporte, ya sin metadatos. Solo la oficina; cada vista queda en la bitácora."""
    jpeg = reportes().foto(codigo, n)
    if jpeg is None:
        raise HTTPException(404, "No hay una foto con ese número en ese reporte")
    operacion().registrar(rol, "ver_foto_reporte", f"{codigo.strip().upper()} foto {n}")
    return Response(jpeg, media_type="image/jpeg", headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Disposition": f'inline; filename="{codigo.strip().upper()}-{n}.jpg"'})


class CambioEstado(BaseModel):
    estado: str


@app.patch("/api/funcionario/reportes/{codigo}")
def api_cambiar_estado(codigo: str, c: CambioEstado, rol: str = Depends(solo_funcionario)) -> dict:
    if c.estado not in C.ESTADOS_REPORTE:
        raise HTTPException(422, "Estado no válido")
    r = reportes().cambiar_estado(codigo, c.estado)
    if r is None:
        raise HTTPException(404, "No hay un reporte con ese código")
    operacion().registrar(rol, "cambiar_reporte", f"{codigo} → {c.estado}")
    # «En revisión» = la alcaldía validó el reporte → alerta preventiva a ≤ 200 m; «Atendido» → normalizada.
    if c.estado in ("en_revision", "atendido"):
        try:
            s = estado()
            zona = r.get("zona_vinculada") or (RS.zona_en(r["lat"], r["lon"], s.datos.poligonos) or {}).get("id")
            if c.estado == "en_revision":
                alertas().reporte_validado(s.datos, s.antes, r, zona)
            else:
                alertas().reporte_atendido(s.datos, s.antes, r, zona)
        except Exception:  # noqa: BLE001
            pass
    return r


# --- Reportar con la voz (Whisper de QVAC, en el servidor; el audio no se guarda) ---------------------------

class Audio(BaseModel):
    audio_b64: str = Field(min_length=100, max_length=2_000_000)  # ~45 s de WAV mono a 16 kHz


def _guardar_muestra(audio_b64: str, texto: str | None) -> None:
    """Solo para comparar modelos de voz en desarrollo (PREVIENE_VOZ_MUESTRAS=1; apagado por defecto): guarda el WAV
    y lo transcrito en backend/reportes/muestras_voz/, que no se sube al repositorio. En producción no se guarda."""
    if os.environ.get("PREVIENE_VOZ_MUESTRAS") != "1":
        return
    import base64

    carpeta = _RAIZ / "reportes" / "muestras_voz"
    carpeta.mkdir(parents=True, exist_ok=True)
    nombre = datetime.now(AV.ZONA).strftime("%Y%m%d-%H%M%S")
    try:
        (carpeta / f"{nombre}.wav").write_bytes(base64.b64decode(audio_b64))
        (carpeta / f"{nombre}.{MOTOR.modelo_voz}.txt").write_text(texto or "", encoding="utf-8")
    except (OSError, ValueError):
        pass


@app.post("/api/reportes/transcribir")
async def api_transcribir(a: Audio) -> dict:
    texto, fallo, latencia = await MOTOR.transcribir(a.audio_b64, VZ.PROMPT_WHISPER)
    _guardar_muestra(a.audio_b64, texto)
    if texto is None:
        raise HTTPException(503, f"No se pudo pasar el audio a texto ({fallo}). Escribe el reporte a mano.")
    # Datos personales fuera, redacción mejorada sin agregar nada y categoría SOLO de la lista (o «otro»).
    r = await VZ.procesar(MOTOR, texto)
    return {**r, "modelo": MOTOR.modelo_voz, "latencia_s": latencia}
class VinculoZona(BaseModel):
    zona: str | None = None


@app.patch("/api/funcionario/reportes/{codigo}/zona")
def api_vincular_zona(codigo: str, v: VinculoZona, rol: str = Depends(solo_funcionario)) -> dict:
    if v.zona is not None and v.zona not in estado().datos.zonas:
        raise HTTPException(422, "Zona no válida")
    r = reportes().vincular_zona(codigo, v.zona)
    if r is None:
        raise HTTPException(404, "No hay un reporte con ese código")
    operacion().registrar(rol, "vincular_reporte", f"{codigo} → {v.zona or 'sin zona'}")
    return r


# --- Avisos preventivos por arroyos -------------------------------------------------------------------------

PRONOSTICO = AV.ServicioPronostico()
ESCENARIO: dict[str, str | None] = {"clave": None}


@lru_cache(maxsize=1)
def arroyos() -> AV.Arroyos:
    ruta = os.environ.get("PREVIENE_ARROYOS")
    return AV.Arroyos.cargar(Path(ruta) if ruta else None)  # sin ruta: PostgreSQL si está activo


def _zona_en(lat: float, lon: float) -> dict | None:
    """Zona de amenaza del reto en el punto (la de nivel más alto; a igualdad, la que tiene umbral de lluvia)."""
    s = estado()
    pols = C.amenazas_en(s.datos.poligonos, lat, lon)
    if not pols:
        return None
    pols.sort(key=lambda p: (-K.NIVELES_AMENAZA.index(p.nivel), s.datos.zonas[p.id].umbral_lluvia_mm_h is None))
    z = s.datos.zonas[pols[0].id]
    return {"id": z.id, "nombre": z.nombre, "tipo": z.tipo, "nivel": pols[0].nivel, "umbral": z.umbral_lluvia_mm_h}


def _contexto() -> AV.Contexto:
    return AV.Contexto(arroyos(), _zona_en, True, C.en_area)


def _escenario() -> AV.Escenario | None:
    return AV.ESCENARIOS.get(ESCENARIO["clave"] or "")


class Lugar(BaseModel):
    id: str | None = Field(default=None, max_length=40)
    nombre: str = Field(min_length=1, max_length=40)
    lat: float
    lon: float


class Lugares(BaseModel):
    lugares: list[Lugar] = Field(max_length=10)


async def evaluar_lugares(lugares: list[dict]) -> dict:
    """Los lugares llegan del celular, se evalúan y no se guardan."""
    ahora = datetime.now(AV.ZONA)
    ctx, esc = _contexto(), _escenario()
    celdas = AV.celdas_necesarias(lugares, ctx.arroyos)
    if esc:
        series = AV.series_de_escenario(esc, celdas, lugares, ahora)
    else:
        series = await PRONOSTICO.series(celdas, ahora)
    return {
        "avisos": [AV.evaluar_lugar(l, ctx, series, esc, ahora) for l in lugares],
        "generado_en": ahora.isoformat(timespec="seconds"),
        "reglas": AV.REGLAS,
        "escenario": ({"clave": esc.clave, "nombre": esc.nombre, "descripcion": esc.descripcion} if esc else None),
        "error_pronostico": None if esc else PRONOSTICO.ultimo_error,
    }


@app.get("/api/arroyos")
def api_arroyos() -> dict:
    a = arroyos()
    return {**a.geojson, "metadatos": a.metadatos}


@app.post("/api/avisos/evaluar")
async def api_evaluar(l: Lugares) -> dict:
    return await evaluar_lugares([x.model_dump() for x in l.lugares])


@app.post("/api/avisos/explicar")
async def api_explicar_aviso(l: Lugar) -> dict:
    a = (await evaluar_lugares([l.model_dump()]))["avisos"][0]
    base = AV.texto_aviso(a)
    obligatorios: list = [a["color"].lower(), l.nombre]
    if a["arroyo"] and a["arroyo"]["nombre"] in base:
        obligatorios.append(a["arroyo"]["nombre"])
    res = await MOTOR.redactar(N.TAREAS["aviso"], base, obligatorios,
                               clave_cache=f"aviso:{ESCENARIO['clave']}:{base}")
    return {"base": base, **res.dict()}


@app.get("/api/avisos/escenarios")
def api_escenarios() -> dict:
    return {"activo": ESCENARIO["clave"],
            "escenarios": [{"clave": e.clave, "nombre": e.nombre, "descripcion": e.descripcion}
                           for e in AV.ESCENARIOS.values()]}


class CambioEscenario(BaseModel):
    clave: str | None = None


@app.put("/api/avisos/escenario")
def api_cambiar_escenario(c: CambioEscenario) -> dict:
    """Modo demostración: cambia el escenario simulado para todos. `null` vuelve al pronóstico real."""
    if c.clave is not None and c.clave not in AV.ESCENARIOS:
        raise HTTPException(422, "Escenario no válido")
    ESCENARIO["clave"] = c.clave
    servicio_push().despertar()  # con el nuevo escenario, revisa ya las suscripciones
    return api_escenarios()


# --- Notificaciones push (sin teléfono) ----------------------------------------------------------------------

async def _series_push(celdas: list[tuple[float, float]]) -> dict:
    """Pronóstico de las celdas suscritas. En un escenario simulado, sin saber qué celda es «del lugar», cada celda
    recibe la lluvia de aguas arriba (la mayor del escenario): el celular hace la evaluación exacta."""
    ahora = datetime.now(AV.ZONA)
    esc = _escenario()
    if esc:
        return AV.series_de_escenario(esc, celdas, [], ahora)
    return await PRONOSTICO.series(celdas, ahora)


class ClavesPush(BaseModel):
    p256dh: str = Field(min_length=20, max_length=200)
    auth: str = Field(min_length=8, max_length=100)


class SuscripcionPush(BaseModel):
    endpoint: str = Field(min_length=20, max_length=800, pattern=r"^https://")
    keys: ClavesPush


class PedidoSuscripcion(BaseModel):
    suscripcion: SuscripcionPush
    lugares: list[Lugar] = Field(min_length=1, max_length=10)


class FinPush(BaseModel):
    endpoint: str = Field(min_length=20, max_length=800)


@app.get("/api/push/clave")
def api_push_clave() -> dict:
    return {"clave_publica": servicio_push().claves.publica}


@app.post("/api/push/suscripcion", status_code=201)
def api_push_suscribir(p: PedidoSuscripcion) -> dict:
    """Guarda la suscripción y SOLO las celdas de ~2 km de los lugares; las coordenadas y los nombres se descartan."""
    lugares = [x.model_dump() for x in p.lugares]
    for l in lugares:
        _punto_valido(l["lat"], l["lon"])
    celdas = PU.celdas_de_lugares(lugares, arroyos())
    s = p.suscripcion
    servicio_push().suscripciones.guardar(s.endpoint, s.keys.p256dh, s.keys.auth, celdas)
    servicio_push().despertar()
    return {"celdas": len(celdas), "guardado": "Solo la dirección de notificación del navegador y celdas de ~2 km."}


@app.post("/api/ciudadano/suscripcion-push", status_code=201)
def api_ciudadano_suscripcion_push(p: PedidoSuscripcion) -> dict:
    """Igual que /api/push/suscripcion: el celular recibe las alertas de las zonas cercanas a sus lugares."""
    return api_push_suscribir(p)


@app.delete("/api/push/suscripcion")
def api_push_cancelar(f: FinPush) -> dict:
    return {"borrada": servicio_push().suscripciones.borrar(f.endpoint)}


@app.post("/api/push/probar")
async def api_push_probar(f: FinPush) -> dict:
    r = await servicio_push().probar(f.endpoint)
    if r == "sin_suscripcion":
        raise HTTPException(404, "Esta suscripción no está registrada")
    if r != "ok":
        raise HTTPException(502, f"El servicio de notificaciones del navegador no aceptó el envío ({r}).")
    return {"enviado": True}


@app.get("/api/push/estado")
def api_push_estado() -> dict:
    i = servicio_push().info()
    return {k: v for k, v in i.items() if k != "clave_publica"}


# --- Umbral propio de cada inmueble y riesgo en vivo -------------------------------------------------------------

def _umbral_dict(s: Estado, inmueble_id: str) -> dict | None:
    u = s.umbrales.get(inmueble_id)
    if u is None:
        return None
    senales = _senales_actuales(s)
    vivo = _vivos(s, senales)[0].get(inmueble_id)
    sz = senales.get(s.datos.por_id[inmueble_id].id_zona)
    return {"umbral_zona_mm_h": u.umbral_zona_mm_h, "umbral_mm_h": u.umbral_mm_h,
            "umbral_acumulado_mm": u.umbral_acumulado_mm, "horas_acumulado": U.HORAS_ACUMULADO,
            "susceptibilidad": u.susceptibilidad, "componentes": u.componentes,
            "lluvia_mm_h": sz.mm_h if sz else None,
            "en_vivo": _vivo_dict(vivo) if vivo else None}


def _vivo_dict(v: U.EnVivo) -> dict:
    return {"intensidad": v.intensidad, "estado": v.estado, "puntaje": v.puntaje, "nivel": v.nivel,
            "puntaje_en_vivo": v.puntaje_en_vivo, "nivel_en_vivo": v.nivel_en_vivo, "motivo": v.motivo}


def _senales_repeticion(s: Estado, hora: datetime) -> dict[str, U.Senales]:
    """Señales de una hora de la serie de septiembre de 2026 (estaciones del reto): para reproducir el mes."""
    t = hora.replace(tzinfo=None, minute=0, second=0, microsecond=0)
    out = {}
    for z in s.datos.zonas.values():
        e = s.lluvia.estacion.get(z.id)
        if e:
            out[z.id] = U.Senales(s.lluvia.mm(e.id, t), s.lluvia.acumulado(e.id, t, U.HORAS_ACUMULADO),
                                  f"Estación {e.id} (datos del reto)")
    return out


def _senales_actuales(s: Estado) -> dict[str, U.Senales]:
    return TABLERO.senales()


def _fuego_por_inmueble(s: Estado) -> dict[str, float]:
    focos = TABLERO.focos()
    if not focos:
        return {}
    out = {}
    for i in s.datos.inmuebles:
        out[i.id] = min(distancia_m(i.lat, i.lon, f["lat"], f["lon"]) for f in focos)
    return out


def _vivos(s: Estado, senales: dict[str, U.Senales], con_fuego: bool = True) -> tuple[dict[str, U.EnVivo], dict]:
    vivos = U.evaluar_zonas(s.datos, s.antes, s.umbrales, senales, _fuego_por_inmueble(s) if con_fuego else None)
    return vivos, U.resumen(s.datos, vivos)


def _notas_fuentes(d: dict | None) -> list[str]:
    """Lo que dice cada fuente sobre la zona, en frases cortas (estación usada, contexto, alertas oficiales)."""
    if not d:
        return []
    notas = [x["detalle"] for x in d["lluvia"] if x.get("detalle")]
    notas += [x["detalle"] for x in d.get("contexto", [])]
    for a in d["alertas"]:
        notas.append(f"{a.get('titulo', 'Alerta oficial')}{' — ya vencida' if a.get('estado') == 'vencida' else ''}")
    return list(dict.fromkeys(notas))


@app.get("/api/funcionario/en-vivo")
def api_en_vivo(hora: datetime | None = None, rol: str = Depends(solo_funcionario)) -> dict:
    """Riesgo en vivo de cada inmueble con su umbral propio. Sin `hora`: señales actuales (fuentes en vivo).
    Con `hora`: reproduce esa hora de septiembre de 2026 con las estaciones del reto."""
    s = estado()
    senales = _senales_repeticion(s, hora) if hora else _senales_actuales(s)
    vivos, res = _vivos(s, senales, con_fuego=hora is None)
    detalle_fuentes = {} if hora else TABLERO.por_zona()
    zonas = []
    for z in s.datos.zonas.values():
        sz = senales.get(z.id) or U.Senales()
        vz = [v for v in vivos.values() if s.por_id[v.id].id_zona == z.id]
        zonas.append({"zona": z.id, "nombre": z.nombre, "tipo": z.tipo, "umbral_zona_mm_h": z.umbral_lluvia_mm_h,
                      "mm_h": sz.mm_h, "acumulado_72h": sz.acumulado_72h, "fuente": sz.fuente_lluvia, "alerta_deslizamiento": sz.alerta_deslizamiento,
                      "alerta_incendio": sz.alerta_incendio, "fuente_alerta": sz.fuente_alerta,
                      "en_alerta": sum(v.estado == "alerta" for v in vz),
                      "en_preaviso": sum(v.estado == "preaviso" for v in vz),
                      "suben_a_critico": sum(v.nivel != "critico" and v.nivel_en_vivo == "critico" for v in vz),
                      "personas_en_alerta": sum(s.por_id[v.id].num_personas for v in vz if v.estado == "alerta"),
                      "notas": _notas_fuentes(detalle_fuentes.get(z.id))})
    activos = sorted((v for v in vivos.values() if v.estado != "normal" or v.nivel_en_vivo != v.nivel),
                     key=lambda v: (-v.puntaje_en_vivo, v.id))
    inmuebles = []
    for v in activos[:300]:
        i, u = s.por_id[v.id], s.umbrales[v.id]
        inmuebles.append({"id": v.id, "zona": i.id_zona, "barrio": i.barrio, "lat": i.lat, "lon": i.lon,
                          "personas": i.num_personas, "vulnerables": i.vulnerables, "umbral_mm_h": u.umbral_mm_h,
                          "umbral_zona_mm_h": u.umbral_zona_mm_h, **_vivo_dict(v)})
    return {"modo": "repeticion" if hora else "en_vivo", "hora": hora.isoformat() if hora else None,
            "resumen": res, "zonas": zonas, "inmuebles": inmuebles, "total_activos": len(activos),
            "fuentes": TABLERO.estado_fuentes(), "parametros": U.parametros()}


@app.get("/api/publico/fuentes")
def api_fuentes() -> dict:
    """Estado de las fuentes en vivo y lo que dicen por zona (agregado: no hay datos de personas)."""
    return {"fuentes": TABLERO.estado_fuentes(), "zonas": TABLERO.por_zona()}


# Asistente de campo dentro del aplicativo: entiende mensajes cortos y propone cambios que la persona confirma.
app.include_router(rutas_asistente.crear_router(
    solo_campo, quien, lambda: operacion().seguimiento, MOTOR,
    registrar=lambda *a: operacion().registrar(*a)))


# Puntos de ayuda (OpenStreetMap) y ruta a pie que evita cruzar arroyos.
# La ruta segura ciudadana cuenta los reportes activos cerca de cada ruta (solo cuántos: no expone su contenido).
async def _modo_ruta(lat: float, lon: float) -> str:
    """Modo del motor de rutas en un punto: «emergencia» con lluvia sobre el umbral de la zona, lluvia fuerte en zona
    expuesta o alerta oficial (naranja o rojo, con datos reales o con el escenario simulado); si no, «preventivo»."""
    a = (await evaluar_lugares([{"id": "ruta", "nombre": "Origen de la ruta", "lat": lat, "lon": lon}]))["avisos"][0]
    return "emergencia" if a["estado"] in ("naranja", "rojo") else "preventivo"


app.include_router(router_ayuda(solo_funcionario, lambda: estado().datos,
                                lambda rol, accion, recurso: operacion().registrar(rol, accion, recurso),
                                obtener_reportes=lambda: reportes().listar(), obtener_modo=_modo_ruta))


# Si existe el frontend compilado (frontend/dist), se sirve en la misma dirección: útil para la demo.
_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if _DIST.exists():
    app.mount("/assets", StaticFiles(directory=_DIST / "assets"), name="assets")

    @app.get("/{ruta:path}", include_in_schema=False)
    def spa(ruta: str):
        if ruta.startswith("api/"):
            raise HTTPException(404, "Ruta de la API no encontrada")
        archivo = _DIST / ruta
        if ruta and archivo.is_file() and _DIST in archivo.resolve().parents:
            return FileResponse(archivo)
        return FileResponse(_DIST / "index.html")
