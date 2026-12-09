"""Pruebas del importador de capas de la Alcaldía, sin conexión a internet."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scripts import importar_alcaldia as I  # noqa: E402


def cuadro(x0, y0, x1, y1):
    return {"type": "Polygon", "coordinates": [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}


@pytest.mark.parametrize("capa", ["Viviendas_Sisben/FeatureServer/0", "VIVIENDAS_SISBEN_2025/FeatureServer/0"])
def test_capa_sisben_bloqueada(capa):
    with pytest.raises(PermissionError):
        I._url(capa)


def test_rejilla_encuentra_solo_poligonos_que_contienen_el_punto():
    r = I.Rejilla([(cuadro(-74.81, 10.95, -74.80, 10.96), "A"), (cuadro(-74.805, 10.955, -74.79, 10.97), "B"),
                   (cuadro(-74.70, 10.90, -74.69, 10.91), "C")])
    assert r.que_contienen(-74.808, 10.952) == ["A"]
    assert sorted(r.que_contienen(-74.802, 10.958)) == ["A", "B"]
    assert r.que_contienen(-74.75, 10.93) == []


def test_niveles_de_remocion():
    assert I.NIVEL_REMOCION["muy alta"] == "alta"
    assert "licuefaccion" not in I.NIVEL_REMOCION
