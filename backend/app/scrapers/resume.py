import io

from pypdf import PdfReader

from app.scrapers.base import Document, ScrapeError, clip


def parse_resume(filename: str, data: bytes) -> Document:
    name = filename.lower()
    if name.endswith(".pdf"):
        try:
            reader = PdfReader(io.BytesIO(data))
            text = "\n".join(page.extract_text() or "" for page in reader.pages)
        except Exception as exc:
            raise ScrapeError(f"could not read the resume PDF: {exc}") from exc
    elif name.endswith((".txt", ".md")):
        text = data.decode("utf-8", errors="ignore")
    else:
        raise ScrapeError("resume must be a PDF or .txt file")
    if len(text.strip()) < 40:
        raise ScrapeError("the resume has no extractable text (is it a scanned image?)")
    return Document(source="Resume", kind="resume", url="", title=filename, text=clip(text, 15000))
