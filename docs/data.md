# Tamil data workflow

Keep source data and generated corpora out of version control. Record each source, its license and permitted use, collection date, language/domain coverage, and preprocessing steps before mixing it into a corpus.

Suggested flow:

1. `data/raw/`: immutable source files.
2. `data/interim/`: normalized text, deduplicated records, and filtering reports.
3. `data/processed/`: train/validation text or token shards consumed by training.

Place PDF, DOCX, TXT, Markdown, HTML, or EPUB files under `data/raw/books/` (subfolders are scanned). Install readers with `python -m pip install -e '.[documents]'`, then run `python -m tamizhi_llm extract`. It writes extracted sections and a provenance manifest to `data/interim/corpus.txt`. On macOS, scanned PDF pages can also be OCRed locally with Apple Vision; on other systems, OCR scanned PDFs with a Tamil-capable tool first. Inspect and clean the corpus, then run `python -m tamizhi_llm split-data`; the split keeps each source book together and writes `train.txt` and `validation.txt` under `data/processed/`.

Normalize Unicode consistently (Tamil text commonly uses composed and decomposed forms), preserve meaningful punctuation and paragraph boundaries, remove exact and near duplicates, and inspect samples for encoding errors and unwanted language contamination. Keep validation documents separate from training data to avoid leakage. Store manifests and scripts alongside the code when possible; do not commit private or restricted text.

The starter does not select or download a dataset. Confirm rights and provenance for each source.
