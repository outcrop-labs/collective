# Collective Documentation Site (v0.3.0)

Static technical documentation for **Collective v0.3.0**, styled in the Constructivist Cyberpunk (*"The Relay"*) dual-theme visual system (**Night Shift** dark and **People's Press** light) with zero build step and zero runtime frameworks.

## Contents

- `index.html` — Complete v0.3.0 technical manual covering architecture, Web Console visual tour, quickstart, configuration, GPU nodes & agent tunnel, RBAC & 12 canonical scopes, fine-grained API key policies, OpenAI & management API references, compute pools & opt-in runner, Ed25519 P2P federation, Railway deployment, multi-arch release packaging, 24h soak testing, troubleshooting, and licensing.
- `styles.css` — Constructivist dual-theme design tokens, drafting-grid textures, hero preview framing, screenshot gallery, interactive lightbox modal, FAQ accordions, responsive layout, and reduced-motion styles.
- `docs.js` — Theme switcher (`Shift+T`, `localStorage`), instant `/` search across sections/endpoints/scopes/config keys, scroll spy, reading progress bar, interactive screenshot lightbox (`ArrowLeft` / `ArrowRight` / `Esc`), tabbed code samples, copy-to-clipboard buttons, and mobile drawer.
- `images/` — Shared single-source-of-truth visual assets used by both this documentation site and the repository's root `README.md` (adaptive dark/light Constructivist banners, architecture schematics, dual-theme comparison plate, and authentic Blood WASM console screenshots).
- `images/collective.svg` and `favicon.svg` — The Uplink lockup and its small icon. Keep these copies in sync with `assets/collective.svg` and `assets/favicon.svg` when updating the artwork.
- `Dockerfile` & `Caddyfile` — Minimal `caddy:2-alpine` static server binding `0.0.0.0:${PORT:-8080}` with `/healthz` healthcheck, zstd/gzip compression, explicit MIME types, security headers, and immutable cache headers for SVG/PNG/WebP/JPEG assets.
- `railway.json` — Railway deployment manifest (`DOCKERFILE` builder + `/healthz` healthcheck).

## Local Preview

Serve this directory with any static HTTP server (avoiding `8080` if `collective-server` is running locally):

```bash
cd docs
python3 -m http.server 18956 --bind 127.0.0.1
```

Then open `http://127.0.0.1:18956`.

### Container Preview (Docker)

```bash
docker build -t collective-docs ./docs
docker run --rm -p 18956:8080 -e PORT=8080 collective-docs
```

Verify the health endpoint:

```bash
curl -i http://127.0.0.1:18956/healthz
```

## Deploy on Railway

1. Create a new service in your Railway project connected to this repository.
2. Open **Settings → Source → Root Directory** and set it to `/docs`.
3. Railway automatically detects `docs/railway.json` and builds `docs/Dockerfile` (including `images/`).
4. Generate a public domain under **Settings → Networking → Public Networking** (Railway automatically routes HTTPS traffic to `$PORT` and checks `/healthz`).

## License

Copyright (c) 2026 Outcrop Labs. Licensed under **MIT + NO CLAUDE (`MITNC-1.0`)**. See `../LICENSE` for full terms.
