<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/banner-light.png" />
  <img alt="COLLECTIVE — Seize the means of compute. Built by Outcrop Labs in 100% Blood." src="docs/images/banner-dark.png" width="100%" />
</picture>

<br />

**Self-hostable federated OpenAI router, NAT-piercing GPU compute pool, and Ed25519 peer-to-peer inference hub — compiled 100% in [Blood](https://github.com/Blood-lang) with a zero-JS WebAssembly console.**

<br />

[![Release](https://img.shields.io/badge/release-v0.3.0-c63021?style=flat-square&labelColor=191b1e)](https://github.com/outcrop-labs/collective/releases/tag/v0.3.0)
[![Toolchain](https://img.shields.io/badge/Blood-0.0.27-f3442e?style=flat-square&labelColor=191b1e)](workspace.blood)
[![Console](https://img.shields.io/badge/Web%20UI-WASM32%20%2F%20no%20npm-86dfa9?style=flat-square&labelColor=191b1e)](crates/web)
[![Data Plane](https://img.shields.io/badge/OpenAI%20API-%2Fv1%20SSE-f4b557?style=flat-square&labelColor=191b1e)](#drop-in-openai-client-usage)
[![Platforms](https://img.shields.io/badge/platforms-linux%2Famd64%20%7C%20arm64-c3c5c8?style=flat-square&labelColor=191b1e)](Dockerfile)
[![License](https://img.shields.io/badge/license-MITNC--1.0-c63021?style=flat-square&labelColor=191b1e)](LICENSE)

<br />

[Architecture](#architecture) · [Console Tour](#web-console-tour) · [Quickstart](#quickstart) · [OpenAI API](#drop-in-openai-client-usage) · [GPU Agent & Compute](#connect-gpu-nodes--nat-tunnel) · [RBAC & Keys](#governance-federation--operations) · [Docs Site](docs/README.md)

</div>

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/ui-overview-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/ui-overview-light.png" />
    <img alt="Collective Web Console Overview showing 4 online nodes, 6 pooled GPUs totaling 160 GB VRAM, and live SSE/JSON request ledger." src="docs/images/ui-overview-dark.png" width="100%" />
  </picture>
  <br />
  <sub><em>The Relay</em> operator console compiled from pure Blood to freestanding <code>wasm32-unknown-unknown</code> — zero Node.js, zero JS framework bundle. Adapts automatically to GitHub Dark (<strong>Night Shift</strong>) and Light (<strong>People's Press</strong>).</sub>
</p>

## Why Collective?

Collective turns a group of friends' gaming rigs, lab workstations, and cloud GPUs into a single OpenAI-compatible inference gateway with governance, quotas, compute pooling, and peer-to-peer federation — packaged in a single native binary with an embedded SQLite 3 database.

| Pillar | What It Does | Key Capabilities |
|---|---|---|
| **01 · Federated OpenRouter** | Unified `/v1` gateway across local & remote engines | Live SSE streaming, capability routing (`chat`, `completions`, `embeddings`), `balanced` / `lowest_latency` / `priority` / `random` scoring, automatic failover, slot tracking, and `X-Collective-Node` attribution |
| **02 · GPU Pools & Compute Runner** | Shared multi-vendor fleet inventory & job queue | Outbound NAT-piercing `collective-agent` (no port forwarding), NVIDIA (`nvidia-smi`) & AMD ROCm (`amd-smi` / `rocm-smi`) telemetry, plus opt-in `lora` / `qlora` / `full_finetune` / `eval` runner with automatic slot draining |
| **03 · Ed25519 P2P Federation** | Hub-to-hub spillover mesh without central brokers | Auto-generated Ed25519 identity keypair, signed `/federation/v1/*` peering, TOFU key pinning, nonce replay cache (`16,384` entries, `600s` TTL), priority-50 spillover routing, and strict 1-hop anti-loop protection |
| **Zero-JS Full-Stack Blood** | One toolchain, explicit algebraic effect caps | Native `collective-server` & `collective-agent`, freestanding `collective_ui.wasm` (`caps: []`), embedded SQLite 3 WAL (`bsqlite`), Argon2id + BLAKE2s-256 + Ed25519, GCRA rate limiting |

---

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/architecture-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/architecture-light.png" />
  <img alt="Collective system architecture diagram showing OpenAI SDK clients and browser WASM UI connecting to collective-server with SQLite WAL, routing to direct GPU hosts, outbound NAT-piercing collective-agent tunnels, and Ed25519 federated peers." src="docs/images/architecture-dark.png" width="100%" />
</picture>

| Crate | Binary / Artifact | Responsibility |
|---|---|---|
| [`crates/core`](crates/core) | `collective.core` | Domain models, SQLite WAL migrations, Argon2id / BLAKE2s-256 / Ed25519 crypto, 12-scope RBAC, slot tracker, candidate router, and `FederationNonceCache` |
| [`crates/server`](crates/server) | `bin/collective-server` | Native Blood HTTP/1.1 + `PipeLane.Live` SSE reverse proxy, `/v1/*` data plane, `/api/v1/*` REST API, `/tunnel/v1/*` broker, `/federation/v1/*` wire protocol, and static WASM asset server |
| [`crates/agent`](crates/agent) | `bin/collective-agent` | Outbound NAT-piercing worker daemon with multi-backend proxy (`--backend` + `--backend-key`), incremental SSE relay, NVIDIA/AMD ROCm telemetry, and opt-in compute job runner |
| [`crates/web`](crates/web) | `assets/collective_ui.wasm` | Freestanding `wasm32-unknown-unknown` operator console mounted by a thin browser bridge ([`assets/boot.js`](assets/boot.js)) — zero npm build step |

---

## Web Console Tour

All screenshots below are captured directly from a live `collective-server` + `collective_ui.wasm` build populated with fictional showcase data. Press **`Shift+T`** to toggle themes and **`Shift+A`** to toggle dense **Advanced mode**.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/ui-playground-dark.png" alt="Collective Playground streaming reasoning traces and responses" width="100%" />
      <p align="center"><strong>Playground &amp; Reasoning Traces</strong><br /><sub>Live SSE streaming, collapsible <code>reasoning_content</code> thought traces, Stop control, <code>max_tokens</code>, <code>temperature</code>, <code>reasoning_effort</code>, and node latency attribution.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/ui-nodes-dark.png" alt="Collective Nodes view showing direct and tunnel GPUs" width="100%" />
      <p align="center"><strong>GPU Nodes &amp; Live Inventory</strong><br /><sub>Mix direct LAN/Tailscale endpoints (vLLM, Ollama, SGLang, llama.cpp) with outbound NAT-piercing tunnels, compute badges, slot usage, priority, and latency.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/ui-keys-dark.png" alt="Collective API Keys view with fine-grained scopes and limits" width="100%" />
      <p align="center"><strong>Fine-Grained API Keys</strong><br /><sub>Per-key endpoint scopes, wildcard allow/block lists, routing strategies, RPM/TPM/daily/monthly caps, socket-verified <code>allowed_ips</code>, and atomic rotation.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/ui-compute-dark.png" alt="Collective GPU Pool showing multi-vendor NVIDIA and AMD GPUs and training jobs" width="100%" />
      <p align="center"><strong>GPU Pool &amp; Training Queue</strong><br /><sub>Live NVIDIA RTX &amp; AMD ROCm VRAM, utilization, thermals, and driver telemetry alongside compute pools and queued/running/completed training jobs.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/ui-federation-dark.png" alt="Collective Federation view showing Ed25519 peered collectives" width="100%" />
      <p align="center"><strong>Ed25519 P2P Federation</strong><br /><sub>Pinned peer keys (TOFU on first sync), synced remote model catalogs with capability pills, reciprocal in/out concurrency quotas, and one-click Sync/Pause.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/ui-admin-dark.png" alt="Collective Admin Console overview metrics and audit log" width="100%" />
      <p align="center"><strong>Admin Console &amp; Audit Log</strong><br /><sub>4 permission-scoped governance tabs: Overview &amp; Audit, Users &amp; Invites, Global Keys, and Instance settings with consistent SQLite WAL backups.</sub></p>
    </td>
  </tr>
</table>

### Dual Themes: Night Shift & People's Press

<p align="center">
  <img src="docs/images/themes-comparison.png" alt="Side-by-side comparison of Night Shift dark theme and People's Press light theme" width="100%" />
</p>

<details>
<summary><strong>Preview: Constructivist Auth Gate (First-Boot Setup &amp; Invite Redemption)</strong></summary>
<br />
<img src="docs/images/ui-auth-dark.png" alt="Collective Auth Gate with original Constructivist optical relay broadside" width="100%" />
<p><sub>Original vector artwork (<a href="assets/agitprop-tower.svg"><code>assets/agitprop-tower.svg</code></a>) paired with first-boot founder setup, Argon2id sign-in, and <code>COL-XXXX-XXXX-XXXX</code> invite redemption.</sub></p>
</details>

---

## Quickstart

### Option 1 — Docker (Fastest, Multi-Arch `amd64` + `arm64`)

The root [`Dockerfile`](Dockerfile) compiles `collective-server`, `collective-agent`, and `assets/collective_ui.wasm` from source and ships a minimal non-root Ubuntu 24.04 runtime image with a `/data` volume and `/api/v1/health` healthcheck.

```bash
docker build -t collective-server .
docker run -d --name collective \
  -p 8080:8080 \
  -v collective-data:/data \
  -e COLLECTIVE_PUBLIC_URL=https://relay.example.com \
  collective-server
```

Open **`http://localhost:8080`** and enter the one-time **Founder Setup Token** (`COL-XXXX-XXXX-XXXX`) printed in container logs — or pass `COLLECTIVE_ADMIN_USER` + `COLLECTIVE_ADMIN_PASS` on first boot for headless bootstrap.

### Option 2 — Build from Source

Requires **Blood `0.0.27`** (`~/.blood/bin/blood`), **Clang 16+** (`BLOOD_CC`), and **`wasm-ld`** (auto-detected from `PATH` or `~/.rustup`).

```bash
chmod +x build.sh
BLOOD_CC=clang-22 ./build.sh
./bin/collective-server
```

`./build.sh` runs `blood test`, `blood check`, builds native `bin/collective-server` & `bin/collective-agent`, and compiles `crates/web` → `assets/collective_ui.wasm`.

### Option 3 — Multi-Arch Release Packaging

```bash
# Build multi-arch container image or extract linux/arm64 binaries
docker buildx build --platform linux/amd64,linux/arm64 -t collective-server .
docker buildx build --platform linux/arm64 --target artifacts \
  --output type=local,dest=./out-arm64 .

# Package versioned tarballs + SHA256SUMS.txt
./scripts/build-release.sh --arch amd64 --bin-dir ./bin --assets-dir ./assets --out-dir ./dist
./scripts/build-release.sh --arch arm64 --bin-dir ./out-arm64 --assets-dir ./assets --out-dir ./dist
(cd dist && sha256sum -c SHA256SUMS.txt)
```

---

## Drop-In OpenAI Client Usage

Point any OpenAI-compatible SDK or HTTP client at `https://<your-hub>/v1` with a `sk-col-...` key:

**cURL**

```bash
curl -N https://relay.example.com/v1/chat/completions \
  -H "Authorization: Bearer sk-col-your-key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen3-32b",
    "models": ["qwen2.5-coder-32b"],
    "stream": true,
    "messages": [{"role": "user", "content": "Explain SQLite WAL mode in two sentences."}]
  }'
```

**Python (`openai`)**

```python
from openai import OpenAI

client = OpenAI(base_url="https://relay.example.com/v1", api_key="sk-col-your-key")
stream = client.chat.completions.create(
    model="qwen3-32b",
    messages=[{"role": "user", "content": "Summarize Ed25519 signatures."}],
    stream=True,
)
for chunk in stream:
    delta = chunk.choices[0].delta.content
    if delta:
        print(delta, end="", flush=True)
```

**TypeScript (`openai`)**

```ts
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://relay.example.com/v1",
  apiKey: process.env.COLLECTIVE_API_KEY,
});

const stream = await client.chat.completions.create({
  model: "qwen3-32b",
  stream: true,
  messages: [{ role: "user", content: "Explain GCRA rate limiting." }],
});

for await (const part of stream) {
  process.stdout.write(part.choices[0]?.delta?.content ?? "");
}
```

Supported data-plane routes: `GET /v1/models`, `POST /v1/chat/completions`, `POST /v1/completions`, `POST /v1/embeddings`.

---

## Connect GPU Nodes & NAT Tunnel

Collective supports two node modes — both auto-discover context lengths (`max_model_len`, `context_length`, `capabilities.limits.context_window`, Ollama `/api/show`) and automatically prune unloaded models:

- **Direct URLs**: Connect Ollama, vLLM, SGLang, llama.cpp, or any OpenAI-compatible server over Tailscale, WireGuard, LAN, or HTTPS.
- **Outbound Tunnel Agent (`collective-agent`)**: Share home GPUs behind CGNAT with zero open inbound ports, incremental SSE streaming (preserving status, `Content-Type`, and `stream_options.include_usage` accounting), repeatable `--backend` (or comma-separated `COLLECTIVE_BACKEND` with automatic `/v1` normalization), `--backend-key` auth, and multi-vendor GPU telemetry (`nvidia-smi` with UUID deduplication & float temp / `[N/A]` tolerance, plus AMD ROCm via `amd-smi` / `rocm-smi`).

### Run Directly or Install as a Systemd User Service

```bash
# Run multiple local engines in a single agent process
./bin/collective-agent \
  --hub https://relay.example.com \
  --token agt-col-... \
  --backend http://127.0.0.1:11434 \
  --backend http://127.0.0.1:8000/v1 \
  --backend-key "$LOCAL_BACKEND_KEY" \
  --type ollama

# Or install persistently to ~/.local/bin + ~/.config/collective/agent.env (mode 0600)
./scripts/install-agent.sh \
  --hub https://relay.example.com \
  --token agt-col-... \
  --backend http://127.0.0.1:11434 \
  --backend-key "$LOCAL_BACKEND_KEY" \
  --type ollama \
  --bin ./bin/collective-agent
```

### Opt-In Compute Job Runner

Compute job execution on `collective-agent` is **disabled by default**. Opt a GPU host in to executing queued `lora`, `qlora`, `full_finetune`, `eval`, or `custom` jobs:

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

- **Protocol**: Claims jobs via `POST /tunnel/v1/compute/claim` and reports updates via `POST /tunnel/v1/compute/jobs/{job_id}/progress`.
- **Execution Contract**: Materializes `$COLLECTIVE_JOB_WORKDIR/job.json` and exports `COLLECTIVE_JOB_ID`, `COLLECTIVE_JOB_TYPE`, `COLLECTIVE_JOB_BASE_MODEL`, `COLLECTIVE_JOB_DATASET_URI`, `COLLECTIVE_JOB_CONFIG_PATH`, and `COLLECTIVE_JOB_WORKDIR`.
- **Progress, Draining & Cancel**: Stdout lines matching `PROGRESS:<0-100>` update live progress bars; claimed jobs set `active_compute_job_id` to automatically drain `/v1/*` inference traffic; `should_cancel: true` cleanly aborts the runner and restores inference routing.

---

## Governance, Federation & Operations

### 12-Scope Role-Based Access Control (RBAC)

Base roles provide sensible defaults, and `custom_permissions: true` replaces them with any explicit subset of the 12 canonical scopes. **Last-admin safety** blocks demoting, disabling, or deleting the final active `admin` (`409 Conflict`).

| Category | Scopes | Default Roles |
|---|---|---|
| **Inference & Models** | `inference:use`, `models:read` | `admin`, `member`, `guest` |
| **Own Resources** | `keys:manage`, `nodes:manage`, `compute:manage` | `admin`, `member` |
| **Fleet & Invites** | `keys:manage_all`, `nodes:manage_all`, `invites:manage`, `federation:manage` | `admin` *(delegable via Custom ACL)* |
| **Collective Admin** | `users:manage`, `usage:read_all`, `instance:manage` | `admin` |

### Fine-Grained API Key Policies & Rotation

Every `sk-col-...` key is stored as a prefix + BLAKE2s-256 digest and enforces:
- Endpoint `scopes` (`chat`, `completions`, `embeddings`, `models`)
- Wildcard `allowed_models` and `blocked_models` (**blocked always wins**), plus `allowed_nodes`
- `allow_streaming`, `allow_federated`, `max_tokens_per_request`, `routing_strategy`, and `fallback_models`
- GCRA `rpm_limit` / `tpm_limit`, `daily_token_limit` / `monthly_token_limit`, `max_concurrency`, and expiration timestamps
- `allowed_ips` wildcards verified directly against the TCP socket peer IP unless the peer matches `COLLECTIVE_TRUSTED_PROXIES`
- One-click secret rotation (`POST /api/v1/keys/{id}/rotate`) that swaps the digest atomically without losing policy or audit history

### Ed25519 Signed Federation (`/federation/v1/*`)

- **TOFU & Key Pinning**: Empty `public_key_hex` pins on first `POST /api/v1/federation/peers/{id}/sync`; mismatched keys reject with `409 Conflict`.
- **Replay Defense**: `±300s` clock-skew window plus bounded `FederationNonceCache` (`600s` TTL, `16,384` max entries).
- **Spillover & Anti-Loop**: Active peers enter routing as virtual `priority: 50` nodes (local nodes default to `100`), excluded if `allow_federated: false` or catalog age exceeds `stale_seconds` (`300s`), with strict 1-hop (`X-Collective-Fed-Hops <= 1`) protection.

### SQLite WAL Snapshot Backups & 24h Soak Testing

```bash
# Download a consistent online SQLite snapshot (requires instance:manage)
curl -fsS -o collective-backup.db \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  https://relay.example.com/api/v1/admin/backup

# Validate 24h stability across health, models, identity, JSON & SSE chat + optional RSS/FD sampling
./scripts/soak-test.py \
  --url https://relay.example.com \
  --key-file ~/.config/collective/soak-key.json \
  --duration 24h \
  --concurrency 2 \
  --interval-ms 500 \
  --ssh-host ops@relay.example.com \
  --json-out ./soak-24h-report.json
```

---

## Configuration

Copy [`collective.toml.example`](collective.toml.example) to `collective.toml` (or set `COLLECTIVE_CONFIG`). **Precedence**: built-in defaults → `collective.toml` → explicit `COLLECTIVE_*` environment variables.

| Variable | `collective.toml` Key | Default | Purpose |
|---|---|---|---|
| `COLLECTIVE_CONFIG` | *(file path)* | `./collective.toml` | Optional TOML config file path |
| `COLLECTIVE_HOST` / `COLLECTIVE_PORT` | `[server].host` / `port` | `0.0.0.0` / `8080` | HTTP bind address and listen port |
| `COLLECTIVE_DB` | `[server].db_path` | `./collective.db` | Embedded SQLite 3 database path (`WAL`, `busy_timeout`, `foreign_keys`) |
| `COLLECTIVE_ASSETS_DIR` | `[server].assets_dir` | `./assets` | Static & WASM UI asset directory |
| `COLLECTIVE_PUBLIC_URL` | `[instance].public_url` | `http://localhost:$port` | Advertised public base URL |
| `COLLECTIVE_NAME` / `COLLECTIVE_SLUG` | `[instance].name` / `slug` | `Collective` / `outcrop-labs` | Display name and federation slug |
| `COLLECTIVE_TRUSTED_PROXIES` | `[server].trusted_proxies` | *(empty)* | Proxy IPs trusted to supply `X-Forwarded-For` / `X-Real-IP` for `allowed_ips` |
| `COLLECTIVE_ALLOW_PRIVATE_NODES` | `[server].allow_private_nodes` | `true` | Allow direct nodes targeting loopback / RFC1918 private IPs |

<details>
<summary><strong>All Security, Routing, Federation &amp; Agent Environment Variables</strong></summary>
<br />

| Variable | Key / Flag | Default | Purpose |
|---|---|---|---|
| `COLLECTIVE_SETUP_TOKEN` | `[security].setup_token` | random `COL-…` | Deterministic one-time founder bootstrap token |
| `COLLECTIVE_ADMIN_USER` | `[security].admin_user` | *(empty)* | Optional headless bootstrap admin username (0-user DB only) |
| `COLLECTIVE_ADMIN_PASS` | `[security].admin_pass` | *(empty)* | Optional headless bootstrap admin password (Argon2id hashed) |
| `COLLECTIVE_SESSION_TTL_HOURS` | `[security].session_ttl_hours` | `168` | Session bearer token lifetime in hours |
| `COLLECTIVE_DEFAULT_STRATEGY` | `[routing].default_strategy` | `balanced` | Default strategy (`balanced`, `lowest_latency`, `priority`, `random`) |
| `COLLECTIVE_MAX_FALLBACKS` | `[routing].max_fallbacks` | `3` | Maximum failover attempts across candidate nodes/models |
| `COLLECTIVE_UPSTREAM_TIMEOUT_MS` | `[routing].upstream_timeout_ms` | `120000` | Upstream inference request timeout (ms) |
| `COLLECTIVE_STALE_NODE_SECONDS` | `[routing].stale_node_seconds` | `60` | Seconds without heartbeat before a tunnel node is marked offline |
| `COLLECTIVE_FEDERATION_SYNC_SECONDS` | `[federation].sync_interval_seconds` | `30` | Background catalog sync interval for active peers |
| `COLLECTIVE_FEDERATION_STALE_SECONDS` | `[federation].stale_seconds` | `300` | Seconds before a peer's cached catalog expires from routing |
| `COLLECTIVE_HUB` | `agent --hub` | *(required)* | Target hub URL for `collective-agent` |
| `COLLECTIVE_AGENT_TOKEN` | `agent --token` | *(required)* | Enrollment / tunnel bearer token (`agt-col-…`) |
| `COLLECTIVE_BACKEND` | `agent --backend` | `http://127.0.0.1:11434` | One or more comma-separated backend URLs (`/v1` auto-normalized) |
| `COLLECTIVE_BACKEND_KEY` | `agent --backend-key` | *(empty)* | Optional bearer key sent to authenticated local backends |
| `COLLECTIVE_COMPUTE_RUNNER` | `agent --enable-compute-runner` | `false` | Opt-in switch enabling compute job execution |
| `COLLECTIVE_COMPUTE_CMD` | `agent --compute-cmd` | *(empty)* | Local executable invoked for claimed compute jobs |
| `COLLECTIVE_COMPUTE_WORKDIR` | `agent --compute-workdir` | `/tmp/collective-jobs` | Base directory for per-job workspaces (`job.json`) |
| `COLLECTIVE_COMPUTE_TIMEOUT_S` | `agent --compute-timeout-s` | `3600` | Max runtime (seconds) per compute job (clamped `10–86400`) |
| `COLLECTIVE_COMPUTE_TYPES` | `agent --compute-types` | *(all)* | Optional comma-separated allowlist (e.g. `lora,qlora,eval`) |

</details>

> **TLS Note**: Per Blood's pre-alpha security notice, run `collective-server` behind Caddy, Nginx, Tailscale Serve, Cloudflare Tunnel, or Railway's managed HTTPS edge for public internet TLS termination.

---

## Documentation Site (`/docs`) & Railway

The [`docs/`](docs) directory ships a standalone static documentation site styled in the same **The Relay** dual-theme visual system with instant `/` search, interactive screenshot lightbox, tabbed code examples, and zero build step.

- **Local preview**: `cd docs && python3 -m http.server 18956 --bind 127.0.0.1`
- **Railway deploy**: Point a Railway service **Root Directory** at `/docs` (`docs/railway.json`, `docs/Dockerfile`, `docs/Caddyfile` with `/healthz` healthcheck and immutable image caching).
- See [`docs/README.md`](docs/README.md) for container preview and deployment instructions.

---

## License

Copyright &copy; 2026 **Outcrop Labs**. Licensed under **MIT + NO CLAUDE (`MITNC-1.0`)** — see [`LICENSE`](LICENSE) for full terms.
