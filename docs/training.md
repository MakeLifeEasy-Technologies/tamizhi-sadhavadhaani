# First training run

Begin with `configs/small.json`, a small tokenizer vocabulary, and a limited corpus slice. Track training and validation loss, save checkpoints with their config and tokenizer version, and sample generations periodically to catch data or tokenizer problems early.

The model predicts the next token. For each token block, input tokens are shifted one position relative to target tokens; the loss should compare model logits with those targets. Add a validation loop and checkpoint resume support before long runs.

`src/tamizhi_llm/training/trainer.py` is intentionally a clear seam for that orchestration. Keep model definitions free of file I/O so they remain easy to reuse.
