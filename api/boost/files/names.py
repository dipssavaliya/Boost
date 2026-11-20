"""File names in download headers. Headers only allow plain (Latin-1) letters, so a name like
"Ruth’s plan.pdf", "नोट्स.pdf" or "📅 week.docx" is sent twice: a plain fallback, and the exact name
encoded the standard way (RFC 6266), which every current browser uses."""

import unicodedata
from pathlib import PurePosixPath
from urllib.parse import quote

# Typographic marks people get from Word or a phone keyboard, and their plain versions.
PLAIN = str.maketrans({"’": "'", "‘": "'", "‚": "'", "“": "", "”": "", "„": "", "–": "-", "—": "-", "…": "..."})


def _printable(name: str) -> str:
    return "".join(ch for ch in name if ch.isprintable()).strip()


def plain_name(name: str) -> str:
    """An ASCII-only version of the name that keeps the extension, e.g. "Ruth's plan.pdf" or "file.pdf"."""
    name = _printable(name) or "file"
    path = PurePosixPath(name.replace("/", "_").replace("\\", "_"))
    ext = "".join(ch for ch in path.suffix if ch.isascii() and (ch.isalnum() or ch == "."))
    stem = unicodedata.normalize("NFKD", path.stem.translate(PLAIN)).encode("ascii", "ignore").decode()
    stem = " ".join(stem.replace('"', "").replace(";", " ").split()).strip(" .")
    return f"{stem or 'file'}{ext}"


def content_disposition(name: str, inline: bool = False) -> str:
    exact = _printable(name) or "file"
    kind = "inline" if inline else "attachment"
    return f"{kind}; filename=\"{plain_name(exact)}\"; filename*=UTF-8''{quote(exact, safe='')}"
