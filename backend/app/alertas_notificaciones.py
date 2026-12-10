"""Alertas tempranas y notificaciones: matriz de disparo, SMS por Vonage y avisos push / en la app.

Matriz de disparo
- Nivel 1 · Preventiva (push y en la app): la lluvia de una zona llega al 75-99 % de su umbral, o la alcaldía valida
  un reporte ciudadano (queda a ≤ 200 m de los lugares guardados que lo verán; el cálculo de distancia lo hace el
  celular, que es donde viven los lugares).
- Nivel 2 · Emergencia (SMS + push crítico): lluvia ≥ umbral, evento crítico confirmado en campo, o envío manual de
  la alcaldía.
- Nivel 3 · Normalizada (push informativo): la lluvia lleva 30 minutos bajo el umbral tras una alerta activa, o la
  alcaldía marca como atendido el reporte que originó la alerta.

Ley 1581 de 2012 y antispam
- Los mensajes dirigidos solo van a hogares con acepta_notificaciones = True (filtro en el servidor), primero los de
  inmuebles en riesgo crítico y alto. Los demás quedan contados como excluidos y reciben solo la alerta general.
- Un mismo número no recibe más de un SMS automático cada 120 minutos para la misma zona. El envío manual de la
  alcaldía no tiene esa espera. El enfriamiento guarda un resumen (hash) del número, nunca el número.
- Ningún teléfono sale completo en una respuesta: se enmascara el centro (57300***6368).

Vonage (modo híbrido)
- Las cuentas de prueba de Vonage solo entregan a números verificados. Por eso, al despachar una zona, va UN SMS real
  al número de prueba (VONAGE_TEST_PHONE) y los hogares del dataset quedan como envíos simulados y auditados: sus
  teléfonos ya vienen enmascarados desde el origen, no hay números reales a los que escribir.
- Sin credenciales, con valores de ejemplo, o si Vonage falla (red, cuota, rechazo), el despacho sigue en modo
  simulado sin lanzar excepciones.
- El SMS va en ASCII (sin tildes, ñ ni emojis: evita la codificación UCS-2, que parte el mensaje) y con ≤ 145
  caracteres.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import sqlite3
import threading
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Callable
from zoneinfo import ZoneInfo

ZONA_HORARIA = ZoneInfo("America/Bogota")
URL_VONAGE = "https://rest.nexmo.com/sms/json"
MAX_SMS = 145
ENFRIAMIENTO_MIN = 120
NORMALIZA_MIN = 30
PREVENTIVA_DESDE = 0.75          # fracción del umbral
RADIO_REPORTE_M = 200
LINEA_EMERGENCIAS = "123"

NIVEL_PREVENTIVA, NIVEL_EMERGENCIA, NIVEL_NORMALIZADA = 1, 2, 3
NOMBRE_NIVEL = {1: "Preventiva", 2: "Emergencia", 3: "Normalizada"}
NOMBRE_DISPARO = {"automatico": "Automático por umbral", "manual": "Manual Alcaldía",
                  "reporte": "Reporte ciudadano validado", "campo": "Evento crítico en campo",
                  "normalizacion": "Normalización"}
_MARCADORES = ("tu_api", "tu-api", "your_api", "xxxx", "cambia", "changeme", "ejemplo")
ORDEN_NIVEL_RIESGO = {"critico": 0, "alto": 1, "medio": 2, "bajo": 3}

SITUACION = {"inundacion": "Inundación por lluvia fuerte", "deslizamiento": "Riesgo de deslizamiento por lluvia",
             "incendio_forestal": "Incendio forestal cercano"}  # el SMS los pasa a ASCII; el push conserva las tildes


def ahora_local() -> datetime:
    return datetime.now(ZONA_HORARIA)


# --- Configuración -------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class ConfigSMS:
    proveedor: str = "simulado"
    api_key: str = ""
    api_secret: str = ""
    remitente: str = "Vonage APIs"
    telefono_prueba: str = ""

    @classmethod
    def desde_entorno(cls) -> "ConfigSMS":
        g = lambda k, d="": (os.environ.get(k) or d).strip()  # noqa: E731
        return cls(proveedor=g("SMS_PROVIDER", "simulado").lower(), api_key=g("VONAGE_API_KEY"),
                   api_secret=g("VONAGE_API_SECRET"), remitente=g("VONAGE_FROM_NAME", "Vonage APIs")[:11],
                   telefono_prueba=re.sub(r"\D", "", g("VONAGE_TEST_PHONE")))

    @property
    def credenciales(self) -> bool:
        """Hay credenciales de Vonage utilizables (no vacías ni de ejemplo)."""
        def valida(v: str) -> bool:
            return bool(v) and not any(m in v.lower() for m in _MARCADORES)
        return self.proveedor == "vonage" and valida(self.api_key) and valida(self.api_secret)

    @property
    def modo(self) -> str:
        return "real" if self.credenciales and len(self.telefono_prueba) >= 10 else "simulado"

    def publica(self) -> dict:
        """Lo que puede verse en la alcaldía: nunca la clave ni el número completo."""
        return {"proveedor": "vonage" if self.proveedor == "vonage" else "simulado", "modo": self.modo,
                "credenciales": self.credenciales, "destino_prueba": enmascarar(self.telefono_prueba)}


# --- Texto del SMS -------------------------------------------------------------------------------------------

def ascii_sms(texto: str, maximo: int | None = MAX_SMS) -> str:
    """ASCII imprimible: sin tildes, ñ, emojis ni saltos de línea; recortado en un límite de palabra."""
    t = unicodedata.normalize("NFKD", texto)
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = t.replace("–", "-").replace("—", "-").replace("·", "-").replace("“", '"').replace("”", '"')
    t = "".join(c for c in t if 32 <= ord(c) < 127 or c in "\n\t")
    t = " ".join(t.split())
    if maximo is not None and len(t) > maximo:
        corte = t[:maximo].rsplit(" ", 1)[0].rstrip(" ,.;:-")
        t = corte if len(corte) >= maximo // 2 else t[:maximo]
    return t


def _cortar(t: str, n: int) -> str:
    if len(t) <= n:
        return t
    c = t[:n].rsplit(" ", 1)[0].rstrip(" ,.;:-")
    return c or t[:n]


def texto_sms(situacion: str, zona: str, refugio: str, zona_corta: str | None = None) -> str:
    """`ALERTA Barranquilla Previene: {situacion} en {zona}. Evacua hacia {refugio}. Emergencias: 123`, ≤ 145 ASCII.
    Si no cabe, primero se usa el código de la zona y luego se acorta el refugio y la situación."""
    sit, z, ref = ascii_sms(situacion, None), ascii_sms(zona, None), ascii_sms(refugio, None)
    armar = lambda s, zz, r: (f"ALERTA Barranquilla Previene: {s} en {zz}. Evacua hacia {r}. "  # noqa: E731
                              f"Emergencias: {LINEA_EMERGENCIAS}")
    t = armar(sit, z, ref)
    if len(t) > MAX_SMS and zona_corta:
        z = ascii_sms(zona_corta, None)
        t = armar(sit, z, ref)
    if len(t) > MAX_SMS:
        sobra = len(t) - MAX_SMS
        ref = _cortar(ref, max(18, len(ref) - sobra))
        t = armar(sit, z, ref)
    if len(t) > MAX_SMS:
        sit = _cortar(sit, max(10, len(sit) - (len(t) - MAX_SMS)))
        t = armar(sit, z, ref)
    return ascii_sms(t)


def enmascarar(tel: str | None) -> str | None:
    """57300***6368: se ve el inicio (indicativo y operador) y los 4 últimos dígitos. Un número ya enmascarado
    («314***6696») se devuelve tal cual."""
    if not tel:
        return None
    t = str(tel).strip()
    if "*" in t:
        return t
    d = re.sub(r"\D", "", t)
    if len(d) < 7:
        return "***"
    return f"{d[:5] if len(d) >= 11 else d[:3]}***{d[-4:]}"


def _hash(valor: str) -> str:
    return hashlib.sha256(valor.encode()).hexdigest()[:32]


# --- Vonage --------------------------------------------------------------------------------------------------

def parsear_vonage(datos: Any) -> dict:
    """Respuesta de https://rest.nexmo.com/sms/json → {ok, message_id, estado, error}. status == "0" es éxito."""
    try:
        m = (datos or {}).get("messages") or []
        if not m:
            return {"ok": False, "message_id": None, "estado": None, "error": "Respuesta de Vonage sin mensajes"}
        p = m[0]
        estado = str(p.get("status"))
        if estado == "0":
            return {"ok": True, "message_id": p.get("message-id"), "estado": estado, "error": None,
                    "partes": int((datos or {}).get("message-count") or 1)}
        return {"ok": False, "message_id": None, "estado": estado,
                "error": p.get("error-text") or f"Vonage rechazó el envío (status {estado})"}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "message_id": None, "estado": None, "error": f"Respuesta ilegible: {type(exc).__name__}"}


def _post_httpx(url: str, datos: dict) -> Any:
    import httpx
    r = httpx.post(url, data=datos, timeout=10.0)
    r.raise_for_status()
    return r.json()


def enviar_vonage(cfg: ConfigSMS, destino: str, texto: str,
                  post: Callable[[str, dict], Any] | None = None) -> dict:
    """Un SMS real. Nunca lanza: sin credenciales o ante cualquier error devuelve modo «simulado» con el motivo."""
    destino_m = enmascarar(destino)
    if not cfg.credenciales:
        return {"modo": "simulado", "destino": destino_m, "message_id": None,
                "motivo": "Sin credenciales de Vonage: envío simulado."}
    if not destino or len(re.sub(r"\D", "", destino)) < 10:
        return {"modo": "simulado", "destino": destino_m, "message_id": None,
                "motivo": "Sin número de prueba válido (VONAGE_TEST_PHONE): envío simulado."}
    try:
        datos = (post or _post_httpx)(URL_VONAGE, {"api_key": cfg.api_key, "api_secret": cfg.api_secret,
                                                   "from": cfg.remitente, "to": re.sub(r"\D", "", destino),
                                                   "text": ascii_sms(texto)})
    except Exception as exc:  # noqa: BLE001  (red, tiempo agotado, HTTP 4xx/5xx)
        return {"modo": "simulado", "destino": destino_m, "message_id": None,
                "motivo": f"Vonage no respondió ({type(exc).__name__}): envío simulado."}
    r = parsear_vonage(datos)
    if r["ok"]:
        return {"modo": "real", "destino": destino_m, "message_id": r["message_id"], "motivo": None}
    return {"modo": "simulado", "destino": destino_m, "message_id": None,
            "motivo": f"Vonage no aceptó el envío ({r['error']}): envío simulado."}


# --- Regla de lluvia -----------------------------------------------------------------------------------------

def nivel_por_lluvia(mm: float | None, umbral: float | None) -> int:
    """0 normal · 1 preventiva (75-99 % del umbral) · 2 emergencia (≥ umbral)."""
    if mm is None or not umbral:
        return 0
    if mm >= umbral:
        return NIVEL_EMERGENCIA
    if mm >= PREVENTIVA_DESDE * umbral:
        return NIVEL_PREVENTIVA
    return 0


def distancia_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6_371_000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


# --- Almacén (SQLite, la misma base de la operación) ---------------------------------------------------------

class Almacen:
    def __init__(self, con: sqlite3.Connection, lock: threading.Lock):
        self._con, self._lock = con, lock
        with self._lock, self._con:
            self._con.executescript("""
                CREATE TABLE IF NOT EXISTS alertas (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, creada_en TEXT, zona TEXT, nivel INTEGER, estado TEXT,
                    origen TEXT, ref TEXT, titulo TEXT, texto TEXT, sms TEXT, refugio TEXT, lat REAL, lon REAL,
                    cerrada_en TEXT, cierra TEXT);
                CREATE TABLE IF NOT EXISTS despachos (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT, zona TEXT, nivel INTEGER, disparo TEXT,
                    canal TEXT, destinatarios INTEGER, reales INTEGER, simulados INTEGER, excluidos INTEGER,
                    omitidos INTEGER, telefonos TEXT, message_ids TEXT, modo TEXT, texto TEXT, alerta INTEGER,
                    rol TEXT, nota TEXT);
                CREATE TABLE IF NOT EXISTS envios_sms (clave TEXT, zona TEXT, fecha TEXT);
                CREATE INDEX IF NOT EXISTS envios_sms_clave ON envios_sms (clave, zona);
                CREATE TABLE IF NOT EXISTS lecturas_alertas (dispositivo TEXT, alerta INTEGER,
                    PRIMARY KEY (dispositivo, alerta));
            """)

    # Alertas
    def crear_alerta(self, **a) -> dict:
        a = {"ref": None, "sms": None, "refugio": None, "lat": None, "lon": None, "cierra": None, **a,
             "estado": "activa" if a["nivel"] != NIVEL_NORMALIZADA else "normalizada"}
        a["refugio"] = json.dumps(a["refugio"], ensure_ascii=False) if a["refugio"] else None
        with self._lock, self._con:
            cur = self._con.execute(
                "INSERT INTO alertas (creada_en, zona, nivel, estado, origen, ref, titulo, texto, sms, refugio, lat, lon,"
                " cierra) VALUES (:creada_en, :zona, :nivel, :estado, :origen, :ref, :titulo, :texto, :sms, :refugio,"
                " :lat, :lon, :cierra)", a)
        return self.alerta(cur.lastrowid)

    def alerta(self, id_: int) -> dict | None:
        with self._lock:
            f = self._con.execute("SELECT * FROM alertas WHERE id = ?", (id_,)).fetchone()
        return _alerta(f) if f else None

    def activas(self, zona: str | None = None, origen: str | None = None, ref: str | None = None) -> list[dict]:
        q, p = "SELECT * FROM alertas WHERE estado = 'activa'", []
        for campo, v in (("zona", zona), ("origen", origen), ("ref", ref)):
            if v is not None:
                q += f" AND {campo} = ?"
                p.append(v)
        with self._lock:
            filas = self._con.execute(q + " ORDER BY id DESC", p).fetchall()
        return [_alerta(f) for f in filas]

    def cerrar(self, id_: int, cuando: str) -> None:
        with self._lock, self._con:
            self._con.execute("UPDATE alertas SET estado = 'cerrada', cerrada_en = ? WHERE id = ?", (cuando, id_))

    def recientes(self, desde: str, limite: int = 60) -> list[dict]:
        with self._lock:
            filas = self._con.execute("SELECT * FROM alertas WHERE estado = 'activa' OR creada_en >= ? "
                                      "ORDER BY id DESC LIMIT ?", (desde, limite)).fetchall()
        return [_alerta(f) for f in filas]

    # Despachos (bitácora de envíos, la ve Auditoría)
    def registrar_despacho(self, **d) -> int:
        d = {"rol": None, "nota": None, "alerta": None, "message_ids": "", "telefonos": "", **d}
        with self._lock, self._con:
            cur = self._con.execute(
                "INSERT INTO despachos (fecha, zona, nivel, disparo, canal, destinatarios, reales, simulados, excluidos,"
                " omitidos, telefonos, message_ids, modo, texto, alerta, rol, nota) VALUES (:fecha, :zona, :nivel,"
                " :disparo, :canal, :destinatarios, :reales, :simulados, :excluidos, :omitidos, :telefonos,"
                " :message_ids, :modo, :texto, :alerta, :rol, :nota)", d)
        return cur.lastrowid

    def despachos(self, limite: int = 100) -> list[dict]:
        with self._lock:
            filas = self._con.execute("SELECT * FROM despachos ORDER BY id DESC LIMIT ?", (limite,)).fetchall()
        return [dict(f) for f in filas]

    # Enfriamiento
    def ultimo_envio(self, clave: str, zona: str) -> str | None:
        with self._lock:
            f = self._con.execute("SELECT MAX(fecha) FROM envios_sms WHERE clave = ? AND zona = ?",
                                  (clave, zona)).fetchone()
        return f[0] if f else None

    def marcar_envios(self, claves: list[str], zona: str, fecha: str) -> None:
        if not claves:
            return
        with self._lock, self._con:
            self._con.executemany("INSERT INTO envios_sms (clave, zona, fecha) VALUES (?, ?, ?)",
                                  [(c, zona, fecha) for c in claves])

    # Lecturas (por un identificador aleatorio del navegador: no es un dato personal)
    def leidas(self, dispositivo: str) -> set[int]:
        with self._lock:
            filas = self._con.execute("SELECT alerta FROM lecturas_alertas WHERE dispositivo = ?",
                                      (dispositivo,)).fetchall()
        return {f[0] for f in filas}

    def marcar_leidas(self, dispositivo: str, ids: list[int]) -> None:
        with self._lock, self._con:
            self._con.executemany("INSERT OR IGNORE INTO lecturas_alertas (dispositivo, alerta) VALUES (?, ?)",
                                  [(dispositivo, i) for i in ids])


def _alerta(f: sqlite3.Row) -> dict:
    d = dict(f)
    d["refugio"] = json.loads(d["refugio"]) if d.get("refugio") else None
    return d


# --- Motor ---------------------------------------------------------------------------------------------------

def _iso(t: datetime) -> str:
    return t.isoformat(timespec="seconds")


class MotorAlertas:
    """Decide y despacha. `datos` y `evaluaciones` son los de la app (carga.Datos y modelo.Evaluacion);
    `refugio_de(zona)` devuelve el refugio seguro más cercano (SafeRoutingEngine) o None; `push(alerta)` manda el push
    y devuelve cuántas suscripciones lo recibieron."""

    def __init__(self, almacen: Almacen, config: Callable[[], ConfigSMS] = ConfigSMS.desde_entorno,
                 enviar_sms: Callable[[ConfigSMS, str, str], dict] = enviar_vonage,
                 refugio_de: Callable[[Any, str], dict | None] | None = None,
                 push: Callable[[dict], dict] | None = None):
        self.almacen, self.config, self.enviar_sms = almacen, config, enviar_sms
        self.refugio_de, self.push = refugio_de, push
        self._bajo_desde: dict[str, datetime] = {}
        self._lock = threading.Lock()

    # Destinatarios (Ley 1581)
    @staticmethod
    def destinatarios(datos, evaluaciones, zona: str) -> tuple[list[dict], int]:
        """Hogares de la zona con acepta_notificaciones = True y teléfono, primero crítico y alto. Devuelve también
        cuántos hogares quedan excluidos por no haber autorizado."""
        inms = sorted((i for i in datos.inmuebles if i.id_zona == zona and i.hogares),
                      key=lambda i: (ORDEN_NIVEL_RIESGO.get(evaluaciones[i.id].nivel, 9), -i.vulnerables, i.id))
        elegibles, excluidos = [], 0
        for i in inms:
            for h in i.hogares:
                if h.acepta_notificaciones is not True:
                    excluidos += 1
                    continue
                elegibles.append({"id_hogar": h.id, "id_inmueble": i.id, "nivel": evaluaciones[i.id].nivel,
                                  "telefono": enmascarar(h.telefono_enmascarado), "canal": h.canal_contacto})
        return elegibles, excluidos

    def _refugio(self, datos, zona: str) -> dict | None:
        if not self.refugio_de:
            return None
        try:
            return self.refugio_de(datos, zona)
        except Exception:  # noqa: BLE001  (sin datos de OpenStreetMap: el SMS dice «el punto seguro mas cercano»)
            return None

    def textos(self, datos, zona: str, nivel: int, situacion: str | None = None, mm: float | None = None,
               refugio: dict | None = None) -> dict:
        z = datos.zonas[zona]
        sit = situacion or SITUACION.get(z.tipo, "Emergencia")
        nombre_ref = (refugio or {}).get("nombre") or (refugio or {}).get("rotulo") or "el punto seguro mas cercano"
        nombre = re.sub(r"^(Inundaci[oó]n|Cobertura vegetal)\s+", "", z.nombre)  # la situación ya lo dice
        sms = texto_sms(sit, f"{z.id} {nombre}", nombre_ref, zona_corta=z.id)
        donde = f"{z.id} · {nombre}"
        lluvia = f" ({mm:g} mm/h, umbral {z.umbral_lluvia_mm_h:g})" if mm is not None and z.umbral_lluvia_mm_h else ""
        if nivel == NIVEL_PREVENTIVA:
            titulo = f"Alerta preventiva · {z.id}"
            texto = (f"La lluvia se acerca al umbral de {donde}{lluvia}. Ten listo tu kit y revisa la ruta a "
                     f"{nombre_ref}.")
        elif nivel == NIVEL_EMERGENCIA:
            titulo = f"Emergencia · {z.id}"
            texto = f"{sit} en {donde}{lluvia}. Evacúa hacia {nombre_ref}. Emergencias: {LINEA_EMERGENCIAS}."
        else:
            titulo = f"Situación normalizada · {z.id}"
            texto = f"La situación en {donde} volvió a la normalidad. Sigue atento a las indicaciones de la alcaldía."
        return {"titulo": titulo, "texto": texto, "sms": sms, "situacion": sit}

    def vista_previa(self, datos, evaluaciones, zona: str, situacion: str | None = None,
                     mm: float | None = None) -> dict:
        """Lo que saldría con un envío manual de emergencia, sin enviar nada."""
        cfg = self.config()
        refugio = self._refugio(datos, zona)
        t = self.textos(datos, zona, NIVEL_EMERGENCIA, situacion, mm, refugio)
        elegibles, excluidos = self.destinatarios(datos, evaluaciones, zona)
        return {"zona": _zona(datos, zona), "nivel": NIVEL_EMERGENCIA, "nombre_nivel": NOMBRE_NIVEL[NIVEL_EMERGENCIA],
                "sms": {"texto": t["sms"], "caracteres": len(t["sms"]), "maximo": MAX_SMS, "ascii": t["sms"].isascii()},
                "push": {"titulo": t["titulo"], "texto": t["texto"]}, "refugio": refugio,
                "elegibles": len(elegibles), "excluidos_sin_consentimiento": excluidos,
                "por_nivel": _contar(elegibles, "nivel"), "sms_config": cfg.publica()}

    # Despacho
    def despachar(self, datos, evaluaciones, zona: str, *, nivel: int = NIVEL_EMERGENCIA, disparo: str = "manual",
                  situacion: str | None = None, mm: float | None = None, sms_real: bool = True,
                  origen: str | None = None, ref: str | None = None, punto: tuple[float, float] | None = None,
                  rol: str | None = None, ahora: datetime | None = None) -> dict:
        ahora = ahora or ahora_local()
        fecha = _iso(ahora)
        cfg = self.config()
        refugio = self._refugio(datos, zona)
        t = self.textos(datos, zona, nivel, situacion, mm, refugio)
        alerta = self.almacen.crear_alerta(
            creada_en=fecha, zona=zona, nivel=nivel, origen=origen or disparo, ref=ref, titulo=t["titulo"],
            texto=t["texto"], sms=t["sms"] if nivel == NIVEL_EMERGENCIA else None, refugio=refugio,
            lat=round(punto[0], 3) if punto else None, lon=round(punto[1], 3) if punto else None)
        res: dict[str, Any] = {
            "zona": _zona(datos, zona), "nivel": nivel, "nombre_nivel": NOMBRE_NIVEL[nivel], "disparo": disparo,
            "nombre_disparo": NOMBRE_DISPARO.get(disparo, disparo), "alerta": _publica(alerta), "fecha": fecha,
            "push": {"titulo": t["titulo"], "texto": t["texto"]}, "refugio": refugio,
            "enviados_reales_vonage": [], "enviados_simulados_dataset": 0, "excluidos_sin_consentimiento": 0,
            "omitidos_por_enfriamiento": 0, "sms": None, "sms_config": cfg.publica(),
        }
        if nivel == NIVEL_EMERGENCIA:
            res.update(self._sms(datos, evaluaciones, zona, t["sms"], cfg, disparo, sms_real, fecha, ahora,
                                 alerta["id"], rol))
        # Push / en la app: toda alerta (1, 2 y 3) queda en la bandeja; el push llega a las suscripciones cercanas.
        enviados_push = 0
        if self.push:
            try:
                enviados_push = int((self.push(alerta) or {}).get("enviadas", 0))
            except Exception:  # noqa: BLE001
                enviados_push = 0
        res["push"]["suscripciones"] = enviados_push
        self.almacen.registrar_despacho(
            fecha=fecha, zona=zona, nivel=nivel, disparo=disparo, canal="Push", destinatarios=enviados_push,
            reales=enviados_push, simulados=0, excluidos=0, omitidos=0, modo="push y bandeja", texto=t["texto"],
            alerta=alerta["id"], rol=rol, nota="Aviso en la app para todos; push a celulares suscritos cerca de la zona.")
        return res

    def _sms(self, datos, evaluaciones, zona, texto, cfg, disparo, sms_real, fecha, ahora, alerta_id, rol) -> dict:
        automatico = disparo != "manual"
        elegibles, excluidos = self.destinatarios(datos, evaluaciones, zona)
        limite = _iso(ahora - timedelta(minutes=ENFRIAMIENTO_MIN))

        def en_espera(clave: str) -> bool:
            u = self.almacen.ultimo_envio(clave, zona)
            return bool(automatico and u and u > limite)

        reales, notas, marcar = [], [], []
        if cfg.telefono_prueba and sms_real:
            clave = "tel:" + _hash(cfg.telefono_prueba)
            if en_espera(clave):
                notas.append("Número de prueba en espera: ya recibió un SMS automático de esta zona hace menos de "
                             f"{ENFRIAMIENTO_MIN} minutos.")
            else:
                r = self.enviar_sms(cfg, cfg.telefono_prueba, texto)
                if r.get("modo") == "real":
                    reales.append({"destino": r["destino"], "message_id": r.get("message_id"), "estado": "enviado"})
                    marcar.append(clave)
                elif r.get("motivo"):
                    notas.append(r["motivo"])
        elif cfg.telefono_prueba and not sms_real:
            notas.append("SMS real desactivado en este envío: todo queda simulado.")
        simulados, omitidos = [], 0
        for h in elegibles:
            clave = "hogar:" + h["id_hogar"]
            if en_espera(clave):
                omitidos += 1
                continue
            simulados.append(h)
            marcar.append(clave)
        self.almacen.marcar_envios(marcar, zona, fecha)
        telefonos = [x["destino"] for x in reales] + [h["telefono"] for h in simulados if h["telefono"]]
        self.almacen.registrar_despacho(
            fecha=fecha, zona=zona, nivel=NIVEL_EMERGENCIA, disparo=disparo, canal="SMS Vonage",
            destinatarios=len(reales) + len(simulados), reales=len(reales), simulados=len(simulados),
            excluidos=excluidos, omitidos=omitidos, telefonos=", ".join(telefonos[:12]) +
            (f" y {len(telefonos) - 12} más" if len(telefonos) > 12 else ""),
            message_ids=", ".join(x["message_id"] or "" for x in reales), texto=texto, alerta=alerta_id, rol=rol,
            modo="real + simulado" if reales else "simulado", nota=" ".join(notas) or None)
        return {
            "sms": {"texto": texto, "caracteres": len(texto), "maximo": MAX_SMS, "ascii": texto.isascii()},
            "enviados_reales_vonage": reales,
            "enviados_simulados_dataset": len(simulados),
            "excluidos_sin_consentimiento": excluidos,
            "omitidos_por_enfriamiento": omitidos,
            "por_nivel": _contar(simulados, "nivel"),
            "por_canal_preferido": _contar(simulados, "canal"),
            "telefonos_muestra": [h["telefono"] for h in simulados[:8] if h["telefono"]],
            "notas": notas,
            "regla": ("Mensajes dirigidos solo a hogares con acepta_notificaciones = True, primero crítico y alto. "
                      "Los demás reciben la alerta general de la zona."),
        }

    # Disparos automáticos
    def evaluar_lluvia(self, datos, evaluaciones, zona: str, mm: float | None, ahora: datetime | None = None) -> dict | None:
        """Una lectura de lluvia de una zona. Devuelve el despacho si hubo uno."""
        if mm is None:  # sin lectura no se decide nada (ni alerta ni normalización)
            return None
        ahora = ahora or ahora_local()
        z = datos.zonas[zona]
        nivel = nivel_por_lluvia(mm, z.umbral_lluvia_mm_h)
        with self._lock:
            activas = self.almacen.activas(zona=zona, origen="lluvia")
            mayor = max((a["nivel"] for a in activas), default=0)
            if nivel >= NIVEL_PREVENTIVA:
                if nivel == NIVEL_EMERGENCIA:
                    self._bajo_desde.pop(zona, None)
                if nivel > mayor:
                    return self.despachar(datos, evaluaciones, zona, nivel=nivel,
                                          disparo="automatico", mm=mm, origen="lluvia", ahora=ahora)
            if not activas:
                self._bajo_desde.pop(zona, None)
                return None
            # Normalización: 30 minutos seguidos bajo el umbral (o bajo el 75 % si solo había preventiva).
            bajo = nivel < NIVEL_EMERGENCIA if mayor == NIVEL_EMERGENCIA else nivel == 0
            if not bajo:
                self._bajo_desde.pop(zona, None)
                return None
            desde = self._bajo_desde.setdefault(zona, ahora)
            if ahora - desde < timedelta(minutes=NORMALIZA_MIN):
                return None
            self._bajo_desde.pop(zona, None)
            for a in activas:
                self.almacen.cerrar(a["id"], _iso(ahora))
            return self.despachar(datos, evaluaciones, zona, nivel=NIVEL_NORMALIZADA, disparo="normalizacion",
                                  origen="lluvia", mm=mm, ahora=ahora)

    def reporte_validado(self, datos, evaluaciones, reporte: dict, zona: str | None) -> dict | None:
        """Reporte ciudadano validado por la alcaldía → preventiva para los lugares guardados a ≤ 200 m."""
        if not zona or zona not in datos.zonas or self.almacen.activas(origen="reporte", ref=reporte["codigo"]):
            return None
        sit = f"Reporte validado: {reporte.get('nombre_tipo') or reporte.get('tipo')}"
        res = self.despachar(datos, evaluaciones, zona, nivel=NIVEL_PREVENTIVA, disparo="reporte", situacion=sit,
                             origen="reporte", ref=reporte["codigo"], punto=(reporte["lat"], reporte["lon"]))
        return res

    def reporte_atendido(self, datos, evaluaciones, reporte: dict, zona: str | None) -> dict | None:
        """La alcaldía atendió el reporte → se cierra su alerta y sale una normalizada."""
        activas = self.almacen.activas(origen="reporte", ref=reporte["codigo"])
        if not activas and not reporte.get("urgente"):
            return None
        if not zona or zona not in datos.zonas:
            zona = activas[0]["zona"] if activas else None
        if not zona:
            return None
        ahora = ahora_local()
        for a in activas:
            self.almacen.cerrar(a["id"], _iso(ahora))
        return self.despachar(datos, evaluaciones, zona, nivel=NIVEL_NORMALIZADA, disparo="normalizacion",
                              origen="reporte", ref=reporte["codigo"], punto=(reporte["lat"], reporte["lon"]),
                              ahora=ahora)

    def evento_campo(self, datos, evaluaciones, zona: str, rol: str | None = None) -> dict | None:
        """Evento crítico confirmado en campo → emergencia automática (con la espera antispam de 120 min)."""
        return self.despachar(datos, evaluaciones, zona, nivel=NIVEL_EMERGENCIA, disparo="campo",
                              situacion="Evento crítico confirmado en campo", origen="campo", rol=rol)

    # Bandeja ciudadana
    def bandeja(self, datos, dispositivo: str | None = None, horas: int = 24) -> dict:
        desde = _iso(ahora_local() - timedelta(hours=horas))
        alertas = [a for a in self.almacen.recientes(desde) if a["zona"] in datos.zonas]
        leidas = self.almacen.leidas(dispositivo) if dispositivo else set()
        out = []
        for a in alertas:
            p = _publica(a)
            p["leida"] = a["id"] in leidas
            p["zona_nombre"] = datos.zonas[a["zona"]].nombre
            p["zona_tipo"] = datos.zonas[a["zona"]].tipo
            out.append(p)
        return {"alertas": out, "no_leidas": sum(not a["leida"] and a["estado"] == "activa" for a in out),
                "radio_reporte_m": RADIO_REPORTE_M, "simulacion": self.config().modo != "real"}


def _zona(datos, zona: str) -> dict:
    z = datos.zonas[zona]
    return {"id": z.id, "nombre": z.nombre, "tipo": z.tipo, "umbral_mm_h": z.umbral_lluvia_mm_h}


def _publica(a: dict) -> dict:
    """Lo que ve el público: sin teléfonos ni datos de hogares (la alerta es de zona)."""
    return {"id": a["id"], "creada_en": a["creada_en"], "zona": a["zona"], "nivel": a["nivel"],
            "nombre_nivel": NOMBRE_NIVEL[a["nivel"]], "estado": a["estado"], "origen": a["origen"],
            "titulo": a["titulo"], "texto": a["texto"], "refugio": a["refugio"],
            "punto": {"lat": a["lat"], "lon": a["lon"]} if a.get("lat") is not None else None}


def _contar(filas: list[dict], campo: str) -> dict:
    out: dict[str, int] = {}
    for f in filas:
        k = f.get(campo) or "sin dato"
        out[k] = out.get(k, 0) + 1
    return out
