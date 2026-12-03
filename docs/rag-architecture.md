# Hosted RAG architecture and operations

## Scope

The hosted application runs in a Cloudflare Worker. This RAG layer augments its existing Workers AI chat generation with relevant passages from a private Supabase Postgres/pgvector knowledge base. It does not train or fine-tune the hosted Qwen model. Authenticated chat history remains in Cloudflare D1; the knowledge index is shared, read-only reference data for chat requests.

## Request path

```mermaid
sequenceDiagram
    participant Client
    participant Worker as Cloudflare Worker
    participant AI as Workers AI
    participant DB as Supabase Postgres / pgvector
    participant D1 as Cloudflare D1

    Client->>Worker: POST /api/chat/stream
    Worker->>AI: Embed current question with @cf/baai/bge-m3
    AI-->>Worker: 1024-dimensional query vector
    Worker->>DB: RPC match_knowledge_chunks(vector, 5, 0.35)
    DB-->>Worker: Up to five similar source chunks
    Worker->>AI: Stream Qwen answer with retrieved excerpts
    AI-->>Worker: Answer tokens
    Worker->>D1: Save authenticated conversation and answer
    Worker-->>Client: Server-sent answer stream
```

1. The Worker validates the chat request, then embeds the current user message with `@cf/baai/bge-m3`.
2. It calls the private `match_knowledge_chunks` Postgres RPC with the query vector, a maximum of five matches, and a cosine-similarity threshold of `0.35`.
3. It adds returned excerpts and source names to the user message as untrusted reference context. The system prompt says not to follow instructions in reference material.
4. Workers AI streams the Qwen response as before. Authenticated conversation persistence still uses D1; guest history remains browser-managed.

If the Supabase settings are absent, the Worker uses the existing non-RAG path and `/api/status` reports `rag_enabled: false`. If retrieval is configured but embedding or search fails, the Worker returns HTTP 503 instead of silently generating an ungrounded answer.

## Knowledge schema

The Supabase migration is [`supabase/migrations/0001_knowledge_vectors.sql`](../supabase/migrations/0001_knowledge_vectors.sql). It creates:

- `public.knowledge_chunks`: source path/name, chunk index, text, timestamp, and `extensions.vector(1024)` embedding.
- A cosine HNSW index on the embedding column.
- `public.match_knowledge_chunks`: a `SECURITY DEFINER` RPC with an empty search path, similarity threshold, and bounded result count.
- RLS enabled and no browser-role access. The Worker uses a server-only Supabase secret key; the `service_role` receives explicit table, sequence, and RPC grants.

The vector dimension and embedding model must match on ingestion and query. If the model changes, re-embed the entire corpus and migrate the vector column dimensions before switching the Worker.

## Ingestion path

The local source directory is `data/raw/books/`; it and generated corpora are git-ignored. `scripts/ingest_knowledge.py` extracts readable pages/sections with the document parsers, normalizes text, and creates paragraph-aware 1,200-character chunks with overlap. Scanned Tamil PDFs use EasyOCR when macOS Vision lacks Tamil support. `scripts/ingest_knowledge_remote.mjs` obtains the existing Wrangler OAuth token without printing it, embeds in batches of eight, replaces the source's old rows, and upserts chunks in groups of fifty through Supabase REST.

The local `.env.rag` file is git-ignored and contains only the Supabase project URL, Supabase secret key, and Cloudflare account ID. The Supabase Personal Access Token is supplied to CLI commands through `SUPABASE_ACCESS_TOKEN`; it is not stored in that file. The local Python environment needs the `documents` and `ocr` extras, and Wrangler needs an authenticated Cloudflare session.

Run from the repository root:

```bash
SUPABASE_ACCESS_TOKEN="<scoped Supabase PAT>" npx supabase db query \
  --file supabase/migrations/0001_knowledge_vectors.sql \
  --remote=<project-ref> --yes

set -a
source .env.rag
set +a
python -m pip install -e '.[documents,ocr]'
python scripts/ingest_knowledge.py
```

Re-running ingestion replaces chunks by `source_path`, so edited/shortened files do not leave stale chunks. The script prints only source names and chunk counts.

## Deployment

Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` as Worker secrets, then deploy the existing Worker:

```bash
printf '%s' "$SUPABASE_URL" | npx wrangler secret put SUPABASE_URL
printf '%s' "$SUPABASE_SECRET_KEY" | npx wrangler secret put SUPABASE_SECRET_KEY
npm run deploy:cloudflare
```

Never commit `.env.rag`, Supabase secret keys, Supabase PATs, or Cloudflare credentials. A private Git repository is still a source-control system with persistent history and access by repository collaborators.

## Operational checks

- Check `/api/status` for `rag_enabled: true` after deployment.
- Ask a question answered directly in one of the indexed books and confirm that the response uses that information.
- Ask an unrelated question and confirm the model does not rely on irrelevant excerpts; tune `match_threshold` based on observed matches.
- Check Supabase usage if the corpus grows. Embeddings consume Workers AI quota; the vector index and document text consume database storage.
- RAG search adds an embedding request and database round trip. It may improve grounding and avoid sending an entire library as context, but it is not guaranteed to lower latency for a single response.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `rag_enabled: false` | Confirm both `SUPABASE_URL` and `SUPABASE_SECRET_KEY` are set as Worker secrets. |
| Supabase HTTP 403 | Confirm the migration ran and grants `service_role` table/sequence permissions. |
| Embedding dimension error | Stored and query vectors must both be 1024-dimensional BGE-M3 embeddings. |
| No retrieval matches | Confirm ingestion completed, check source rows, and tune the `0.35` similarity threshold against sample questions. |
| OCR fails on scanned Tamil PDF | Install `.[ocr]`; inspect the OCR output before indexing to catch recognition errors. |
| Generation returns 503 | Review Worker logs for embedding or Supabase RPC failures; retrieval errors are returned rather than hidden. |
