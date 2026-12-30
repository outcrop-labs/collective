# COLLECTIVE // Outcrop Labs

> *SEIZE THE MEANS OF COMPUTE*

**Collective** is a 100% **Blood** self-hostable federated OpenRouter, GPU pooling platform, and peer-to-peer collective inference hub — built by **Outcrop Labs**.

- **Server (`collective-server`)**: Native Blood HTTP/1.1 + SSE reverse-proxy (`pkg/http`, `PipeLane.Live`) with embedded SQLite 3 (`pkg/bsqlite`), Argon2id + BLAKE2s + Ed25519 crypto (`std.crypto`), and GCRA token-bucket rate limits (`pkg/ratelimit`).
- **Worker Daemon (`collective-agent`)**: Native Blood outbound NAT-piercing tunnel agent so friends behind home routers can share Ollama / vLLM / llama.cpp models and GPU VRAM without port forwarding.
- **Web UI (`collective_ui.wasm`)**: Pure Blood compiled directly to freestanding `wasm32-unknown-unknown` WebAssembly, served right out of `collective-server` — zero Node.js, zero JS framework build step. Styled in Soviet Constructivist Cyberpunk ("The Relay") with **Tektur**, **Barlow Semi Condensed**, and **IBM Plex Mono**, dual **Night Shift** (dark) and **People's Press** (light) themes, and original Constructivist SVG artwork.
- **Documentation Site (`/docs`)**: Standalone Railway-ready static documentation site (`docs/index.html`, `docs/Dockerfile`, `docs/Caddyfile`, `docs/railway.json`) covering architecture, deployment, RBAC, API reference, and federation.

## Features (v0.2)

- **Invite-Only Collective Auth**: First-boot founder setup token (or `COLLECTIVE_ADMIN_USER` / `COLLECTIVE_ADMIN_PASS`), role-scoped friend invite codes (`COL-XXXX-XXXX-XXXX`) with optional preset permission scopes, and Argon2id password hashing.
- **Nodes** shows the infrastructure inventory, including online status, model capacity, and connection details. Select **Connect node** to add a direct endpoint or a tunnel agent.
- **Admin** brings collective management into four tabs. Each action uses the operator's effective permissions.
  - **Overview & Audit** shows live user, session, key, node, and traffic metrics alongside a searchable audit log (`GET /api/v1/admin/summary`).
  - **Users & Invites** lets you search accounts, inspect permissions, change monthly quotas, reset passwords, revoke sessions, and create or delete users. Under **Registration Invites**, mint a code, copy it, check its usage, or revoke it.
  - **Global Keys** lists keys across the collective for operators with `keys:manage_all`. Inspect each key's scopes and usage, edit quotas, or rotate the secret.
  - **Instance** displays the public endpoint and Ed25519 fingerprint. Operators with `instance:manage` can edit the collective name, federation slug, and public URL.
- **Fine-Grained 12-Scope User RBAC**: Base roles (`admin`, `member`, `guest`) provide sensible defaults, while per-user `custom_permissions` overrides allow precise control over all 12 canonical scopes:
  - **Inference & Models**: `inference:use`, `models:read`
  - **Keys & Nodes**: `keys:manage`, `keys:manage_all`, `nodes:manage`, `nodes:manage_all`
  - **Pools & Federation**: `invites:manage`, `compute:manage`, `federation:manage`
  - **Collective Admin**: `users:manage`, `usage:read_all`, `instance:manage`
- **Fine-Grained API Key Permissions & Secret Rotation**: Mint and inspect `sk-col-...` keys with descriptions, endpoint scopes (`chat`, `completions`, `embeddings`, `models`), wildcard `allowed_models` and `blocked_models`, `allowed_nodes`, `allow_streaming`, `allow_federated`, `max_tokens_per_request`, routing strategies (`balanced`, `lowest_latency`, `priority`, `random`), fallback chains, RPM/TPM/daily/monthly token caps, concurrency limits, `allowed_ips` wildcards, expiration timestamps, usage counter resets, instant revoke/restore, and one-click secret rotation (`POST /api/v1/keys/{id}/rotate`).
- **Dual Node Connectivity**:
  - **Direct URLs**: Connect friends' Ollama, vLLM, NemoChonk, or llama.cpp endpoints over Tailscale, WireGuard, LAN, or HTTPS with one-click model auto-discovery.
  - **Outbound Tunnel Agent**: Friends behind NAT run `collective-agent --hub <url> --token <agt-col-...> --backend http://127.0.0.1:11434` to auto-report models, stream requests, and push live `nvidia-smi` GPU stats.
- **OpenAI-Compatible Data Plane (`/v1`)**: `GET /v1/models`, `POST /v1/chat/completions` (JSON + live SSE `stream: true`), `POST /v1/completions`, `POST /v1/embeddings` with automatic failover, live slot enforcement, `X-Collective-Node` attribution, and token usage ledger.
- **GPU Pool & Training Queue (Pillar 2 Foundation)**: Live fleet VRAM / utilization / thermal stats, compute pools, and training/finetuning job queue (`lora`, `qlora`, `full_finetune`, `eval`, `custom`).
- **Collective-to-Collective Federation (Pillar 3 Foundation)**: Auto-generated Ed25519 instance identity keypair and allied collective peering registry with reciprocal inference/compute concurrency quotas.

## Build & Run

Requires Blood `0.0.26` (`~/.blood/bin/blood`), Clang 16+, and `wasm-ld` (auto-detected from `PATH` or `~/.rustup`).

```bash
chmod +x build.sh
./build.sh
./bin/collective-server
```

Open **`http://localhost:8080`** in your browser and enter the Founder Setup Token printed in stdout.

### Settings

Open **Settings** from the sidebar or use the gear in the mobile header.

- **Account** lets you edit your profile, check your role, inviter, effective permissions and monthly quota, or sign out.
- **Security** shows your active session count and lets you sign out other sessions. Changing your password also signs out all other sessions.
- **Preferences** controls the theme (`Shift+T`) and view mode (`Shift+A`). The browser saves Playground delivery mode and system prompt defaults per account for new chats.
- **About** shows the version, credits, and license. Copy the public OpenAI-compatible endpoint or the SHA-256 fingerprint of the instance’s Ed25519 public key here.

### Roles and registration invites

Admins receive all 12 scopes by default. Members receive five scopes (`inference:use`, `models:read`, `keys:manage`, `nodes:manage`, and `compute:manage`). Guests receive only the first two.

Only the admin role includes `invites:manage` by default. To delegate invites, open **Admin → Users & Invites**, inspect a user, and select **Custom ACL**. Select `invites:manage` and every other permission the user should keep. A custom ACL replaces the role defaults. An operator with only `invites:manage` can open Admin and manage registration codes without access to the user directory.

### Documentation Site (`/docs`)

The `docs/` directory contains a self-contained static documentation site configured for Railway deployment (`docs/Dockerfile`, `docs/Caddyfile`, `docs/railway.json`). Point a Railway service root directory at `docs/` to publish the docs directly.

### Environment Variables (`collective-server`)

| Variable | Default | Purpose |
|---|---|---|
| `COLLECTIVE_PORT` | `8080` | HTTP listen port |
| `COLLECTIVE_DB` | `./collective.db` | Embedded SQLite 3 database path |
| `COLLECTIVE_ASSETS_DIR` | `./assets` | Static & WASM UI asset directory |
| `COLLECTIVE_NAME` | `Collective` | Instance display name |
| `COLLECTIVE_SLUG` | `outcrop-labs` | Federation slug |
| `COLLECTIVE_PUBLIC_URL` | `http://localhost:8080` | Advertised public base URL |
| `COLLECTIVE_SETUP_TOKEN` | random | One-time first-boot founder token |
| `COLLECTIVE_ADMIN_USER` | *(empty)* | Optional headless bootstrap admin username |
| `COLLECTIVE_ADMIN_PASS` | *(empty)* | Optional headless bootstrap admin password |

### Outbound Agent (`collective-agent`)

```bash
./bin/collective-agent \
  --hub http://collective.outcroplabs.com:8080 \
  --token agt-col-... \
  --backend http://127.0.0.1:11434 \
  --type ollama
```

> **TLS Note**: Per Blood's pre-alpha security notice, run `collective-server` behind Caddy, Nginx, Tailscale Serve, or Cloudflare Tunnel for public internet TLS termination.

## License

Licensed under **MIT + NO CLAUDE (MITNC-1.0)** — Outcrop Labs.
