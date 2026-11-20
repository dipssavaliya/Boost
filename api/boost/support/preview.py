"""Shows what is inside a file without extra software: text, Word, spreadsheets, CSV, PDF and pictures.

Word and Excel files are zip folders of XML. Only the parts needed for reading are opened, with size
limits, so a strange file can't use up the server.
"""

import csv
import io
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree

MAX_PART = 20 * 1024 * 1024
MAX_ROWS = 300
MAX_BLOCKS = 600
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
S = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

TYPE_NAMES = {
    ".pdf": "PDF",
    ".doc": "Word file",
    ".docx": "Word file",
    ".xls": "Spreadsheet",
    ".xlsx": "Spreadsheet",
    ".csv": "Spreadsheet",
    ".txt": "Text file",
    ".md": "Text file",
    ".png": "Picture",
    ".jpg": "Picture",
    ".jpeg": "Picture",
    ".gif": "Picture",
    ".webp": "Picture",
    ".pptx": "Slides",
}


def type_name(ext: str) -> str:
    return TYPE_NAMES.get(ext.lower(), "File")


def _part(z: zipfile.ZipFile, name: str) -> bytes | None:
    try:
        info = z.getinfo(name)
    except KeyError:
        return None
    if info.file_size > MAX_PART:
        return None
    return z.read(info)


def _docx(path: Path) -> dict:
    with zipfile.ZipFile(path) as z:
        data = _part(z, "word/document.xml")
    if not data:
        return {"kind": "none"}
    root = ElementTree.fromstring(data)
    blocks = []
    for para in root.iter(f"{W}p"):
        text = "".join(t.text or "" for t in para.iter(f"{W}t")).strip()
        if not text:
            continue
        style = para.find(f"{W}pPr/{W}pStyle")
        style_name = (style.get(f"{W}val") or "") if style is not None else ""
        listed = para.find(f"{W}pPr/{W}numPr") is not None
        kind = "h" if style_name.lower().startswith(("heading", "title")) else "li" if listed else "p"
        blocks.append({"type": kind, "text": text})
        if len(blocks) >= MAX_BLOCKS:
            break
    return {"kind": "blocks", "blocks": blocks}


def _column(ref: str) -> int:
    letters = re.match(r"[A-Z]+", ref or "A")
    n = 0
    for ch in letters.group(0) if letters else "A":
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def _xlsx(path: Path) -> dict:
    with zipfile.ZipFile(path) as z:
        shared_xml = _part(z, "xl/sharedStrings.xml")
        sheet_xml = _part(z, "xl/worksheets/sheet1.xml")
    if not sheet_xml:
        return {"kind": "none"}
    shared = []
    if shared_xml:
        for si in ElementTree.fromstring(shared_xml).iter(f"{S}si"):
            shared.append("".join(t.text or "" for t in si.iter(f"{S}t")))
    rows = []
    for row in ElementTree.fromstring(sheet_xml).iter(f"{S}row"):
        cells: dict[int, str] = {}
        for c in row.iter(f"{S}c"):
            kind = c.get("t")
            value = c.find(f"{S}v")
            if kind == "s" and value is not None and value.text and value.text.isdigit():
                idx = int(value.text)
                text = shared[idx] if idx < len(shared) else ""
            elif kind == "inlineStr":
                text = "".join(t.text or "" for t in c.iter(f"{S}t"))
            else:
                text = value.text if value is not None and value.text else ""
            cells[_column(c.get("r", ""))] = text
        if cells:
            width = min(max(cells) + 1, 30)
            rows.append([cells.get(i, "") for i in range(width)])
        if len(rows) >= MAX_ROWS:
            break
    return {"kind": "table", "rows": rows}


def _csv(path: Path) -> dict:
    text = path.read_bytes()[:MAX_PART].decode("utf-8", errors="replace")
    rows = [r[:30] for r, _ in zip(csv.reader(io.StringIO(text)), range(MAX_ROWS), strict=False)]
    return {"kind": "table", "rows": rows}


def _text(path: Path) -> dict:
    text = path.read_bytes()[:MAX_PART].decode("utf-8", errors="replace")
    blocks = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith("#"):
            blocks.append({"type": "h", "text": line.lstrip("#").strip()})
        elif re.match(r"^([-*•]|\d+[.)])\s+", line):
            blocks.append({"type": "li", "text": re.sub(r"^([-*•]|\d+[.)])\s+", "", line)})
        else:
            blocks.append({"type": "p", "text": line})
        if len(blocks) >= MAX_BLOCKS:
            break
    return {"kind": "blocks", "blocks": blocks}


def preview(path: Path, ext: str) -> dict:
    ext = ext.lower()
    try:
        if ext == ".pdf":
            return {"kind": "pdf"}
        if ext in (".png", ".jpg", ".jpeg", ".gif", ".webp"):
            return {"kind": "image"}
        if ext == ".docx":
            return _docx(path)
        if ext == ".xlsx":
            return _xlsx(path)
        if ext == ".csv":
            return _csv(path)
        if ext in (".txt", ".md"):
            return _text(path)
    except (zipfile.BadZipFile, ElementTree.ParseError, OSError, ValueError):
        return {"kind": "none"}
    return {"kind": "none"}
