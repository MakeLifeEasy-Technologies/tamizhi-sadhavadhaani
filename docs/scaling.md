# Scaling path

## Vertical scaling (a larger single machine)

- Increase context length, batch size, width, or layer count gradually while watching memory.
- Use gradient accumulation to increase effective batch size without holding every example at once.
- Add mixed precision where the accelerator supports it, and checkpoint optimizer and scheduler state.
- Profile input loading and attention before optimizing; keep a known-good small configuration.

## Horizontal scaling (multiple devices or machines)

- Keep data loading, model code, and the training loop separate.
- Add a backend implementing `TrainingBackend`; a later backend can wrap the model with PyTorch DistributedDataParallel and use distributed samplers.
- Initialize process groups and rank-aware logging/checkpoint writes in the training entry point, not inside model layers.
- For models too large for one device, evaluate sharding approaches such as FSDP separately; they require deliberate checkpoint and optimizer handling.

The starter only includes a single-device backend boundary. Distributed execution, sharding, experiment tracking, and cluster scheduling are future additions, not enabled features.
