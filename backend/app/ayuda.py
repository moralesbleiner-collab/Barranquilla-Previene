"""Puntos de ayuda cercanos y ruta de evacuación a pie, con datos de OpenStreetMap.

- Puntos de ayuda (data/ayuda/puntos.geojson): hospitales, clínicas, bomberos, policía, colegios y universidades
  (posibles albergues), centros comunitarios, puntos de encuentro, refugios y albergues. Un punto es «seguro» frente a
  un tipo de amenaza si queda fuera de TODOS los polígonos de amenaza de ese tipo (un albergue dentro de una zona de
  inundación no protege de esa inundación).
- Ruta a pie (data/ayuda/calles.json): Dijkstra sobre las calles caminables de OSM. No cruza arroyos
  (data/arroyos/arroyos.geojson) salvo por vías marcadas como puente, y cada metro dentro del polígono de amenaza
  cuesta el triple, para que la ruta salga pronto de la zona. Los minutos son una aproximación a 4 km/h.

Es cartografía complementaria (OpenStreetMap, © colaboradores, ODbL), no un registro oficial de albergues: los
colegios son posibles albergues que la alcaldía debe confirmar. Si faltan los archivos, todo responde vacío con
`disponible: False`. Las coordenadas que se consultan no se guardan ni se registran.
"""
from __future__ import annotations

import heapq
import json
import math
import os
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

from . import carga as K
from .geo import Caja, contiene, distancia_m, en_caja

_RAIZ = Path(__file__).resolve().parents[1]
DIR_DEFECTO = _RAIZ / "data" / "ayuda"
DIR_ARROYOS = _RAIZ / "data" / "arroyos"

RADIO_CERCANO_M = 1500          # una zona sin punto seguro a esta distancia es un hallazgo para el plan
VELOCIDAD_M_MIN = 4000 / 60     # 4 km/h: paso de una persona caminando, aproximado
FACTOR_DENTRO = 3.0             # cada metro dentro del polígono de amenaza cuesta el triple
MAX_ENGANCHE_M = 400            # distancia máxima entre un punto y la calle más cercana
MAX_COSTO_RUTA = 12_000         # se deja de buscar pasado este costo (metros ponderados)
CANDIDATOS_RUTA = 8             # puntos seguros más cercanos (en línea recta) que compiten como destino
_CELDA = 0.002                  # lado de la celda de la rejilla espacial (unos 220 m)

ATRIBUCION = "OpenStreetMap, © colaboradores, ODbL"
AVISO = ("Cartografía complementaria de OpenStreetMap, no un registro oficial de albergues. Colegios, universidades "
         "y centros comunitarios son posibles albergues: confirmar con la alcaldía.")
AVISO_RUTA = ("Ruta aproximada sobre las calles de OpenStreetMap: no cruza arroyos salvo por puentes y sale pronto de "
              "la zona de amenaza. El tiempo supone 4 km/h y es solo una aproximación; durante una emergencia siga las "
              "indicaciones de los organismos de socorro (línea 123).")
NOTA_POSIBLE_ALBERGUE = "Posible albergue, confirmar con la alcaldía."


# --- Rejilla espacial ----------------------------------------------------------------------------------------

class _Rejilla:
    """Índice por celdas de `_CELDA` grados: candidatos cercanos sin recorrer todos los elementos."""

    def __init__(self) -> None:
        self.celdas: dict[tuple[int, int], list[int]] = {}

    @staticmethod
    def celda(lon: float, lat: float) -> tuple[int, int]:
        return (math.floor(lon / _CELDA), math.floor(lat / _CELDA))

    def agregar(self, k: int, lon: float, lat: float) -> None:
        self.celdas.setdefault(self.celda(lon, lat), []).append(k)

    def agregar_caja(self, k: int, lon0: float, lat0: float, lon1: float, lat1: float) -> None:
        (i0, j0), (i1, j1) = self.celda(lon0, lat0), self.celda(lon1, lat1)
        for i in range(i0, i1 + 1):
            for j in range(j0, j1 + 1):
                self.celdas.setdefault((i, j), []).append(k)

    def en_caja(self, lon0: float, lat0: float, lon1: float, lat1: float) -> set[int]:
        (i0, j0), (i1, j1) = self.celda(lon0, lat0), self.celda(lon1, lat1)
        out: set[int] = set()
        for i in range(i0, i1 + 1):
            for j in range(j0, j1 + 1):
                out.update(self.celdas.get((i, j), ()))
        return out

    def cerca(self, lon: float, lat: float, radio_m: float) -> set[int]:
        dlat = radio_m / 111_320
        dlon = radio_m / (111_320 * max(0.2, math.cos(math.radians(lat))))
        return self.en_caja(lon - dlon, lat - dlat, lon + dlon, lat + dlat)


def _cruzan(a: tuple[float, float], b: tuple[float, float], c: tuple[float, float], d: tuple[float, float]) -> bool:
    """¿Se cortan los segmentos ab y cd? (plano lon/lat: suficiente a escala de calle)."""
    def orient(p, q, r) -> float:
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])

    def sobre(p, q, r) -> bool:
        return min(p[0], q[0]) <= r[0] <= max(p[0], q[0]) and min(p[1], q[1]) <= r[1] <= max(p[1], q[1])

    o1, o2, o3, o4 = orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
    if ((o1 > 0) != (o2 > 0)) and ((o3 > 0) != (o4 > 0)) and o1 != 0 and o2 != 0 and o3 != 0 and o4 != 0:
        return True
    return ((o1 == 0 and sobre(a, b, c)) or (o2 == 0 and sobre(a, b, d))
            or (o3 == 0 and sobre(c, d, a)) or (o4 == 0 and sobre(c, d, b)))


# --- Datos cargados ------------------------------------------------------------------------------------------

@dataclass
class Punto:
    id: str
    categoria: str
    rotulo: str
    nombre: str | None
    posible_albergue: bool
    lat: float
    lon: float

    def a_dict(self, distancia: float | None = None) -> dict:
        d = {"id": self.id, "categoria": self.categoria, "rotulo": self.rotulo, "nombre": self.nombre,
             "posible_albergue": self.posible_albergue, "lat": self.lat, "lon": self.lon}
        if self.posible_albergue:
            d["nota"] = NOTA_POSIBLE_ALBERGUE
        if distancia is not None:
            d["distancia_m"] = round(distancia)
            d["minutos_a_pie"] = minutos(distancia)
        return d


@dataclass
class Grafo:
    """Calles caminables: nodos (lon, lat) y adyacencia (vecino, metros). Los tramos que cruzan arroyo no entran."""
    lon: list[float] = field(default_factory=list)
    lat: list[float] = field(default_factory=list)
    ady: list[list[tuple[int, float]]] = field(default_factory=list)
    componente: list[int] = field(default_factory=list)
    tamano: dict[int, int] = field(default_factory=dict)
    rejilla: _Rejilla = field(default_factory=_Rejilla)
    tramos_bloqueados: int = 0

    @property
    def vacio(self) -> bool:
        return not self.lon

    @classmethod
    def construir(cls, calles: dict, arroyos: list[list[list[float]]]) -> "Grafo":
        g = cls()
        for lon, lat in calles.get("nodos", []):
            g.lon.append(float(lon))
            g.lat.append(float(lat))
            g.ady.append([])
        # Segmentos de arroyo en una rejilla, para probar cruces solo contra los cercanos.
        segs: list[tuple[tuple[float, float], tuple[float, float]]] = []
        rej_arroyo = _Rejilla()
        for linea in arroyos:
            for a, b in zip(linea, linea[1:]):
                rej_arroyo.agregar_caja(len(segs), min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]))
                segs.append(((a[0], a[1]), (b[0], b[1])))
        for via in calles.get("vias", []):
            _clase, puente, idx = via
            for u, v in zip(idx, idx[1:]):
                if u == v:
                    continue
                pu, pv = (g.lon[u], g.lat[u]), (g.lon[v], g.lat[v])
                if not puente:
                    cand = rej_arroyo.en_caja(min(pu[0], pv[0]), min(pu[1], pv[1]), max(pu[0], pv[0]), max(pu[1], pv[1]))
                    if any(_cruzan(pu, pv, *segs[s]) for s in cand):
                        g.tramos_bloqueados += 1
                        continue
                m = distancia_m(pu[1], pu[0], pv[1], pv[0])
                g.ady[u].append((v, m))
                g.ady[v].append((u, m))
        # Componentes conexas: el origen no debe engancharse a un sendero aislado.
        g.componente = [-1] * len(g.lon)
        for s in range(len(g.lon)):
            if g.componente[s] != -1 or not g.ady[s]:
                continue
            pila, g.componente[s], n = [s], s, 0
            while pila:
                u = pila.pop()
                n += 1
                for v, _m in g.ady[u]:
                    if g.componente[v] == -1:
                        g.componente[v] = s
                        pila.append(v)
            g.tamano[s] = n
        for k in range(len(g.lon)):
            if g.ady[k]:
                g.rejilla.agregar(k, g.lon[k], g.lat[k])
        return g

    def enganchar(self, lat: float, lon: float, componente: int | None = None,
                  max_m: float = MAX_ENGANCHE_M) -> tuple[int, float] | None:
        """Nodo de calle más cercano (de la componente dada o de una componente que no sea un islote)."""
        if self.vacio:
            return None
        mayor = max(self.tamano.values(), default=0)
        minimo = min(200, max(1, mayor // 2))
        mejor: tuple[int, float] | None = None
        for k in self.rejilla.cerca(lon, lat, max_m):
            c = self.componente[k]
            if (componente is not None and c != componente) or (componente is None and self.tamano.get(c, 0) < minimo):
                continue
            d = distancia_m(lat, lon, self.lat[k], self.lon[k])
            if d <= max_m and (mejor is None or d < mejor[1]):
                mejor = (k, d)
        return mejor


@dataclass
class Ayuda:
    puntos: list[Punto]
    grafo: Grafo
    metadatos: dict
    rejilla_puntos: _Rejilla

    @property
    def disponible(self) -> bool:
        return bool(self.puntos)

    @classmethod
    def desde(cls, puntos_geojson: dict | None, calles: dict | None, arroyos: list[list[list[float]]],
              metadatos: dict | None = None) -> "Ayuda":
        puntos = []
        for f in (puntos_geojson or {}).get("features", []):
            p, (lon, lat) = f["properties"], f["geometry"]["coordinates"][:2]
            puntos.append(Punto(p["id"], p["categoria"], p.get("rotulo") or p["categoria"], p.get("nombre"),
                                bool(p.get("posible_albergue")), float(lat), float(lon)))
        rej = _Rejilla()
        for k, p in enumerate(puntos):
            rej.agregar(k, p.lon, p.lat)
        grafo = Grafo.construir(calles, arroyos) if calles else Grafo()
        return cls(puntos, grafo, metadatos or {}, rej)

    @classmethod
    def cargar(cls, directorio: Path, ruta_arroyos: Path) -> "Ayuda":
        def leer(ruta: Path) -> dict | None:
            try:
                return json.loads(ruta.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return None

        arroyos = [f["geometry"]["coordinates"] for f in (leer(ruta_arroyos) or {}).get("features", [])
                   if f.get("geometry", {}).get("type") == "LineString"]
        return cls.desde(leer(directorio / "puntos.geojson"), leer(directorio / "calles.json"), arroyos,
                         leer(directorio / "metadatos.json"))

    # --- Puntos seguros --------------------------------------------------------------------------------------

    def es_seguro(self, k: int, amenazas: list) -> bool:
        p = self.puntos[k]
        return not any(en_caja(a.caja, p.lon, p.lat) and contiene(a.geometria, p.lon, p.lat) for a in amenazas)

    def seguros_cerca(self, lat: float, lon: float, amenazas: list, n: int,
                      radio_max_m: float = 20_000) -> list[tuple[int, float]]:
        """Los `n` puntos seguros más cercanos en línea recta: (índice, metros)."""
        radio = min(1500.0, radio_max_m)
        while True:
            cand = self.rejilla_puntos.cerca(lon, lat, radio)
            dist = sorted((distancia_m(lat, lon, self.puntos[k].lat, self.puntos[k].lon), k) for k in cand)
            out = [(k, d) for d, k in dist if d <= radio and self.es_seguro(k, amenazas)][:n]
            if len(out) >= n or radio >= radio_max_m:
                return out
            radio = min(radio * 2, radio_max_m)

    # --- Ruta ------------------------------------------------------------------------------------------------

    def ruta(self, lat: float, lon: float, amenazas_tipo: list, penalizadas: list, destino: str | None = None) -> dict:
        """Ruta a pie al punto seguro más cercano por la red de calles (Dijkstra con heapq). Con `destino` (id de un
        punto), la ruta va a ese punto, que debe estar entre los puntos seguros cercanos."""
        g = self.grafo
        if g.vacio or not self.puntos:
            return {"disponible": False, "motivo": "No hay calles ni puntos de ayuda descargados."}
        origen = g.enganchar(lat, lon)
        if origen is None:
            return {"disponible": False, "motivo": "El punto está lejos de las calles descargadas de OpenStreetMap."}
        o, enganche_o = origen
        comp = g.componente[o]
        # Destinos: los puntos seguros más cercanos, cada uno enganchado a una calle de la misma red.
        destinos: dict[int, list[tuple[int, float]]] = {}
        candidatos = self.seguros_cerca(lat, lon, amenazas_tipo, CANDIDATOS_RUTA)
        if destino is not None:
            candidatos = [(k, d) for k, d in candidatos if self.puntos[k].id == destino]
            if not candidatos:
                return {"disponible": False, "motivo": "Ese punto no está entre los puntos seguros cercanos."}
        for k, _d in candidatos:
            p = self.puntos[k]
            e = g.enganchar(p.lat, p.lon, componente=comp)
            if e is not None:
                destinos.setdefault(e[0], []).append((k, e[1]))
        if not destinos:
            return {"disponible": False, "motivo": ("Ningún punto seguro cercano es alcanzable a pie por las calles "
                                                    "descargadas sin cruzar un arroyo fuera de un puente.")}

        cajas: list[tuple[Caja, dict]] = [(a.caja, a.geometria) for a in penalizadas]
        dentro_cache: dict[tuple[int, int], bool] = {}

        def dentro(u: int, v: int) -> bool:
            llave = (u, v) if u < v else (v, u)
            r = dentro_cache.get(llave)
            if r is None:
                mx, my = (g.lon[u] + g.lon[v]) / 2, (g.lat[u] + g.lat[v]) / 2
                r = dentro_cache[llave] = any(en_caja(c, mx, my) and contiene(geo, mx, my) for c, geo in cajas)
            return r

        def factor_punto(la: float, lo: float) -> float:
            return FACTOR_DENTRO if any(en_caja(c, lo, la) and contiene(geo, lo, la) for c, geo in cajas) else 1.0

        inicio = enganche_o * factor_punto(lat, lon)
        costo: dict[int, float] = {o: inicio}
        previo: dict[int, int] = {}
        costo_punto: dict[int, float] = {}
        previo_punto: dict[int, tuple[int, float]] = {}  # punto → (nodo de calle, metros de enganche)
        cola: list[tuple[float, int, int]] = [(inicio, 0, o)]  # (costo, 0 = nodo / 1 = llegada a punto, índice)
        llegada: tuple[int, int, float] | None = None  # (punto, nodo, metros de enganche)
        while cola:
            c, es_punto, u = heapq.heappop(cola)
            if es_punto:
                llegada = (u, previo_punto[u][0], previo_punto[u][1])
                break
            if c > costo.get(u, math.inf) or c > MAX_COSTO_RUTA:
                continue
            for k, m in destinos.get(u, ()):
                p = self.puntos[k]
                cp = c + m * factor_punto(p.lat, p.lon)
                if cp < costo_punto.get(k, math.inf):
                    costo_punto[k] = cp
                    previo_punto[k] = (u, m)
                    heapq.heappush(cola, (cp, 1, k))
            for v, m in g.ady[u]:
                cv = c + m * (FACTOR_DENTRO if dentro(u, v) else 1.0)
                if cv < costo.get(v, math.inf):
                    costo[v] = cv
                    previo[v] = u
                    heapq.heappush(cola, (cv, 0, v))
        if llegada is None:
            return {"disponible": False, "motivo": "No se encontró una ruta a pie dentro de la distancia de búsqueda."}
        k, nodo, enganche_d = llegada
        camino = [nodo]
        while camino[-1] != o:
            camino.append(previo[camino[-1]])
        camino.reverse()
        p = self.puntos[k]
        coords = [[round(lon, 6), round(lat, 6)]] + [[g.lon[u], g.lat[u]] for u in camino] + [[p.lon, p.lat]]
        largo = enganche_o + enganche_d
        dentro_m = 0.0
        for u, v in zip(camino, camino[1:]):
            m = distancia_m(g.lat[u], g.lon[u], g.lat[v], g.lon[v])
            largo += m
            if dentro(u, v):
                dentro_m += m
        return {
            "disponible": True,
            "destino": p.a_dict(distancia_m(lat, lon, p.lat, p.lon)),
            "geometria": {"type": "LineString", "coordinates": coords},
            "longitud_m": round(largo),
            "minutos_a_pie": minutos(largo),
            "metros_dentro_zona": round(dentro_m),
            "aviso": AVISO_RUTA,
        }


def minutos(metros: float) -> int:
    """Minutos a pie a 4 km/h (aproximación; mínimo 1)."""
    return max(1, round(metros / VELOCIDAD_M_MIN))


# --- Carga perezosa (una sola vez) ---------------------------------------------------------------------------

_CACHE: dict[str, object] = {}
_LOCK = threading.Lock()


def ayuda() -> Ayuda:
    """Datos de ayuda en memoria; se cargan una vez (PREVIENE_AYUDA cambia la carpeta)."""
    a = _CACHE.get("ayuda")
    if a is None:
        with _LOCK:
            a = _CACHE.get("ayuda")
            if a is None:
                from . import db
                if not os.environ.get("PREVIENE_AYUDA") and not os.environ.get("PREVIENE_ARROYOS") and db.activo():
                    from .db import repositorio as R  # puntos, calles y arroyos desde PostgreSQL
                    m = db.motor()
                    arroyos = [f["geometry"]["coordinates"] for f in R.geojson_arroyos(m)["features"]
                               if f.get("geometry", {}).get("type") == "LineString"]
                    a = _CACHE["ayuda"] = Ayuda.desde(R.geojson_puntos_ayuda(m), R.capa(m, "calles_ayuda"), arroyos,
                                                      R.capa(m, "metadatos_ayuda"))
                else:
                    directorio = Path(os.environ.get("PREVIENE_AYUDA") or DIR_DEFECTO)
                    arroyos = Path(os.environ.get("PREVIENE_ARROYOS") or DIR_ARROYOS) / "arroyos.geojson"
                    a = _CACHE["ayuda"] = Ayuda.cargar(directorio, arroyos)
    return a  # type: ignore[return-value]


def reiniciar() -> None:
    """Olvida los datos en memoria (pruebas o tras volver a importar de OSM)."""
    with _LOCK:
        _CACHE.clear()


def _amenazas_defecto() -> list[K.Poligono]:
    p = _CACHE.get("poligonos")
    if p is None:
        from . import db
        if not os.environ.get("PREVIENE_DATOS") and db.activo():
            p = _CACHE["poligonos"] = K.cargar().poligonos  # zonas de amenaza desde PostgreSQL
        else:
            d = Path(os.environ.get("PREVIENE_DATOS") or K.DIR_DATOS_DEFECTO)
            p = _CACHE["poligonos"] = [q for z in K._cargar_zonas(d / "zonas_amenaza.geojson").values()
                                       for q in z.poligonos]
    return p  # type: ignore[return-value]


def _del_tipo(poligonos: Iterable | None, tipo: str) -> list:
    return [p for p in (poligonos if poligonos is not None else _amenazas_defecto()) if p.tipo == tipo]


def _fuente(a: Ayuda) -> dict:
    return {"atribucion": ATRIBUCION, "aviso": AVISO, "fecha_datos_osm": a.metadatos.get("fecha_datos_osm")}


# --- Funciones públicas --------------------------------------------------------------------------------------

def puntos_seguros_cerca(lat: float, lon: float, tipo_amenaza: str, n: int = 3, poligonos: Iterable | None = None) -> dict:
    """Los `n` puntos de ayuda más cercanos (línea recta) que quedan fuera de toda zona de amenaza del tipo dado."""
    a = ayuda()
    if not a.disponible:
        return {"disponible": False, "puntos": [], **_fuente(a)}
    amenazas = _del_tipo(poligonos, tipo_amenaza)
    return {"disponible": True, "tipo": tipo_amenaza,
            "puntos": [a.puntos[k].a_dict(d) for k, d in a.seguros_cerca(lat, lon, amenazas, n)],
            "distancia": "en línea recta", **_fuente(a)}


def ruta(lat: float, lon: float, tipo_amenaza: str, zona_id: str | None = None,
         poligonos: Iterable | None = None, destino: str | None = None) -> dict:
    """Ruta a pie al punto seguro más cercano. Se penaliza caminar dentro de los polígonos de la zona `zona_id`
    (o de todas las zonas del tipo si no se indica)."""
    a = ayuda()
    amenazas = _del_tipo(poligonos, tipo_amenaza)
    penalizadas = [p for p in amenazas if zona_id is None or p.id == zona_id] or amenazas
    fuente = _fuente(a)
    fuente["aviso_fuente"] = fuente.pop("aviso")  # el «aviso» de la ruta es el de la aproximación
    return {**fuente, **a.ruta(lat, lon, amenazas, penalizadas, destino)}


def resumen_por_zona(datos: K.Datos, n: int = 3) -> dict:
    """Por zona: puntos seguros más cercanos a su centro, cuántos hay a 1.500 m y cuántos inmuebles de la zona no
    tienen ninguno a esa distancia (en línea recta). `sin_punto_cercano` es un hallazgo para el plan."""
    a = ayuda()
    if not a.disponible:
        return {"disponible": False, "zonas": [], **_fuente(a)}
    poligonos = datos.poligonos
    por_zona: dict[str, list[K.Inmueble]] = {}
    for i in datos.inmuebles:
        por_zona.setdefault(i.id_zona, []).append(i)
    zonas = []
    for z in datos.zonas.values():
        if not z.poligonos:
            continue
        amenazas = _del_tipo(poligonos, z.tipo)
        c = z.poligonos[0].caja  # núcleo de amenaza alta (va primero)
        lat, lon = (c[1] + c[3]) / 2, (c[0] + c[2]) / 2
        cercanos = a.seguros_cerca(lat, lon, amenazas, n)
        a_1500 = [k for k in a.rejilla_puntos.cerca(lon, lat, RADIO_CERCANO_M)
                  if distancia_m(lat, lon, a.puntos[k].lat, a.puntos[k].lon) <= RADIO_CERCANO_M
                  and a.es_seguro(k, amenazas)]
        categorias: dict[str, int] = {}
        for k in a_1500:
            categorias[a.puntos[k].categoria] = categorias.get(a.puntos[k].categoria, 0) + 1
        sin_inm, sin_per = 0, 0
        for i in por_zona.get(z.id, []):
            if not a.seguros_cerca(i.lat, i.lon, amenazas, 1, radio_max_m=RADIO_CERCANO_M):
                sin_inm += 1
                sin_per += i.num_personas
        sin_punto = not a_1500
        hallazgo = None
        if sin_punto:
            hallazgo = (f"Ningún punto de ayuda de OpenStreetMap fuera de zonas de {K.NOMBRE_TIPO[z.tipo].lower()} a "
                        f"menos de 1.500 m del centro de la zona: falta identificar un sitio de encuentro o albergue.")
        elif sin_inm:
            hallazgo = (f"Parte de los inmuebles de la zona no tiene un punto de ayuda seguro a menos de 1.500 m: "
                        "conviene identificar un sitio de encuentro más cerca.")
        zonas.append({
            "id": z.id, "nombre": z.nombre, "tipo": z.tipo, "nombre_tipo": K.NOMBRE_TIPO[z.tipo],
            "centro": {"lat": round(lat, 6), "lon": round(lon, 6)},
            "puntos_cercanos": [a.puntos[k].a_dict(d) for k, d in cercanos],
            "puntos_a_1500m": len(a_1500),
            "categorias_a_1500m": dict(sorted(categorias.items())),
            "sin_punto_cercano": sin_punto,
            "inmuebles": len(por_zona.get(z.id, [])),
            "inmuebles_sin_punto_1500m": sin_inm,
            "personas_sin_punto_1500m": sin_per,
            "hallazgo": hallazgo,
        })
    return {"disponible": True, "radio_m": RADIO_CERCANO_M, "distancia": "en línea recta desde el centro de la zona",
            "zonas": zonas, **_fuente(a)}
