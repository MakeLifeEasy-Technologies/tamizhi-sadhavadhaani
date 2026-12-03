"""Extract text from common book and document formats for corpus preparation."""

from html.parser import HTMLParser
import json
from pathlib import Path
import random
import re
import unicodedata
import zipfile


class _TextHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []

    def handle_data(self, data: str) -> None:
        cleaned = data.strip()
        if cleaned:
            self.parts.append(cleaned)


def _html_text(source: str) -> str:
    parser = _TextHTMLParser()
    parser.feed(source)
    return "\n".join(parser.parts)


def _clean(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    text = re.sub(r"[\t\r\f\v ]+", " ", text)
    return re.sub(r"\n{2,}", "\n", text).strip()


def _ocr_pdf(path: Path, extracted_pages: list[str]) -> list[str]:
    """Recognize scanned pages with macOS Vision or, if needed, Tamil-capable EasyOCR."""
    try:
        import pymupdf
        from ocrmac import ocrmac
        from PIL import Image
    except ImportError as exc:
        import sys

        install_hint = (
            "Install OCR support with `python -m pip install -e '.[web]'`."
            if sys.platform == "darwin"
            else "Run OCR on the PDF with a local OCR app, then upload the searchable PDF."
        )
        raise RuntimeError(
            f"This PDF appears to be scanned. {install_hint}"
        ) from exc

    with pymupdf.open(path) as document:
        scanned = [index for index, text in enumerate(extracted_pages) if len(text.strip()) < 20]
        if len(scanned) > 40:
            raise RuntimeError(
                "This PDF has more than 40 scanned pages. Split it into smaller files and retry."
            )
        if not scanned:
            return extracted_pages

        try:
            from Vision import VNRecognizeTextRequest

            request = VNRecognizeTextRequest.alloc().init()
            languages, _ = request.supportedRecognitionLanguagesAndReturnError_(None)
            if not {"ta-IN", "en-US"}.issubset(set(languages or [])):
                raise ImportError("macOS Vision on this machine does not support Tamil OCR.")
        except (ImportError, AttributeError):
            try:
                import easyocr
                from easyocr import config as easyocr_config
                import numpy as np
            except ImportError as exc:
                raise RuntimeError(
                    "This PDF contains scanned Tamil text. Install OCR support with "
                    "`python -m pip install -e '.[ocr]'`, then rerun ingestion."
                ) from exc

            # EasyOCR 1.7.2 omits 16 Tamil classes present in its shipped checkpoint.
            tamil_model = easyocr_config.recognition_models["gen1"]["tamil_g1"]
            tamil_model["characters"] += "வஷஸஹாிீுூெேைொோௌ்"
            model_directory = Path(__file__).resolve().parents[3] / "data/interim/easyocr_models"
            reader = easyocr.Reader(
                ["ta", "en"],
                gpu=False,
                model_storage_directory=str(model_directory),
            )
            pages = extracted_pages.copy()
            for page_number in scanned:
                pixmap = document[page_number].get_pixmap(dpi=220, alpha=False)
                image = Image.frombytes("RGB", (pixmap.width, pixmap.height), pixmap.samples)
                recognized = reader.readtext(np.asarray(image), detail=0, paragraph=True)
                pages[page_number] = "\n".join(recognized)
            return pages

        pages = extracted_pages.copy()
        for page_number, page in enumerate(document):
            if len(pages[page_number].strip()) >= 20:
                continue
            pixmap = page.get_pixmap(dpi=160, alpha=False)
            image = Image.frombytes("RGB", (pixmap.width, pixmap.height), pixmap.samples)
            try:
                results = ocrmac.OCR(
                    image,
                    recognition_level="accurate",
                    language_preference=["ta-IN", "en-US"],
                ).recognize()
            except Exception as exc:
                raise RuntimeError(
                    "macOS Vision could not OCR this PDF in Tamil and English. "
                    "Check the supported languages for this macOS version."
                ) from exc
            pages[page_number] = "\n".join(result[0] for result in results)
    return pages


def _extract(path: Path) -> list[str]:
    suffix = path.suffix.lower()
    if suffix in {".txt", ".md", ".markdown"}:
        return [path.read_text(encoding="utf-8-sig")]
    if suffix in {".html", ".htm"}:
        return [_html_text(path.read_text(encoding="utf-8-sig"))]
    if suffix == ".pdf":
        try:
            from pypdf import PdfReader
        except ImportError as exc:
            raise RuntimeError("PDF support needs: python -m pip install -e '.[documents]'") from exc
        pages = [(page.extract_text() or "") for page in PdfReader(str(path)).pages]
        if any(len(page.strip()) < 20 for page in pages):
            return _ocr_pdf(path, pages)
        return pages
    if suffix == ".docx":
        try:
            from docx import Document
        except ImportError as exc:
            raise RuntimeError("DOCX support needs: python -m pip install -e '.[documents]'") from exc
        document = Document(str(path))
        text = [paragraph.text for paragraph in document.paragraphs]
        text.extend(cell.text for table in document.tables for row in table.rows for cell in row.cells)
        return text
    if suffix == ".epub":
        with zipfile.ZipFile(path) as archive:
            return [
                _html_text(archive.read(name).decode("utf-8", errors="replace"))
                for name in archive.namelist()
                if name.lower().endswith((".xhtml", ".html", ".htm"))
            ]
    return []


def extract_documents(
    source_dir: str | Path,
    output_file: str | Path,
    *,
    append: bool = False,
    overwrite: bool = False,
) -> tuple[int, list[str]]:
    """Extract documents and write a JSONL provenance manifest beside the corpus."""
    source = Path(source_dir)
    if not source.is_dir():
        raise FileNotFoundError(f"Input folder does not exist: {source}")

    supported = {".txt", ".md", ".markdown", ".html", ".htm", ".pdf", ".docx", ".epub"}
    files = sorted(path for path in source.rglob("*") if path.is_file())
    if not files:
        raise FileNotFoundError(f"No files found in {source}")

    skipped = [str(path.relative_to(source)) for path in files if path.suffix.lower() not in supported]
    extracted: list[tuple[Path, int, str]] = []
    for path in files:
        if path.suffix.lower() in supported:
            extracted.extend(
                (path, index, text)
                for index, chunk in enumerate(_extract(path))
                if (text := _clean(chunk))
            )

    if not extracted:
        raise ValueError(
            "No text could be extracted, even after available OCR. Check that supported files "
            "contain readable text and that scanned pages are clear."
        )

    destination = Path(output_file)
    destination.parent.mkdir(parents=True, exist_ok=True)
    manifest_path = Path(f"{destination}.manifest.jsonl")
    if append and overwrite:
        raise ValueError("Choose either append or overwrite, not both")
    if (destination.exists() or manifest_path.exists()) and not (append or overwrite):
        raise FileExistsError(
            f"{destination} already exists. Choose --append or --overwrite to replace it intentionally."
        )
    if overwrite:
        destination.unlink(missing_ok=True)
        manifest_path.unlink(missing_ok=True)

    mode = "a" if append else "w"
    with destination.open(mode, encoding="utf-8") as corpus, manifest_path.open(
        mode, encoding="utf-8"
    ) as manifest:
        for path, section_index, section in extracted:
            corpus.write(section.replace("\n", " ") + "\n")
            manifest.write(
                json.dumps(
                    {
                        "source": str(path.relative_to(source)),
                        "section": section_index,
                        "characters": len(section),
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
    return len(extracted), skipped


def split_corpus(
    corpus_path: str | Path,
    output_dir: str | Path,
    *,
    validation_ratio: float = 0.05,
    seed: int = 42,
    overwrite: bool = False,
) -> tuple[Path, Path]:
    """Split at source-book level using extraction provenance to prevent book leakage."""
    if not 0 < validation_ratio < 1:
        raise ValueError("validation_ratio must be between 0 and 1")
    corpus = Path(corpus_path)
    manifest = Path(f"{corpus}.manifest.jsonl")
    if not corpus.exists() or not manifest.exists():
        raise FileNotFoundError("Corpus and its .manifest.jsonl file are both required for splitting")
    lines = corpus.read_text(encoding="utf-8").splitlines()
    records = [json.loads(line) for line in manifest.read_text(encoding="utf-8").splitlines()]
    if len(lines) != len(records):
        raise ValueError("Corpus and manifest line counts differ; re-extract before splitting")
    sources = sorted({record["source"] for record in records})
    if len(sources) < 2:
        raise ValueError("Add at least two source books/files to make a book-level validation split")
    random.Random(seed).shuffle(sources)
    validation_count = min(len(sources) - 1, max(1, round(len(sources) * validation_ratio)))
    validation_sources = set(sources[:validation_count])

    train_lines: list[str] = []
    validation_lines: list[str] = []
    for line, record in zip(lines, records):
        target = validation_lines if record["source"] in validation_sources else train_lines
        target.append(line)

    destination = Path(output_dir)
    destination.mkdir(parents=True, exist_ok=True)
    train_path = destination / "train.txt"
    validation_path = destination / "validation.txt"
    if not overwrite and (train_path.exists() or validation_path.exists()):
        raise FileExistsError(
            f"Split output already exists in {destination}; pass --overwrite to replace it."
        )
    train_path.write_text("\n".join(train_lines) + "\n", encoding="utf-8")
    validation_path.write_text("\n".join(validation_lines) + "\n", encoding="utf-8")
    return train_path, validation_path
