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

The hosted chat can retrieve relevant excerpts from `data/raw/books/` using Cloudflare Workers AI `@cf/baai/bge-m3` embeddings and Supabase Postgres with pgvector. The vector schema is in `supabase/migrations/0001_knowledge_vectors.sql`; apply it in the Supabase SQL Editor (or with the Supabase CLI) before indexing. The table is private to server credentials and the Worker calls a restricted similarity-search RPC.

Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN` in the shell running ingestion. Keep the service-role key and API token out of source control and browser configuration. Use a Cloudflare API token with Workers AI read/run permission and an account-level Supabase service-role key. Then run:

```bash
python -m pip install -e '.[documents]'
python scripts/ingest_knowledge.py
```

The script extracts supported PDF, HTML, DOCX, EPUB, Markdown, and text sources, creates overlapping paragraph-aware chunks, embeds them in small batches, and replaces each source's old chunks in Supabase. It reports file names and counts, not document contents. Search embeddings must come from the same model as stored embeddings. The source files and generated vectors remain outside Git.

In the Supabase Dashboard, open **SQL Editor**, paste and run `supabase/migrations/0001_knowledge_vectors.sql`, then copy the Project URL and service-role key from **Project Settings → API**. In a terminal at the repository root, enter the URL and key into the local environment without putting them in shell history:

```bash
read -r 'SUPABASE_URL?Supabase Project URL: '
export SUPABASE_URL
read -rs 'SUPABASE_SERVICE_ROLE_KEY?Supabase service-role key: '
export SUPABASE_SERVICE_ROLE_KEY
read -r 'CLOUDFLARE_ACCOUNT_ID?Cloudflare account ID: '
export CLOUDFLARE_ACCOUNT_ID
read -rs 'CLOUDFLARE_API_TOKEN?Cloudflare API token: '
export CLOUDFLARE_API_TOKEN
python3 -m pip install -e '.[documents]'
python3 scripts/ingest_knowledge.py
```

Use a Cloudflare API token with Workers AI read/run permission. The local process uses these credentials to embed and upload the files; it does not put them in Git. For deployment, run `npx wrangler login`, then set the two Supabase values as Worker secrets so no secret is added to `wrangler.jsonc`:

```bash
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npm run deploy:cloudflare
```

Paste each value only into Wrangler's hidden prompt. The app performs vector retrieval before generation and includes the top five excerpts as untrusted factual context. If retrieval is configured but fails, the request returns an error instead of silently answering without references. Without these Worker secrets, the existing non-RAG chat remains active; `/api/status` reports `rag_enabled: false`.
