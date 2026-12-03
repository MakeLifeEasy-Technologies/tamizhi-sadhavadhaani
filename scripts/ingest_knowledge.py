"""Extract and chunk local references, then send them to the authenticated remote indexer."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from tamizhi_llm.data.documents import _clean, _extract  # noqa: E402

SUPPORTED = {".txt", ".md", ".markdown", ".html", ".htm", ".pdf", ".docx", ".epub"}
CHUNK_CHARS = 1_200
OVERLAP_CHARS = 160


def chunks_from(text: str) -> list[str]:
    text = _clean(text)
    if not text:
        return []
    paragraphs = [part.strip() for part in text.split("\n") if part.strip()]
    chunks: list[str] = []
    current = ""
    for paragraph in paragraphs:
        while len(paragraph) > CHUNK_CHARS:
            if current:
                chunks.append(current)
                current = ""
            cut = paragraph.rfind(" ", 0, CHUNK_CHARS)
            cut = cut if cut > CHUNK_CHARS // 2 else CHUNK_CHARS
            chunks.append(paragraph[:cut].strip())
            paragraph = paragraph[max(0, cut - OVERLAP_CHARS):].strip()
        candidate = f"{current}\n{paragraph}".strip() if current else paragraph
        if len(candidate) > CHUNK_CHARS and current:
            chunks.append(current)
            current = f"{current[-OVERLAP_CHARS:]}\n{paragraph}".strip()
        else:
            current = candidate
    if current:
        chunks.append(current)
    return chunks


def main() -> int:
    required = ("SUPABASE_URL", "SUPABASE_SECRET_KEY", "CLOUDFLARE_ACCOUNT_ID")
    missing = [name for name in required if not os.environ.get(name)]
    if missing:
        print("Set required environment variables: " + ", ".join(missing), file=sys.stderr)
        return 2

    source_root = ROOT / "data/raw/books"
    files = sorted(path for path in source_root.rglob("*") if path.is_file() and path.suffix.lower() in SUPPORTED)
    if not files:
        print(f"No supported source files found under {source_root}", file=sys.stderr)
        return 2

    total = 0
    remote_indexer = ROOT / "scripts/ingest_knowledge_remote.mjs"
    for path in files:
        source_path = path.relative_to(source_root).as_posix()
        source_chunks = [chunk for section in _extract(path) for chunk in chunks_from(section)]
        if not source_chunks:
            print(f"Skipped empty/unreadable source: {source_path}")
            continue

        request = {
            "source_path": source_path,
            "source_name": path.name,
            "chunks": source_chunks,
        }
        result = subprocess.run(
            ["node", str(remote_indexer)],
            input=json.dumps(request, ensure_ascii=False),
            text=True,
            capture_output=True,
            check=False,
        )
        if result.returncode:
            detail = result.stderr.strip() or "Remote ingestion failed."
            raise RuntimeError(f"Could not index {source_path}: {detail}")
        summary = json.loads(result.stdout)
        total += summary["indexed"]
        print(f"Indexed {summary['indexed']} chunks from {source_path}")

    print(f"Indexed {total} chunks from {len(files)} source files.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (RuntimeError, OSError, ValueError) as error:
        print(f"Ingestion failed: {error}", file=sys.stderr)
        raise SystemExit(1)
