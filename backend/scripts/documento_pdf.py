"""Documentos de entrega en PDF: convierte un Markdown sencillo (títulos, párrafos, listas, tablas, negritas, código)
a HTML imprimible y lo imprime con Chrome sin interfaz (tamaño carta). Dice cuántas páginas salieron: el documento de
integración debe tener máximo 3.

Uso (desde backend/): python -m scripts.documento_pdf ../docs/integracion.md ../docs/integracion.pdf
Chrome se busca en su ruta habitual de Windows; otra ruta, con la variable CHROME."""
import html
import os
import re
import subprocess
import sys
from pathlib import Path

CHROME = os.environ.get("CHROME") or r"C:\Program Files\Google\Chrome\Application\chrome.exe"
CSS = """
@page { size: letter; margin: 1.6cm 1.7cm;
  @bottom-left { content: "Barranquilla Previene · Documento de integración"; font: 7.5pt "Segoe UI", Arial, sans-serif; color: #666; }
  @bottom-right { content: "Página " counter(page) " de " counter(pages); font: 7.5pt "Segoe UI", Arial, sans-serif; color: #666; } }
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 10pt; line-height: 1.35; color: #111; }
h1 { font-size: 16pt; margin: 0 0 6pt; } h2 { font-size: 12pt; margin: 12pt 0 4pt; color: #12324b; }
h3 { font-size: 10.5pt; margin: 8pt 0 3pt; } p { margin: 3pt 0; } ul, ol { margin: 3pt 0; padding-left: 16pt; }
li { margin: 1pt 0; } table { border-collapse: collapse; width: 100%; margin: 4pt 0; font-size: 8.8pt; }
th, td { border: 1px solid #bbb; padding: 2.5pt 4pt; vertical-align: top; text-align: left; } th { background: #eef3f7; }
code { font-family: Consolas, monospace; font-size: 8.6pt; background: #f1f1f1; padding: 0 2px; }
h2, h3 { break-after: avoid; } tr { break-inside: avoid; }
blockquote { margin: 4pt 0; padding-left: 8pt; border-left: 3px solid #bbb; color: #333; }
"""


def en_linea(t: str) -> str:
    codigos: list[str] = []

    def apartar(m: re.Match) -> str:  # el código se aparta para que sus * no se vuelvan negrita ni cursiva
        codigos.append(m.group(1))
        return f"\x00{len(codigos) - 1}\x00"

    t = re.sub(r"`([^`]+)`", apartar, html.escape(t, quote=False))
    t = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", t)
    t = re.sub(r"(?<![*\w])\*([^*\s][^*]*)\*(?!\*)", r"<i>\1</i>", t)
    return re.sub(r"\x00(\d+)\x00", lambda m: f"<code>{codigos[int(m.group(1))]}</code>", t)


def convertir(md: str) -> str:
    out, lineas, i = [], md.splitlines(), 0
    while i < len(lineas):
        l = lineas[i]
        if not l.strip():
            i += 1
            continue
        if m := re.match(r"^(#{1,4})\s+(.*)", l):
            n = len(m.group(1))
            out.append(f"<h{n}>{en_linea(m.group(2))}</h{n}>")
            i += 1
        elif l.lstrip().startswith("|"):
            filas = []
            while i < len(lineas) and lineas[i].lstrip().startswith("|"):
                celdas = [c.strip() for c in lineas[i].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{2,}:?", c) for c in celdas if c):
                    filas.append(celdas)
                i += 1
            out.append("<table><thead><tr>" + "".join(f"<th>{en_linea(c)}</th>" for c in filas[0]) + "</tr></thead><tbody>"
                       + "".join("<tr>" + "".join(f"<td>{en_linea(c)}</td>" for c in f) + "</tr>" for f in filas[1:])
                       + "</tbody></table>")
        elif re.match(r"^\s*([-*]|\d+\.)\s+", l):
            ordenada = bool(re.match(r"^\s*\d+\.", l))
            items = []
            while i < len(lineas) and (re.match(r"^\s*([-*]|\d+\.)\s+", lineas[i]) or
                                       (lineas[i].startswith("  ") and lineas[i].strip() and items)):
                m = re.match(r"^(\s*)([-*]|\d+\.)\s+(.*)", lineas[i])
                if m:
                    items.append((len(m.group(1)), m.group(3)))
                else:
                    items[-1] = (items[-1][0], items[-1][1] + " " + lineas[i].strip())
                i += 1
            tag = "ol" if ordenada else "ul"
            html_l, nivel = [f"<{tag}>"], 0
            for sangria, texto in items:
                n = 1 if sangria >= 2 else 0
                while nivel < n:
                    html_l.append("<ul>")
                    nivel += 1
                while nivel > n:
                    html_l.append("</ul>")
                    nivel -= 1
                html_l.append(f"<li>{en_linea(texto)}</li>")
            html_l += ["</ul>"] * nivel + [f"</{tag}>"]
            out.append("".join(html_l))
        elif l.startswith(">"):
            bloque = []
            while i < len(lineas) and lineas[i].startswith(">"):
                bloque.append(lineas[i][1:].strip())
                i += 1
            out.append(f"<blockquote>{en_linea(' '.join(bloque))}</blockquote>")
        else:
            bloque = []
            while i < len(lineas) and lineas[i].strip() and not re.match(r"^(#|\||>|\s*([-*]|\d+\.)\s)", lineas[i]):
                bloque.append(lineas[i].strip())
                i += 1
            out.append(f"<p>{en_linea(' '.join(bloque))}</p>")
    return out


def main(entrada: str, salida: str) -> None:
    md = Path(entrada).read_text(encoding="utf-8")
    cuerpo = "\n".join(convertir(md))
    titulo = next((re.sub(r"[*`]", "", l[2:]).strip() for l in md.splitlines() if l.startswith("# ")), Path(salida).stem)
    html_doc = (f'<!doctype html><html lang="es"><head><meta charset="utf-8"><title>{html.escape(titulo)}</title>'
                f'<style>{CSS}</style></head><body>{cuerpo}</body></html>')
    tmp = Path(salida).with_suffix(".tmp.html")
    tmp.write_text(html_doc, encoding="utf-8")
    try:
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
                        f"--print-to-pdf={Path(salida).resolve()}", tmp.resolve().as_uri()], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
    finally:
        tmp.unlink(missing_ok=True)
    datos = Path(salida).read_bytes()
    print(salida, "páginas:", len(re.findall(rb"/Type\s*/Page[^s]", datos)))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
