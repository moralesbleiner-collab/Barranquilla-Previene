"""Alerta cuando la lluvia supera el umbral de una zona (estaciones pluviométricas y umbral_lluvia_mm_h).

Regla, por zona y por hora:
- ALERTA: la estación que cubre la zona registra lluvia ≥ umbral de la zona en esa hora.
- PREAVISO: lluvia ≥ 75 % del umbral.
- NORMAL: por debajo. Las zonas de incendio forestal no tienen umbral de lluvia (la amenaza es la sequía).

Con la serie horaria de septiembre de 2026 se reproduce el mes hora a hora y se valida la regla contra los
eventos históricos registrados en esas mismas zonas y fechas. Todo es simulación con datos sintéticos.

Notificaciones (simuladas, nunca se envía nada):
- alerta general de zona: llega a todos, sin restricción (no identifica a nadie);
- mensaje directo al hogar: solo si acepta_notificaciones = True, por su canal preferido y con el teléfono
  enmascarado; los hogares que no aceptaron quedan cubiertos por la alerta general y, si su inmueble es crítico,
  por una visita.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta

from .carga import Datos, Estacion, Zona
from .modelo import NIVELES, Evaluacion

FRACCION_PREAVISO = 0.75
EVENTOS_POR_LLUVIA = ("Inundación", "Deslizamiento", "Arrastre por corriente", "Agrietamiento de viviendas",
                      "Encharcamiento", "Caída de muro")
ESTADOS = ("normal", "preaviso", "alerta")


@dataclass
class Episodio:
    zona: str
    estacion: str
    inicio: datetime
    fin: datetime          # última hora en alerta
    horas: int
    pico_mm: float
    pico_hora: datetime
    lluvia_total_mm: float


def estacion_por_zona(d: Datos) -> dict[str, Estacion]:
    out: dict[str, Estacion] = {}
    for e in d.estaciones:
        for z in e.zonas:
            out.setdefault(z, e)
    return out


def estado_lluvia(mm: float | None, umbral: float | None) -> str:
    if umbral is None:
        return "sin_umbral"
    if mm is None:
        return "sin_dato"
    if mm >= umbral:
        return "alerta"
    if mm >= FRACCION_PREAVISO * umbral:
        return "preaviso"
    return "normal"


class Lluvia:
    def __init__(self, d: Datos):
        self.d = d
        self.estacion = estacion_por_zona(d)
        self.por_hora: dict[str, dict[datetime, float]] = {k: dict(v) for k, v in d.lluvia.items()}
        horas = sorted({t for v in d.lluvia.values() for t, _ in v})
        self.desde, self.hasta = (horas[0], horas[-1]) if horas else (None, None)
        self.episodios = self._episodios()

    def mm(self, estacion: str, t: datetime) -> float | None:
        return self.por_hora.get(estacion, {}).get(t)

    def acumulado(self, estacion: str, t: datetime, horas: int) -> float:
        return round(sum(self.mm(estacion, t - timedelta(hours=k)) or 0.0 for k in range(horas)), 1)

    def _episodios(self) -> list[Episodio]:
        out: list[Episodio] = []
        for z in self.d.zonas.values():
            est = self.estacion.get(z.id)
            if est is None or z.umbral_lluvia_mm_h is None:
                continue
            actual: Episodio | None = None
            for t, mm in self.d.lluvia.get(est.id, []):
                if mm >= z.umbral_lluvia_mm_h:
                    if actual and t - actual.fin <= timedelta(hours=1):
                        actual.fin, actual.horas = t, actual.horas + 1
                        actual.lluvia_total_mm = round(actual.lluvia_total_mm + mm, 1)
                        if mm > actual.pico_mm:
                            actual.pico_mm, actual.pico_hora = mm, t
                    else:
                        actual = Episodio(z.id, est.id, t, t, 1, mm, t, mm)
                        out.append(actual)
        out.sort(key=lambda e: (e.inicio, e.zona))
        return out

    def estado_zonas(self, t: datetime) -> list[dict]:
        out = []
        for z in self.d.zonas.values():
            est = self.estacion.get(z.id)
            mm = self.mm(est.id, t) if est else None
            out.append({
                "zona": z.id, "nombre": z.nombre, "tipo": z.tipo, "umbral_mm_h": z.umbral_lluvia_mm_h,
                "estacion": est.id if est else None, "mm": mm,
                "acumulado_3h": self.acumulado(est.id, t, 3) if est else None,
                "acumulado_24h": self.acumulado(est.id, t, 24) if est else None,
                "estado": estado_lluvia(mm, z.umbral_lluvia_mm_h) if est else "sin_dato",
            })
        return out

    def validar(self) -> dict:
        """¿La regla habría avisado en los días con eventos por lluvia del periodo con datos de estaciones?"""
        if not self.desde:
            return {"eventos": 0}
        ini, fin = self.desde.date(), self.hasta.date()
        eventos = [e for e in self.d.eventos if ini <= e.fecha <= fin and e.tipo_evento in EVENTOS_POR_LLUVIA
                   and self.d.zonas.get(e.id_zona) and self.d.zonas[e.id_zona].umbral_lluvia_mm_h is not None]
        dias_alerta: dict[str, set[date]] = {}
        for ep in self.episodios:
            dias = dias_alerta.setdefault(ep.zona, set())
            t = ep.inicio
            while t <= ep.fin:
                dias.add(t.date())
                t += timedelta(hours=1)
        detalle = []
        for e in eventos:
            dias = dias_alerta.get(e.id_zona, set())
            # Acierto: hubo alerta ese día o el anterior (el evento se registra con la fecha del reporte).
            acierto = e.fecha in dias or (e.fecha - timedelta(days=1)) in dias
            est = self.estacion.get(e.id_zona)
            pico = max((mm for t, mm in self.d.lluvia.get(est.id, []) if t.date() in (e.fecha, e.fecha - timedelta(days=1))),
                       default=None) if est else None
            dia_est = round(sum(mm for t, mm in self.d.lluvia.get(est.id, []) if t.date() == e.fecha), 1) if est else None
            detalle.append({"id_evento": e.id, "fecha": e.fecha.isoformat(), "zona": e.id_zona,
                            "tipo_evento": e.tipo_evento, "personas_afectadas": e.personas_afectadas,
                            "umbral_mm_h": self.d.zonas[e.id_zona].umbral_lluvia_mm_h, "pico_mm_h": pico,
                            "estacion": est.id if est else None, "lluvia_evento_24h": e.lluvia_mm_24h,
                            "lluvia_estacion_dia": dia_est,
                            "estacion_no_representa": bool(e.lluvia_mm_24h and dia_est is not None
                                                           and dia_est < 0.5 * e.lluvia_mm_24h),
                            "alerta_a_tiempo": acierto})
        dias_con_evento = {(e.id_zona, e.fecha) for e in eventos} | {(e.id_zona, e.fecha + timedelta(days=1))
                                                                    for e in eventos}
        alertas_con_evento = sum(1 for ep in self.episodios if (ep.zona, ep.inicio.date()) in dias_con_evento)
        aciertos = sum(x["alerta_a_tiempo"] for x in detalle)
        return {
            "periodo": {"desde": self.desde.isoformat(), "hasta": self.hasta.isoformat()},
            "eventos": len(eventos),
            "eventos_con_alerta": aciertos,
            "personas_afectadas_con_alerta": sum(x["personas_afectadas"] for x in detalle if x["alerta_a_tiempo"]),
            "personas_afectadas_total": sum(x["personas_afectadas"] for x in detalle),
            "episodios_de_alerta": len(self.episodios),
            "episodios_con_evento": alertas_con_evento,
            "detalle": detalle,
            "eventos_estacion_no_representa": sum(x["estacion_no_representa"] for x in detalle),
            "hallazgo": ("Los eventos que la regla no detecta reportan mucha lluvia en su propio registro "
                         "(lluvia_mm_24h), pero la estación asignada a la zona casi no registró lluvia ese día: la "
                         "estación no representa esa zona. Recomendación: un pluviómetro en cada zona de ladera y una "
                         "regla de lluvia acumulada para deslizamientos, que responden a la lluvia de varios días."),
            "nota": ("Validación con datos sintéticos de un solo mes: sirve para mostrar el método, no para calibrar "
                     "umbrales reales. Un episodio sin evento registrado no es necesariamente una falsa alarma."),
        }


# --- Exposición y notificaciones simuladas --------------------------------------------------------------------

def expuestos(d: Datos, evs: dict[str, Evaluacion], zona: str) -> dict:
    inms = [i for i in d.inmuebles if i.id_zona == zona]
    por_nivel = {n: sum(1 for i in inms if evs[i.id].nivel == n) for n in NIVELES}
    return {
        "inmuebles": len(inms),
        "personas": sum(i.num_personas for i in inms),
        "menores_5": sum(i.menores_5 for i in inms),
        "adultos_mayores": sum(i.adultos_mayores for i in inms),
        "personas_discapacidad": sum(i.personas_discapacidad for i in inms),
        "por_nivel": por_nivel,
    }


ORDEN_NIVEL = {n: k for k, n in enumerate(reversed(NIVELES))}  # crítico primero


def texto_alerta_general(z: Zona, mm: float | None) -> str:
    if z.tipo == "incendio_forestal":  # no depende de la lluvia: el aviso es por fuego o humo cerca de la zona
        return (f"[SIMULACIÓN] Alerta por incendio forestal cerca de la zona {z.id} ({z.nombre}). Aléjese del humo y de "
                f"la vegetación, tenga lista la salida y siga a la autoridad. Emergencias: 123.")
    lluvia = f"lluvia de {mm:g} mm/h" if mm is not None else "lluvia"
    return (f"[SIMULACIÓN] Alerta por {lluvia} sobre el umbral de la zona {z.id} ({z.nombre}). Aléjese de cauces y "
            f"laderas, tenga a mano su kit y siga a la autoridad. Emergencias: 123.")


def _motivo_directo(z: Zona) -> str:
    return ("Incendio forestal cerca: aléjese del humo" if z.tipo == "incendio_forestal"
            else "Lluvia sobre el umbral")


def simular_notificaciones(d: Datos, evs: dict[str, Evaluacion], zona_id: str, mm: float | None = None) -> dict:
    z = d.zonas[zona_id]
    inms = sorted((i for i in d.inmuebles if i.id_zona == zona_id and i.hogares),
                  key=lambda i: (ORDEN_NIVEL[evs[i.id].nivel], -i.vulnerables, i.id))
    directos, sin_consentimiento, visitas = [], 0, []
    for i in inms:
        ev = evs[i.id]
        for h in i.hogares:
            if not h.acepta_notificaciones:
                sin_consentimiento += 1
                if ev.nivel == "critico":
                    visitas.append(i.id)
                continue
            directos.append({
                "id_hogar": h.id, "id_inmueble": i.id, "nivel": ev.nivel, "canal": h.canal_contacto,
                "telefono": h.telefono_enmascarado if h.canal_contacto != "Visita presencial" else None,
                "mensaje": (f"[SIMULACIÓN] Su vivienda en {i.barrio} está en riesgo {ev.nivel.replace('critico', 'crítico')} "
                            f"por {z.tipo.replace('_', ' ')}. {_motivo_directo(z)}: prepare la salida y siga a la "
                            f"autoridad. Emergencias: 123."),
            })
    por_canal: dict[str, int] = {}
    for x in directos:
        por_canal[x["canal"] or "sin canal"] = por_canal.get(x["canal"] or "sin canal", 0) + 1
    return {
        "simulacion": True,
        "aviso": "Simulación: no se envía ningún mensaje. Los teléfonos están enmascarados desde el origen.",
        "zona": {"id": z.id, "nombre": z.nombre, "umbral_mm_h": z.umbral_lluvia_mm_h},
        "alerta_general": {"texto": texto_alerta_general(z, mm), "alcance": "Toda la zona (no identifica a nadie)."},
        "directos": directos,
        "por_canal": por_canal,
        "hogares_sin_consentimiento": sin_consentimiento,
        "visitas_prioritarias": sorted(set(visitas)),
        "regla": "Mensaje directo solo a hogares con acepta_notificaciones = True; los demás reciben la alerta general.",
    }
