"""Autoregressive generation entry point."""

import torch

from tamizhi_llm.models.decoder import TamilDecoderLM
from tamizhi_llm.tokenization.base import Tokenizer


@torch.no_grad()
def generate(
    model: TamilDecoderLM,
    tokenizer: Tokenizer,
    prompt: str,
    *,
    max_new_tokens: int = 80,
    temperature: float = 1.0,
) -> str:
    """Sample tokens from a trained model; supports a simple temperature control."""
    if temperature <= 0:
        raise ValueError("temperature must be greater than zero")
    model.eval()
    token_ids = torch.tensor([tokenizer.encode(prompt)], device=next(model.parameters()).device)
    for _ in range(max_new_tokens):
        context = token_ids[:, -model.config.context_length :]
        logits = model(context)[:, -1, :] / temperature
        next_id = torch.multinomial(torch.softmax(logits, dim=-1), num_samples=1)
        token_ids = torch.cat((token_ids, next_id), dim=1)
    return tokenizer.decode(token_ids[0].tolist())
