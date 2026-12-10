"""Configuración del mapa: el token de Mapbox solo sale si es público (pk.)."""
from fastapi.testclient import TestClient

import app.config_mapa as CM
import app.main as M


def test_sin_token_usa_leaflet(monkeypatch):
    monkeypatch.delenv("MAPBOX_TOKEN", raising=False)
    d = TestClient(M.app).get("/api/config").json()["mapa"]
    assert d == {"motor": "leaflet", "mapbox_token": None, "estilo": None}


def test_token_publico(monkeypatch):
    monkeypatch.setenv("MAPBOX_TOKEN", " pk.abc123 ")
    d = TestClient(M.app).get("/api/config").json()["mapa"]
    assert d["motor"] == "mapbox" and d["mapbox_token"] == "pk.abc123" and d["estilo"].startswith("mapbox://")


def test_token_secreto_nunca_sale(monkeypatch):
    monkeypatch.setenv("MAPBOX_TOKEN", "sk.secreto")
    d = TestClient(M.app).get("/api/config").json()["mapa"]
    assert d["motor"] == "leaflet" and d["mapbox_token"] is None


def test_cargar_env_no_pisa(tmp_path, monkeypatch):
    f = tmp_path / ".env"
    f.write_text('# comentario\nMAPBOX_TOKEN="pk.desde_archivo"\nexport OTRA_CLAVE_PRUEBA=1\nmala linea\n', encoding="utf-8")
    monkeypatch.delenv("MAPBOX_TOKEN", raising=False)
    monkeypatch.delenv("OTRA_CLAVE_PRUEBA", raising=False)
    CM.cargar_env(f, tmp_path / "no_existe.env")
    assert CM.token_publico() == "pk.desde_archivo"
    import os
    assert os.environ["OTRA_CLAVE_PRUEBA"] == "1"
    monkeypatch.setenv("MAPBOX_TOKEN", "pk.entorno")
    CM.cargar_env(f)
    assert CM.token_publico() == "pk.entorno"
