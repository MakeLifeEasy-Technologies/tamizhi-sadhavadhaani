# Public deployment boundary

The UI brands the assistant as **Tamizhi AI**. The local chat uses an 8B instruction model in GGUF format, with weights about 5.03 GB. Tamil and Tanglish quality should be evaluated on your target prompts. No model can reliably answer every possible question.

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

## Cloudflare Workers AI on the free plan

For agent integrations, create a time-limited bearer token in the account profile and use the OpenAI-compatible API described in [API access for other agents](api-access.md). Apply the latest D1 migrations before deploying so the API token table exists.

This deployment serves the existing UI as static Worker assets and calls Cloudflare Workers AI for inference. Chat-only use avoids Containers and Docker; media generation adds an R2 bucket for durable files. Workers AI includes 10,000 Neurons per day on the free plan; requests can fail until the daily reset after that allowance is exhausted. The hosted version uses a separate chat model from the local GGUF model.

Every visitor must create an account or sign in before accessing chat. The home page displays the D1 email/password sign-in and sign-up screen, and the Worker requires a valid D1 session cookie on chat, profile, and conversation APIs. Guest chat is disabled at both the UI and API layers. D1 stores users, sessions, password reset tokens, and user-scoped conversations. Password recovery mail uses Resend; set `RESEND_API_KEY` as a Worker secret and configure `RESEND_FROM` for a verified sender.

From the repository root, install Wrangler, authenticate, and deploy:

```bash
npm install
npx wrangler login
npm run migrate:cloudflare
npm run deploy:cloudflare
```

The `tamizhi-ai` D1 migration creates the `users`, `conversations`, and `messages` tables. `wrangler.jsonc` binds the Worker to the custom domain, static assets, Workers AI, and D1. The deploy script builds the Supabase browser client, document parsers, and the PDF.js worker before publishing. Keep the existing Cloudflare Access application enabled while configuring Supabase and validating the deployed sign-up, confirmation, login, reset, chat persistence, and account isolation. Remove the Access application only after these checks pass; then verify the hostname opens the Tamizhi sign-in page directly.

The hosted UI extracts PDF, DOCX, TXT, Markdown, HTML, CSV, RTF, XLSX, and PPTX files in the browser, with a 10 MB per-file limit, up to three files per message, and 20,000 extracted characters per file. Original files are not uploaded or stored. Extracted text is sent to Workers AI for the current request; D1 stores only attachment names alongside the chat message, not extracted document contents. Model training is unavailable in this hosted version. Workers AI free-plan usage limits still apply.

The hosted chat also has image and video generation modes. Workers AI uses `@cf/black-forest-labs/flux-1-schnell` for images; fal.ai's Kling 2.5 Turbo model handles queued 10-second text-to-video requests. These are separate hosted generation models, not the chat model or the local training checkpoint. Usage is billed by the respective providers; R2 storage and operations may also incur charges. Media requests are limited to five per account per hour, and prompts are limited to 2,000 characters.

Create the configured private R2 bucket once, set the fal.ai key as a Worker secret, then apply migrations and deploy:

```bash
npx wrangler r2 bucket create tamizhi-ai-media
npx wrangler secret put FAL_KEY
npm run migrate:cloudflare
npm run deploy:cloudflare
```

The bucket stores generated files privately; the Worker streams them only to the signed-in owner. D1 stores media job state and associates generated files with chat history. Deleting a conversation also removes its stored media. The image option requires the R2 bucket; the video option also requires `FAL_KEY`. Do not add provider credentials to `wrangler.jsonc` or source files.

## Ubuntu VPS with Cloudflare Tunnel

The app needs a persistent Linux server; Cloudflare Pages alone cannot run its Python backend or local model. For CPU inference, use a VPS with at least 16 GB RAM (32 GB recommended) and about 100 GB of persistent disk. CPU-only generation may be slow. Keep the model, `data/`, `checkpoints/`, and `outputs/` on persistent storage.

The examples in `deploy/` bind the app to loopback and route traffic through a Cloudflare Tunnel. Create a Cloudflare Access self-hosted application for `ai.makelifeeasy.co.in` and an allow policy for the people who may use it. Protect the whole hostname, including `/`, `/static/*`, and `/api/*`. Cloudflare Access supplies the `cf-access-authenticated-user-email` identity header used by the sample environment file. Set `TAMIZHI_TRAINER_USERS` to the exact email address allowed to train.

On the VPS, install Python 3, Git, CMake, and a C++ build toolchain, then clone the repository to `/srv/tamizhi/app`. Create the service account and install the app and model:

```bash
sudo apt update
sudo apt install -y git python3 python3-venv python3-dev build-essential cmake
sudo useradd --system --home /srv/tamizhi --create-home --shell /usr/sbin/nologin tamizhi
sudo -u tamizhi git clone https://github.com/RAAM2003/tamizhi-sadhavadhaani.git /srv/tamizhi/app
sudo -u tamizhi python3 -m venv /srv/tamizhi/app/.venv
sudo -u tamizhi sh -c 'cd /srv/tamizhi/app && .venv/bin/pip install --upgrade pip && .venv/bin/pip install -e ".[web,local-llm]"'
sudo -u tamizhi sh -c 'cd /srv/tamizhi/app && .venv/bin/python -m tamizhi_llm download-model'
```

Create the service configuration directory and copy the sample environment file. Replace the trainer email; keep the file readable only by root and the `tamizhi` service group. Install the systemd unit:

```bash
sudo install -d -o root -g tamizhi -m 0750 /etc/tamizhi
sudo install -o root -g tamizhi -m 0640 /srv/tamizhi/app/deploy/tamizhi.env.example /etc/tamizhi/tamizhi.env
sudoedit /etc/tamizhi/tamizhi.env
sudo install -o root -g root -m 0644 /srv/tamizhi/app/deploy/systemd/tamizhi.service /etc/systemd/system/tamizhi.service
sudo systemctl daemon-reload
sudo systemctl enable --now tamizhi
```

Install `cloudflared` from Cloudflare's official package source. Authenticate it to the correct Cloudflare account, create the named tunnel, and copy its credentials JSON to `/etc/cloudflared/` with root-only permissions:

```bash
cloudflared tunnel login
cloudflared tunnel create tamizhi-ai
sudo install -d -o root -g root -m 0700 /etc/cloudflared
sudo install -o root -g root -m 0600 "$HOME/.cloudflared/REPLACE_WITH_TUNNEL_UUID.json" "/etc/cloudflared/REPLACE_WITH_TUNNEL_UUID.json"
sudo install -o root -g root -m 0600 /srv/tamizhi/app/deploy/cloudflared/config.yml.example /etc/cloudflared/config.yml
sudoedit /etc/cloudflared/config.yml
cloudflared tunnel route dns tamizhi-ai ai.makelifeeasy.co.in
sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

Replace the UUID placeholders in both the credential filename and config with the UUID printed by `cloudflared tunnel create`. The tunnel command assumes its name is `tamizhi-ai`; use the actual name if different. Create the Cloudflare Access app and allow policy before adding the DNS route so the hostname is protected as soon as it becomes reachable. Keep tunnel credentials outside the repository and readable only by root. Do not open port 8000 to the public internet. Verify the app locally with `curl -I http://127.0.0.1:8000`, then open `https://ai.makelifeeasy.co.in` and confirm unauthenticated access is blocked by Cloudflare Access. Back up the persistent app data as described above.
