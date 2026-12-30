#!/usr/bin/env bash
# Outcrop Labs // Collective — Release Archive Packager
# Packages `dist/collective-v<VERSION>-linux-<ARCH>.tar.gz` and updates `dist/SHA256SUMS.txt`.

set -euo pipefail

usage() {
  cat <<'EOF'
Usage: build-release.sh [OPTIONS]

Packages compiled Collective binaries, WebAssembly UI assets, configuration
example, agent installer, README, and LICENSE into a versioned release tarball
and updates SHA256SUMS.txt in the output directory.

Options:
  --version <VER>       Release version (default: parsed from crates/core/package.blood)
  --arch <amd64|arm64>  Target Linux architecture (default: mapped from uname -m)
  --bin-dir <DIR>       Directory containing collective-server & collective-agent (default: ./bin)
  --assets-dir <DIR>    Directory containing static & WASM UI assets (default: ./assets)
  --out-dir <DIR>       Destination directory for tarballs & SHA256SUMS.txt (default: ./dist)
  -h, --help            Show this help message

Examples:
  ./scripts/build-release.sh
  ./scripts/build-release.sh --arch arm64 --bin-dir ./out-arm64 --assets-dir ./assets --out-dir ./dist
EOF
}

die() {
  printf 'build-release: error: %s\n' "$1" >&2
  exit 1
}

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    die "missing value for $1"
  fi
}

normalize_arch() {
  case "$1" in
    x86_64|amd64)
      printf 'amd64'
      ;;
    aarch64|arm64)
      printf 'arm64'
      ;;
    *)
      die "unsupported architecture '$1' (expected amd64 or arm64)"
      ;;
  esac
}

REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION=""
ARCH=""
BIN_DIR="./bin"
ASSETS_DIR="./assets"
OUT_DIR="./dist"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      require_arg "$@"
      VERSION="$2"
      shift 2
      ;;
    --version=*)
      VERSION="${1#*=}"
      shift
      ;;
    --arch)
      require_arg "$@"
      ARCH="$2"
      shift 2
      ;;
    --arch=*)
      ARCH="${1#*=}"
      shift
      ;;
    --bin-dir)
      require_arg "$@"
      BIN_DIR="$2"
      shift 2
      ;;
    --bin-dir=*)
      BIN_DIR="${1#*=}"
      shift
      ;;
    --assets-dir)
      require_arg "$@"
      ASSETS_DIR="$2"
      shift 2
      ;;
    --assets-dir=*)
      ASSETS_DIR="${1#*=}"
      shift
      ;;
    --out-dir)
      require_arg "$@"
      OUT_DIR="$2"
      shift 2
      ;;
    --out-dir=*)
      OUT_DIR="${1#*=}"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "unknown argument: $1 (run with --help for usage)"
      ;;
  esac
done

if [[ -z "$VERSION" ]]; then
  PKG_FILE="${REPO_ROOT}/crates/core/package.blood"
  [[ -f "$PKG_FILE" ]] || die "cannot determine default version; $PKG_FILE not found (pass --version)"
  VERSION="$(sed -nE 's/^[[:space:]]*version:[[:space:]]*"([^"]+)".*/\1/p' "$PKG_FILE" | head -n1)"
  [[ -n "$VERSION" ]] || die "failed to parse version from $PKG_FILE (pass --version)"
fi
VERSION="${VERSION#v}"

if [[ -z "$ARCH" ]]; then
  ARCH="$(normalize_arch "$(uname -m)")"
else
  ARCH="$(normalize_arch "$ARCH")"
fi

SERVER_BIN="${BIN_DIR}/collective-server"
AGENT_BIN="${BIN_DIR}/collective-agent"
CONFIG_EXAMPLE="${REPO_ROOT}/collective.toml.example"
INSTALL_SCRIPT="${REPO_ROOT}/scripts/install-agent.sh"
README_FILE="${REPO_ROOT}/README.md"
LICENSE_FILE="${REPO_ROOT}/LICENSE"

[[ -f "$SERVER_BIN" ]] || die "collective-server binary not found at $SERVER_BIN"
[[ -f "$AGENT_BIN" ]] || die "collective-agent binary not found at $AGENT_BIN"
[[ -d "$ASSETS_DIR" ]] || die "assets directory not found at $ASSETS_DIR"
[[ -f "${ASSETS_DIR}/collective_ui.wasm" ]] || die "WASM UI asset not found at ${ASSETS_DIR}/collective_ui.wasm"
[[ -f "$CONFIG_EXAMPLE" ]] || die "collective.toml.example not found at $CONFIG_EXAMPLE"
[[ -f "$INSTALL_SCRIPT" ]] || die "install-agent.sh not found at $INSTALL_SCRIPT"
[[ -f "$README_FILE" ]] || die "README.md not found at $README_FILE"

mkdir -p "$OUT_DIR"

STAGE_ROOT="$(mktemp -d)"
cleanup() {
  rm -rf "$STAGE_ROOT"
}
trap cleanup EXIT

RELEASE_NAME="collective-v${VERSION}-linux-${ARCH}"
STAGE_DIR="${STAGE_ROOT}/${RELEASE_NAME}"
ARCHIVE_PATH="${OUT_DIR}/${RELEASE_NAME}.tar.gz"
SUMS_PATH="${OUT_DIR}/SHA256SUMS.txt"

mkdir -p "${STAGE_DIR}/assets" "${STAGE_DIR}/scripts"

install -m 0755 "$SERVER_BIN" "${STAGE_DIR}/collective-server"
install -m 0755 "$AGENT_BIN" "${STAGE_DIR}/collective-agent"
cp -R "${ASSETS_DIR}/." "${STAGE_DIR}/assets/"
install -m 0644 "$CONFIG_EXAMPLE" "${STAGE_DIR}/collective.toml.example"
install -m 0755 "$INSTALL_SCRIPT" "${STAGE_DIR}/scripts/install-agent.sh"
install -m 0644 "$README_FILE" "${STAGE_DIR}/README.md"

if [[ -f "$LICENSE_FILE" ]]; then
  install -m 0644 "$LICENSE_FILE" "${STAGE_DIR}/LICENSE"
fi

tar -czf "$ARCHIVE_PATH" -C "$STAGE_ROOT" "$RELEASE_NAME"

(
  cd "$OUT_DIR"
  shopt -s nullglob
  tarballs=(*.tar.gz)
  if [[ ${#tarballs[@]} -eq 0 ]]; then
    die "no .tar.gz archives found in $OUT_DIR"
  fi
  LC_ALL=C sha256sum "${tarballs[@]}" > SHA256SUMS.txt.tmp
  mv -f SHA256SUMS.txt.tmp SHA256SUMS.txt
)

ARCHIVE_SIZE="$(du -h "$ARCHIVE_PATH" | awk '{print $1}')"
printf 'Release packaged successfully.\n'
printf '  Archive : %s (%s)\n' "$ARCHIVE_PATH" "$ARCHIVE_SIZE"
printf '  Sums    : %s\n' "$SUMS_PATH"
grep -F "${RELEASE_NAME}.tar.gz" "$SUMS_PATH" | sed 's/^/  SHA256  : /'
