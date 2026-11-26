"""The words in a PDF of notes. Typed PDFs are read here, at no cost; scanned pages need the AI helper."""

from io import BytesIO

from pypdf import PasswordType, PdfReader

# A page counts as typed when it has at least this many letters and digits.
TYPED_PAGE = 15


class PdfProblem(Exception):
    def __init__(self, code: str, pages: int = 1):
        super().__init__(code)
        self.code = code
        self.pages = pages


def typed(text: str) -> bool:
    return sum(ch.isalnum() for ch in text) >= TYPED_PAGE


def read_pdf(data: bytes, most_pages: int) -> tuple[int, list[str]]:
    """(number of pages, the text of each page). A scanned page comes back with little or no text."""
    try:
        reader = PdfReader(BytesIO(data))
        # Some PDFs are locked with an empty password only to stop changes; those still open.
        if reader.is_encrypted and reader.decrypt("") == PasswordType.NOT_DECRYPTED:
            raise PdfProblem("locked")
        pages = len(reader.pages)
        if pages > most_pages:
            raise PdfProblem("too_long", pages)
        return pages, [page.extract_text() or "" for page in reader.pages]
    except PdfProblem:
        raise
    except Exception as exc:  # a damaged file can fail in many ways inside the PDF reader
        raise PdfProblem("unreadable") from exc
