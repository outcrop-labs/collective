# Collective Documentation Site

Static technical documentation for **Collective**, styled in the Constructivist Cyberpunk (*"The Relay"*) dual-theme visual system (**Night Shift** dark and **People's Press** light) with zero build step and zero runtime frameworks.

## Contents

- `index.html` — Complete documentation covering architecture, quickstart, configuration, GPU nodes & agent tunnel, RBAC & 12 canonical scopes, fine-grained API key policies, OpenAI & management API references, compute pools & Ed25519 federation, Railway deployment, and licensing.
- `styles.css` — Constructivist dual-theme design tokens, drafting-grid textures, responsive layout, and reduced-motion styles.
- `docs.js` — Theme switcher (`Shift+T`, `localStorage`), instant `/` search across sections/endpoints/scopes/config keys, scroll spy, tabbed code samples, copy-to-clipboard buttons, and mobile drawer.
- `favicon.svg` — Relay `C` + crimson signal wedge emblem.
- `Dockerfile` & `Caddyfile` — Minimal `caddy:2-alpine` static server binding `0.0.0.0:${PORT:-8080}` with `/healthz` healthcheck, zstd/gzip compression, explicit MIME types, security headers, and cache headers.
- `railway.json` — Railway deployment manifest (`DOCKERFILE` builder + `/healthz` healthcheck).

## Local Preview

Serve this directory with any static HTTP server (avoiding `8080` if `collective-server` is running locally):

```bash
cd docs
python3 -m http.server 18955 --bind 127.0.0.1
```

Then open `http://127.0.0.1:18955`.

### Container Preview (Docker)

```bash
docker build -t collective-docs ./docs
docker run --rm -p 18955:8080 -e PORT=8080 collective-docs
```

Verify the health endpoint:

```bash
curl -i http://127.0.0.1:18955/healthz
```

## Deploy on Railway

1. Create a new service in your Railway project connected to this repository.
2. Open **Settings → Source → Root Directory** and set it to `/docs`.
3. Railway automatically detects `docs/railway.json` and builds `docs/Dockerfile`.
4. Generate a public domain under **Settings → Networking → Public Networking** (Railway automatically routes HTTPS traffic to `$PORT` and checks `/healthz`).

## License

Copyright (c) 2026 Outcrop Labs. Licensed under **MIT + NO CLAUDE (`MITNC-1.0`)**. See `../LICENSE` for full terms.
