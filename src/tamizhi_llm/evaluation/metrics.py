"""Evaluation metric entry points; begin with validation loss and perplexity."""

import math


def perplexity(mean_loss: float) -> float:
    """Convert mean token cross-entropy to perplexity."""
    return math.exp(mean_loss)
