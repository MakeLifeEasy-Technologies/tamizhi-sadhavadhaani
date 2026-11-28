# Public deployment boundary

The UI brands the assistant as **Tamizhi AI**. It runs the general Qwen3 8B Q4_K_M instruction model locally in the Python process; it is not Qwen3-Coder. The weights are about 5.03 GB. Qwen reports support for 119 languages and dialects, but Tamil/Tanglish quality still needs evaluation on your target prompts. No model can reliably answer every possible question. [Qwen3 GGUF weights](https://huggingface.co/Qwen/Qwen3-8B-GGUF) · [Qwen3 multilingual documentation](https://github.com/QwenLM/Qwen3/blob/main/docs/source/getting_started/concepts.md#qwen3)

Install the local inference dependencies and download the model file into `models/`:

```bash
python -m pip install cmake
CMAKE_ARGS="-DGGML_METAL=on" python -m pip install -e '.[local-llm]'
python -m tamizhi_llm download-model
```

The `.gguf` file is ignored by Git and must be kept in persistent storage. Set `TAMIZHI_MODEL_PATH` to use a different file and `TAMIZHI_CONTEXT_LENGTH` to configure the runtime context. llama-cpp-python can compile with Metal on macOS or CUDA on supported NVIDIA hosts; use a build configured for the deployment machine.

## Authentication and network layout

Put the app behind an HTTPS reverse proxy that authenticates every route with your organization's identity provider (for example, an OIDC-enabled proxy). The proxy must remove any client-supplied identity header and add its own verified header after authentication. Keep the app port reachable only by that proxy, using loopback when both run on the same machine or a private container network and firewall rule otherwise.

Configure the app to check the identity header and limit training to named administrators:

```bash
export TAMIZHI_HOST=127.0.0.1
export TAMIZHI_PORT=8000
export TAMIZHI_AUTH_HEADER=X-Auth-Request-Email
export TAMIZHI_TRAINER_USERS=admin@example.com
python -m tamizhi_llm serve
```

Use the exact identity value emitted by the proxy in `TAMIZHI_TRAINER_USERS`; separate multiple values with commas. With a configured auth header, requests to `/api/*` without that header receive `401`, and only listed users can start training. The trusted header is safe only when the reverse proxy is the sole network path to the app. Have the proxy protect `/`, `/static/*`, and every other route too.

The app refuses a non-local bind unless `TAMIZHI_AUTH_HEADER` is configured. This check does not replace network isolation: a caller that can reach Uvicorn directly could forge the trusted header. Terminate TLS at the proxy, restrict the backend port with a firewall, and do not forward unverified identity headers.

## Operational constraints

- Run one Uvicorn worker. Training state, model locks, and job progress are held in process memory; multiple workers can start duplicate jobs or show inconsistent state.
- Training is a single shared administrator-controlled job. The checkpoint and training corpus are shared by all signed-in users.
- Chat history is stored as per-user JSON files under `data/conversations/`; the proxy identity scopes each user's files. The browser refreshes the sidebar from this history.
- Back up `checkpoints/`, `outputs/tokenizer/`, `data/accounts.sqlite`, `data/conversations/`, and the licensed corpus separately. Protect filesystem backups because the database contains password hashes and the conversation files contain user prompts and model responses.
- Apply per-user rate limits at the reverse proxy and define a retention policy for conversation files.
- Evaluate Tamil, English, Tanglish, transliteration, safety, and latency with representative prompts before inviting users. The sample corpus and ten-step trainer are a separate experiment and do not fine-tune the configured GGUF chat model.

This proxy setup uses the identity provider for account management and adds a trusted authentication boundary with user-scoped history. It does not provide a durable training job queue, multi-worker coordination, or high availability. Those require deployment-specific services before treating this as a scaled production platform.
