# Train with new data

This guide uses new text to train the repository's small experimental Tamil decoder from scratch. It is separate from hosted chat RAG: RAG indexes documents for retrieval, while training changes model weights. The hosted app's Qwen model is not fine-tuned by this workflow.

## 1. Prepare your files

Put source documents under `data/raw/books/`, keeping each book or dataset in its own subfolder when possible. The extractor supports PDF, DOCX, TXT, Markdown, HTML, and EPUB. The repository ignores `data/raw/`, so source material is not committed.

Before using any dataset, confirm that its license permits your intended use. Keep private, confidential, or restricted text out of both training and hosted RAG.

## 2. Install document support

From the repository root, activate your virtual environment and install the readers. Add the `ocr` extra when PDFs contain scanned pages; EasyOCR supports Tamil and English.

```bash
python -m pip install -e '.[documents,ocr]'
```

## 3. Extract and review the text

Extract the files into an interim corpus and a source manifest:

```bash
python -m tamizhi_llm extract \
  --input data/raw/books \
  --output data/interim/corpus.txt \
  --overwrite
```

Review `data/interim/corpus.txt` for OCR errors, broken encoding, duplicated passages, unwanted languages, and missing sections. Correct the original files or the extracted text before splitting. The manifest `data/interim/corpus.txt.manifest.jsonl` records which source each extracted section came from.

## 4. Create train and validation splits

The splitter keeps each source together so text from one book does not appear in both sets:

```bash
python -m tamizhi_llm split-data \
  --input data/interim/corpus.txt \
  --output-dir data/processed \
  --validation-ratio 0.05 \
  --overwrite
```

This writes `data/processed/train.txt` and `data/processed/validation.txt`. Check that both files contain useful text and that the validation set includes the kinds of material you want the model to handle.

## 5. Train the tokenizer and model

Build the starter character tokenizer from the training split, then train the small decoder:

```bash
python -m tamizhi_llm train-tokenizer \
  --text data/processed/train.txt \
  --output outputs/tokenizer

python -m tamizhi_llm --config configs/small.json train \
  --tokenizer outputs/tokenizer \
  --steps 1000
```

The configuration controls model size, context length, learning rate, batch size, training steps, and device. The trainer prints training loss every 100 steps and validation loss when a validation file exists. It saves the latest checkpoint to `checkpoints/latest.pt`.

For an initial experiment, keep the model small and use a short run. Inspect the losses and sample outputs before increasing the context length, model size, or number of steps. Training from scratch on a small corpus is mainly a learning experiment; it will not produce a general-purpose model comparable to the hosted Qwen model.

## 6. Add more data later

Add new files under `data/raw/books/`, then repeat extraction, review, splitting, tokenizer training, and model training. Rebuild the tokenizer when the training corpus changes, and train a fresh checkpoint with the resulting tokenizer. The current trainer does not resume from a checkpoint or fine-tune an existing GGUF/hosted model.

## Use the documents as RAG references instead

If you want the hosted chat to answer questions from the new documents without training model weights, add the files to `data/raw/books/` and follow the **Hosted RAG knowledge base** steps in [`data.md`](data.md). RAG keeps source passages searchable and supplies relevant excerpts at answer time.
