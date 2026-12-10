"""Ruta del asistente de campo (ver `asistente_campo`): un chat dentro de la vista /campo.

`POST /api/campo/asistente` recibe la frase (o la confirmación de un cambio propuesto) y devuelve la respuesta, los
botones sugeridos y, si se confirmó, el cambio aplicado. Requiere la sesión de campo: los cambios quedan con su nombre.
"""
from __future__ import annotations

from typing import Any, Callable

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import seguimiento as SG
from .asistente_campo import AsistenteCampo


class MensajeAsistente(BaseModel):
    texto: str = Field(default="", max_length=500)
    zona: str | None = Field(default=None, max_length=20)          # zona que la persona tiene abierta
    tarea_id: int | None = None                                     # acción de la que se viene hablando
    espera: dict[str, Any] | None = None                            # lo que el asistente pidió (nota o motivo)
    confirmar: dict[str, Any] | None = None                         # la propuesta que la persona confirma


def crear_router(dep_campo: Callable[..., str], dep_quien: Callable[..., str],
                 obtener_seguimiento: Callable[[], SG.Seguimiento], motor_qvac: Any = None,
                 registrar: Callable[..., None] | None = None) -> APIRouter:
    """`motor_qvac`: el MotorQVAC (o None: solo reglas). `registrar`: la bitácora (rol, acción, recurso, persona)."""
    r = APIRouter(tags=["campo"])

    @r.post("/api/campo/asistente")
    async def api_asistente(m: MensajeAsistente, rol: str = Depends(dep_campo),
                            nombre: str = Depends(dep_quien)) -> dict:
        if not nombre:
            raise HTTPException(401, "Esta información requiere una sesión del equipo de campo.")
        if not m.texto.strip() and m.confirmar is None:
            raise HTTPException(422, "Escribe qué necesitas.")
        a = AsistenteCampo(obtener_seguimiento(), motor_qvac, registrar)
        return await a.responder(nombre, m.texto, m.zona, m.tarea_id, m.espera, m.confirmar)

    return r
