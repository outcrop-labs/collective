# COLLECTIVE // Outcrop Labs

> *SEIZE THE MEANS OF COMPUTE*

**Collective** is a 100% **Blood** self-hostable federated OpenRouter, GPU pooling platform, and peer-to-peer collective inference hub — built by **Outcrop Labs**.

- **Server (`collective-server`)**: Native Blood HTTP/1.1 + SSE reverse-proxy (`pkg/http`, `PipeLane.Live`) with embedded SQLite 3 (`pkg/bsqlite`), Argon2id + BLAKE2s + Ed25519 crypto (`std.crypto`), and GCRA token-bucket rate limits (`pkg/ratelimit`).
- **Worker Daemon (`collective-agent`)**: Native Blood outbound NAT-piercing tunnel agent so friends behind home routers can share Ollama / vLLM / llama.cpp models and GPU VRAM without port forwarding.
- **Web UI (`collective_ui.wasm`)**: Pure Blood compiled directly to freestanding `wasm32-unknown-unknown` WebAssembly, served right out of `collective-server` — zero Node.js, zero JS framework build step. Styled in Soviet Constructivist Cyberpunk ("The Relay") with **Tektur**, **Barlow Semi Condensed**, and **IBM Plex Mono**, dual **Night Shift** (dark) and **People's Press** (light) themes, and original Constructivist SVG artwork.

## Features (v0.1)

- **Invite-Only Collective Auth**: First-boot founder setup token (or `COLLECTIVE_ADMIN_USER` / `COLLECTIVE_ADMIN_PASS`), role-scoped friend invite codes (`COL-XXXX-XXXX-XXXX`), Argon2id password hashing.
- **Dual Node Connectivity**:
  - **Direct URLs**: Connect friends' Ollama, vLLM, NemoChonk, or llama.cpp endpoints over Tailscale, WireGuard, LAN, or HTTPS with one-click model auto-discovery.
  - **Outbound Tunnel Agent**: Friends behind NAT run `collective-agent --hub <url> --token <agt-col-...> --backend http://127.0.0.1:11434` to auto-report models, stream requests, and push live `nvidia-smi` GPU telemetry.
- **OpenRouter-Grade API Keys**: Mint `sk-col-...` keys with per-key RPM/TPM rate limits, monthly token quotas, wildcard model allowlists (`nemochonk-*`), routing strategies (`balanced`, `lowest_latency`, `priority`, `random`), fallback chains, concurrency caps, and instant revocation.
- **OpenAI-Compatible Data Plane (`/v1`)**: `GET /v1/models`, `POST /v1/chat/completions` (JSON + live SSE `stream: true`), `POST /v1/completions`, `POST /v1/embeddings` with automatic failover, live slot enforcement, `X-Collective-Node` attribution, and token usage ledger.
- **GPU Pool & Training Queue (Pillar 2 Foundation)**: Live fleet VRAM / utilization / thermal telemetry, compute pools, and training/finetuning job queue (`lora`, `qlora`, `full_finetune`, `eval`, `custom`).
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

Open **Settings** from the sidebar or the gear in the mobile header. You can edit your profile, change your password, and sign out other sessions. Changing your password keeps this session signed in and signs out the rest.

Theme (`Shift+T`) and telemetry density (`Shift+A`) are browser preferences. Playground delivery mode and system prompt defaults are saved per account in this browser and applied to new chats.

Admins can rename the collective and edit its federation slug and public URL. These values are stored in the database after first setup. **About** shows the public OpenAI-compatible endpoint and the SHA-256 fingerprint of the instance’s Ed25519 public key.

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
