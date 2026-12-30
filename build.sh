#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BLOOD="${BLOOD:-$HOME/.blood/bin/blood}"
if [ -z "${BLOOD_WASM_LD:-}" ]; then
  if command -v wasm-ld >/dev/null 2>&1; then
    BLOOD_WASM_LD="$(command -v wasm-ld)"
  else
    RUST_WASM_LD="$(find "$HOME/.rustup" -name wasm-ld 2>/dev/null | head -n1 || true)"
    if [ -n "$RUST_WASM_LD" ]; then
      BLOOD_WASM_LD="$RUST_WASM_LD"
    fi
  fi
fi

mkdir -p "$ROOT/bin"
cd "$ROOT"

echo "[1/4] Running Blood tests..."
"$BLOOD" test

echo "[2/4] Typechecking entire workspace..."
"$BLOOD" check

echo "[3/4] Compiling collective-server & collective-agent (native)..."
"$BLOOD" build collective.server.main -o "$ROOT/bin/collective-server"
"$BLOOD" build collective.agent.main -o "$ROOT/bin/collective-agent"

echo "[4/4] Compiling collective.web -> assets/collective_ui.wasm (wasm32)..."
BLOOD_WASM_LD="$BLOOD_WASM_LD" "$BLOOD" build collective.web --target wasm32-unknown-unknown --emit cdylib -o "$ROOT/assets/collective_ui.wasm"

ls -lh "$ROOT/bin/collective-server" "$ROOT/bin/collective-agent" "$ROOT/assets/collective_ui.wasm"
echo "Build complete. Launch with: ./bin/collective-server"
