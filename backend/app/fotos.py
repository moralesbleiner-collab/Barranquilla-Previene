"""Fotos de los reportes ciudadanos: validación y limpieza de metadatos, sin dependencias externas.

Una foto de celular trae mucho más que la imagen: la ubicación GPS exacta, la marca y el modelo del teléfono, la
fecha y hora, a veces una miniatura y otras imágenes (MPF). Para no recibir datos que no se necesitan (Ley 1581):
- el celular ya la redibuja en un lienzo y la manda como JPEG de hasta 1.600 px (sin metadatos);
- el servidor no confía en eso: lee el JPEG segmento por segmento y conserva solo lo necesario para mostrar la
  imagen (tablas de cuantización y de Huffman, cabecera de cuadro, datos de la imagen). Quita todos los segmentos
  APPn salvo JFIF (APP0) y Adobe (APP14, necesario para los colores), los comentarios y todo lo que venga después
  del fin de la imagen. Si el archivo no es un JPEG bien formado, se rechaza.

Las fotos solo las ve la oficina (rol funcionario); cada vista queda en la bitácora.
"""
from __future__ import annotations

import base64
import binascii

MAX_FOTOS = 3
MAX_BYTES = 1_500_000      # por foto, ya decodificada (el celular la manda de ~200-400 KB)
MAX_LADO = 4096
_APP_PERMITIDOS = {0xE0, 0xEE}  # APP0 (JFIF) y APP14 (Adobe)
_SOF = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}
_SIN_LONGITUD = {0x01, *range(0xD0, 0xD8)}


class FotoNoValida(ValueError):
    pass


def limpiar_jpeg(datos: bytes) -> tuple[bytes, int, int]:
    """JPEG sin metadatos, con su ancho y alto. FotoNoValida si no es un JPEG bien formado y razonable."""
    if len(datos) > MAX_BYTES:
        raise FotoNoValida("pesa más de 1,5 MB")
    if datos[:2] != b"\xff\xd8":
        raise FotoNoValida("no es una imagen JPEG")
    salida = bytearray(b"\xff\xd8")
    i, n = 2, len(datos)
    ancho = alto = 0
    while True:
        if i >= n or datos[i] != 0xFF:
            raise FotoNoValida("el archivo JPEG está dañado")
        while i < n and datos[i] == 0xFF:  # bytes de relleno antes del marcador
            i += 1
        if i >= n:
            raise FotoNoValida("el archivo JPEG está incompleto")
        marcador = datos[i]
        i += 1
        if marcador == 0xD9:  # fin de la imagen: lo que venga después (otras imágenes, datos ocultos) se descarta
            salida += b"\xff\xd9"
            break
        if marcador in _SIN_LONGITUD:
            salida += bytes((0xFF, marcador))
            continue
        if i + 2 > n:
            raise FotoNoValida("el archivo JPEG está incompleto")
        largo = int.from_bytes(datos[i:i + 2], "big")
        if largo < 2 or i + largo > n:
            raise FotoNoValida("el archivo JPEG está dañado")
        segmento = datos[i:i + largo]
        i += largo
        if 0xE0 <= marcador <= 0xEF and marcador not in _APP_PERMITIDOS or marcador == 0xFE:
            continue  # EXIF (GPS, celular, fecha), XMP, ICC, IPTC, miniaturas, comentarios: fuera
        if marcador in _SOF:
            if largo < 8:
                raise FotoNoValida("el archivo JPEG está dañado")
            alto, ancho = int.from_bytes(segmento[3:5], "big"), int.from_bytes(segmento[5:7], "big")
        salida += bytes((0xFF, marcador)) + segmento
        if marcador == 0xDA:  # inicio de los datos de la imagen: se copian hasta el próximo marcador real
            ini = i
            while i < n - 1:
                if datos[i] == 0xFF and datos[i + 1] != 0x00 and not 0xD0 <= datos[i + 1] <= 0xD7:
                    break
                i += 1
            else:
                raise FotoNoValida("el archivo JPEG está incompleto")
            salida += datos[ini:i]
    if not (0 < ancho <= MAX_LADO and 0 < alto <= MAX_LADO):
        raise FotoNoValida("la imagen no tiene un tamaño válido")
    return bytes(salida), ancho, alto


def decodificar(fotos_b64: list[str]) -> list[tuple[bytes, int, int]]:
    """Base64 del celular → JPEG limpios. FotoNoValida con el número de la foto que falló."""
    if len(fotos_b64) > MAX_FOTOS:
        raise FotoNoValida(f"se pueden adjuntar hasta {MAX_FOTOS} fotos")
    limpias = []
    for k, b64 in enumerate(fotos_b64, 1):
        if b64.startswith("data:"):
            b64 = b64.split(",", 1)[-1]
        try:
            crudo = base64.b64decode(b64, validate=True)
        except (binascii.Error, ValueError):
            raise FotoNoValida(f"la foto {k} no se pudo leer") from None
        try:
            limpias.append(limpiar_jpeg(crudo))
        except FotoNoValida as e:
            raise FotoNoValida(f"la foto {k} {e}") from None
    return limpias
