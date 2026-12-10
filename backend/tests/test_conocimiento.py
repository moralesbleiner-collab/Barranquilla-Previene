"""Base de conocimiento (guía de planes): lectura de la tabla de soluciones, lo que recibe QVAC y lo que agrega el
programa al plan. Usa una guía mínima en una carpeta temporal para no depender de la que esté en data/conocimiento."""
from __future__ import annotations

import os

import pytest

from app import conocimiento as KB

INUNDACIONES = """# Soluciones para inundaciones
**Qué explicar:** el agua sube rápido.
| Problema | Solución candidata | Explicación | Condición |
|---|---|---|---|
| Cauce obstruido | Mantenimiento y limpieza autorizada | Mejorar el paso del agua | Inspección por personal competente |
| Viviendas frágiles | Evaluación de mejoramiento | Reducir daño | Diagnóstico técnico |
| Riesgo no mitigable | Estudiar reasentamiento | Retirar la exposición | Concepto técnico y destino seguro |
| Ocupación nueva | Visitas y vigilancia | Evitar que crezca la exposición | Registro seguro |
## Para familias
No cruzar arroyos. En emergencia, 123.
No indicar dimensiones de obras.
## Otra sección
Texto.
"""


@pytest.fixture
def guia(tmp_path, monkeypatch):
    raiz = tmp_path / "conocimiento"
    sol = raiz / "Guia" / "02_soluciones"
    sol.mkdir(parents=True)
    (sol / "inundaciones.md").write_text(INUNDACIONES, encoding="utf-8")
    monkeypatch.setenv("PREVIENE_CONOCIMIENTO", str(raiz))
    return sol


def test_lee_la_tabla_de_soluciones(guia):
    filas = KB.soluciones("inundacion")
    assert [s.solucion for s in filas] == ["Mantenimiento y limpieza autorizada", "Evaluación de mejoramiento",
                                          "Estudiar reasentamiento", "Visitas y vigilancia"]
    assert filas[0].condicion == "Inspección por personal competente"
    assert KB.fuente("inundacion") == "Guia/02_soluciones/inundaciones.md"
    assert KB.soluciones("deslizamiento") == () and KB.fuente("deslizamiento") is None


def test_solo_las_filas_de_las_piezas_elegidas(guia):
    assert [s.solucion for s in KB.soluciones_de("inundacion", ("OBRA", "VIGILAR"))] == [
        "Mantenimiento y limpieza autorizada", "Visitas y vigilancia"]
    # Las dos formas de reubicar apuntan a la misma fila: no se repite.
    assert len(KB.soluciones_de("inundacion", ("REUBICAR_NM", "REUBICAR_ALTA"))) == 1
    texto = KB.texto_para_modelo("inundacion", ("MEJORAR",))
    assert texto == ("Guía para esta amenaza:\n- Evaluación de mejoramiento: Reducir daño. "
                     "Antes requiere: diagnóstico técnico.")
    assert KB.texto_para_modelo("inundacion", ()) == ""


def test_familias_solo_el_primer_parrafo(guia):
    # El segundo párrafo es una regla para quien redacta, no un consejo para las familias.
    assert KB.para_familias("inundacion") == ["No cruzar arroyos.", "En emergencia, 123."]


def test_la_guia_se_relee_si_cambia(guia):
    assert len(KB.soluciones("inundacion")) == 4
    archivo = guia / "inundaciones.md"
    archivo.write_text(INUNDACIONES.replace("| Ocupación nueva | Visitas y vigilancia | Evitar que crezca la exposición "
                                            "| Registro seguro |\n", ""), encoding="utf-8")
    st = archivo.stat()
    os.utime(archivo, (st.st_atime, st.st_mtime + 5))
    assert len(KB.soluciones("inundacion")) == 3


def test_sin_guia_no_pasa_nada(tmp_path, monkeypatch):
    monkeypatch.setenv("PREVIENE_CONOCIMIENTO", str(tmp_path / "no_existe"))
    assert KB.carpeta() is None and KB.soluciones("inundacion") == () and KB.para_familias("inundacion") == []
    assert KB.texto_para_modelo("inundacion", ("OBRA",)) == ""


@pytest.mark.parametrize("frase,rol", [
    ("Solicitar el estudio geotécnico y el diseño de los muros.", "Gestión del riesgo e infraestructura"),
    ("Mantener la limpieza del cauce cada año.", "Entidad operadora y gestión del riesgo"),
    ("Iniciar con las familias el reasentamiento de 3 hogares.", "Gestión social"),
    ("Construir los muros de contención si se aprueba el estudio técnico.", "Infraestructura y especialistas"),
    ("Construir los muros de contención aprobados.", "Infraestructura y especialistas"),
    ("Ejecutar el mejoramiento estructural de 17 viviendas.", "Infraestructura y gestión social"),
    ("Ejecutar el mejoramiento de 8 viviendas después de su diagnóstico técnico.", "Infraestructura y gestión social"),
    ("Hacer las visitas técnicas en 12 inmuebles.", "Control urbano y gestión del riesgo"),
])
def test_responsable_sugerido(frase, rol):
    assert KB.rol_y_evidencia(frase)[0] == rol
    assert KB.rol_y_evidencia("Inmuebles críticos que quedan (meta 0).") is None


def test_el_plan_recibe_lo_fijo_de_la_guia(guia):
    from app import carga as K
    from app import modelo as MO
    from app import plan as P
    from app import planificador as PL

    datos = K.cargar()
    m = MO.Modelo(datos)
    plan = P.planificar(datos, m, {i.id: m.evaluar(i) for i in datos.inmuebles})
    z = next(z for z in plan.zonas if z.zona.tipo == "inundacion")
    base = PL.plan_plantilla(z)
    pd = PL.con_guia(base, z)
    assert pd["guia"]["fuente"] == "Guia/02_soluciones/inundaciones.md"
    assert pd["guia"]["familias"] == ["No cruzar arroyos.", "En emergencia, 123."]
    assert pd["guia"]["por_confirmar"] and all(": " in t for t in pd["guia"]["por_confirmar"])
    for s in pd["secciones"]:
        for x in s["puntos"]:
            # Solo las acciones con plazo llevan responsable; objetivo, comunidad y medición no.
            assert ("responsable" in x) <= (s["titulo"] in PL.HORIZONTES)
    assert any("responsable" in x for s in pd["secciones"] for x in s["puntos"])
    assert "guia" not in base and all("responsable" not in x for s in base["secciones"] for x in s["puntos"])
    # Sin guía en disco, el plan queda igual.
    z2 = next(z for z in plan.zonas if z.zona.tipo == "deslizamiento")
    assert PL.con_guia(PL.plan_plantilla(z2), z2) == PL.plan_plantilla(z2)


def test_al_modelo_no_le_llega_seguro(guia):
    # «Registro seguro» de la guía llevaba al modelo a escribir «asegurando…», y la frase se quitaba entera.
    texto = KB.texto_para_modelo("inundacion", ("VIGILAR",))
    assert "Antes requiere: registro." in texto and "segur" not in texto
