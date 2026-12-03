"""Split scraped documents into overlapping word windows (~300 tokens). Each chunk is prefixed with
its source and title so BM25 can match on repo/notebook names too."""

from dataclasses import dataclass

WINDOW_WORDS = 220
OVERLAP_WORDS = 40


@dataclass
class Chunk:
    id: str
    doc_id: int
    source: str
    url: str
    title: str
    text: str


def split_words(text: str, window: int = WINDOW_WORDS, overlap: int = OVERLAP_WORDS) -> list[str]:
    words = text.split()
    if not words:
        return []
    step = max(1, window - overlap)
    pieces = []
    for start in range(0, len(words), step):
        pieces.append(" ".join(words[start : start + window]))
        if start + window >= len(words):
            break
    return pieces


def chunk_document(doc_id: int, source: str, url: str, title: str, text: str, start_index: int) -> list[Chunk]:
    chunks = []
    for offset, piece in enumerate(split_words(text)):
        chunks.append(
            Chunk(
                id=f"c{start_index + offset}",
                doc_id=doc_id,
                source=source,
                url=url,
                title=title,
                text=f"[{source}] {title}: {piece}",
            )
        )
    return chunks
