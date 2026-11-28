"""Text extraction for pdf / docx / txt / md / csv (no OCR)."""
from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from pathlib import Path

SUPPORTED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md", ".markdown", ".csv"}


class ParsingError(Exception):
    pass


@dataclass
class ParsedDocument:
    text: str
    pages: list[str]  # one entry per page (or a single entry for non-paged formats)
    meta: dict = field(default_factory=dict)


def extension_of(filename: str) -> str:
    return Path(filename).suffix.lower()


def _decode(data: bytes) -> tuple[str, str]:
    for enc in ("utf-8-sig", "utf-16"):
        try:
            return data.decode(enc), enc
        except UnicodeError:
            continue
    return data.decode("latin-1"), "latin-1"


def _parse_pdf(data: bytes) -> ParsedDocument:
    from pypdf import PdfReader

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            try:
                reader.decrypt("")
            except Exception as exc:  # noqa: BLE001
                raise ParsingError("PDF is encrypted") from exc
        pages = [(p.extract_text() or "") for p in reader.pages]
    except ParsingError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ParsingError(f"Could not read PDF: {type(exc).__name__}") from exc
    meta = {"parser": "pypdf", "pages": len(pages)}
    if not any(p.strip() for p in pages):
        meta["warning"] = "No extractable text (scanned PDF? OCR is not supported)"
    return ParsedDocument("\n\n".join(pages), pages, meta)


def _parse_docx(data: bytes) -> ParsedDocument:
    from docx import Document

    try:
        doc = Document(io.BytesIO(data))
    except Exception as exc:  # noqa: BLE001
        raise ParsingError(f"Could not read DOCX: {type(exc).__name__}") from exc
    parts: list[str] = []
    for para in doc.paragraphs:
        if not para.text.strip():
            continue
        style = (para.style.name or "") if para.style is not None else ""
        parts.append(f"# {para.text}" if style.lower().startswith("heading") else para.text)
    for table in doc.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells]
            if any(cells):
                parts.append(" | ".join(cells))
    text = "\n\n".join(parts)
    return ParsedDocument(text, [text], {"parser": "python-docx", "paragraphs": len(doc.paragraphs),
                                         "tables": len(doc.tables)})


def _parse_csv(data: bytes) -> ParsedDocument:
    raw, enc = _decode(data)
    try:
        dialect = csv.Sniffer().sniff(raw[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = list(csv.reader(io.StringIO(raw), dialect))
    if not rows:
        return ParsedDocument("", [""], {"parser": "csv", "encoding": enc, "rows": 0})
    header, body = rows[0], rows[1:]
    lines = [f"Columns: {', '.join(header)}"]
    for row in body:
        lines.append("; ".join(f"{h}: {v}" for h, v in zip(header, row) if v.strip()))
    text = "\n".join(lines)
    return ParsedDocument(text, [text], {"parser": "csv", "encoding": enc, "rows": len(body),
                                         "columns": len(header)})


def _parse_text(data: bytes, parser: str) -> ParsedDocument:
    text, enc = _decode(data)
    return ParsedDocument(text, [text], {"parser": parser, "encoding": enc})


def parse_document(filename: str, data: bytes) -> ParsedDocument:
    ext = extension_of(filename)
    if ext == ".pdf":
        return _parse_pdf(data)
    if ext == ".docx":
        return _parse_docx(data)
    if ext == ".csv":
        return _parse_csv(data)
    if ext in {".txt", ".md", ".markdown"}:
        return _parse_text(data, "markdown" if ext != ".txt" else "plain-text")
    raise ParsingError(f"Unsupported file type '{ext or 'unknown'}'")
