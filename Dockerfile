# Outcrop Labs // Collective — Server Container Image
#
# Packages the prebuilt native Blood `bin/collective-server` binary and static
# WebAssembly console (`assets/`) on a minimal Ubuntu 24.04 LTS runtime.
#
# Build from the repository root after running `./build.sh`:
#   docker build -t collective-server .
#
# Run with a persistent volume for the SQLite WAL database:
#   docker run -d --name collective \
#     -p 8080:8080 \
#     -v collective-data:/data \
#     -e COLLECTIVE_PUBLIC_URL=https://relay.example.com \
#     collective-server
#
# Multi-stage Blood build option: when the Blood toolchain (`blood`, Clang 16+,
# and `wasm-ld`) is installed in a builder image, add a `FROM <blood-builder> AS builder`
# stage that runs `./build.sh` and copy `/src/bin/collective-server` and
# `/src/assets` from `--from=builder` into the runtime stage below.

FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system collective \
    && useradd --system --gid collective --home-dir /app --shell /usr/sbin/nologin collective \
    && mkdir -p /app /data \
    && chown -R collective:collective /app /data

WORKDIR /app

COPY --chown=collective:collective bin/collective-server /app/collective-server
COPY --chown=collective:collective assets /app/assets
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
