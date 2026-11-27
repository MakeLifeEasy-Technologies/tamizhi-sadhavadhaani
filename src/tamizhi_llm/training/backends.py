"""Execution backend boundary for single-device and future distributed training."""

from typing import Protocol

import torch.nn as nn


class TrainingBackend(Protocol):
    def prepare_model(self, model: nn.Module) -> nn.Module: ...


class SingleDeviceBackend:
    """Starter backend; distributed wrappers can implement the same interface later."""

    def prepare_model(self, model: nn.Module) -> nn.Module:
        return model
