"""Basic single-device next-token training loop."""

from pathlib import Path
import os
from typing import Callable

import torch
import torch.nn.functional as F

from tamizhi_llm.config import AppConfig, ModelConfig
from tamizhi_llm.data.dataset import TokenBlockDataset
from tamizhi_llm.models.decoder import TamilDecoderLM
from tamizhi_llm.tokenization.base import Tokenizer
from tamizhi_llm.utils.device import get_device


@torch.no_grad()
def _estimate_loss(
    model: TamilDecoderLM,
    dataset: TokenBlockDataset,
    device: torch.device,
    batch_size: int,
    vocab_size: int,
) -> float:
    model.eval()
    indices = torch.randint(len(dataset), (min(batch_size, len(dataset)),)).tolist()
    inputs, targets = zip(*(dataset[index] for index in indices))
    logits = model(torch.stack(inputs).to(device))
    loss = F.cross_entropy(logits.reshape(-1, vocab_size), torch.stack(targets).to(device).reshape(-1))
    model.train()
    return loss.item()


def train(
    config: AppConfig,
    tokenizer: Tokenizer,
    steps: int | None = None,
    progress_callback: Callable[[int, int, float], None] | None = None,
) -> Path:
    """Train a small model and return the checkpoint path."""
    device = get_device(config.training.device)
    dataset = TokenBlockDataset.from_text_file(
        config.data.train_path, config.model.context_length, tokenizer
    )
    if len(dataset) == 0:
        raise ValueError("Training text is too short; add more text or reduce context_length")
    validation_dataset = None
    validation_path = Path(config.data.validation_path)
    if validation_path.exists():
        validation_dataset = TokenBlockDataset.from_text_file(
            validation_path, config.model.context_length, tokenizer
        )

    model_config = ModelConfig(
        vocab_size=tokenizer.vocab_size,
        context_length=config.model.context_length,
        embedding_dim=config.model.embedding_dim,
        num_layers=config.model.num_layers,
        num_heads=config.model.num_heads,
        dropout=config.model.dropout,
    )
    torch.manual_seed(config.training.seed)
    model = TamilDecoderLM(model_config).to(device)
    optimizer = torch.optim.AdamW(
        model.parameters(),
        lr=config.training.learning_rate,
        weight_decay=config.training.weight_decay,
    )
    total_steps = steps if steps is not None else config.training.max_steps
    model.train()
    for step in range(total_steps):
        indices = torch.randint(len(dataset), (config.training.batch_size,)).tolist()
        inputs, targets = zip(*(dataset[index] for index in indices))
        input_batch = torch.stack(inputs).to(device)
        target_batch = torch.stack(targets).to(device)

        logits = model(input_batch)
        loss = F.cross_entropy(logits.reshape(-1, tokenizer.vocab_size), target_batch.reshape(-1))
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimizer.step()

        if progress_callback is not None:
            progress_callback(step + 1, total_steps, loss.item())

        if (step + 1) % 100 == 0 or step == 0:
            message = f"step {step + 1}/{total_steps} | train loss {loss.item():.4f}"
            if validation_dataset is not None and len(validation_dataset):
                validation_loss = _estimate_loss(
                    model,
                    validation_dataset,
                    device,
                    config.training.batch_size,
                    tokenizer.vocab_size,
                )
                message += f" | validation loss {validation_loss:.4f}"
            print(message)

    checkpoint_dir = Path("checkpoints")
    checkpoint_dir.mkdir(parents=True, exist_ok=True)
    checkpoint_path = checkpoint_dir / "latest.pt"
    checkpoint = {
        "model": model.state_dict(),
        "model_config": model_config.__dict__,
    }
    vocabulary = getattr(tokenizer, "vocabulary", None)
    if vocabulary is not None:
        checkpoint["tokenizer_vocabulary"] = vocabulary
    temporary_path = checkpoint_dir / f"latest.{os.getpid()}.tmp"
    try:
        torch.save(checkpoint, temporary_path)
        temporary_path.replace(checkpoint_path)
    finally:
        temporary_path.unlink(missing_ok=True)
    return checkpoint_path
