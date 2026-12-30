#!/usr/bin/env bash
# Outcrop Labs // Collective — Outbound Tunnel Agent Installer
# Installs `collective-agent` to ~/.local/bin and configures a systemd user service.

set -euo pipefail

usage() {
  cat <<'EOF'
Usage: install-agent.sh --hub <URL> --token <agt-col-...> [OPTIONS]

Required:
  --hub <URL>           Collective hub base URL (e.g. https://relay.example.com)
  --token <TOKEN>       Node enrollment token (must begin with agt-col-)

Options:
  --backend <URL>           Local inference backend URL (repeatable; default: http://127.0.0.1:11434)
  --backend-key <KEY>       Bearer API key for authenticated local backends
  --type <TYPE>             Backend type hint (openai, ollama, vllm, llamacpp)
  --hostname <NAME>         Node hostname reported to hub (default: system hostname)
  --bin <PATH_OR_URL>       Path to local collective-agent binary or http(s):// download URL
  --enable-compute-runner   Opt in to executing queued compute/training jobs on this rig (default: disabled)
  --compute-cmd <PATH>      Path to local compute runner executable (required with --enable-compute-runner)
  --compute-workdir <DIR>   Base working directory for compute job workspaces (optional)
  --compute-timeout-s <SEC> Maximum runtime per compute job in seconds (positive integer, optional)
  --compute-types <CSV>     Comma-separated allowed job types, e.g. lora,qlora,eval (optional)
  -h, --help                Show this help message

Example:
  ./scripts/install-agent.sh \
    --hub https://relay.example.com \
    --token agt-col-... \
    --backend http://127.0.0.1:11434 \
    --backend http://127.0.0.1:8000 \
    --type ollama \
    --bin ./bin/collective-agent

Example (with opt-in compute runner):
  ./scripts/install-agent.sh \
    --hub https://relay.example.com \
    --token agt-col-... \
    --backend http://127.0.0.1:11434 \
    --enable-compute-runner \
    --compute-cmd /usr/local/bin/run-collective-job \
    --compute-workdir /var/lib/collective-jobs \
    --compute-timeout-s 14400 \
    --compute-types lora,qlora,eval
EOF
}

die() {
  printf 'install-agent: error: %s\n' "$1" >&2
  exit 1
}

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    die "missing value for $1"
  fi
}

reject_newlines() {
  local label="$1"
  local val="$2"
  case "$val" in
    *$'\n'*|*$'\r'*)
      die "$label must not contain newline characters"
      ;;
  esac
}

quote_env() {
  local val="$1"
  val="${val//\\/\\\\}"
  val="${val//\"/\\\"}"
  printf '"%s"' "$val"
}

HUB_URL="${COLLECTIVE_HUB:-}"
AGENT_TOKEN="${COLLECTIVE_AGENT_TOKEN:-}"
BACKEND_KEY="${COLLECTIVE_BACKEND_KEY:-}"
BACKEND_TYPE=""
NODE_HOSTNAME=""
BIN_SOURCE=""
BACKENDS=()
ENABLE_COMPUTE_RUNNER="0"
COMPUTE_CMD=""
COMPUTE_WORKDIR=""
COMPUTE_TIMEOUT_S=""
COMPUTE_TYPES=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --hub)
      require_arg "$@"
      HUB_URL="$2"
      shift 2
      ;;
    --hub=*)
      HUB_URL="${1#*=}"
      shift
      ;;
    --token)
      require_arg "$@"
      AGENT_TOKEN="$2"
      shift 2
      ;;
    --token=*)
      AGENT_TOKEN="${1#*=}"
      shift
      ;;
    --backend)
      require_arg "$@"
      BACKENDS+=("$2")
      shift 2
      ;;
    --backend=*)
      BACKENDS+=("${1#*=}")
      shift
      ;;
    --backend-key)
      require_arg "$@"
      BACKEND_KEY="$2"
      shift 2
      ;;
    --backend-key=*)
      BACKEND_KEY="${1#*=}"
      shift
      ;;
    --type)
      require_arg "$@"
      BACKEND_TYPE="$2"
      shift 2
      ;;
    --type=*)
      BACKEND_TYPE="${1#*=}"
      shift
      ;;
    --hostname)
      require_arg "$@"
      NODE_HOSTNAME="$2"
      shift 2
      ;;
    --hostname=*)
      NODE_HOSTNAME="${1#*=}"
      shift
      ;;
    --bin)
      require_arg "$@"
      BIN_SOURCE="$2"
      shift 2
      ;;
    --bin=*)
      BIN_SOURCE="${1#*=}"
      shift
      ;;
    --enable-compute-runner)
      ENABLE_COMPUTE_RUNNER="1"
      shift
      ;;
    --compute-cmd)
      require_arg "$@"
      COMPUTE_CMD="$2"
      shift 2
      ;;
    --compute-cmd=*)
      COMPUTE_CMD="${1#*=}"
      shift
      ;;
    --compute-workdir)
      require_arg "$@"
      COMPUTE_WORKDIR="$2"
      shift 2
      ;;
    --compute-workdir=*)
      COMPUTE_WORKDIR="${1#*=}"
      shift
      ;;
    --compute-timeout-s)
      require_arg "$@"
      COMPUTE_TIMEOUT_S="$2"
      shift 2
      ;;
    --compute-timeout-s=*)
      COMPUTE_TIMEOUT_S="${1#*=}"
      shift
      ;;
    --compute-types)
      require_arg "$@"
      COMPUTE_TYPES="$2"
      shift 2
      ;;
    --compute-types=*)
      COMPUTE_TYPES="${1#*=}"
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

[[ -n "$HUB_URL" ]] || die "--hub is required"
[[ -n "$AGENT_TOKEN" ]] || die "--token is required"

# Validate enrollment token prefix without echoing the raw token.
case "$AGENT_TOKEN" in
  agt-col-*)
    if [[ ${#AGENT_TOKEN} -le 8 ]]; then
      die "--token appears truncated; expected full agt-col-... token"
    fi
    ;;
  *)
    die "--token must start with 'agt-col-'"
    ;;
esac

reject_newlines "--hub" "$HUB_URL"
reject_newlines "--token" "$AGENT_TOKEN"
reject_newlines "--backend-key" "$BACKEND_KEY"
reject_newlines "--type" "$BACKEND_TYPE"
reject_newlines "--hostname" "$NODE_HOSTNAME"
reject_newlines "--compute-cmd" "$COMPUTE_CMD"
reject_newlines "--compute-workdir" "$COMPUTE_WORKDIR"
reject_newlines "--compute-timeout-s" "$COMPUTE_TIMEOUT_S"
reject_newlines "--compute-types" "$COMPUTE_TYPES"

if [[ "$ENABLE_COMPUTE_RUNNER" == "1" ]]; then
  [[ -n "$COMPUTE_CMD" ]] || die "--compute-cmd is required when --enable-compute-runner is set"
  if [[ -n "$COMPUTE_TIMEOUT_S" ]]; then
    [[ "$COMPUTE_TIMEOUT_S" =~ ^[1-9][0-9]*$ ]] || die "--compute-timeout-s must be a positive integer"
  fi
else
  if [[ -n "${COMPUTE_CMD}${COMPUTE_WORKDIR}${COMPUTE_TIMEOUT_S}${COMPUTE_TYPES}" ]]; then
    die "--compute-* options require --enable-compute-runner"
  fi
fi

if [[ ${#BACKENDS[@]} -eq 0 ]]; then
  if [[ -n "${COLLECTIVE_BACKEND:-}" ]]; then
    BACKENDS=("$COLLECTIVE_BACKEND")
  else
    BACKENDS=("http://127.0.0.1:11434")
  fi
fi

BACKEND_CSV=""
for b in "${BACKENDS[@]}"; do
  reject_newlines "--backend" "$b"
  if [[ -z "$BACKEND_CSV" ]]; then
    BACKEND_CSV="$b"
  else
    BACKEND_CSV="${BACKEND_CSV},${b}"
  fi
done

if [[ -z "$NODE_HOSTNAME" ]]; then
  NODE_HOSTNAME="$(hostname -s 2>/dev/null || hostname 2>/dev/null || printf 'collective-rig')"
fi

INSTALL_DIR="${HOME}/.local/bin"
INSTALL_BIN="${INSTALL_DIR}/collective-agent"
CONFIG_DIR="${HOME}/.config/collective"
ENV_FILE="${CONFIG_DIR}/agent.env"
UNIT_DIR="${HOME}/.config/systemd/user"
UNIT_FILE="${UNIT_DIR}/collective-agent.service"

mkdir -p "$INSTALL_DIR" "$CONFIG_DIR" "$UNIT_DIR"
chmod 0700 "$CONFIG_DIR"

# Resolve binary source if --bin was not explicitly supplied.
if [[ -z "$BIN_SOURCE" ]]; then
  SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
  if [[ -x "./bin/collective-agent" ]]; then
    BIN_SOURCE="./bin/collective-agent"
  elif [[ -x "${SCRIPT_DIR}/../bin/collective-agent" ]]; then
    BIN_SOURCE="${SCRIPT_DIR}/../bin/collective-agent"
  elif command -v collective-agent >/dev/null 2>&1; then
    BIN_SOURCE="$(command -v collective-agent)"
  else
    die "could not locate collective-agent binary; pass --bin <path-or-url>"
  fi
fi

TMP_BIN=""
cleanup() {
  if [[ -n "$TMP_BIN" && -f "$TMP_BIN" ]]; then
    rm -f "$TMP_BIN"
  fi
}
trap cleanup EXIT

case "$BIN_SOURCE" in
  http://*|https://*)
    TMP_BIN="$(mktemp "${INSTALL_DIR}/.collective-agent.XXXXXX")"
    printf 'Downloading collective-agent from %s...\n' "$BIN_SOURCE"
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL "$BIN_SOURCE" -o "$TMP_BIN"
    elif command -v wget >/dev/null 2>&1; then
      wget -qO "$TMP_BIN" "$BIN_SOURCE"
    else
      die "neither curl nor wget is available to download --bin URL"
    fi
    chmod 0755 "$TMP_BIN"
    mv -f "$TMP_BIN" "$INSTALL_BIN"
    TMP_BIN=""
    ;;
  *)
    [[ -f "$BIN_SOURCE" ]] || die "binary not found at $BIN_SOURCE"
    SRC_REAL="$(readlink -f "$BIN_SOURCE" 2>/dev/null || printf '%s' "$BIN_SOURCE")"
    DST_REAL="$(readlink -f "$INSTALL_BIN" 2>/dev/null || printf '%s' "$INSTALL_BIN")"
    if [[ "$SRC_REAL" != "$DST_REAL" ]]; then
      install -m 0755 "$BIN_SOURCE" "$INSTALL_BIN"
    else
      chmod 0755 "$INSTALL_BIN"
    fi
    ;;
esac

# Write environment file with restricted permissions (0600) so secrets are never world-readable.
(
  umask 077
  {
    printf '# Managed by Collective install-agent.sh\n'
    printf 'COLLECTIVE_HUB=%s\n' "$(quote_env "$HUB_URL")"
    printf 'COLLECTIVE_AGENT_TOKEN=%s\n' "$(quote_env "$AGENT_TOKEN")"
    printf 'COLLECTIVE_BACKEND=%s\n' "$(quote_env "$BACKEND_CSV")"
    if [[ -n "$BACKEND_KEY" ]]; then
      printf 'COLLECTIVE_BACKEND_KEY=%s\n' "$(quote_env "$BACKEND_KEY")"
    fi
    if [[ "$ENABLE_COMPUTE_RUNNER" == "1" ]]; then
      printf 'COLLECTIVE_COMPUTE_RUNNER=true\n'
      printf 'COLLECTIVE_COMPUTE_CMD=%s\n' "$(quote_env "$COMPUTE_CMD")"
      if [[ -n "$COMPUTE_WORKDIR" ]]; then
        printf 'COLLECTIVE_COMPUTE_WORKDIR=%s\n' "$(quote_env "$COMPUTE_WORKDIR")"
      fi
      if [[ -n "$COMPUTE_TIMEOUT_S" ]]; then
        printf 'COLLECTIVE_COMPUTE_TIMEOUT_S=%s\n' "$(quote_env "$COMPUTE_TIMEOUT_S")"
      fi
      if [[ -n "$COMPUTE_TYPES" ]]; then
        printf 'COLLECTIVE_COMPUTE_TYPES=%s\n' "$(quote_env "$COMPUTE_TYPES")"
      fi
    fi
  } > "${ENV_FILE}.tmp"
  chmod 0600 "${ENV_FILE}.tmp"
  mv -f "${ENV_FILE}.tmp" "$ENV_FILE"
)

# Build ExecStart with non-secret CLI options; secrets come strictly from EnvironmentFile.
EXEC_START="${INSTALL_BIN}"
if [[ -n "$BACKEND_TYPE" ]]; then
  EXEC_START+=" --type $(quote_env "$BACKEND_TYPE")"
fi
if [[ -n "$NODE_HOSTNAME" ]]; then
  EXEC_START+=" --hostname $(quote_env "$NODE_HOSTNAME")"
fi

cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Collective Outbound GPU Tunnel Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=%h/.config/collective/agent.env
ExecStart=${EXEC_START}
Restart=on-failure
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=default.target
EOF

chmod 0644 "$UNIT_FILE"

if ! command -v systemctl >/dev/null 2>&1; then
  die "systemctl not found; binary and unit installed to $INSTALL_BIN and $UNIT_FILE"
fi

systemctl --user daemon-reload
systemctl --user enable --now collective-agent.service

if command -v loginctl >/dev/null 2>&1; then
  if loginctl enable-linger "${USER:-$(id -un)}" >/dev/null 2>&1; then
    LINGER_STATUS="enabled"
  else
    LINGER_STATUS="skipped (run 'sudo loginctl enable-linger ${USER:-$(id -un)}' if needed)"
  fi
else
  LINGER_STATUS="unavailable (loginctl not found)"
fi

printf 'Collective agent installed and started.\n'
printf '  Binary  : %s\n' "$INSTALL_BIN"
printf '  Env     : %s (mode 0600; token hidden)\n' "$ENV_FILE"
printf '  Service : %s\n' "$UNIT_FILE"
printf '  Hub     : %s\n' "$HUB_URL"
printf '  Backend : %s\n' "$BACKEND_CSV"
printf '  Host    : %s\n' "$NODE_HOSTNAME"
if [[ "$ENABLE_COMPUTE_RUNNER" == "1" ]]; then
  printf '  Compute : enabled (cmd=%s)\n' "$COMPUTE_CMD"
else
  printf '  Compute : disabled (opt-in via --enable-compute-runner)\n'
fi
printf '  Linger  : %s\n' "$LINGER_STATUS"
printf 'Check status: systemctl --user status collective-agent.service\n'
printf 'Stream logs : journalctl --user -u collective-agent.service -f\n'
