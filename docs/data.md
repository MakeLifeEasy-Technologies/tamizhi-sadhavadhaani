# Tamil data workflow

Keep source data and generated corpora out of version control. Record each source, its license and permitted use, collection date, language/domain coverage, and preprocessing steps before mixing it into a corpus.

Suggested flow:

1. `data/raw/`: immutable source files.
2. `data/interim/`: normalized text, deduplicated records, and filtering reports.
3. `data/processed/`: train/validation text or token shards consumed by training.

Place PDF, DOCX, TXT, Markdown, HTML, or EPUB files under `data/raw/books/` (subfolders are scanned). Install readers with `python -m pip install -e '.[documents]'`, then run `python -m tamizhi_llm extract`. It writes extracted sections and a provenance manifest to `data/interim/corpus.txt`. On macOS, scanned PDF pages can also be OCRed locally with Apple Vision; on other systems, OCR scanned PDFs with a Tamil-capable tool first. Inspect and clean the corpus, then run `python -m tamizhi_llm split-data`; the split keeps each source book together and writes `train.txt` and `validation.txt` under `data/processed/`.

Normalize Unicode consistently (Tamil text commonly uses composed and decomposed forms), preserve meaningful punctuation and paragraph boundaries, remove exact and near duplicates, and inspect samples for encoding errors and unwanted language contamination. Keep validation documents separate from training data to avoid leakage. Store manifests and scripts alongside the code when possible; do not commit private or restricted text.

The starter does not select or download a dataset. Confirm rights and provenance for each source.

## Hosted RAG knowledge base

The hosted chat retrieves excerpts from `data/raw/books/` using Cloudflare Workers AI `@cf/baai/bge-m3` embeddings and Supabase Postgres with pgvector. The table is private to server credentials; the Worker uses a restricted similarity-search RPC.

For request flow, schema, ingestion internals, deployment, and operations, see [RAG architecture and operations](rag-architecture.md). For training a small model from new data, see [Train with new data](training-with-new-data.md).

### Supabase project setup

1. In your Supabase organization, select **Projects** in the sidebar. Choose an existing project, or select **New project** and create one under this organization. A Free plan is enough to start.
2. In the project, select **Connect** and copy the Project URL.
3. Open **Project Settings → API Keys → Secret keys**. Create a secret key if the list is empty, then copy its `sb_secret_...` value. Do not use the publishable key or send the secret key in chat.
4. Open **SQL Editor**, paste `supabase/migrations/0001_knowledge_vectors.sql`, and run it.

Supabase currently recommends server-only secret keys (`sb_secret_...`); this app also accepts the older `service_role` key. Secret keys bypass Row Level Security, so keep them only in the local file and Worker secret. [Supabase key guidance](https://supabase.com/docs/guides/getting-started/api-keys)

### Local ingestion

Create a `.env.rag` file in the repository root (it is git-ignored) containing:

```text
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_SECRET_KEY=sb_secret_YOUR_SECRET_KEY
CLOUDFLARE_ACCOUNT_ID=181523080c69e2a36555594e6bf0bdbc
```

The Cloudflare account ID above is the account Wrangler authenticated to; use the displayed value if it differs. Ingestion reuses Wrangler's authenticated OAuth token for Workers AI, so no separate Cloudflare API token is needed.

In a terminal at the repository root, run:

```bash
set -a
source .env.rag
set +a
python3 -m pip install -e '.[documents]'
python3 scripts/ingest_knowledge.py
```

The script extracts supported PDF, HTML, DOCX, EPUB, Markdown, and text sources, creates overlapping paragraph-aware chunks, embeds them in small batches, and replaces each source's old chunks in Supabase. It reports file names and counts, not document contents. Search embeddings must come from the same model as stored embeddings. Source files and generated vectors stay outside Git.

### Deploy

Wrangler is already logged in. Set the Supabase URL and secret key as Worker secrets, then deploy:

```bash
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SECRET_KEY
npm run deploy:cloudflare
```

Paste each value only into Wrangler's hidden prompt. The app retrieves up to five relevant excerpts before generation and treats them as untrusted reference text. If configured retrieval fails, the request returns an error instead of silently answering without references. Without both Worker secrets, the existing non-RAG chat remains active; `/api/status` reports `rag_enabled: false`.
