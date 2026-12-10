"""Fotos de los reportes: se quitan los metadatos (GPS, celular), se rechaza lo que no es JPEG y solo las ve la oficina."""
from __future__ import annotations

import base64
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import fotos as FT  # noqa: E402


def _segmento(marcador: int, datos: bytes) -> bytes:
    return bytes((0xFF, marcador)) + (len(datos) + 2).to_bytes(2, "big") + datos


def jpeg_de_prueba(ancho=40, alto=30, exif=True, cola=b"") -> bytes:
    """JPEG con la estructura de uno de celular: JFIF, EXIF con GPS, comentario, tablas, imagen y fin."""
    partes = [b"\xff\xd8", _segmento(0xE0, b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00")]
    if exif:
        partes += [_segmento(0xE1, b"Exif\x00\x00GPSLatitude 10.9812 GPSLongitude -74.7889 Model SM-A515F"),
                   _segmento(0xE2, b"ICC_PROFILE\x00perfil"), _segmento(0xFE, b"comentario: casa de Maria")]
    partes += [_segmento(0xDB, b"\x00" + bytes(64)),
               _segmento(0xC0, b"\x08" + alto.to_bytes(2, "big") + ancho.to_bytes(2, "big") + b"\x01\x01\x11\x00"),
               _segmento(0xC4, b"\x00" + bytes(16) + b"\x00"),
               _segmento(0xDA, b"\x01\x01\x00\x00\x3f\x00"),
               b"\x12\x34\xff\x00\x56\xff\xd0\x78",  # datos de imagen con relleno (FF00) y marcador de reinicio
               b"\xff\xd9", cola]
    return b"".join(partes)


def test_quita_exif_gps_comentarios_y_lo_que_va_despues_del_fin():
    crudo = jpeg_de_prueba(cola=b"\xff\xd8 otra imagen escondida GPS")
    limpio, ancho, alto = FT.limpiar_jpeg(crudo)
    assert (ancho, alto) == (40, 30)
    for rastro in (b"GPS", b"Exif", b"SM-A515F", b"ICC_PROFILE", b"Maria", b"escondida"):
        assert rastro not in limpio
    assert limpio.startswith(b"\xff\xd8\xff\xe0") and limpio.endswith(b"\xff\xd9")
    assert b"\x12\x34\xff\x00\x56\xff\xd0\x78" in limpio  # la imagen queda intacta
    assert FT.limpiar_jpeg(limpio)[0] == limpio  # limpiar dos veces no cambia nada


@pytest.mark.parametrize("crudo, motivo", [
    (b"\x89PNG\r\n\x1a\n" + bytes(40), "no es una imagen JPEG"),
    (b"<svg onload=alert(1)>", "no es una imagen JPEG"),
    (jpeg_de_prueba()[:-30], "incompleto|dañado"),
    (jpeg_de_prueba()[:-2], "incompleto"),
    (jpeg_de_prueba(ancho=0), "tamaño"),
    (jpeg_de_prueba(ancho=9000), "tamaño"),
    (b"\xff\xd8" + bytes(FT.MAX_BYTES), "1,5 MB"),
])
def test_rechaza_lo_que_no_es_un_jpeg_razonable(crudo, motivo):
    with pytest.raises(FT.FotoNoValida, match=motivo):
        FT.limpiar_jpeg(crudo)


def test_decodificar_limita_cantidad_y_dice_cual_fallo():
    bueno = base64.b64encode(jpeg_de_prueba()).decode()
    assert len(FT.decodificar([bueno, "data:image/jpeg;base64," + bueno])) == 2
    with pytest.raises(FT.FotoNoValida, match="hasta 3"):
        FT.decodificar([bueno] * 4)
    with pytest.raises(FT.FotoNoValida, match="foto 2"):
        FT.decodificar([bueno, "esto no es base64!!"])


# --- API -----------------------------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def cliente():
    from fastapi.testclient import TestClient

    import app.main as M

    mp = pytest.MonkeyPatch()
    mp.setenv("PREVIENE_REPORTES", ":memory:")
    mp.setenv("PREVIENE_OPERACION", ":memory:")
    mp.delenv("PREVIENE_CLAVE_FUNCIONARIO", raising=False)
    M.reportes.cache_clear()
    M.operacion.cache_clear()
    c = TestClient(M.app)
    token = c.post("/api/sesion", json={"clave": "previene-demo-2026"}).json()["token"]
    yield c, M, {"Authorization": f"Bearer {token}"}
    M.reportes.cache_clear()
    M.operacion.cache_clear()
    mp.undo()


def test_reporte_con_fotos_solo_lo_ve_la_oficina(cliente):
    c, M, auth = cliente
    foto = base64.b64encode(jpeg_de_prueba()).decode()
    r = c.post("/api/reportes", json={"lat": 10.98, "lon": -74.80, "origen_usuario_lat": 10.98, "origen_usuario_lng": -74.80, "tipo": "canal",
                                       "descripcion": "Caño tapado con basura", "fotos": [foto, foto]})
    assert r.status_code == 201, r.text
    codigo = r.json()["codigo"]
    assert r.json()["fotos"] == 2
    assert c.get(f"/api/reportes/{codigo}").json()["fotos"] == 2  # el seguimiento dice cuántas, no las muestra

    assert c.get(f"/api/funcionario/reportes/{codigo}/fotos/1").status_code == 401  # sin sesión, nada
    f = c.get(f"/api/funcionario/reportes/{codigo}/fotos/1", headers=auth)
    assert f.status_code == 200 and f.headers["content-type"] == "image/jpeg"
    assert "no-store" in f.headers["cache-control"] and b"GPS" not in f.content
    assert c.get(f"/api/funcionario/reportes/{codigo}/fotos/3", headers=auth).status_code == 404
    bandeja = c.get("/api/funcionario/reportes", headers=auth).json()["reportes"]
    assert next(x for x in bandeja if x["codigo"] == codigo)["fotos"] == 2
    assert any(e["accion"] == "ver_foto_reporte" and codigo in e["recurso"] for e in M.operacion().bitacora())


def test_foto_invalida_no_crea_el_reporte(cliente):
    c, M, auth = cliente
    antes = len(c.get("/api/funcionario/reportes", headers=auth).json()["reportes"])
    png = base64.b64encode(b"\x89PNG\r\n\x1a\n" + bytes(40)).decode()
    r = c.post("/api/reportes", json={"lat": 10.98, "lon": -74.80, "origen_usuario_lat": 10.98, "origen_usuario_lng": -74.80, "tipo": "canal",
                                       "descripcion": "Caño tapado con basura", "fotos": [png]})
    assert r.status_code == 422 and "foto 1" in r.json()["detail"]
    assert len(c.get("/api/funcionario/reportes", headers=auth).json()["reportes"]) == antes
    r = c.post("/api/reportes", json={"lat": 10.98, "lon": -74.80, "origen_usuario_lat": 10.98, "origen_usuario_lng": -74.80, "tipo": "canal",
                                       "descripcion": "Caño tapado con basura", "fotos": ["x"] * 4})
    assert r.status_code == 422
