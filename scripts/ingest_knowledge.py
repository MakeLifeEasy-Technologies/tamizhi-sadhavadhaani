"""Extract, chunk, embed, and upsert local reference books into Supabase pgvector."""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from tamizhi_llm.data.documents import _clean, _extract  # noqa: E402

SUPPORTED = {".txt", ".md", ".markdown", ".html", ".htm", ".pdf", ".docx", ".epub"}
CHUNK_CHARS = 1_200
OVERLAP_CHARS = 160
EMBED_BATCH = 8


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
            overlap = current[-OVERLAP_CHARS:]
            current = f"{overlap}\n{paragraph}".strip()
        else:
            current = candidate
    if current:
        chunks.append(current)
    return chunks


def request_json(url: str, payload: object, headers: dict[str, str]) -> object:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = Request(url, data=body, headers={**headers, "Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=90) as response:
            raw = response.read()
    except HTTPError as error:
        detail = error.read(512).decode("utf-8", errors="replace")
        raise RuntimeError(f"Remote service returned HTTP {error.code}: {detail}") from None
    except URLError as error:
        raise RuntimeError(f"Could not reach remote service: {error.reason}") from None
    return json.loads(raw)


def supabase_headers(key: str) -> dict[str, str]:
    headers = {"apikey": key, "Prefer": "resolution=merge-duplicates,return=minimal"}
    # Current sb_secret keys are API keys, not JWTs, and must not be sent as Bearer tokens.
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {key}"
    return headers


def embed(texts: list[str], account_id: str, token: str) -> list[list[float]]:
    result = request_json(
        f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/@cf/baai/bge-m3",
        {"text": texts},
        {"Authorization": f"Bearer {token}"},
    )
    if isinstance(result, dict) and result.get("success") is False:
        raise RuntimeError("Workers AI embedding request failed.")
    data = result.get("result", result) if isinstance(result, dict) else result
    vectors = data.get("data", data.get("embeddings")) if isinstance(data, dict) else None
    if not isinstance(vectors, list) or len(vectors) != len(texts):
        raise RuntimeError("Workers AI returned an unexpected embedding response.")
    return vectors


def main() -> int:
    supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SECRET_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
    cloudflare_token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    missing = [name for name, value in (
        ("SUPABASE_URL", supabase_url),
        ("SUPABASE_SECRET_KEY", service_key),
        ("CLOUDFLARE_ACCOUNT_ID", account_id),
        ("CLOUDFLARE_API_TOKEN", cloudflare_token),
    ) if not value]
    if missing:
        print("Set required environment variables: " + ", ".join(missing), file=sys.stderr)
        return 2

    source_root = ROOT / "data/raw/books"
    files = sorted(path for path in source_root.rglob("*") if path.is_file() and path.suffix.lower() in SUPPORTED)
    if not files:
        print(f"No supported source files found under {source_root}", file=sys.stderr)
        return 2

    headers = supabase_headers(service_key)
    total = 0
    for path in files:
        source_path = path.relative_to(source_root).as_posix()
        source_chunks = [chunk for section in _extract(path) for chunk in chunks_from(section)]
        if not source_chunks:
            print(f"Skipped empty/unreadable source: {source_path}")
            continue

        embeddings: list[list[float]] = []
        for start in range(0, len(source_chunks), EMBED_BATCH):
            embeddings.extend(embed(source_chunks[start:start + EMBED_BATCH], account_id, cloudflare_token))
            time.sleep(0.15)

        delete_url = f"{supabase_url}/rest/v1/knowledge_chunks?source_path=eq.{quote(source_path, safe='')}"
        delete_request = Request(delete_url, method="DELETE", headers=headers)
        try:
            with urlopen(delete_request, timeout=60) as response:
                response.read()
        except HTTPError as error:
            detail = error.read(512).decode("utf-8", errors="replace")
            raise RuntimeError(f"Could not replace {source_path} (HTTP {error.code}): {detail}") from None

        rows = [
            {"source_path": source_path, "chunk_index": index, "source_name": path.name,
             "content": chunk, "embedding": vector}
            for index, (chunk, vector) in enumerate(zip(source_chunks, embeddings, strict=True))
        ]
        for start in range(0, len(rows), 50):
            request_json(f"{supabase_url}/rest/v1/knowledge_chunks?on_conflict=source_path,chunk_index", rows[start:start + 50], headers)
        total += len(rows)
        print(f"Indexed {len(rows)} chunks from {source_path}")

    print(f"Indexed {total} chunks from {len(files)} source files.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (RuntimeError, OSError, ValueError) as error:
        print(f"Ingestion failed: {error}", file=sys.stderr)
        raise SystemExit(1)
