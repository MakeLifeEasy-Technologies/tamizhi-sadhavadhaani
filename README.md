# Tamizhi LLM

A beginner-friendly, modular starting point for building a Tamil-focused language model with PyTorch. The layout separates the model, tokenizer, data pipeline, training, evaluation, and inference so each part can grow independently.

> This repository is a project skeleton, not a pretrained model. You will need to source and prepare appropriately licensed Tamil data, train a tokenizer, and run training before it can generate useful Tamil text.

## Quick start

Requires Python 3.10+ and a PyTorch build suited to your machine (CPU, CUDA, or another supported accelerator).

```bash
python -m venv .venv
source .venv/bin/activate           # Windows: .venv\Scripts\activate
python -m pip install --upgrade pip
python -m pip install -e .
python -m tamizhi_llm --help
```

The default configuration is at `configs/small.json`. Start with a small model and a modest, cleaned dataset before increasing model size or adding distributed training.

For the full step-by-step data import and training workflow, see [USER_GUIDE.md](USER_GUIDE.md).
For downloading public article pages from browser URLs with `curl`, see the web article section in the user guide.
To open the local chat and training interface, follow [section 8 of the user guide](USER_GUIDE.md#8-open-the-local-chat-and-training-screen).
For the required identity-proxy and network boundary before any public deployment, see [docs/deployment.md](docs/deployment.md).

## Build an agent with tools

Install the optional LangChain and LangGraph integration:

```bash
python -m pip install -e '.[agents]'
```

Pass a LangChain-compatible chat model and tools to `tamizhi_llm.agents.create_agent`.
It returns a LangGraph-backed agent graph, so you can use `invoke`, `stream`, and
LangGraph persistence features. Choose a chat model that supports tool calling; the
local Tamizhi `generate()` function is a text generator and does not itself support
tool calls.

```python
from langchain_core.tools import tool
from tamizhi_llm.agents import create_agent

@tool
def lookup_kural(number: int) -> str:
    """Look up a Thirukkural by its number."""
    # Replace with your own lookup implementation.
    return f"Kural {number}"

# Supply any tool-calling LangChain chat model here.
agent = create_agent(model, [lookup_kural], system_prompt="You are a helpful Tamil assistant.")
result = agent.invoke({"messages": [{"role": "user", "content": "Find Kural 1"}]})
print(result["messages"][-1].content)
```

For custom state, branching, and workflow nodes, build a graph directly with
`langgraph` and use the same model and tools.

In the chat screen, **Attach** accepts text, Markdown, HTML, PDF, DOCX, and EPUB
files (up to 8 MB each, three per message). Text is extracted locally and saved with
that conversation, so later turns can retrieve relevant excerpts without another
upload. Deleting the conversation deletes its attached text. On macOS, scanned PDFs are OCRed locally with Apple Vision, including Tamil
and English. Elsewhere, convert scans to searchable PDFs before uploading. Use **Download .md** under an assistant
response to save that response as a Markdown artifact.

## Add Tamil books and train

Keep original books under `data/raw/books/` (the folder is ignored by Git). The importer supports PDF, DOCX, TXT, Markdown, HTML, and EPUB, including files in subfolders. Only use books you have the right to process and train on.

```bash
python -m pip install -e '.[documents]'
python -m tamizhi_llm extract
```

This writes extracted sections to `data/interim/corpus.txt` and records source filenames in a matching manifest. Review the result for page numbers, headers, broken character encoding, and extraction mistakes before using it. On macOS, image-only PDF pages can be OCRed locally with Apple Vision when the web or documents extra is installed. On other systems, OCR scanned PDFs before importing. Unsupported types are reported and skipped. Existing output is protected; use `--append` or `--overwrite` to choose what to do. You can also place your own cleaned UTF-8 corpus directly in `data/processed/train.txt`.

With at least two source books, split by whole source file so sections from one book cannot leak into both sets:

```bash
python -m tamizhi_llm split-data --validation-ratio 0.05
python -m tamizhi_llm train-tokenizer --text data/processed/train.txt
python -m tamizhi_llm train --steps 10
```

Splitting creates `data/processed/train.txt` and `data/processed/validation.txt` and will not replace existing files unless you pass `--overwrite`. The tokenizer is trained only on the training split. During training, the configured validation file is used to report validation loss.

The character tokenizer is a baseline for learning the workflow. The model saves to `checkpoints/latest.pt`; it is not automatically resumed or ready for useful generation yet.

## Project map

```text
configs/                  Model and run configuration
data/                     Local raw, interim, and processed data (not committed)
docs/                     Data, training, and scaling notes
scripts/                  Small command-line workflow helpers
src/tamizhi_llm/
  cli.py                  Beginner-facing command line
  config.py               Typed configuration loading
  data/                   Dataset and batching boundaries
  tokenization/           Tokenizer interface and later implementations
  models/                 PyTorch model components
  training/               Training loop and scalable backend boundary
  evaluation/              Evaluation entry points and metrics
  inference/              Text generation interface
  utils/                  Shared device and reproducibility helpers
```

## Suggested first milestones

1. Choose and document Tamil text sources, licenses, and filtering rules.
2. Review and clean the extracted corpus; keep validation documents separate.
3. Run a tiny training experiment and inspect the loss and generated samples.
4. Replace the character tokenizer with a trained subword tokenizer.
5. Add validation, checkpoint resume, and reproducible run metadata.
6. Scale deliberately: gradient accumulation and mixed precision first, then distributed data parallel when multiple GPUs are available.

See [docs/data.md](docs/data.md), [docs/training.md](docs/training.md), and [docs/scaling.md](docs/scaling.md).


We **didn’t upload any GGUF model weights to Cloudflare**.

- The Cloudflare deploy publishes the Worker code and website assets—not the files in your local `models/` folder.
- Hosted chat calls Cloudflare Workers AI through the Worker’s AI binding. Cloudflare runs its managed `@cf/qwen/qwen3.8-27b` model; its weights are hosted by Cloudflare, not by this project.
- Your local `Qwen3-8B-Q4_K_M.gguf` is separate and is **not** what powers hosted chat. The coder GGUF we downloaded is also only on this computer.
- Hosted images use Cloudflare’s managed FLUX model. Video was routed through fal.ai’s Kling service; the `FAL_KEY` is a credential, not model weights.
- The local training feature does not automatically fine-tune either hosted model.

I haven’t changed the code or removed the fal.ai integration yet; I was checking how these pieces are connected.


You *could* store model files in **R2**, but storage is not inference:

- **R2** can hold a GGUF file. A Worker can fetch objects from R2, but it does not provide the runtime, memory, or compute needed to load and run that model. Uploading the weights there would not make hosted chat use them.
- **D1** is for structured application data, not multi-gigabyte model files.
- **Supabase vector storage** stores embeddings for search. That supports RAG—finding relevant passages and adding them to a model’s prompt—but it does not store or run model weights, and it does not fine-tune the model.

To run your own weights for hosted users, you need a machine or service that can load the model and expose an inference API. R2 could store the weights for that service to download, but it cannot replace the service. With no hosting budget, the practical option is running the model locally on your Mac; that would be separate from the Cloudflare-hosted app unless the Mac is kept online and securely connected to it.