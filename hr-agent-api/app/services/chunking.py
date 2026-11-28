"""Chunking strategies: fixed, recursive, paragraph.

All strategies are character based (size/overlap in characters) and return the
same structure; every chunk carries an ``overlap_chars``/``overlap_note`` so the
UI can explain how it relates to the previous chunk.
"""
from __future__ import annotations

import re
from typing import Any

STRATEGIES = ("fixed", "recursive", "paragraph")
_SEPARATORS = ["\n\n", "\n", ". ", "; ", ", ", " "]
_PARA_RE = re.compile(r"\n[ \t]*\n")


def estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def normalize_params(size: int, overlap: int) -> tuple[int, int]:
    size = max(50, int(size))
    overlap = max(0, min(int(overlap), size // 2))
    return size, overlap


def _split_keep(text: str, sep: str) -> list[str]:
    parts = text.split(sep)
    pieces = [p + sep for p in parts[:-1]] + [parts[-1]]
    return [p for p in pieces if p]


def _recursive_split(text: str, size: int, seps: list[str]) -> list[str]:
    if len(text) <= size:
        return [text]
    for i, sep in enumerate(seps):
        if sep in text:
            out: list[str] = []
            for part in _split_keep(text, sep):
                if len(part) > size:
                    out.extend(_recursive_split(part, size, seps[i + 1:]))
                else:
                    out.append(part)
            return out
    return [text[i:i + size] for i in range(0, len(text), size)]  # no separator: hard slice


def _merge(pieces: list[str], size: int, overlap: int) -> list[tuple[str, int]]:
    """Greedy merge of pieces into <=size chunks; returns (text, overlap_chars_with_previous)."""
    chunks: list[tuple[str, int]] = []
    cur: list[str] = []
    cur_len = 0
    carried = 0
    has_new = False

    def emit() -> None:
        content = "".join(cur)
        if content.strip() and has_new:
            chunks.append((content, carried))

    for piece in pieces:
        if cur and cur_len + len(piece) > size:
            emit()
            while cur and (cur_len > overlap or cur_len + len(piece) > size):
                cur_len -= len(cur[0])
                cur.pop(0)
            carried = cur_len
            has_new = False
        cur.append(piece)
        cur_len += len(piece)
        has_new = True
    emit()
    return chunks


def _fixed(text: str, size: int, overlap: int) -> list[tuple[str, int]]:
    stride = max(1, size - overlap)
    out: list[tuple[str, int]] = []
    for start in range(0, len(text), stride):
        window = text[start:start + size]
        if window.strip():
            out.append((window, overlap if start > 0 else 0))
        if start + size >= len(text):
            break
    return out


def chunk_text(text: str, strategy: str = "recursive", size: int = 800, overlap: int = 120,
               page_texts: list[str] | None = None) -> list[dict[str, Any]]:
    """Split `text`. `page_texts` (PDF pages) is used only to attach page numbers."""
    size, overlap = normalize_params(size, overlap)
    strategy = strategy if strategy in STRATEGIES else "recursive"
    text = text.strip()
    if not text:
        return []

    if strategy == "fixed":
        raw = _fixed(text, size, overlap)
    elif strategy == "paragraph":
        pieces: list[str] = []
        for para in _split_keep_regex(text):
            pieces.extend(_recursive_split(para, size, _SEPARATORS[1:]) if len(para) > size else [para])
        raw = _merge(pieces, size, overlap)
    else:
        raw = _merge(_recursive_split(text, size, _SEPARATORS), size, overlap)

    page_starts = _page_starts(page_texts) if page_texts and len(page_texts) > 1 else None
    chunks: list[dict[str, Any]] = []
    cursor = 0
    for i, (content, ov) in enumerate(raw):
        stripped = content.strip()
        start = text.find(stripped, max(0, cursor))
        if start < 0:
            start = text.find(stripped)
        if start >= 0:
            cursor = start
        chunks.append({
            "index": i,
            "content": stripped,
            "char_count": len(stripped),
            "token_estimate": estimate_tokens(stripped),
            "start_char": max(start, 0),
            "overlap_chars": ov if i > 0 else 0,
            "overlap_note": (f"Shares ~{ov} chars with previous chunk" if i > 0 and ov
                             else ("First chunk" if i == 0 else "No overlap with previous chunk")),
            "page_number": _page_for(start, page_starts),
            "strategy": strategy,
        })
    return chunks


def _split_keep_regex(text: str) -> list[str]:
    out, last = [], 0
    for m in _PARA_RE.finditer(text):
        out.append(text[last:m.end()])
        last = m.end()
    if last < len(text):
        out.append(text[last:])
    return [p for p in out if p.strip()]


def _page_starts(pages: list[str]) -> list[int]:
    starts, pos = [], 0
    for p in pages:
        starts.append(pos)
        pos += len(p) + 2  # pages are joined with "\n\n"
    return starts


def _page_for(start: int, page_starts: list[int] | None) -> int | None:
    if page_starts is None or start < 0:
        return None
    page = 1
    for i, s in enumerate(page_starts):
        if start >= s:
            page = i + 1
    return page
