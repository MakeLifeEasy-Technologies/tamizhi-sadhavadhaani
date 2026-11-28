# User Guide: Add Tamil Books and Train the Starter LLM

This guide walks through preparing Tamil text files and starting a small PyTorch training run. The project is a learning starter: training it from scratch requires a sizable, clean corpus, and the included character tokenizer is a simple baseline.

## 1. Install the project

Open a terminal in the project folder and run:

```bash
python -m venv .venv
source .venv/bin/activate             # Windows: .venv\Scripts\activate
python -m pip install --upgrade pip
python -m pip install -e '.[documents]'
```

Install a PyTorch build appropriate for your computer if the default installation does not support your accelerator. CPU training works for small experiments but can be slow.

## 2. Add Tamil books or text

Copy the original files into:

```text
data/raw/books/
```

Subfolders are allowed. The importer currently supports:

- PDF with selectable text
- DOCX
- TXT
- Markdown (`.md` or `.markdown`)
- HTML (`.html` or `.htm`)
- EPUB

Use Tamil text sources that you have permission to process and train on. Keep your originals in `data/raw/books/`; the importer does not modify them. On macOS, scanned PDFs can be OCRed locally with Apple Vision when OCR dependencies are installed; other systems need OCR with Tamil language support before importing. The importer does not currently read legacy DOC, RTF, or image files; convert them to a supported format first.

### Download public articles from browser links with curl

For public web articles, copy the page URLs from your browser into `data/raw/web_urls.txt`, one URL per line. Start from the example file:

```bash
cp data/raw/web_urls.example.txt data/raw/web_urls.txt
# Edit data/raw/web_urls.txt and add one public article URL on each line.
sh scripts/fetch_web_pages.sh
```

The script downloads only the listed HTTP/HTTPS pages into `data/raw/web_pages/`, waits briefly between requests, and limits each response size. It does not crawl links from pages. Check each site's terms and access rules first. Paywalled pages, pages requiring a login, and JavaScript-only pages may not download as usable article text. Review the downloaded pages and extracted corpus; HTML extraction may include navigation, footers, or unrelated text. Add source details and permissions to your corpus notes.

To download a specific URL list or choose another output folder:

```bash
sh scripts/fetch_web_pages.sh path/to/urls.txt data/raw/web_pages
```

After downloading pages, extract them with an explicit corpus path:

```bash
python -m tamizhi_llm extract --input data/raw/web_pages --output data/interim/web_articles.txt
```

Split that corpus using its matching manifest as described below. Combine article text with book text only after reviewing and deduplicating both sources.

For an articles-only corpus, the complete next steps are:

```bash
python -m tamizhi_llm split-data --input data/interim/web_articles.txt --output-dir data/processed
python -m tamizhi_llm train-tokenizer --text data/processed/train.txt
python -m tamizhi_llm train --steps 10
```

## 3. Extract and inspect the text

Run:

```bash
python -m tamizhi_llm extract
```

The command writes:

- `data/interim/corpus.txt` — extracted text, one section per line
- `data/interim/corpus.txt.manifest.jsonl` — source filename and section details for each line

Open `corpus.txt` and check for garbled Tamil characters, repeated headers or page numbers, broken words, unwanted content, and extraction errors. Clean the corpus before training. Existing output files are protected; use `--overwrite` to replace them after reviewing the consequences, or `--append` to add more imported material. Avoid importing the same books repeatedly when appending.

For example, choose a different source folder or output path with:

```bash
python -m tamizhi_llm extract --input data/raw/books --output data/interim/my_corpus.txt
```

## 4. Create training and validation files

If you imported at least two separate source files, split by source so a book does not appear in both sets:

```bash
python -m tamizhi_llm split-data --input data/interim/corpus.txt --output-dir data/processed
```

This creates:

- `data/processed/train.txt` — used to update model weights
- `data/processed/validation.txt` — used to monitor training on held-out text

By default, about 5% of the source files are held out. Change the fraction, for example, with `--validation-ratio 0.1`. Splitting will not replace existing output files unless you pass `--overwrite`.

If you have only one source file, do not split its lines randomly: that can put parts of the same book in both sets. Instead, prepare separate training and validation files yourself, keeping complete books or other independent sources separate. Put them at the paths in `configs/small.json`.

## 5. Train the tokenizer

The current starter includes a Unicode-aware character tokenizer. Train its vocabulary using only the training text:

```bash
python -m tamizhi_llm train-tokenizer --text data/processed/train.txt
```

The vocabulary is saved under `outputs/tokenizer/`. This simple tokenizer is useful for learning the workflow, but a subword tokenizer is a better choice for a serious Tamil language model.

## 6. Start training

For a short initial run:

```bash
python -m tamizhi_llm train --steps 10
```

The run uses `configs/small.json`, selects an available device automatically, prints training loss (and validation loss when enough validation text is available), and saves model weights to `checkpoints/latest.pt`. The `--steps 10` option is only for a quick initial check. To use the configured `max_steps`, run:

```bash
python -m tamizhi_llm train
```

Edit `configs/small.json` to adjust context length, model size, batch size, learning rate, or training steps. Larger settings require more accelerator memory and more data. The current trainer starts a new run and overwrites `checkpoints/latest.pt`; checkpoint resume and text generation are not yet wired into the command line.

## 7. A few practical notes

- Start with a small run to catch data and configuration problems before a long run.
- More steps do not make a tiny corpus into a good language model; use diverse, clean Tamil data.
- Check that text is actually Tamil and that PDF extraction preserved its Unicode characters.
- Keep validation sources separate from the training sources.
- Preserve source provenance and document licenses and preprocessing decisions.
- Keep raw books, processed corpora, tokenizer files, and checkpoints out of version control; the project `.gitignore` is configured for these local artifacts.

## 8. Open the local chat and training screen

From a terminal in the project folder, install the web dependencies and this project:

```bash
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m pip install -e . --no-deps
```

Install the Python GGUF runtime with Metal acceleration on macOS, then download the model weights into the project:

```bash
python -m pip install cmake
CMAKE_ARGS="-DGGML_METAL=on" python -m pip install -e '.[local-llm]'
python -m tamizhi_llm download-model
```

The model file is about 5.03 GB and is stored at `models/Qwen3-8B-Q4_K_M.gguf` (ignored by Git). If CMake cannot find a compiler, install Apple's command line tools with `xcode-select --install` and retry the inference package installation. The chat model is separate from the experimental PyTorch training screen.

If you have not created `.venv` yet, follow section 1 first. On Windows PowerShell, activate it with `.venv\Scripts\Activate.ps1` instead of the `source` command.

Start the local server:

```bash
python -m tamizhi_llm serve
```

Leave that terminal running and open **http://127.0.0.1:8000** in your browser. Create a local account on first use, then sign in on later visits. Passwords and profiles are stored in `data/accounts.sqlite`; conversations are stored separately by account under `data/conversations/`. Passwords must be at least 10 characters. Use the profile button to edit your display name or sign out. The UI calls the assistant **Tamizhi AI**; its current backend is Qwen3 8B. Chat loads the local GGUF model in the Python process and streams responses. The editable assistant instruction set is `src/tamizhi_llm/assistant_instructions.txt`; restart the server after changing it. Exact Thirukkural requests, including number-only follow-ups in a Kural conversation, are looked up in `data/raw/books/thirukkural.html`; keep that source file in place for verified verse text. The assistant also understands Tamil script, English, Tanglish spelling variants, code-mixing, and transliteration requests; check generated explanations on your own prompts before relying on them. Use **Attach** in the chat composer to add up to three TXT, Markdown, HTML, PDF, DOCX, or EPUB files (8 MB each). The server extracts text locally and saves it with that conversation; relevant excerpts remain available in later turns without another upload. Deleting the conversation deletes its attached text. On macOS, scanned PDFs are OCRed locally with Apple Vision after the web extra is installed. Other operating systems need a searchable PDF. **Download .md** saves an assistant response as a Markdown file. Choose **Train model** for the separate experimental trainer. Its page enables the button after `data/processed/train.txt` exists and contains text. It starts with 10 steps as a quick check; training progress and loss appear in the server terminal. This PyTorch experiment does not fine-tune the chat model.

To stop the server, press **Ctrl+C** in its terminal. This interface does not connect to a hosted model. Dependencies are also listed in `requirements.txt` for a direct install.

For folder details, data preparation notes, and the scaling path, see `README.md` and `docs/`.
