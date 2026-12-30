#!/usr/bin/env python3
"""Outcrop Labs // Collective — Long-Duration Soak & Stability Test Harness.

Stdlib-only Python 3 harness for sustained (e.g. 5m, 1h, 24h) mixed-workload
testing against a Collective hub, covering:
  - GET  /api/v1/health
  - GET  /v1/models
  - GET  /federation/v1/identity
  - POST /v1/chat/completions (non-streaming, max_tokens: 16)
  - POST /v1/chat/completions (streaming SSE, max_tokens: 16)

Tracks total / ok / 429 / 5xx / conn_err counts, p50 / p95 / max latency and
streaming TTFT, emits periodic progress lines, optionally samples remote hub
RSS and file-descriptor counts over read-only SSH, and exits 0 iff
5xx == 0 and conn_err == 0.
"""

from __future__ import annotations

import argparse
import http.client
import json
import math
import os
import random
import re
import signal
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.parse
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple


DURATION_TOKEN_RE = re.compile(r"(\d+)\s*([smhdSMHD])")
EMBEDDING_HINTS = ("embed", "bge-", "e5-", "gte-")
RESERVOIR_CAP = 200_000

# 10-step mixed workload cycle per worker (staggered by worker index).
WORKLOAD_CYCLE: Tuple[str, ...] = (
    "health",
    "chat_sync",
    "models",
    "chat_stream",
    "identity",
    "chat_sync",
    "chat_stream",
    "health",
    "chat_stream",
    "models",
)


def parse_duration_seconds(raw: str) -> float:
    text = raw.strip()
    if not text:
        raise ValueError("duration must not be empty")
    if text.isdigit():
        secs = float(int(text))
        if secs <= 0:
            raise ValueError("duration must be positive")
        return secs

    pos = 0
    total = 0.0
    multipliers = {"s": 1.0, "m": 60.0, "h": 3600.0, "d": 86400.0}
    for m in DURATION_TOKEN_RE.finditer(text):
        if text[pos : m.start()].strip():
            raise ValueError(f"invalid duration syntax: {raw!r}")
        total += float(int(m.group(1))) * multipliers[m.group(2).lower()]
        pos = m.end()
    if pos == 0 or text[pos:].strip():
        raise ValueError(f"invalid duration syntax: {raw!r} (examples: 30s, 5m, 1h, 24h)")
    if total <= 0:
        raise ValueError("duration must be positive")
    return total


def format_duration(seconds: float) -> str:
    s = max(0, int(round(seconds)))
    h, rem = divmod(s, 3600)
    m, sec = divmod(rem, 60)
    if h > 0:
        return f"{h}h{m:02d}m{sec:02d}s"
    if m > 0:
        return f"{m}m{sec:02d}s"
    return f"{sec}s"


def is_embedding_model(model_id: str) -> bool:
    low = model_id.lower()
    return any(hint in low for hint in EMBEDDING_HINTS)


def load_api_key(key_file: Optional[str], api_key_env: Optional[str]) -> str:
    """Loads the bearer API key without ever printing or logging its value."""
    if key_file and api_key_env:
        raise ValueError("specify only one of --key-file or --api-key-env")

    if key_file:
        try:
            with open(key_file, "r", encoding="utf-8") as fh:
                payload = json.load(fh)
        except OSError as exc:
            raise ValueError(f"unable to read --key-file ({key_file}): {exc.strerror or exc}") from None
        except json.JSONDecodeError:
            raise ValueError(f"--key-file ({key_file}) does not contain valid JSON") from None
        if not isinstance(payload, dict):
            raise ValueError("--key-file must contain a JSON object with 'api_key_secret'")
        secret = payload.get("api_key_secret")
        if not isinstance(secret, str) or not secret.strip():
            raise ValueError("--key-file JSON is missing non-empty 'api_key_secret'")
        return secret.strip()

    env_name = api_key_env or "COLLECTIVE_API_KEY"
    secret = os.environ.get(env_name, "").strip()
    if not secret:
        if api_key_env:
            raise ValueError(f"environment variable {env_name!r} is unset or empty")
        raise ValueError(
            "API key required: pass --key-file <path> or --api-key-env <VAR> "
            "(or set COLLECTIVE_API_KEY)"
        )
    return secret


class LatencyReservoir:
    """Memory-bounded latency tracker with exact count/max and reservoir percentiles."""

    def __init__(self, cap: int = RESERVOIR_CAP, seed: int = 1337) -> None:
        self._cap = cap
        self._rng = random.Random(seed)
        self._samples: List[float] = []
        self.count: int = 0
        self.max_ms: float = 0.0

    def add(self, value_ms: float) -> None:
        if not math.isfinite(value_ms) or value_ms < 0.0:
            return
        self.count += 1
        if value_ms > self.max_ms:
            self.max_ms = value_ms
        if len(self._samples) < self._cap:
            self._samples.append(value_ms)
        else:
            idx = self._rng.randint(0, self.count - 1)
            if idx < self._cap:
                self._samples[idx] = value_ms

    def summary(self) -> Dict[str, Optional[float]]:
        if self.count == 0 or not self._samples:
            return {"count": 0, "p50_ms": None, "p95_ms": None, "max_ms": None}
        ordered = sorted(self._samples)
        return {
            "count": self.count,
            "p50_ms": round(_percentile(ordered, 0.50), 2),
            "p95_ms": round(_percentile(ordered, 0.95), 2),
            "max_ms": round(self.max_ms, 2),
        }


def _percentile(sorted_vals: List[float], q: float) -> float:
    n = len(sorted_vals)
    if n == 0:
        return 0.0
    if n == 1:
        return sorted_vals[0]
    rank = q * (n - 1)
    lo = int(math.floor(rank))
    hi = int(math.ceil(rank))
    if lo == hi:
        return sorted_vals[lo]
    frac = rank - lo
    return sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac


@dataclass
class EndpointCounter:
    total: int = 0
    ok: int = 0
    status_429: int = 0
    status_4xx: int = 0
    status_5xx: int = 0
    conn_err: int = 0
    latency: LatencyReservoir = field(default_factory=LatencyReservoir)
    ttft: LatencyReservoir = field(default_factory=LatencyReservoir)

    def to_dict(self) -> Dict[str, Any]:
        out: Dict[str, Any] = {
            "total": self.total,
            "ok": self.ok,
            "status_429": self.status_429,
            "status_4xx": self.status_4xx,
            "status_5xx": self.status_5xx,
            "conn_err": self.conn_err,
            "latency": self.latency.summary(),
        }
        if self.ttft.count > 0:
            out["ttft"] = self.ttft.summary()
        return out


class SoakStats:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.total = 0
        self.ok = 0
        self.status_429 = 0
        self.status_4xx = 0
        self.status_5xx = 0
        self.conn_err = 0
        self.latency = LatencyReservoir()
        self.ttft = LatencyReservoir()
        self.endpoints: Dict[str, EndpointCounter] = {
            name: EndpointCounter()
            for name in ("health", "models", "identity", "chat_sync", "chat_stream")
        }

    def record(
        self,
        endpoint: str,
        status: Optional[int],
        latency_ms: float,
        ttft_ms: Optional[float] = None,
    ) -> None:
        with self._lock:
            ep = self.endpoints[endpoint]
            self.total += 1
            ep.total += 1
            self.latency.add(latency_ms)
            ep.latency.add(latency_ms)
            if ttft_ms is not None:
                self.ttft.add(ttft_ms)
                ep.ttft.add(ttft_ms)

            if status is None:
                self.conn_err += 1
                ep.conn_err += 1
            elif 200 <= status < 300:
                self.ok += 1
                ep.ok += 1
            elif status == 429:
                self.status_429 += 1
                ep.status_429 += 1
            elif status >= 500:
                self.status_5xx += 1
                ep.status_5xx += 1
            else:
                self.status_4xx += 1
                ep.status_4xx += 1

    def snapshot(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "total": self.total,
                "ok": self.ok,
                "status_429": self.status_429,
                "status_4xx": self.status_4xx,
                "status_5xx": self.status_5xx,
                "conn_err": self.conn_err,
                "latency": self.latency.summary(),
                "ttft": self.ttft.summary(),
                "endpoints": {k: v.to_dict() for k, v in self.endpoints.items()},
            }


@dataclass
class ParsedBaseUrl:
    scheme: str
    host: str
    port: int
    base_path: str


def parse_base_url(raw_url: str) -> ParsedBaseUrl:
    parsed = urllib.parse.urlsplit(raw_url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"invalid --url {raw_url!r}: expected http:// or https:// URL")
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    base_path = parsed.path.rstrip("/")
    return ParsedBaseUrl(
        scheme=parsed.scheme,
        host=parsed.hostname,
        port=port,
        base_path=base_path,
    )


def open_connection(target: ParsedBaseUrl, timeout_s: float) -> http.client.HTTPConnection:
    if target.scheme == "https":
        ctx = ssl.create_default_context()
        return http.client.HTTPSConnection(target.host, target.port, timeout=timeout_s, context=ctx)
    return http.client.HTTPConnection(target.host, target.port, timeout=timeout_s)


def http_request(
    target: ParsedBaseUrl,
    method: str,
    path: str,
    api_key: Optional[str] = None,
    body_bytes: Optional[bytes] = None,
    stream_sse: bool = False,
    timeout_s: float = 60.0,
) -> Tuple[Optional[int], bytes, float, Optional[float]]:
    """Executes one HTTP request, returning (status_or_None, body, latency_ms, ttft_ms)."""
    full_path = f"{target.base_path}{path}"
    headers: Dict[str, str] = {
        "User-Agent": "collective-soak-test/1.0",
        "Accept": "text/event-stream" if stream_sse else "application/json",
        "Connection": "close",
    }
    if api_key is not None:
        headers["Authorization"] = f"Bearer {api_key}"
    if body_bytes is not None:
        headers["Content-Type"] = "application/json"
        headers["Content-Length"] = str(len(body_bytes))

    start = time.monotonic()
    ttft_ms: Optional[float] = None
    conn: Optional[http.client.HTTPConnection] = None
    try:
        conn = open_connection(target, timeout_s=timeout_s)
        conn.request(method, full_path, body=body_bytes, headers=headers)
        resp = conn.getresponse()
        status = int(resp.status)

        if stream_sse and 200 <= status < 300:
            chunks: List[bytes] = []
            while True:
                line = resp.readline()
                if not line:
                    break
                if ttft_ms is None and line.startswith(b"data:"):
                    payload = line[5:].strip()
                    if payload and payload != b"[DONE]":
                        ttft_ms = (time.monotonic() - start) * 1000.0
                if len(chunks) < 64:
                    chunks.append(line)
                if line.strip() == b"data: [DONE]":
                    # Drain any trailing newline cleanly.
                    resp.read()
                    break
            latency_ms = (time.monotonic() - start) * 1000.0
            if ttft_ms is None:
                ttft_ms = latency_ms
            return status, b"".join(chunks), latency_ms, ttft_ms

        data = resp.read()
        latency_ms = (time.monotonic() - start) * 1000.0
        return status, data, latency_ms, None
    except (
        http.client.HTTPException,
        OSError,
        socket.timeout,
        ssl.SSLError,
        TimeoutError,
    ):
        latency_ms = (time.monotonic() - start) * 1000.0
        return None, b"", latency_ms, None
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def discover_chat_model(target: ParsedBaseUrl, api_key: str, timeout_s: float = 15.0) -> str:
    status, body, _, _ = http_request(
        target=target,
        method="GET",
        path="/v1/models",
        api_key=api_key,
        timeout_s=timeout_s,
    )
    if status is None:
        raise RuntimeError(f"failed to reach {target.scheme}://{target.host}:{target.port}/v1/models")
    if status < 200 or status >= 300:
        raise RuntimeError(f"GET /v1/models returned HTTP {status} during model auto-discovery")
    try:
        parsed = json.loads(body.decode("utf-8", errors="replace"))
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"GET /v1/models returned invalid JSON: {exc}") from None

    items = parsed.get("data") if isinstance(parsed, dict) else None
    if not isinstance(items, list) or not items:
        raise RuntimeError("GET /v1/models returned no online models; pass --model explicitly")

    candidates: List[str] = []
    for entry in items:
        if isinstance(entry, dict):
            mid = entry.get("id")
            if isinstance(mid, str) and mid.strip():
                candidates.append(mid.strip())

    for mid in candidates:
        if not is_embedding_model(mid):
            return mid

    raise RuntimeError(
        "GET /v1/models returned only embedding models; pass --model explicitly"
    )


class RemoteResourceSampler:
    """Strictly read-only RSS (VmRSS kB) and open FD sampler over ssh -o BatchMode=yes."""

    REMOTE_SCRIPT = (
        "pid=$(pgrep -xo collective-server 2>/dev/null || pgrep -f '[c]ollective-server' 2>/dev/null | head -n1); "
        "if [ -z \"$pid\" ] || [ ! -r \"/proc/$pid/status\" ]; then exit 3; fi; "
        "rss=$(awk '/^VmRSS:/ {print $2; exit}' \"/proc/$pid/status\"); "
        "fds=$(ls -1 \"/proc/$pid/fd\" 2>/dev/null | wc -l | tr -d ' '); "
        "printf '%s %s %s\\n' \"$pid\" \"${rss:-0}\" \"${fds:-0}\""
    )

    def __init__(self, ssh_host: str) -> None:
        self.ssh_host = ssh_host
        self.samples: List[Dict[str, Any]] = []
        self.errors: int = 0

    def sample(self) -> Optional[Dict[str, Any]]:
        cmd = [
            "ssh",
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=5",
            self.ssh_host,
            self.REMOTE_SCRIPT,
        ]
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            if proc.returncode != 0:
                self.errors += 1
                return None
            parts = proc.stdout.strip().split()
            if len(parts) < 3:
                self.errors += 1
                return None
            record = {
                "ts_unix": int(time.time()),
                "pid": int(parts[0]),
                "rss_kb": int(parts[1]),
                "fds": int(parts[2]),
            }
            self.samples.append(record)
            return record
        except (OSError, ValueError, subprocess.SubprocessError):
            self.errors += 1
            return None

    def summary(self) -> Dict[str, Any]:
        if not self.samples:
            return {
                "ssh_host": self.ssh_host,
                "sample_count": 0,
                "sample_errors": self.errors,
            }
        first = self.samples[0]
        last = self.samples[-1]
        rss_vals = [s["rss_kb"] for s in self.samples]
        fd_vals = [s["fds"] for s in self.samples]
        return {
            "ssh_host": self.ssh_host,
            "sample_count": len(self.samples),
            "sample_errors": self.errors,
            "pid_start": first["pid"],
            "pid_end": last["pid"],
            "rss_kb_start": first["rss_kb"],
            "rss_kb_end": last["rss_kb"],
            "rss_kb_delta": last["rss_kb"] - first["rss_kb"],
            "rss_kb_max": max(rss_vals),
            "fd_start": first["fds"],
            "fd_end": last["fds"],
            "fd_delta": last["fds"] - first["fds"],
            "fd_max": max(fd_vals),
        }


def make_chat_payload(model: str, stream: bool, seq: int) -> bytes:
    body = {
        "model": model,
        "stream": stream,
        "max_tokens": 16,
        "temperature": 0.0,
        "messages": [
            {
                "role": "user",
                "content": f"Reply with the single word OK for soak check {seq}.",
            }
        ],
    }
    return json.dumps(body, separators=(",", ":")).encode("utf-8")


def run_worker(
    worker_id: int,
    target: ParsedBaseUrl,
    api_key: str,
    model: str,
    interval_s: float,
    deadline: float,
    stop_event: threading.Event,
    stats: SoakStats,
) -> None:
    step = worker_id % len(WORKLOAD_CYCLE)
    seq = worker_id * 1_000_000
    while not stop_event.is_set() and time.monotonic() < deadline:
        op = WORKLOAD_CYCLE[step % len(WORKLOAD_CYCLE)]
        step += 1
        seq += 1

        if op == "health":
            status, _, lat_ms, _ = http_request(target, "GET", "/api/v1/health", api_key=None)
            stats.record("health", status, lat_ms)
        elif op == "models":
            status, _, lat_ms, _ = http_request(target, "GET", "/v1/models", api_key=api_key)
            stats.record("models", status, lat_ms)
        elif op == "identity":
            status, _, lat_ms, _ = http_request(
                target, "GET", "/federation/v1/identity", api_key=None
            )
            stats.record("identity", status, lat_ms)
        elif op == "chat_sync":
            payload = make_chat_payload(model, stream=False, seq=seq)
            status, _, lat_ms, _ = http_request(
                target,
                "POST",
                "/v1/chat/completions",
                api_key=api_key,
                body_bytes=payload,
                stream_sse=False,
            )
            stats.record("chat_sync", status, lat_ms)
        else:
            payload = make_chat_payload(model, stream=True, seq=seq)
            status, _, lat_ms, ttft_ms = http_request(
                target,
                "POST",
                "/v1/chat/completions",
                api_key=api_key,
                body_bytes=payload,
                stream_sse=True,
            )
            stats.record("chat_stream", status, lat_ms, ttft_ms=ttft_ms)

        if interval_s > 0 and not stop_event.is_set():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            stop_event.wait(min(interval_s, remaining))


def fmt_ms(val: Optional[float]) -> str:
    return "-" if val is None else f"{val:.1f}ms"


def print_progress(
    elapsed_s: float,
    duration_s: float,
    snap: Dict[str, Any],
    rss_sample: Optional[Dict[str, Any]],
) -> None:
    lat = snap["latency"]
    ttft = snap["ttft"]
    line = (
        f"[soak {format_duration(elapsed_s)}/{format_duration(duration_s)}] "
        f"total={snap['total']} ok={snap['ok']} 429={snap['status_429']} "
        f"5xx={snap['status_5xx']} conn_err={snap['conn_err']} "
        f"lat(p50={fmt_ms(lat['p50_ms'])} p95={fmt_ms(lat['p95_ms'])} max={fmt_ms(lat['max_ms'])}) "
        f"ttft(p50={fmt_ms(ttft['p50_ms'])} p95={fmt_ms(ttft['p95_ms'])} max={fmt_ms(ttft['max_ms'])})"
    )
    if rss_sample is not None:
        line += f" rss={rss_sample['rss_kb']}kB fds={rss_sample['fds']}"
    print(line, flush=True)


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Collective mixed-workload soak & stability test harness (stdlib-only)."
    )
    p.add_argument(
        "--url",
        default="http://127.0.0.1:8080",
        help="Collective hub base URL (default: http://127.0.0.1:8080)",
    )
    p.add_argument(
        "--key-file",
        default=None,
        help="Path to JSON file containing 'api_key_secret' (never printed)",
    )
    p.add_argument(
        "--api-key-env",
        default=None,
        help="Environment variable name holding the API key (never printed)",
    )
    p.add_argument(
        "--model",
        default=None,
        help="Model ID for /v1/chat/completions (default: first non-embedding model from /v1/models)",
    )
    p.add_argument(
        "--duration",
        default="60s",
        help="Soak test duration, e.g. 30s, 5m, 1h, 24h (default: 60s)",
    )
    p.add_argument(
        "--concurrency",
        type=int,
        default=2,
        help="Number of concurrent worker threads (default: 2)",
    )
    p.add_argument(
        "--interval-ms",
        type=int,
        default=500,
        help="Per-worker pause between requests in milliseconds (default: 500)",
    )
    p.add_argument(
        "--ssh-host",
        default=None,
        help="Optional SSH target for read-only collective-server RSS/FD sampling (BatchMode=yes)",
    )
    p.add_argument(
        "--json-out",
        default=None,
        help="Optional path to write the final summary JSON report",
    )
    return p


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    try:
        target = parse_base_url(args.url)
        duration_s = parse_duration_seconds(args.duration)
        if args.concurrency < 1:
            raise ValueError("--concurrency must be >= 1")
        if args.interval_ms < 0:
            raise ValueError("--interval-ms must be >= 0")
        api_key = load_api_key(args.key_file, args.api_key_env)
    except ValueError as exc:
        print(f"soak-test: error: {exc}", file=sys.stderr)
        return 2

    model = args.model.strip() if isinstance(args.model, str) and args.model.strip() else None
    if model is None:
        try:
            model = discover_chat_model(target, api_key)
        except RuntimeError as exc:
            print(f"soak-test: error: {exc}", file=sys.stderr)
            return 2

    stop_event = threading.Event()

    def handle_signal(signum: int, _frame: Any) -> None:
        stop_event.set()

    signal.signal(signal.SIGINT, handle_signal)
    signal.signal(signal.SIGTERM, handle_signal)

    sampler = RemoteResourceSampler(args.ssh_host) if args.ssh_host else None
    initial_rss = sampler.sample() if sampler else None

    print(
        f"Starting Collective soak test: url={args.url} model={model} "
        f"duration={format_duration(duration_s)} concurrency={args.concurrency} "
        f"interval_ms={args.interval_ms} ssh_host={args.ssh_host or 'disabled'}",
        flush=True,
    )
    if initial_rss is not None:
        print(
            f"Initial hub sample ({args.ssh_host}): pid={initial_rss['pid']} "
            f"rss={initial_rss['rss_kb']}kB fds={initial_rss['fds']}",
            flush=True,
        )

    stats = SoakStats()
    started_wall = time.time()
    start_mono = time.monotonic()
    deadline = start_mono + duration_s
    interval_s = args.interval_ms / 1000.0

    workers: List[threading.Thread] = []
    for idx in range(args.concurrency):
        t = threading.Thread(
            target=run_worker,
            name=f"soak-worker-{idx}",
            args=(idx, target, api_key, model, interval_s, deadline, stop_event, stats),
            daemon=True,
        )
        t.start()
        workers.append(t)

    progress_every_s = min(30.0, max(5.0, duration_s / 10.0))
    ssh_every_s = max(30.0, progress_every_s)
    last_ssh_sample = start_mono
    latest_rss = initial_rss

    while not stop_event.is_set():
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        stop_event.wait(min(progress_every_s, remaining))
        now = time.monotonic()
        if sampler is not None and (now - last_ssh_sample) >= ssh_every_s:
            sampled = sampler.sample()
            if sampled is not None:
                latest_rss = sampled
            last_ssh_sample = now
        print_progress(now - start_mono, duration_s, stats.snapshot(), latest_rss)

    stop_event.set()
    for t in workers:
        t.join(timeout=65.0)

    if sampler is not None:
        final_rss = sampler.sample()
        if final_rss is not None:
            latest_rss = final_rss

    elapsed_s = time.monotonic() - start_mono
    snap = stats.snapshot()
    passed = snap["status_5xx"] == 0 and snap["conn_err"] == 0

    report: Dict[str, Any] = {
        "url": args.url,
        "model": model,
        "started_at_unix": int(started_wall),
        "finished_at_unix": int(time.time()),
        "duration_requested_s": round(duration_s, 3),
        "duration_elapsed_s": round(elapsed_s, 3),
        "concurrency": args.concurrency,
        "interval_ms": args.interval_ms,
        "passed": passed,
        "summary": snap,
    }
    if sampler is not None:
        report["remote_resources"] = sampler.summary()

    lat = snap["latency"]
    ttft = snap["ttft"]
    print("\n=== Collective Soak Test Summary ===", flush=True)
    print(f"  Result      : {'PASS' if passed else 'FAIL'}", flush=True)
    print(f"  Elapsed     : {format_duration(elapsed_s)} (model={model})", flush=True)
    print(
        f"  Counts      : total={snap['total']} ok={snap['ok']} 429={snap['status_429']} "
        f"4xx={snap['status_4xx']} 5xx={snap['status_5xx']} conn_err={snap['conn_err']}",
        flush=True,
    )
    print(
        f"  Latency     : p50={fmt_ms(lat['p50_ms'])} p95={fmt_ms(lat['p95_ms'])} "
        f"max={fmt_ms(lat['max_ms'])}",
        flush=True,
    )
    print(
        f"  Stream TTFT : p50={fmt_ms(ttft['p50_ms'])} p95={fmt_ms(ttft['p95_ms'])} "
        f"max={fmt_ms(ttft['max_ms'])} (n={ttft['count']})",
        flush=True,
    )
    if sampler is not None:
        rs = report["remote_resources"]
        if rs.get("sample_count", 0) > 0:
            print(
                f"  Hub RSS/FD  : rss {rs['rss_kb_start']}kB -> {rs['rss_kb_end']}kB "
                f"(delta={rs['rss_kb_delta']:+d}kB, max={rs['rss_kb_max']}kB) | "
                f"fds {rs['fd_start']} -> {rs['fd_end']} "
                f"(delta={rs['fd_delta']:+d}, max={rs['fd_max']})",
                flush=True,
            )
        else:
            print(
                f"  Hub RSS/FD  : 0 samples collected ({rs.get('sample_errors', 0)} ssh errors)",
                flush=True,
            )

    if args.json_out:
        out_dir = os.path.dirname(os.path.abspath(args.json_out))
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        with open(args.json_out, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2, sort_keys=True)
            fh.write("\n")
        print(f"  JSON Report : {args.json_out}", flush=True)

    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
