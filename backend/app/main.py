"""API de Barranquilla Previene."""
from __future__ import annotations

import os
from collections import Counter
from contextlib import asynccontextmanager
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import datos as mod_datos
from .datos import NOMBRE_TIPO, Datos, Inmueble
from .plan import ORDEN_MEDIDAS, UMBRAL_NO_MITIGABLE, PlanZona, cargar_medidas, evaluaciones_con_plan, planificar
from . import ciudadano as C
from . import narrador as N
from .riesgo import (NIVELES, NOMBRE_MATERIAL, PESO_FISICA, PESO_SOCIAL, PESOS_FISICA, PESOS_SOCIAL, UMBRALES,
                     VALOR_AMENAZA, VALOR_ESTADO, VALOR_FALTANTE, VALOR_MATERIAL, Evaluacion, evaluar, explicar)

MOTOR = N.MotorQVAC()


@asynccontextmanager
async def ciclo_de_vida(_app: FastAPI):
    MOTOR.iniciar_en_segundo_plano()  # carga el modelo en segundo plano; mientras tanto, texto determinista
    yield
    await MOTOR.cerrar()


app = FastAPI(title="Barranquilla Previene", version="0.2.0", lifespan=ciclo_de_vida)


@dataclass
class Estado:
    datos: Datos
    medidas: dict
    por_id: dict[str, Inmueble]
    antes: dict[str, Evaluacion]
    despues: dict[str, Evaluacion]
    zonas: list[PlanZona]
    medida_de_zona: dict[str, str]


@lru_cache(maxsize=1)
def estado() -> Estado:
    directorio = Path(os.environ.get("PREVIENE_DATOS") or mod_datos.DIR_DATOS_DEFECTO)
    d = mod_datos.cargar(directorio)
    medidas = cargar_medidas(directorio)
    antes = {i.id: evaluar(i) for i in d.inmuebles}
    zonas = planificar(d.inmuebles, antes, medidas)
    return Estado(d, medidas, {i.id: i for i in d.inmuebles}, antes, evaluaciones_con_plan(zonas), zonas,
                  {z.zona: z.medida for z in zonas})


def _ev(e: Evaluacion) -> dict:
    return {
        "puntaje": e.puntaje,
        "nivel": e.nivel,
        "tipo_dominante": e.tipo_dominante,
        "reubicado": e.reubicado,
        "explicacion": explicar(e),
        "por_tipo": [{
            "tipo": r.tipo, "nombre_tipo": r.nombre_tipo, "nivel_amenaza": r.nivel_amenaza,
            "a": round(r.a, 3), "vf": round(r.vf, 3), "vs": round(r.vs, 3), "puntaje": round(r.puntaje, 1),
            "factores": [{"grupo": f.grupo, "clave": f.clave, "nombre": f.nombre, "valor": f.valor,
                          "puntaje": round(f.puntaje, 3), "peso": f.peso, "aporte": round(f.aporte, 2),
                          "faltante": f.faltante} for f in r.factores],
        } for r in e.por_tipo],
    }


def _conteo(evs) -> dict[str, int]:
    c = Counter(e.nivel for e in evs)
    return {n: c.get(n, 0) for n in NIVELES}


@app.get("/api/estado")
def api_estado() -> dict:
    s = estado()
    d = s.datos
    return {
        "origen": d.origen,
        "es_demo": d.es_demo,
        "parcial": bool(d.metadatos.get("parcial", False)),
        "titulo": d.metadatos.get("titulo"),
        "nota": d.metadatos.get("nota"),
        "fuentes": d.metadatos.get("fuentes", []),
        "generado_en": d.metadatos.get("generado_en"),
        "zonas_amenaza": len(d.amenazas),
        "inmuebles": len(d.inmuebles),
        "fuera_de_amenaza": d.fuera_de_amenaza,
        "hogares": sum(len(i.hogares) for i in d.inmuebles),
        "avisos": d.avisos,
        "qvac": MOTOR.info(),
    }


@app.get("/api/amenazas")
def api_amenazas() -> dict:
    return {
        "type": "FeatureCollection",
        "features": [{
            "type": "Feature",
            "geometry": z.geometria,
            "properties": {"id": z.id, "nombre": z.nombre, "tipo": z.tipo, "nombre_tipo": NOMBRE_TIPO[z.tipo],
                           "nivel": z.nivel},
        } for z in estado().datos.amenazas],
    }


@app.get("/api/inmuebles")
def api_inmuebles() -> list[dict]:
    """Lista compacta para el mapa: p/n = puntaje y nivel actuales; pd/nd = con el plan."""
    s = estado()
    out = []
    for i in s.datos.inmuebles:
        a, d = s.antes[i.id], s.despues[i.id]
        out.append({"id": i.id, "lat": i.lat, "lon": i.lon, "zona": i.zona, "t": a.tipo_dominante,
                    "p": a.puntaje, "n": a.nivel, "pd": d.puntaje, "nd": d.nivel, "r": d.reubicado})
    return out


@app.get("/api/inmuebles/{inmueble_id}")
def api_inmueble(inmueble_id: str) -> dict:
    s = estado()
    i = s.por_id.get(inmueble_id)
    if i is None:
        raise HTTPException(404, "Inmueble no encontrado")
    medida = s.medida_de_zona[i.zona]
    return {
        "id": i.id, "lat": i.lat, "lon": i.lon, "zona": i.zona, "uso": i.uso,
        "material": NOMBRE_MATERIAL.get(i.material, i.material_original or None),
        "estado": i.estado, "pisos": i.pisos, "ocupacion_informal": i.ocupacion_informal,
        "amenazas": [{"tipo": t, "nombre_tipo": NOMBRE_TIPO[t], "nivel": n, "zona_amenaza": z}
                     for t, (n, z) in i.amenazas.items()],
        "hogares": [{"personas": h.personas, "menores_5": h.menores_5, "mayores_65": h.mayores_65,
                     "personas_discapacidad": h.personas_discapacidad, "pobreza": h.pobreza} for h in i.hogares],
        "antes": _ev(s.antes[i.id]),
        "medida_zona": {"clave": medida, "nombre": s.medidas[medida]["nombre"]},
        "despues": _ev(s.despues[i.id]),
    }


def _zona(z: PlanZona, medidas: dict) -> dict:
    e = z.elegida
    despues = list(e.despues.values())
    return {
        "orden": z.orden,
        "zona": z.zona,
        "tipo_dominante": z.tipo_dominante,
        "nombre_tipo": NOMBRE_TIPO[z.tipo_dominante],
        "inmuebles": len(z.inmuebles),
        "personas": z.personas,
        "conteo_antes": z.conteo_antes,
        "conteo_despues": _conteo(despues),
        "riesgo_medio_antes": round(z.riesgo_medio_antes, 1),
        "riesgo_medio_despues": round(e.riesgo_medio_despues, 1),
        "medida": z.medida,
        "medida_nombre": medidas[z.medida]["nombre"],
        "accion": medidas[z.medida]["acciones"].get(z.tipo_dominante, ""),
        "por_que": z.por_que,
        "por_que_orden": z.por_que_orden,
        "criticos_que_bajan": e.criticos_que_bajan,
        "inmuebles_que_bajan": e.inmuebles_que_bajan,
        "reubicados": e.reubicados,
        "comparacion": [{
            "medida": m, "nombre": medidas[m]["nombre"], "aplicable": sim.aplicable, "nota": sim.nota,
            "criticos_que_bajan": sim.criticos_que_bajan if sim.aplicable else None,
            "criticos_siguen_altos": sim.criticos_siguen_altos if sim.aplicable else None,
            "inmuebles_que_bajan": sim.inmuebles_que_bajan if sim.aplicable else None,
            "riesgo_medio_despues": round(sim.riesgo_medio_despues, 1) if sim.aplicable else None,
            "reubicados": sim.reubicados if sim.aplicable else None,
        } for m, sim in ((m, z.simulaciones[m]) for m in ORDEN_MEDIDAS)],
    }


@app.get("/api/plan")
def api_plan() -> dict:
    s = estado()
    antes, despues = list(s.antes.values()), list(s.despues.values())
    criticos = [i for i, e in s.antes.items() if e.nivel == "critico"]
    zonas = []
    acumulado = 0
    for z in s.zonas:
        acumulado += z.elegida.criticos_que_bajan
        zonas.append({**_zona(z, s.medidas), "criticos_que_bajan_acumulado": acumulado})
    return {
        "resumen": {
            "inmuebles": len(antes),
            "zonas": len(s.zonas),
            "conteo_antes": _conteo(antes),
            "conteo_despues": _conteo(despues),
            "criticos_antes": len(criticos),
            "criticos_que_bajan": sum(1 for i in criticos if s.despues[i].nivel != "critico"),
            "reubicados": sum(e.reubicado for e in despues),
            "personas_en_criticos_antes": sum(s.antes[i].personas or 0 for i in criticos),
            "personas_en_criticos_despues": sum(e.personas or 0 for e in despues if e.nivel == "critico"),
            "riesgo_medio_antes": round(sum(e.puntaje for e in antes) / max(1, len(antes)), 1),
            "riesgo_medio_despues": round(sum(e.puntaje for e in despues) / max(1, len(despues)), 1),
            "medidas": dict(Counter(z.medida for z in s.zonas)),
        },
        "zonas": zonas,
    }


@app.get("/api/supuestos")
def api_supuestos() -> dict:
    s = estado()
    return {
        "formula": "riesgo = 100 × A × (0,5 × Vf + 0,5 × Vs)",
        "peso_fisica": PESO_FISICA, "peso_social": PESO_SOCIAL,
        "valor_amenaza": VALOR_AMENAZA, "valor_material": VALOR_MATERIAL, "valor_estado": VALOR_ESTADO,
        "valor_pisos": {"1": 1.0, "2": 0.5, "3 o más": 0.2},
        "valor_informal": {"sí": 1.0, "no": 0.2},
        "valor_faltante": VALOR_FALTANTE,
        "pesos_fisica": PESOS_FISICA, "pesos_social": PESOS_SOCIAL,
        "umbrales": UMBRALES,
        "umbral_no_mitigable": UMBRAL_NO_MITIGABLE,
        "medidas": s.medidas,
    }


# --- Narrador QVAC -------------------------------------------------------------------------------------------

RAIZ_MEDIDA = {"mitigar": "mitig", "reubicar": "reubic", "vigilar": "vigil", "comunicar": "comunic"}


def _zona_o_404(nombre: str) -> tuple[dict, int]:
    plan = api_plan()
    z = next((z for z in plan["zonas"] if z["zona"] == nombre), None)
    if z is None:
        raise HTTPException(404, "Zona no encontrada")
    return z, len(plan["zonas"])


def _nivel_amenaza_zona(nombre: str, tipo: str) -> str:
    niveles = [i.amenazas[tipo][0] for i in estado().datos.inmuebles if i.zona == nombre and tipo in i.amenazas]
    return max(niveles, key=mod_datos.NIVELES_AMENAZA.index) if niveles else "sin dato"


@app.get("/api/qvac")
def api_qvac() -> dict:
    return MOTOR.info()


@app.get("/api/narrar/plan")
async def narrar_plan() -> dict:
    plan = api_plan()
    r, zonas = plan["resumen"], plan["zonas"]
    base = " ".join(N.lineas_plan(plan))
    obligatorios: list = [N.alternativas_nombre(z["zona"]) for z in zonas[:3]]
    obligatorios += [RAIZ_MEDIDA[z["medida"]] for z in zonas[:1]]
    obligatorios += [str(r["criticos_antes"]), str(r["criticos_que_bajan"])]
    res = await MOTOR.redactar(N.TAREAS["plan"], base, obligatorios, clave_cache="plan")
    return {"base": base, **res.dict()}


@app.get("/api/narrar/zona")
async def narrar_zona(nombre: str) -> dict:
    z, total = _zona_o_404(nombre)
    base = " ".join(N.lineas_zona(z, total))
    obligatorios = [N.alternativas_nombre(z["zona"]), RAIZ_MEDIDA[z["medida"]], str(z["conteo_antes"]["critico"])]
    res = await MOTOR.redactar(N.TAREAS["zona"], base, obligatorios, clave_cache=f"zona:{nombre}")
    return {"base": base, **res.dict()}


@app.get("/api/narrar/inmueble/{inmueble_id}")
async def narrar_inmueble(inmueble_id: str) -> dict:
    d = api_inmueble(inmueble_id)
    s = estado()
    i = s.por_id[inmueble_id]
    tipo_zona = next(z.tipo_dominante for z in s.zonas if z.zona == i.zona)
    accion = s.medidas[d["medida_zona"]["clave"]]["acciones"].get(tipo_zona, "")
    base = " ".join(N.lineas_inmueble(d, accion))
    obligatorios = [RAIZ_MEDIDA[d["medida_zona"]["clave"]], str(round(d["antes"]["puntaje"])),
                    N.NOMBRE_NIVEL[d["antes"]["nivel"]]]
    # Los datos del hogar se procesan solo en este equipo; no se guarda nada en registros.
    res = await MOTOR.redactar(N.TAREAS["inmueble"], base, obligatorios, clave_cache=f"inm:{inmueble_id}")
    return {"base": base, **res.dict()}


@app.get("/api/narrar/mensajes")
async def narrar_mensajes(zona: str) -> dict:
    z, _ = _zona_o_404(zona)
    nivel = _nivel_amenaza_zona(z["zona"], z["tipo_dominante"])
    sms_base, voz_base = N.texto_sms(z, nivel), N.texto_voz(z, nivel)
    nombre = N.alternativas_nombre(z["zona"])
    sms = await MOTOR.redactar(N.TAREAS["sms"], sms_base, [nombre], clave_cache=f"sms:{zona}")
    voz = await MOTOR.redactar(N.TAREAS["voz"], voz_base, [nombre], clave_cache=f"voz:{zona}")
    return {
        "aviso": "Borradores para revisar. Llena lo que está entre corchetes antes de enviar.",
        "sms": {"base": sms_base, **sms.dict(), "caracteres": len(sms.texto)},
        "voz": {"base": voz_base, **voz.dict()},
    }


# --- Vista ciudadana ------------------------------------------------------------------------------------------

_RUTA_REPORTES = Path(__file__).resolve().parents[1] / "reportes" / "reportes.sqlite"


@lru_cache(maxsize=1)
def reportes() -> C.Reportes:
    return C.Reportes(os.environ.get("PREVIENE_REPORTES") or _RUTA_REPORTES)


def _verificar_clave(clave: str | None) -> None:
    """Si PREVIENE_CLAVE_ALCALDIA está definida, la bandeja de reportes la exige en la cabecera X-Clave."""
    esperada = os.environ.get("PREVIENE_CLAVE_ALCALDIA")
    if esperada and clave != esperada:
        raise HTTPException(401, "Clave de la alcaldía incorrecta")


def _punto_valido(lat: float, lon: float) -> None:
    if not C.en_area(lat, lon):
        raise HTTPException(422, "La ubicación está fuera del área de Barranquilla")


def _plan_zona(nombre: str) -> dict | None:
    return next((z for z in api_plan()["zonas"] if z["zona"] == nombre), None)


@lru_cache(maxsize=2048)
def _consulta(lat: float, lon: float) -> dict:
    return C.consultar(estado().datos, lat, lon, api_inmueble, _plan_zona)


def consulta_ciudadana(lat: float, lon: float) -> dict:
    _punto_valido(lat, lon)
    return _consulta(round(lat, 5), round(lon, 5))


@app.get("/api/ciudadano/sectores")
def api_sectores() -> list[dict]:
    """Sectores del plan con un punto central, para buscar «mi sector» sin escribir una dirección."""
    acumulado: dict[str, list[float]] = {}
    for i in estado().datos.inmuebles:
        a = acumulado.setdefault(i.zona, [0.0, 0.0, 0])
        a[0] += i.lat
        a[1] += i.lon
        a[2] += 1
    return sorted(({"nombre": z, "lat": round(a[0] / a[2], 6), "lon": round(a[1] / a[2], 6)}
                   for z, a in acumulado.items()), key=lambda x: x["nombre"])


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
    if c["inmueble"]:
        obligatorios += [str(c["inmueble"]["puntaje"]), N.NOMBRE_NIVEL[c["inmueble"]["nivel"]]]
    if c["sector"]:
        obligatorios += [RAIZ_MEDIDA[c["sector"]["medida"]], "propuesta"]
    res = await MOTOR.redactar(N.TAREAS["ciudadano"], base, obligatorios,
                               clave_cache=f"ciu:{round(lat, 5)}:{round(lon, 5)}")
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


class NuevoReporte(BaseModel):
    lat: float
    lon: float
    tipo: str | None = None          # None: que lo clasifique QVAC (o las palabras clave)
    descripcion: str = Field(min_length=5, max_length=600)


@app.post("/api/reportes", status_code=201)
async def api_crear_reporte(r: NuevoReporte) -> dict:
    _punto_valido(r.lat, r.lon)
    if r.tipo is not None and r.tipo not in C.TIPOS_REPORTE:
        raise HTTPException(422, "Tipo de reporte no válido")
    descripcion, retirados = C.retirar_datos_personales(" ".join(r.descripcion.split()))
    if r.tipo:
        tipo, por = r.tipo, "persona"
    else:
        tipo, por = await C.clasificar_reporte(MOTOR, descripcion)
    c = consulta_ciudadana(r.lat, r.lon)
    urgente = C.es_urgente(r.descripcion)
    nuevo = reportes().crear(lat=r.lat, lon=r.lon, tipo=tipo, tipo_elegido_por=por, urgente=urgente,
                             descripcion=descripcion, datos_retirados=retirados,
                             sector=c["sector"]["nombre"] if c["sector"] else None,
                             amenazas=[f"{a['tipo']}:{a['nivel']}" for a in c["amenazas"]])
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


@app.get("/api/alcaldia/reportes")
def api_bandeja(x_clave: str | None = Header(default=None)) -> dict:
    _verificar_clave(x_clave)
    lista = reportes().listar()
    return {
        "reportes": lista,
        "por_sector": dict(Counter(r["sector"] or "Fuera de los sectores del plan" for r in lista)),
        "por_estado": {e: sum(r["estado"] == e for r in lista) for e in C.ESTADOS_REPORTE},
        "tipos": C.TIPOS_REPORTE,
        "estados": C.NOMBRE_ESTADO,
    }


class CambioEstado(BaseModel):
    estado: str


@app.patch("/api/alcaldia/reportes/{codigo}")
def api_cambiar_estado(codigo: str, c: CambioEstado, x_clave: str | None = Header(default=None)) -> dict:
    _verificar_clave(x_clave)
    if c.estado not in C.ESTADOS_REPORTE:
        raise HTTPException(422, "Estado no válido")
    r = reportes().cambiar_estado(codigo, c.estado)
    if r is None:
        raise HTTPException(404, "No hay un reporte con ese código")
    return r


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
