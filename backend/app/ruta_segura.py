"""Motor de rutas seguras (SafeRoutingEngine), común a la Alcaldía y a la vista ciudadana.

1. Rutas reales y directas: se le pide al proveedor activo (Google Routes con respaldo de Mapbox, o Mapbox) la ruta entre el origen y el
   destino, con sus alternativas. No se inventan puntos intermedios: nada de vueltas en U ni desvíos por la Vía 40.
2. Origen y destino exactos: cada pin se ancla en perpendicular a la calle de barrio más cercana (red_peatonal); ese
   punto es el que va al proveedor. La línea dibujada empieza en el pin, baja a la calle y termina en el destino.
3. Puntuación con datos en vivo (menos puntos = más segura):
   · Distancia: 1 punto cada 10 m (la ruta corta y directa es la base).
   · Clima: con alerta (lluvia sobre el umbral, alerta oficial o arroyo con alerta) se usa el modo emergencia; si no,
     el preventivo, con pesos leves que no obligan a rodeos con las calles secas.
   · Arroyos: cruzar uno a cielo abierto suma 70 en emergencia (15 en preventivo); uno canalizado o subterráneo, 10 (2).
   · Reportes ciudadanos vigentes (vigencia_reportes: recibidos o en revisión y dentro de su ventana de horas) a
     menos de 45 m: calle inundada, arroyo peligroso o socavación suman 80; árbol o poste caído y quemas, 40. Al marcar
     un reporte como atendido deja de contar en la siguiente consulta (la caché solo guarda las rutas crudas del
     proveedor, no la puntuación). Cada ruta trae en `reportes_en_via` los reportes que la afectan, para dibujarlos.
   · Zonas de amenaza: se premia la ruta que sale antes de la zona donde está el origen y se cuentan los metros dentro
     de zonas de nivel alto y medio.
4. Si hay una sola ruta, es la recomendada; con dos o más, la de menos puntos es la «Más segura» y las otras son
   alternativas. Sin proveedor (sin token o sin conexión), una ruta a pie por las calles de OpenStreetMap.

Privacidad: el origen y el destino se envían al proveedor para calcular la ruta; el servidor no los guarda ni los
registra. De los reportes que afectan una ruta se devuelven el tipo, el estado, la hora y el punto (para dibujarlos
sobre la ruta), con un identificador opaco: nunca la descripción, las fotos ni el código de seguimiento.
"""
from __future__ import annotations

import heapq
import json
import math
import os
import threading
import unicodedata
from collections import OrderedDict
from pathlib import Path
from typing import Iterable

from . import ayuda as A
from . import carga as K
from . import red_peatonal as RP
from . import rutas_mapbox as R
from . import vigencia_reportes as V
from .geo import contiene, distancia_m, en_caja, longitud_m
from .proveedores_rutas import ProveedorRutas, RutaCruda, proveedor_activo

MAX_RUTAS = 3
PASO_M = 10.0                    # muestreo de la línea para medir zonas y reportes
RADIO_REPORTE_M = 45.0
LARGO_MAX = 1.8                  # una alternativa no puede ser 80 % más larga que la más corta…
LARGO_EXTRA_M = 500.0            # …salvo que la diferencia sea de menos de 500 m
VELOCIDAD_PIE_M_S = 4000 / 3600
ORDEN_NIVEL = {"media": 1, "alta": 2}
MAX_CACHE = 500
PUNTOS_POR_METRO = 0.1
PESOS = {
    "emergencia": {"abierto": 70, "canalizado": 10, "salida": 0.15, "alta": 0.08, "media": 0.03},
    "preventivo": {"abierto": 15, "canalizado": 2, "salida": 0.02, "alta": 0.02, "media": 0.005},
}
CATEGORIA_REPORTE = {"encharcamiento": "critico", "tierra": "critico", "arbol": "medio", "humo": "medio"}
PUNTOS_REPORTE = {"critico": 80, "medio": 40}
# Demora realista que un reporte activo a menos de 45 m le suma al tiempo del proveedor: calle inundada o arroyo
# peligroso, y tierra o muro que se mueve, obligan a esperar o a rodear (+4 min); un árbol o poste caído, o humo en la
# vía, frenan el paso (+2 min).
RETRASO_REPORTE_S = {"encharcamiento": 240, "tierra": 240, "arbol": 120, "humo": 120}
# Cómo se nombra cada tipo en la tarjeta y en el marcador sobre la ruta.
NOMBRE_EN_VIA = {"encharcamiento": "Calle inundada o arroyo peligroso", "tierra": "Tierra o muro que se mueve",
                 "arbol": "Árbol o poste caído", "humo": "Quema o humo en la vía"}



def _nombre_en_via(r: dict) -> str:
    """El nombre del botón que tocó la persona va al inicio de la descripción («Calle inundada…»): de ahí sale el nombre
    exacto. La descripción en sí nunca se devuelve."""
    d = str(r.get("descripcion") or "").strip().lower()
    for nombre in ("Calle inundada", "Arroyo peligroso"):
        if r.get("tipo") == "encharcamiento" and d.startswith(nombre.lower()):
            return nombre
    return NOMBRE_EN_VIA.get(r.get("tipo", ""), r.get("tipo", ""))
DESVIO_VIA_RAPIDA_M = 800.0
CATEGORIAS_REFUGIO = {"hospital", "clinica", "colegio", "policia", "bomberos", "centro_comunitario", "albergue",
                      "refugio", "punto_encuentro"}


# --- Arroyos según su canalización ----------------------------------------------------------------------------

_ARROYOS: dict[str, tuple[list, list]] = {}
_LOCK = threading.Lock()


def arroyos() -> tuple[list, list]:
    """(a cielo abierto, canalizados o subterráneos) de OpenStreetMap. «Sin dato de canal» cuenta como abierto.
    Con PostgreSQL activo (y sin PREVIENE_ARROYOS) salen de la tabla cauces."""
    from . import db
    en_base = not os.environ.get("PREVIENE_ARROYOS") and db.activo()
    ruta = Path(os.environ.get("PREVIENE_ARROYOS") or A.DIR_ARROYOS) / "arroyos.geojson"
    clave = "postgresql" if en_base else str(ruta)
    a = _ARROYOS.get(clave)
    if a is None:
        with _LOCK:
            a = _ARROYOS.get(clave)
            if a is None:
                abiertos: list = []
                canalizados: list = []
                if en_base:
                    from .db.repositorio import geojson_arroyos
                    geo = geojson_arroyos(db.motor())
                else:
                    geo = json.loads(ruta.read_text(encoding="utf-8")) if ruta.exists() else {}
                if geo:
                    for f in geo.get("features", []):
                        g, p = f.get("geometry") or {}, f.get("properties") or {}
                        lista = canalizados if p.get("canalizacion_osm") == "subterraneo" else abiertos
                        if g.get("type") == "LineString":
                            lista.append(g["coordinates"])
                        elif g.get("type") == "MultiLineString":
                            lista.extend(g["coordinates"])
                a = _ARROYOS[clave] = (abiertos, canalizados)
    return a


# --- Geometría -----------------------------------------------------------------------------------------------

def _muestras(linea: list) -> list[tuple[float, float, float]]:
    """Puntos medios de tramos de ~10 m a lo largo de la línea: (lon, lat, metros que representa)."""
    out = []
    for (x0, y0), (x1, y1) in zip(linea, linea[1:]):
        m = distancia_m(y0, x0, y1, x1)
        if m <= 0:
            continue
        n = max(1, math.ceil(m / PASO_M))
        for i in range(n):
            t = (i + 0.5) / n
            out.append((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, m / n))
    return out


def _que_contienen(lon: float, lat: float, poligonos: list) -> list:
    return [p for p in poligonos if en_caja(p.caja, lon, lat) and contiene(p.geometria, lon, lat)]


def zona_en(lat: float, lon: float, poligonos: Iterable) -> dict | None:
    """La zona de amenaza de mayor nivel que contiene el punto (o None)."""
    dentro = _que_contienen(lon, lat, list(poligonos))
    if not dentro:
        return None
    p = max(dentro, key=lambda x: ORDEN_NIVEL.get(x.nivel, 0))
    return {"id": p.id, "nombre": p.nombre, "tipo": p.tipo, "nombre_tipo": K.NOMBRE_TIPO.get(p.tipo, p.tipo),
            "nivel": p.nivel}


def _union_extremos(pin: list[float], ancla: list[float] | None, coords: list) -> list:
    """Pin → punto de la calle (en ángulo recto) → inicio de la ruta del proveedor."""
    out = [list(pin)]
    if ancla and distancia_m(pin[1], pin[0], ancla[1], ancla[0]) > 1:
        out.append(list(ancla))
    if coords and distancia_m(out[-1][1], out[-1][0], coords[0][1], coords[0][0]) <= 1:
        coords = coords[1:]
    return out + [list(c) for c in coords]


def linea_exacta(o_pin: list[float], o_ancla: list[float] | None, coords: list, d_ancla: list[float] | None,
                 d_pin: list[float]) -> list:
    """La línea empieza exactamente en el pin de origen y termina exactamente en el pin de destino."""
    ida = _union_extremos(o_pin, o_ancla, coords)
    vuelta = _union_extremos(d_pin, d_ancla, list(reversed(ida)))
    return list(reversed(vuelta))


# --- Evaluación ----------------------------------------------------------------------------------------------

def evaluar(linea: list, poligonos: list, abiertos: list, canalizados: list, reportes: list[dict]) -> dict:
    """Exposición de una ruta: cruces de arroyo por tipo, reportes activos cerca y paso por zonas de amenaza."""
    mu = _muestras(linea)
    if not mu:
        mu = [(linea[0][0], linea[0][1], 0.0)]
    lo = (min(x for x, _y, _m in mu), max(x for x, _y, _m in mu))
    la = (min(y for _x, y, _m in mu), max(y for _x, y, _m in mu))
    cerca_pol = [p for p in poligonos if not (p.caja[2] < lo[0] or p.caja[0] > lo[1] or p.caja[3] < la[0] or p.caja[1] > la[1])]
    metros = {"alta": 0.0, "media": 0.0}
    origen_en = {(p.id, p.nivel) for p in _que_contienen(linea[0][0], linea[0][1], cerca_pol)}
    salida, saliendo = 0.0, bool(origen_en)
    for x, y, m in mu:
        dentro = _que_contienen(x, y, cerca_pol)
        if dentro:
            n = max(dentro, key=lambda p: ORDEN_NIVEL.get(p.nivel, 0)).nivel
            if n in metros:
                metros[n] += m
        if saliendo:
            if origen_en & {(p.id, p.nivel) for p in dentro}:
                salida += m
            else:
                saliendo = False
    margen = RADIO_REPORTE_M / 111_000
    criticos = medios = 0
    retraso = 0.0
    en_via: list[dict] = []
    for r in reportes:
        cat = CATEGORIA_REPORTE.get(r.get("tipo", ""))
        if not cat or not (lo[0] - margen <= r["lon"] <= lo[1] + margen and la[0] - margen <= r["lat"] <= la[1] + margen):
            continue
        if any(distancia_m(r["lat"], r["lon"], y, x) <= RADIO_REPORTE_M for x, y, _m in mu):
            extra = RETRASO_REPORTE_S.get(r.get("tipo", ""), 0)
            retraso += extra
            en_via.append({"id": V.id_publico(r), "tipo": r["tipo"], "categoria": _nombre_en_via(r),
                           "gravedad": cat, "lat": round(r["lat"], 5), "lng": round(r["lon"], 5),
                           "minutos_extra": round(extra / 60), "estado": r.get("estado", "recibido"),
                           "creado_en": r.get("creado_en")})
            if cat == "critico":
                criticos += 1
            else:
                medios += 1
    cruces_a = R._cruces(linea, abiertos) if len(linea) > 1 and abiertos else 0
    cruces_c = R._cruces(linea, canalizados) if len(linea) > 1 and canalizados else 0
    return {"cruces_abiertos": cruces_a, "cruces_canalizados": cruces_c, "reportes_criticos": criticos,
            "reportes_medios": medios, "metros_zona_alta": round(metros["alta"]), "metros_zona_media": round(metros["media"]),
            "salida_zona_m": round(salida), "retraso_reportes_s": retraso, "reportes_en_via": en_via}


def puntos(e: dict, distancia: float, modo: str) -> float:
    w = PESOS.get(modo, PESOS["preventivo"])
    return (PUNTOS_POR_METRO * distancia + w["abierto"] * e["cruces_abiertos"] + w["canalizado"] * e["cruces_canalizados"]
            + PUNTOS_REPORTE["critico"] * e["reportes_criticos"] + PUNTOS_REPORTE["medio"] * e["reportes_medios"]
            + w["salida"] * e["salida_zona_m"] + w["alta"] * e["metros_zona_alta"] + w["media"] * e["metros_zona_media"])


def insignia(e: dict, modo: str) -> dict:
    """El resultado real de la evaluación, en una sola etiqueta para la tarjeta."""
    if e["reportes_criticos"]:
        return {"texto": "⚠️ Reporte activo en vía", "tono": "coral"}
    if e["cruces_abiertos"]:
        n = e["cruces_abiertos"]
        return {"texto": f"⚠️ Cruza {n} arroyo{'s' if n > 1 else ''}", "tono": "coral" if modo == "emergencia" else "ambar"}
    if e["reportes_medios"]:
        n = e["reportes_medios"]
        return {"texto": f"⚠️ {n} reporte{'s' if n > 1 else ''} en la vía", "tono": "ambar"}
    return {"texto": "✓ Sin arroyos abiertos · 0 reportes", "tono": "verde"}


def detalle(e: dict) -> str | None:
    partes = []
    if e["salida_zona_m"]:
        partes.append(f"Sale de la zona en {e['salida_zona_m']} m")
    elif e["metros_zona_alta"] >= 20:
        partes.append(f"{e['metros_zona_alta']} m en zona alta")
    if e["cruces_canalizados"]:
        n = e["cruces_canalizados"]
        partes.append(f"{n} arroyo{'s' if n > 1 else ''} canalizado{'s' if n > 1 else ''}")
    return " · ".join(partes) or None


# --- Motor ---------------------------------------------------------------------------------------------------

class MotorRutaSegura:
    """SafeRoutingEngine: evalúa y ordena las rutas crudas del proveedor activo con los datos espaciales locales."""

    def __init__(self, proveedor: ProveedorRutas | None = None, red: RP.RedPeatonal | None = None,
                 arroyos_dados: tuple[list, list] | None = None):
        self._proveedor = proveedor
        self._red = red
        self._arroyos = arroyos_dados
        self._cache: OrderedDict[str, list[RutaCruda]] = OrderedDict()
        self._lock = threading.Lock()

    @property
    def proveedor(self) -> ProveedorRutas:
        return self._proveedor or proveedor_activo()

    @property
    def red(self) -> RP.RedPeatonal:
        return self._red or RP.red()

    def _crudas(self, o: list[float], d: list[float], perfil: str) -> tuple[list[RutaCruda], str]:
        prov = self.proveedor
        clave = f"{prov.nombre}:{perfil}:{o[0]:.5f},{o[1]:.5f}:{d[0]:.5f},{d[1]:.5f}"
        with self._lock:
            if clave in self._cache:
                self._cache.move_to_end(clave)
                c = self._cache[clave]
                return c, c[0].fuente or prov.nombre
        rutas = prov.rutas(o, d, perfil) or []
        if rutas:
            with self._lock:
                self._cache[clave] = rutas
                while len(self._cache) > MAX_CACHE:
                    self._cache.popitem(last=False)
        return rutas, (rutas[0].fuente if rutas and rutas[0].fuente else prov.nombre)

    def anclar(self, lat: float, lon: float) -> tuple[float, float, float] | None:
        return self.red.anclar(lat, lon)

    def calcular(self, origen: tuple[float, float], destino: tuple[float, float], perfil: str, poligonos: list,
                 cauces_zona: list | None = None, reportes: list[dict] | None = None, modo: str = "preventivo",
                 estricto: bool = False) -> dict:
        """origen y destino: (lat, lon) de los pines. Hasta 3 rutas, la primera la más segura.
        estricto: el origen debe estar a menos de 150 m de una calle (la vista ciudadana no acepta puntos en el río,
        en el puerto ni en predios cerrados)."""
        perfil = perfil if perfil in R.PERFILES else "walking"
        modo = modo if modo in PESOS else "preventivo"
        o_pin, d_pin = [round(origen[1], 6), round(origen[0], 6)], [round(destino[1], 6), round(destino[0], 6)]
        base = {"perfil": perfil, "modo": modo, "origen": {"lat": origen[0], "lon": origen[1]},
                "destino": {"lat": destino[0], "lon": destino[1]},
                "origen_en_zona": zona_en(origen[0], origen[1], poligonos),
                "destino_en_zona": zona_en(destino[0], destino[1], poligonos)}
        ao, ad = self.anclar(*origen), self.anclar(*destino)
        if ao is None and estricto and not self.red.vacia:
            return {**base, "disponible": False, "fuente": None, "rutas": [], "origen_fuera_de_calle": True,
                    "motivo": "El origen no está cerca de ninguna calle (¿río, puerto o un predio cerrado?). Elige otro punto."}
        o_anc = [round(ao[1], 6), round(ao[0], 6)] if ao else None
        d_anc = [round(ad[1], 6), round(ad[0], 6)] if ad else None
        abiertos, canalizados = self._arroyos or arroyos()
        abiertos = abiertos + list(cauces_zona or [])  # los cauces de las zonas del reto: a cielo abierto
        activos = V.vigentes(list(reportes or []))  # la misma regla con la que los mapas pintan los reportes

        crudas, fuente = self._crudas(o_anc or o_pin, d_anc or d_pin, perfil)
        if not crudas:
            local = ruta_local(origen, destino, poligonos)
            if local is None:
                return {**base, "disponible": False, "fuente": "local", "rutas": [],
                        "motivo": "No se encontró una ruta por las calles entre esos dos puntos."}
            crudas, fuente, perfil = [local], "local", "walking"
            base["perfil"] = perfil

        evaluadas = []
        for c in crudas:
            linea = linea_exacta(o_pin, o_anc, c.coords, d_anc, d_pin)
            conector = max(0.0, longitud_m(linea) - longitud_m(c.coords)) if len(c.coords) > 1 else longitud_m(linea)
            dist = c.distancia_m + conector
            e = evaluar(linea, poligonos, abiertos, canalizados, activos)
            # Tiempo real del proveedor (en carro, con el tráfico actual), más los metros a pie del pin a la calle y la
            # demora por reportes activos en la vía. No se recalcula con una velocidad fija.
            base_s = c.duracion_s + conector / VELOCIDAD_PIE_M_S
            trafico = (c.duracion_s - c.duracion_sin_trafico_s) if c.duracion_sin_trafico_s is not None else 0.0
            evaluadas.append({"linea": linea, "distancia": dist, "base": base_s, "trafico": max(0.0, trafico),
                              "duracion": base_s + e["retraso_reportes_s"], "puntos": puntos(e, dist, modo), **e})
        corta = min(x["distancia"] for x in evaluadas)
        evaluadas = [x for x in evaluadas if x["distancia"] <= max(LARGO_MAX * corta, corta + LARGO_EXTRA_M)]
        evaluadas.sort(key=lambda x: x["puntos"])
        evaluadas = evaluadas[:MAX_RUTAS]

        rutas = []
        varias = len(evaluadas) > 1
        for k, e in enumerate(evaluadas, start=1):
            riesgosa = e["cruces_abiertos"] or e["reportes_criticos"]
            etiqueta = ("Ruta recomendada" if not varias else
                        f"Ruta 1 · {'Menor riesgo' if riesgosa else 'Más segura'}" if k == 1 else f"Ruta {k} · Alternativa")
            rutas.append({
                "id": f"ruta-{k}", "puesto": k, "etiqueta": etiqueta,
                "geometria": {"type": "LineString", "coordinates": e["linea"]},
                "distancia_m": round(e["distancia"]), "duracion_s": round(e["duracion"]),
                "minutos": max(1, round(e["duracion"] / 60)), "puntos": round(e["puntos"], 1),
                "duracion_base_s": round(e["base"]), "minutos_base": max(1, round(e["base"] / 60)),
                "retraso_reportes_min": round(e["retraso_reportes_s"] / 60), "trafico_min": round(e["trafico"] / 60),
                **{kk: e[kk] for kk in ("cruces_abiertos", "cruces_canalizados", "reportes_criticos", "reportes_medios",
                                        "metros_zona_alta", "metros_zona_media", "salida_zona_m", "reportes_en_via")},
                # Compatibilidad con la ficha y las tarjetas anteriores.
                "cruces_arroyo": e["cruces_abiertos"], "reportes_cercanos": e["reportes_criticos"] + e["reportes_medios"],
                "metros_zona": e["metros_zona_alta"] + e["metros_zona_media"],
                "salida_rapida": e["salida_zona_m"] <= 150 and e["metros_zona_alta"] <= 150,
                "insignia": insignia(e, modo), "detalle": detalle(e),
            })
        aviso = None
        if rutas and rutas[0]["cruces_abiertos"] and modo == "emergencia":
            aviso = "Todas las rutas cruzan un arroyo a cielo abierto. No lo cruces si lleva agua: espera o elige otro destino."
        elif rutas and rutas[0]["reportes_criticos"]:
            aviso = "Hay un reporte ciudadano activo de calle inundada o arroyo en el camino. Avanza con precaución."
        nombre = {"mapbox": "Mapbox", "google": "Google"}.get(fuente, fuente)
        return {**base, "disponible": bool(rutas), "fuente": fuente, "rutas": rutas, "aviso": aviso,
                "anclaje_m": {"origen": round(ao[2]) if ao else None, "destino": round(ad[2]) if ad else None},
                "nota": (f"Rutas reales de {nombre} ordenadas por seguridad: arroyos, reportes ciudadanos y zonas de "
                         "amenaza. En emergencia sigue las indicaciones de la línea 123." if fuente != "local" else
                         "Ruta a pie estimada con las calles de OpenStreetMap (sin conexión con el proveedor de mapas). "
                         "En emergencia sigue las indicaciones de la línea 123.")}


# --- Refugios cercanos ---------------------------------------------------------------------------------------

def refugios_cercanos(lat: float, lon: float, amenazas: list, n: int = 3, categorias: set[str] | None = None,
                      red: RP.RedPeatonal | None = None) -> list[dict]:
    """Los `n` puntos de ayuda más cercanos fuera de las zonas de amenaza dadas. Se descartan los que quedan al otro
    lado de una vía rápida (Vía 40, Circunvalar) si hay uno seguro de este lado a una distancia a pie menor."""
    a = A.ayuda()
    if not a.disponible:
        return []
    r = red or RP.red()
    cand = []
    for k, dist in a.seguros_cerca(lat, lon, amenazas, max(12, n * 4)):
        p = a.puntos[k]
        if categorias and p.categoria not in categorias:
            continue
        cand.append((dist, k, r.cruza_arterial((lat, lon), (p.lat, p.lon))))
    cand.sort()
    out = []
    for dist, k, cruza in cand:
        # Cruzar una vía rápida obliga a buscar un puente o un semáforo: a pie, el refugio de este lado suele quedar
        # más cerca aunque en línea recta esté más lejos (hasta el doble o 800 m más).
        if cruza and any(not c2 and d2 <= max(2 * dist, dist + DESVIO_VIA_RAPIDA_M) for d2, _k2, c2 in cand):
            continue
        d = a.puntos[k].a_dict(dist)
        d["fuera_de_zona"] = True
        d["cruza_via_rapida"] = cruza
        out.append(d)
        if len(out) >= n:
            break
    return out


def lugares_seguros(lat: float, lon: float, poligonos: list, n: int = 3) -> dict:
    a = A.ayuda()
    if not a.disponible:
        return {"disponible": False, "puntos": []}
    return {"disponible": True, "distancia": "en línea recta",
            "puntos": refugios_cercanos(lat, lon, list(poligonos), n, CATEGORIAS_REFUGIO)}


# --- Respaldo local ------------------------------------------------------------------------------------------

def ruta_local(origen: tuple[float, float], destino: tuple[float, float], poligonos: list) -> RutaCruda | None:
    """Ruta a pie por el grafo de calles de OpenStreetMap (Dijkstra), penalizando las zonas de amenaza. El grafo ya
    no deja cruzar arroyos fuera de los puentes."""
    a = A.ayuda()
    g = a.grafo
    if g.vacio:
        return None
    eo = g.enganchar(*origen)
    if eo is None:
        return None
    ed = g.enganchar(destino[0], destino[1], componente=g.componente[eo[0]])
    if ed is None:
        return None
    s, t = eo[0], ed[0]
    factores: dict[tuple[int, int], float] = {}

    def factor(u: int, v: int) -> float:
        k = (u, v) if u < v else (v, u)
        f = factores.get(k)
        if f is None:
            dentro = _que_contienen((g.lon[u] + g.lon[v]) / 2, (g.lat[u] + g.lat[v]) / 2, poligonos)
            f = factores[k] = A.FACTOR_DENTRO if dentro else 1.0
        return f

    costo_n: dict[int, float] = {s: 0.0}
    previo: dict[int, int] = {}
    cola = [(0.0, s)]
    while cola:
        c, u = heapq.heappop(cola)
        if u == t:
            break
        if c > costo_n.get(u, math.inf) or c > 40_000:
            continue
        for v, m in g.ady[u]:
            cv = c + m * factor(u, v)
            if cv < costo_n.get(v, math.inf):
                costo_n[v] = cv
                previo[v] = u
                heapq.heappush(cola, (cv, v))
    if t not in costo_n:
        return None
    camino = [t]
    while camino[-1] != s:
        camino.append(previo[camino[-1]])
    camino.reverse()
    coords = [[g.lon[u], g.lat[u]] for u in camino]
    largo = longitud_m(coords) if len(coords) > 1 else 0.0
    return RutaCruda(coords, largo, largo / VELOCIDAD_PIE_M_S, "local")


# --- Buscador local ------------------------------------------------------------------------------------------

def _normal(t: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", t.lower()) if unicodedata.category(c) != "Mn")


def buscar_lugares(q: str, n: int = 5) -> list[dict]:
    """Lugares de ayuda de OpenStreetMap cuyo nombre contiene todas las palabras buscadas (sin tildes)."""
    palabras = [w for w in _normal(q).split() if len(w) > 1]
    a = A.ayuda()
    if not palabras or not a.disponible:
        return []
    hallados = []
    for p in a.puntos:
        nombre = _normal(f"{p.nombre or ''} {p.rotulo}")
        if all(w in nombre for w in palabras):
            hallados.append((not _normal(p.nombre or "").startswith(palabras[0]), len(p.nombre or ""), p))
    out: list[dict] = []
    for _e, _l, p in sorted(hallados, key=lambda x: (x[0], x[1])):
        nombre = p.nombre or p.rotulo
        if any(o["nombre"] == nombre and distancia_m(o["lat"], o["lon"], p.lat, p.lon) < 500 for o in out):
            continue  # el mismo lugar mapeado dos veces en OpenStreetMap
        out.append({"id": p.id, "nombre": nombre, "detalle": p.rotulo, "lat": p.lat, "lon": p.lon,
                    "categoria": p.categoria})
        if len(out) >= n:
            break
    return out


# --- Formato para la ficha de la Alcaldía ---------------------------------------------------------------------

def como_ruta_ayuda(res: dict, punto: dict) -> dict:
    """La ruta principal hacia un punto de ayuda, con la forma que usa la ficha del inmueble."""
    if not res.get("disponible") or not res["rutas"]:
        return {"disponible": False, "motivo": res.get("motivo", "No se encontró una ruta."), "fuente": res.get("fuente")}
    r = res["rutas"][0]
    return {
        "disponible": True, "fuente": res["fuente"], "modo": res["modo"], "alternativas": len(res["rutas"]),
        "destino": punto, "geometria": r["geometria"], "longitud_m": r["distancia_m"], "minutos_a_pie": r["minutos"],
        "metros_dentro_zona": r["metros_zona"], "cruces_arroyo": r["cruces_abiertos"],
        "reportes_cercanos": r["reportes_cercanos"], "salida_rapida": r["salida_rapida"], "puntos": r["puntos"],
        "insignia": r["insignia"], "detalle": r["detalle"], "aviso": res.get("nota"),
        "retraso_reportes_min": r["retraso_reportes_min"], "reportes_en_via": r["reportes_en_via"],
    }


MOTOR = MotorRutaSegura()
