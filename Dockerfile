# Outcrop Labs // Collective — Multi-Arch Server & Release Builder Image
#
# Multi-stage, multi-architecture (`linux/amd64` + `linux/arm64`) build from
# source using the Blood toolchain (`BLOOD_VERSION`, default `0.0.27`).
#
# Build the runtime image for the host architecture:
#   docker build -t collective-server .
#
# Build and push a multi-arch image (`linux/amd64` + `linux/arm64`):
#   docker buildx build --platform linux/amd64,linux/arm64 -t collective-server .
#
# Extract native or arm64 release binaries without exporting the runtime layer:
#   docker buildx build --platform linux/arm64 --target artifacts \
#     --output type=local,dest=./out-arm64 .
#
# Run with a persistent volume for the SQLite WAL database:
#   docker run -d --name collective \
#     -p 8080:8080 \
#     -v collective-data:/data \
#     -e COLLECTIVE_PUBLIC_URL=https://relay.example.com \
#     collective-server

ARG BLOOD_VERSION=0.0.27

# ---------------------------------------------------------------------------
# Stage 1: builder — compiles native server, agent, and wasm32 web console
# ---------------------------------------------------------------------------
FROM ubuntu:24.04 AS builder

ARG TARGETARCH
ARG BLOOD_VERSION=0.0.27

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git clang lld \
    && rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    ARCH="${TARGETARCH:-$(dpkg --print-architecture)}"; \
    case "${ARCH}" in \
      amd64) BLOOD_ARCH="x86_64" ;; \
      arm64) BLOOD_ARCH="arm64" ;; \
      *) echo "Unsupported TARGETARCH: ${ARCH} (expected amd64 or arm64)" >&2; exit 1 ;; \
    esac; \
    TOOLCHAIN_DIR="/root/.blood/toolchains/v${BLOOD_VERSION}"; \
    mkdir -p "${TOOLCHAIN_DIR}" /root/.blood/bin /tmp/blood-extract; \
    curl -fsSL "https://github.com/anomalyco/blood/releases/download/v${BLOOD_VERSION}/blood-${BLOOD_VERSION}-linux-${BLOOD_ARCH}.tar.gz" \
      | tar -xz -C /tmp/blood-extract; \
    if [ -x /tmp/blood-extract/blood ]; then \
      cp -a /tmp/blood-extract/. "${TOOLCHAIN_DIR}/"; \
    else \
      SUBDIR="$(find /tmp/blood-extract -mindepth 1 -maxdepth 1 -type d | head -n1)"; \
      [ -n "${SUBDIR}" ] && [ -x "${SUBDIR}/blood" ]; \
      cp -a "${SUBDIR}/." "${TOOLCHAIN_DIR}/"; \
    fi; \
    rm -rf /tmp/blood-extract; \
    ln -sfn "toolchains/v${BLOOD_VERSION}" /root/.blood/default; \
    ln -sfn "${TOOLCHAIN_DIR}/blood" /root/.blood/bin/blood; \
    /root/.blood/bin/blood --version

WORKDIR /src

COPY workspace.blood package.lock build.sh ./
COPY crates/ ./crates/
COPY assets/ ./assets/

RUN chmod 0755 ./build.sh \
    && BLOOD=/root/.blood/bin/blood BLOOD_CC=/usr/bin/clang BLOOD_WASM_LD=/usr/bin/wasm-ld ./build.sh

# ---------------------------------------------------------------------------
# Stage 2: artifacts — clean binary extraction via `--target artifacts`
# ---------------------------------------------------------------------------
FROM scratch AS artifacts

COPY --from=builder /src/bin/collective-server /collective-server
COPY --from=builder /src/bin/collective-agent /collective-agent
COPY --from=builder /src/assets/collective_ui.wasm /collective_ui.wasm

# ---------------------------------------------------------------------------
# Stage 3: runtime — minimal non-root Ubuntu 24.04 server container
# ---------------------------------------------------------------------------
FROM ubuntu:24.04 AS runtime

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system collective \
    && useradd --system --gid collective --home-dir /app --shell /usr/sbin/nologin collective \
    && mkdir -p /app /data \
    && chown -R collective:collective /app /data

WORKDIR /app

COPY --from=builder --chown=collective:collective /src/bin/collective-server /app/collective-server
COPY --from=builder --chown=collective:collective /src/assets /app/assets
COPY --chown=collective:collective collective.toml.example /app/collective.toml.example

RUN chmod 0755 /app/collective-server

ENV COLLECTIVE_HOST=0.0.0.0 \
    COLLECTIVE_PORT=8080 \
    COLLECTIVE_DB=/data/collective.db \
    COLLECTIVE_ASSETS_DIR=/app/assets

VOLUME ["/data"]

EXPOSE 8080

USER collective

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${COLLECTIVE_PORT}/api/v1/health" >/dev/null || exit 1

ENTRYPOINT ["/app/collective-server"]
