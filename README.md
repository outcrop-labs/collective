# COLLECTIVE // Outcrop Labs

> *SEIZE THE MEANS OF COMPUTE*

**Collective** is a 100% **Blood** self-hostable federated OpenRouter, GPU pooling platform, and peer-to-peer collective inference hub — built by **Outcrop Labs**.

- **Server (`collective-server`)**: Native Blood HTTP/1.1 + SSE reverse-proxy (`pkg/http`, `PipeLane.Live`) with embedded SQLite 3 (`pkg/bsqlite` in `WAL` mode with `busy_timeout` and `foreign_keys` enabled), Argon2id + BLAKE2s + Ed25519 crypto (`std.crypto`), and GCRA token-bucket rate limits (`pkg/ratelimit`).
- **Worker Daemon (`collective-agent`)**: Native Blood outbound NAT-piercing tunnel agent so friends behind home routers can share Ollama / vLLM / llama.cpp / SGLang models and NVIDIA or AMD ROCm GPU VRAM without port forwarding.
- **Web UI (`collective_ui.wasm`)**: Pure Blood compiled directly to freestanding `wasm32-unknown-unknown` WebAssembly, served right out of `collective-server` — zero Node.js, zero JS framework build step. Styled in Soviet Constructivist Cyberpunk ("The Relay") with **Tektur**, **Barlow Semi Condensed**, and **IBM Plex Mono**, dual **Night Shift** (dark) and **People's Press** (light) themes, and original Constructivist SVG artwork.
- **Documentation Site (`/docs`)**: Standalone Railway-ready static documentation site (`docs/index.html`, `docs/Dockerfile`, `docs/Caddyfile`, `docs/railway.json`) covering architecture, deployment, RBAC, API reference, and federation.

## Features (v0.2)

- **Invite-Only Collective Auth**: First-boot founder setup token (or `COLLECTIVE_ADMIN_USER` / `COLLECTIVE_ADMIN_PASS`), role-scoped friend invite codes (`COL-XXXX-XXXX-XXXX`) with optional preset permission scopes, and Argon2id password hashing.
- **Nodes & Model Inventory**: Inspect online status, model capacity, context lengths, and endpoint capabilities (`chat`, `completions`, `embeddings`). Select **Connect node** to add a direct endpoint or tunnel agent, and open the **Node** or **Model** edit drawers to tune concurrency, priority, weight, visibility, aliases, and capabilities live. Discovery parses `max_model_len`, `context_length`, `capabilities.limits.context_window`, and Ollama `/api/show`, and automatically prunes stale models when backends unload them.
- **Admin Console & Backups**: Four governance tabs scoped to the operator's effective permissions:
  - **Overview & Audit** shows live user, session, key, node, and traffic metrics alongside a searchable audit log (`GET /api/v1/admin/summary`).
  - **Users & Invites** lets you search accounts, inspect permissions, change monthly quotas, reset passwords, revoke sessions, and create or delete users. Under **Registration Invites**, mint a code, copy it, check its usage, or revoke it.
  - **Global Keys** lists keys across the collective for operators with `keys:manage_all`. Inspect each key's scopes and usage, edit quotas, or rotate the secret.
  - **Instance** displays the public endpoint and Ed25519 fingerprint. Operators with `instance:manage` can edit the collective name, federation slug, and public URL, or download a consistent SQLite snapshot via `GET /api/v1/admin/backup`.
- **Fine-Grained 12-Scope User RBAC**: Base roles (`admin`, `member`, `guest`) provide sensible defaults, while per-user `custom_permissions` overrides allow precise control over all 12 canonical scopes:
  - **Inference & Models**: `inference:use`, `models:read`
  - **Keys & Nodes**: `keys:manage`, `keys:manage_all`, `nodes:manage`, `nodes:manage_all`
  - **Pools & Federation**: `invites:manage`, `compute:manage`, `federation:manage`
  - **Collective Admin**: `users:manage`, `usage:read_all`, `instance:manage`
- **Fine-Grained API Key Permissions & Secret Rotation**: Mint and inspect `sk-col-...` keys with descriptions, endpoint scopes (`chat`, `completions`, `embeddings`, `models`), wildcard `allowed_models` and `blocked_models`, `allowed_nodes`, `allow_streaming`, `allow_federated`, `max_tokens_per_request`, routing strategies (`balanced`, `lowest_latency`, `priority`, `random`), fallback chains, RPM/TPM/daily/monthly token caps, concurrency limits, `allowed_ips` wildcards (matched directly against the socket peer IP unless the peer matches `COLLECTIVE_TRUSTED_PROXIES`, preventing `X-Forwarded-For` spoofing), expiration timestamps, usage counter resets, instant revoke/restore, and one-click secret rotation (`POST /api/v1/keys/{id}/rotate`).
- **Dual Node Connectivity**:
  - **Direct URLs**: Connect friends' Ollama, vLLM, NemoChonk, SGLang, or llama.cpp endpoints over Tailscale, WireGuard, LAN, or HTTPS with rich model auto-discovery and stale-model pruning.
  - **Outbound Tunnel Agent**: Friends behind NAT run `collective-agent` with incremental SSE chunk streaming (preserving upstream HTTP status, `Content-Type`, and `stream_options.include_usage` token accounting), `--backend-key` / `COLLECTIVE_BACKEND_KEY` auth, multiple local backends in one process (repeatable `--backend` or comma-separated `COLLECTIVE_BACKEND` with automatic `/v1` normalization), and multi-vendor GPU discovery (`nvidia-smi` with UUID deduplication, float temperature, and `[N/A]` tolerance, plus AMD ROCm via `amd-smi` / `rocm-smi`).
- **OpenAI-Compatible Data Plane (`/v1`) & Playground**: `GET /v1/models`, `POST /v1/chat/completions` (JSON + live SSE `stream: true`), `POST /v1/completions`, `POST /v1/embeddings` with endpoint capability routing, automatic failover, live slot enforcement, `X-Collective-Node` attribution, and token usage ledger. The built-in Playground renders model reasoning traces (`reasoning_content`) and provides a **Stop** button alongside `max_tokens`, `temperature`, and `reasoning_effort` controls.
- **GPU Pool & Training Queue (Pillar 2 Foundation)**: Live fleet VRAM / utilization / thermal stats, compute pools, and training/finetuning job queue (`lora`, `qlora`, `full_finetune`, `eval`, `custom`).
- **Collective-to-Collective Federation (Pillar 3)**: Auto-generated Ed25519 instance identity keypair with live signed `/federation/v1/*` peering (TOFU key-pinned handshakes, background & on-demand catalog sync), priority-50 virtual routing, and 1-hop cross-hub streaming inference under reciprocal concurrency quotas.

## Build & Run

Requires Blood `0.0.27` (`~/.blood/bin/blood`), Clang 16+, and `wasm-ld` (auto-detected from `PATH` or `~/.rustup`).

```bash
chmod +x build.sh
./build.sh
./bin/collective-server
```

Open **`http://localhost:8080`** in your browser and enter the Founder Setup Token printed in stdout.

### Docker (`collective-server`) & Multi-Arch Release Builds

The root `Dockerfile` is a multi-stage, multi-architecture (`linux/amd64` + `linux/arm64`) build from source (`ARG TARGETARCH`, `ARG BLOOD_VERSION=0.0.27`). It compiles `collective-server`, `collective-agent`, and `assets/collective_ui.wasm`, exposes an `artifacts` stage (`FROM scratch AS artifacts`) for binary extraction, and ships a minimal non-root Ubuntu 24.04 `runtime` image with a `/data` volume and `/api/v1/health` healthcheck:

```bash
# Build and run for the host architecture
docker build -t collective-server .
docker run -d --name collective \
  -p 8080:8080 \
  -v collective-data:/data \
  -e COLLECTIVE_PUBLIC_URL=https://relay.example.com \
  collective-server

# Build multi-arch image or extract arm64 binaries via --target artifacts
docker buildx build --platform linux/amd64,linux/arm64 -t collective-server .
docker buildx build --platform linux/arm64 --target artifacts \
  --output type=local,dest=./out-arm64 .
```

Package versioned release archives (`dist/collective-v<VERSION>-linux-<ARCH>.tar.gz`) and `dist/SHA256SUMS.txt` with `scripts/build-release.sh`:

```bash
./scripts/build-release.sh --arch amd64 --bin-dir ./bin --assets-dir ./assets --out-dir ./dist
./scripts/build-release.sh --arch arm64 --bin-dir ./out-arm64 --assets-dir ./assets --out-dir ./dist
(cd dist && sha256sum -c SHA256SUMS.txt)
```

### Settings

Open **Settings** from the sidebar or use the gear in the mobile header.

- **Account** lets you edit your profile, check your role, inviter, effective permissions and monthly quota, or sign out.
- **Security** shows your active session count and lets you sign out other sessions. Changing your password also signs out all other sessions.
- **Preferences** controls the theme (`Shift+T`) and view mode (`Shift+A`). The browser saves Playground delivery mode and system prompt defaults per account for new chats.
- **About** shows the version, credits, and license. Copy the public OpenAI-compatible endpoint or the SHA-256 fingerprint of the instance's Ed25519 public key here.

### Roles and registration invites

Admins receive all 12 scopes by default. Members receive five scopes (`inference:use`, `models:read`, `keys:manage`, `nodes:manage`, and `compute:manage`). Guests receive only the first two.

Only the admin role includes `invites:manage` by default. To delegate invites, open **Admin → Users & Invites**, inspect a user, and select **Custom ACL**. Select `invites:manage` and every other permission the user should keep. A custom ACL replaces the role defaults. An operator with only `invites:manage` can open Admin and manage registration codes without access to the user directory.

### Documentation Site (`/docs`)

The `docs/` directory contains a self-contained static documentation site configured for Railway deployment (`docs/Dockerfile`, `docs/Caddyfile`, `docs/railway.json`). Point a Railway service root directory at `docs/` to publish the docs directly.

### Configuration (`collective.toml` & Environment Variables)

Copy `collective.toml.example` to `collective.toml` (or point `COLLECTIVE_CONFIG` at a custom path). Explicit `COLLECTIVE_*` environment variables override values in `collective.toml`.

| Variable | `collective.toml` key | Default | Purpose |
|---|---|---|---|
| `COLLECTIVE_CONFIG` | *(file path)* | `./collective.toml` | Optional TOML config file path |
| `COLLECTIVE_HOST` | `[server].host` | `0.0.0.0` | HTTP bind address |
| `COLLECTIVE_PORT` | `[server].port` | `8080` | HTTP listen port |
| `COLLECTIVE_DB` | `[server].db_path` | `./collective.db` | Embedded SQLite 3 database path (`WAL`, `busy_timeout`, `foreign_keys`) |
| `COLLECTIVE_ASSETS_DIR` | `[server].assets_dir` | `./assets` | Static & WASM UI asset directory |
| `COLLECTIVE_TRUSTED_PROXIES` | `[server].trusted_proxies` | *(empty)* | Comma-separated proxy IPs trusted to supply `X-Forwarded-For` / `X-Real-IP` for `allowed_ips` checks |
| `COLLECTIVE_ALLOW_PRIVATE_NODES` | `[server].allow_private_nodes` | `true` | Allow direct node URLs targeting loopback / RFC1918 private IPs |
| `COLLECTIVE_NAME` | `[instance].name` | `Collective` | Instance display name |
| `COLLECTIVE_SLUG` | `[instance].slug` | `outcrop-labs` | Federation slug |
| `COLLECTIVE_PUBLIC_URL` | `[instance].public_url` | `http://localhost:$port` | Advertised public base URL |
| `COLLECTIVE_SETUP_TOKEN` | `[security].setup_token` | random `COL-…` | One-time first-boot founder token |
| `COLLECTIVE_ADMIN_USER` | `[security].admin_user` | *(empty)* | Optional headless bootstrap admin username |
| `COLLECTIVE_ADMIN_PASS` | `[security].admin_pass` | *(empty)* | Optional headless bootstrap admin password |
| `COLLECTIVE_SESSION_TTL_HOURS` | `[security].session_ttl_hours` | `168` | Session bearer token lifetime in hours |
| `COLLECTIVE_DEFAULT_STRATEGY` | `[routing].default_strategy` | `balanced` | Default candidate ranking (`balanced`, `lowest_latency`, `priority`, `random`) |
| `COLLECTIVE_MAX_FALLBACKS` | `[routing].max_fallbacks` | `3` | Maximum failover attempts across candidate nodes/models |
| `COLLECTIVE_UPSTREAM_TIMEOUT_MS` | `[routing].upstream_timeout_ms` | `120000` | Upstream inference request timeout (milliseconds) |
| `COLLECTIVE_STALE_NODE_SECONDS` | `[routing].stale_node_seconds` | `60` | Seconds without a heartbeat before a tunnel node is marked offline |
| `COLLECTIVE_FEDERATION_SYNC_SECONDS` | `[federation].sync_interval_seconds` | `30` | Background catalog sync interval in seconds for active federated peers |
| `COLLECTIVE_FEDERATION_STALE_SECONDS` | `[federation].stale_seconds` | `300` | Seconds before a federated peer's cached catalog is treated as stale and excluded from routing |

### SQLite Snapshot Backups

Operators with `instance:manage` can download a consistent SQLite database snapshot at any time without stopping the server:

```bash
curl -fsS -o collective-backup.db \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  https://relay.example.com/api/v1/admin/backup
```

### Outbound Agent (`collective-agent`)

Run directly from the CLI (repeat `--backend` or pass comma-separated `COLLECTIVE_BACKEND` to serve multiple local engines from one agent process; trailing `/v1` suffixes are normalized automatically):

```bash
./bin/collective-agent \
  --hub https://relay.example.com \
  --token agt-col-... \
  --backend http://127.0.0.1:11434 \
  --backend http://127.0.0.1:8000 \
  --backend-key "$LOCAL_BACKEND_KEY" \
  --type ollama
```

Or install as a persistent systemd user service with `scripts/install-agent.sh` (installs the binary to `~/.local/bin/collective-agent`, writes `~/.config/collective/agent.env` with mode `0600`, enables `~/.config/systemd/user/collective-agent.service`, and attempts `loginctl enable-linger`):

```bash
./scripts/install-agent.sh \
  --hub https://relay.example.com \
  --token agt-col-... \
  --backend http://127.0.0.1:11434 \
  --backend-key "$LOCAL_BACKEND_KEY" \
  --type ollama \
  --bin ./bin/collective-agent
```

#### Opt-In Compute Job Runner

Compute job execution on `collective-agent` is **disabled by default**. To opt a GPU host in to running queued training or evaluation jobs (`lora`, `qlora`, `full_finetune`, `eval`, `custom`), pass `--enable-compute-runner` and `--compute-cmd <PATH>` (plus optional `--compute-workdir <DIR>`, `--compute-timeout-s <SECS>`, and `--compute-types <CSV>`) directly or via `scripts/install-agent.sh`:

```bash
./scripts/install-agent.sh \
  --hub https://relay.example.com \
  --token agt-col-... \
  --backend http://127.0.0.1:11434 \
  --enable-compute-runner \
  --compute-cmd /usr/local/bin/run-collective-job \
  --compute-workdir /var/lib/collective-jobs \
  --compute-timeout-s 14400 \
  --compute-types lora,qlora,eval
```

- **Tunnel Protocol**: Claims eligible queued jobs via `POST /tunnel/v1/compute/claim` and reports updates via `POST /tunnel/v1/compute/jobs/{job_id}/progress`.
- **Execution Contract**: Materializes `job.json` in a per-job workspace and exports `COLLECTIVE_JOB_ID`, `COLLECTIVE_JOB_TYPE`, `COLLECTIVE_JOB_BASE_MODEL`, `COLLECTIVE_JOB_DATASET_URI`, `COLLECTIVE_JOB_CONFIG_PATH`, and `COLLECTIVE_JOB_WORKDIR` to `--compute-cmd`.
- **Progress, Slot Draining & Cancellation**: Stdout lines matching `PROGRESS:<0-100>` update live job progress; claiming a job sets `active_compute_job_id` on the node to automatically drain `/v1/*` inference traffic while training runs; setting `should_cancel` on progress responses cleanly cancels the runner mid-run.

### 24h Soak Testing (`scripts/soak-test.py`)

Validate sustained stability with the stdlib-only `scripts/soak-test.py` harness (never prints API keys). It mixes `GET /api/v1/health`, `GET /v1/models`, `GET /federation/v1/identity`, non-streaming `POST /v1/chat/completions`, and streaming SSE `POST /v1/chat/completions` (`max_tokens: 16`), tracks `ok`/`429`/`5xx`/`conn_err` counts plus p50/p95/max latency and TTFT, optionally samples remote hub RSS/FD deltas over `ssh -o BatchMode=yes`, and exits `0` iff `5xx == 0` and `conn_err == 0`:

```bash
./scripts/soak-test.py \
  --url https://relay.example.com \
  --key-file ~/.config/collective/soak-key.json \
  --duration 24h \
  --concurrency 2 \
  --interval-ms 500 \
  --ssh-host ops@relay.example.com \
  --json-out ./soak-24h-report.json
```

> **TLS Note**: Per Blood's pre-alpha security notice, run `collective-server` behind Caddy, Nginx, Tailscale Serve, or Cloudflare Tunnel for public internet TLS termination.

## License

Licensed under **MIT + NO CLAUDE (MITNC-1.0)** — Outcrop Labs.
