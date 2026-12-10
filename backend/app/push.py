"""Notificaciones push sin teléfono ni datos personales (Web Push con VAPID).

Cómo se protege la privacidad:
- El celular se suscribe con la dirección que le da su propio navegador (Google, Mozilla o Apple): no hay número de
  teléfono, nombre ni correo.
- El servidor recibe «Mis lugares» una sola vez para calcular qué celdas de pronóstico (~2 km) y qué cabeceras de
  arroyo le importan, y guarda SOLO esas celdas. Las coordenadas exactas y los nombres de los lugares no se guardan.
- Cuando el pronóstico de esas celdas trae lluvia fuerte (o hay alerta oficial), el servidor manda un aviso sin
  datos: «revisa tus lugares». El service worker del celular lee los lugares que viven en el celular, los evalúa
  con /api/avisos/evaluar (igual que la app abierta) y solo muestra la notificación si alguno pasó a naranja o rojo.

Las suscripciones se guardan en SQLite; la clave privada VAPID, en un archivo PEM junto a la base. Una suscripción
que el navegador da por vencida (404/410) se borra.
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import sqlite3
import threading
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Callable

from . import avisos as AV
from .geo import distancia_m

CADA_S = 600                 # el bucle revisa el pronóstico cada 10 minutos
SILENCIO_H = 3               # una suscripción no recibe otro aviso del mismo episodio antes de 3 horas
MAX_CELDAS = 40
CONTACTO_DEFECTO = "mailto:demo@previene.invalid"  # el estándar pide un contacto del operador; se cambia en producción


def _b64url(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


@dataclass
class Claves:
    privada_pem: Path
    publica: str

    @classmethod
    def cargar_o_crear(cls, ruta: Path) -> "Claves":
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec

        if ruta.exists():
            privada = serialization.load_pem_private_key(ruta.read_bytes(), password=None)
        else:
            ruta.parent.mkdir(parents=True, exist_ok=True)
            privada = ec.generate_private_key(ec.SECP256R1())
            ruta.write_bytes(privada.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                   serialization.NoEncryption()))
        publica = privada.public_key().public_bytes(serialization.Encoding.X962,
                                                    serialization.PublicFormat.UncompressedPoint)
        return cls(ruta, _b64url(publica))


def _celdas_json(celdas: list[tuple[float, float]]) -> str:
    return json.dumps(sorted({(round(a, 4), round(b, 4)) for a, b in celdas}))


@dataclass
class Suscripciones:
    ruta: Path
    _lock: threading.Lock = field(default_factory=threading.Lock)
    conexion: object | None = None  # app.db.compat.ConexionSQL: guarda en PostgreSQL en vez del archivo

    def __post_init__(self) -> None:
        self.ruta = Path(self.ruta)
        if self.conexion is None:
            self.ruta.parent.mkdir(parents=True, exist_ok=True)
        with self._con() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS suscripciones (
                endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, celdas TEXT NOT NULL,
                creada_en TEXT NOT NULL, ultimo_envio TEXT, ultimo_episodio TEXT, envios INTEGER NOT NULL DEFAULT 0)""")

    def _con(self) -> sqlite3.Connection:
        if self.conexion is not None:
            return self.conexion  # type: ignore[return-value]
        c = sqlite3.connect(self.ruta)
        c.row_factory = sqlite3.Row
        return c

    def guardar(self, endpoint: str, p256dh: str, auth: str, celdas: list[tuple[float, float]]) -> None:
        ahora = datetime.now(AV.ZONA).isoformat(timespec="seconds")
        with self._lock, self._con() as c:
            c.execute("""INSERT INTO suscripciones (endpoint, p256dh, auth, celdas, creada_en) VALUES (?,?,?,?,?)
                         ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth,
                         celdas=excluded.celdas""", (endpoint, p256dh, auth, _celdas_json(celdas), ahora))

    def borrar(self, endpoint: str) -> bool:
        with self._lock, self._con() as c:
            return c.execute("DELETE FROM suscripciones WHERE endpoint = ?", (endpoint,)).rowcount > 0

    def todas(self) -> list[dict]:
        with self._con() as c:
            filas = [dict(r) for r in c.execute("SELECT * FROM suscripciones")]
        for f in filas:
            f["celdas"] = [tuple(x) for x in json.loads(f["celdas"])]
        return filas

    def obtener(self, endpoint: str) -> dict | None:
        return next((f for f in self.todas() if f["endpoint"] == endpoint), None)

    def marcar_envio(self, endpoint: str, episodio: str) -> None:
        ahora = datetime.now(AV.ZONA).isoformat(timespec="seconds")
        with self._lock, self._con() as c:
            c.execute("UPDATE suscripciones SET ultimo_envio=?, ultimo_episodio=?, envios=envios+1 WHERE endpoint=?",
                      (ahora, episodio, endpoint))

    def cuantas(self) -> int:
        with self._con() as c:
            return c.execute("SELECT COUNT(*) FROM suscripciones").fetchone()[0]


def lluvia_que_puede_dar_naranja(series: dict, celdas: list[tuple[float, float]], ahora: datetime) -> float | None:
    """Mayor lluvia prevista (mm/h) en las próximas horas de naranja, si alcanza la lluvia fuerte en alguna celda."""
    hn, fuerte = AV.REGLAS["horas_naranja"], AV.REGLAS["lluvia_fuerte_mm_h"]
    picos = [max((mm for _, mm in s.proximas(hn)), default=0.0) for c in celdas
             if (s := series.get(c)) is not None and s.vigente(ahora)]
    pico = max(picos, default=0.0)
    return pico if pico >= fuerte else None


Enviar = Callable[[dict, str, str, str], Any]


def enviar_webpush(sub: dict, datos: str, clave_pem: str, contacto: str) -> None:
    from pywebpush import webpush

    webpush({"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}}, data=datos,
            vapid_private_key=clave_pem, vapid_claims={"sub": contacto}, ttl=3 * 3600, timeout=15)


@dataclass
class ServicioPush:
    suscripciones: Suscripciones
    claves: Claves
    contacto: str = field(default_factory=lambda: os.environ.get("PREVIENE_VAPID_CONTACTO") or CONTACTO_DEFECTO)
    enviar: Enviar = enviar_webpush
    ultima_revision: str | None = None
    ultimo_resultado: dict = field(default_factory=dict)
    _despertar: asyncio.Event | None = None

    @classmethod
    def en(cls, carpeta: Path, conexion=None) -> "ServicioPush":
        """La clave VAPID es un secreto y queda como archivo en la carpeta; las suscripciones, en SQLite o en
        PostgreSQL si se pasa la conexión."""
        return cls(Suscripciones(carpeta / "push.sqlite", conexion=conexion),
                   Claves.cargar_o_crear(carpeta / "vapid_privada.pem"))

    def info(self) -> dict:
        return {"clave_publica": self.claves.publica, "suscripciones": self.suscripciones.cuantas(),
                "ultima_revision": self.ultima_revision, "ultimo_resultado": self.ultimo_resultado,
                "cada_min": CADA_S // 60}

    def despertar(self) -> None:
        if self._despertar is not None:
            self._despertar.set()

    def _mandar(self, sub: dict, carga: dict) -> str:
        """Devuelve «ok», «vencida» o el tipo de error."""
        try:
            self.enviar(sub, json.dumps(carga, ensure_ascii=False), str(self.claves.privada_pem), self.contacto)
            return "ok"
        except Exception as exc:  # noqa: BLE001
            codigo = getattr(getattr(exc, "response", None), "status_code", None)
            if codigo in (404, 410):
                self.suscripciones.borrar(sub["endpoint"])
                return "vencida"
            return type(exc).__name__

    async def revisar(self, series_de: Callable[[list[tuple[float, float]]], Any], escenario: AV.Escenario | None,
                      ahora: datetime | None = None) -> dict:
        """Una vuelta: para cada suscripción, ¿puede alguno de sus lugares estar en naranja o rojo?"""
        ahora = ahora or datetime.now(AV.ZONA)
        subs = self.suscripciones.todas()
        res = {"suscripciones": len(subs), "candidatas": 0, "enviadas": 0, "vencidas": 0, "errores": 0}
        if subs:
            todas = list(dict.fromkeys(c for s in subs for c in s["celdas"]))
            series = await series_de(todas)
            for s in subs:
                if escenario and escenario.alerta_roja:
                    motivo, episodio = "alerta", f"alerta:{escenario.clave}"
                else:
                    pico = lluvia_que_puede_dar_naranja(series, s["celdas"], ahora)
                    if pico is None:
                        continue
                    motivo = "lluvia_fuerte"
                    episodio = f"lluvia:{escenario.clave if escenario else 'pronostico'}:{ahora:%Y-%m-%d}"
                res["candidatas"] += 1
                previo = s["ultimo_envio"] and datetime.fromisoformat(s["ultimo_envio"])
                if s["ultimo_episodio"] == episodio and previo and ahora - previo < timedelta(hours=SILENCIO_H):
                    continue
                r = await asyncio.to_thread(self._mandar, s, {"tipo": "revisar_lugares", "motivo": motivo,
                                                              "simulacion": bool(escenario)})
                if r == "ok":
                    self.suscripciones.marcar_envio(s["endpoint"], episodio)
                    res["enviadas"] += 1
                elif r == "vencida":
                    res["vencidas"] += 1
                else:
                    res["errores"] += 1
        self.ultima_revision = ahora.isoformat(timespec="seconds")
        self.ultimo_resultado = res
        return res

    def enviar_alerta(self, carga: dict, lat: float, lon: float, radio_m: float = 3000) -> dict:
        """Alerta de zona (preventiva, emergencia o normalizada): solo a las suscripciones con alguna celda de sus
        lugares a menos de `radio_m` del centro de la zona. La carga no lleva datos de ninguna persona."""
        res = {"suscripciones": 0, "enviadas": 0, "vencidas": 0, "errores": 0}
        for s in self.suscripciones.todas():
            if not any(distancia_m(lat, lon, c[0], c[1]) <= radio_m for c in s["celdas"]):
                continue
            res["suscripciones"] += 1
            r = self._mandar(s, carga)
            res["enviadas" if r == "ok" else "vencidas" if r == "vencida" else "errores"] += 1
        return res

    async def probar(self, endpoint: str) -> str:
        sub = self.suscripciones.obtener(endpoint)
        if sub is None:
            return "sin_suscripcion"
        return await asyncio.to_thread(self._mandar, sub, {"tipo": "prueba"})

    async def bucle(self, series_de: Callable, escenario: Callable[[], AV.Escenario | None]) -> None:
        self._despertar = asyncio.Event()
        while True:
            try:
                await self.revisar(series_de, escenario())
            except Exception as exc:  # noqa: BLE001 - el bucle no se cae por un error de red
                self.ultimo_resultado = {"error": type(exc).__name__}
            try:
                await asyncio.wait_for(self._despertar.wait(), CADA_S)
            except asyncio.TimeoutError:
                pass
            self._despertar.clear()


def celdas_de_lugares(lugares: list[dict], arroyos: AV.Arroyos) -> list[tuple[float, float]]:
    return AV.celdas_necesarias(lugares, arroyos)[:MAX_CELDAS]
