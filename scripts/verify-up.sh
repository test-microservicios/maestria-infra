#!/usr/bin/env bash
# Bring the shared infra up, wait for it to be healthy, and run the live
# PG verification. This is the manual gate described in task 2.4 of
# openspec/changes/platform-architecture/tasks.md.
#
# Usage:
#   ./scripts/verify-up.sh
#
# Prereqs:
#   - The external `maestria_network` exists. Created automatically if not.
#   - docker compose v2 (the `docker compose` subcommand) is on PATH.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if ! docker network ls --format '{{.Name}}' | grep -qx 'maestria_network'; then
  echo "[verify-up] creating external network maestria_network"
  docker network create maestria_network
fi

echo "[verify-up] bringing stack up"
docker compose up -d

echo "[verify-up] waiting for healthchecks"
compose_health_state() {
  local svc="$1"

  docker compose ps --format json "$svc" | python3 -c '
import json, sys

raw = sys.stdin.read().strip()
if not raw:
    sys.exit(0)

items = []
try:
    parsed = json.loads(raw)
    if isinstance(parsed, list):
        items = parsed
    elif isinstance(parsed, dict):
        items = [parsed]
except json.JSONDecodeError:
    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        parsed = json.loads(line)
        if isinstance(parsed, list):
            items.extend(parsed)
        elif isinstance(parsed, dict):
            items.append(parsed)

for item in items:
    if item.get("Service") == sys.argv[1]:
        print(item.get("Health", ""))
        break
else:
    if len(items) == 1:
        print(items[0].get("Health", ""))
' "$svc" 2>/dev/null || true
}

wait_for_healthy() {
  local svc="$1"
  local attempts="${2:-60}"

  for i in $(seq 1 "$attempts"); do
    state="$(compose_health_state "$svc")"
    if [ "$state" = "healthy" ]; then
      echo "  $svc: healthy"
      return 0
    fi
    sleep 2
  done

  echo "[verify-up] ERROR: $svc did not become healthy in time"
  docker compose ps "$svc"
  return 1
}

wait_for_minio() {
  local attempts="${1:-60}"

  for i in $(seq 1 "$attempts"); do
    if curl -fsS http://127.0.0.1:9000/minio/health/live >/dev/null 2>&1; then
      echo "  minio: live endpoint reachable"
      return 0
    fi
    sleep 2
  done

  echo "[verify-up] ERROR: minio live endpoint did not become reachable in time"
  docker compose ps minio
  return 1
}

compose_service_runtime_state() {
  local svc="$1"

  docker compose ps -a --format json "$svc" | python3 -c '
import json, sys

raw = sys.stdin.read().strip()
if not raw:
    sys.exit(0)

items = []
try:
    parsed = json.loads(raw)
    if isinstance(parsed, list):
        items = parsed
    elif isinstance(parsed, dict):
        items = [parsed]
except json.JSONDecodeError:
    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        parsed = json.loads(line)
        if isinstance(parsed, list):
            items.extend(parsed)
        elif isinstance(parsed, dict):
            items.append(parsed)

matches = [item for item in items if item.get("Service") == sys.argv[1]]
if not matches and len(items) == 1:
    matches = items

if not matches:
    sys.exit(0)

item = matches[-1]
status = item.get("State") or item.get("Status") or ""
exit_code = item.get("ExitCode")
if exit_code in (None, ""):
    exit_code = ""

print(f"{status}\t{exit_code}")
' "$svc" 2>/dev/null || true
}

wait_for_successful_exit() {
  local svc="$1"
  local attempts="${2:-60}"
  local status=""
  local exit_code=""
  local runtime_state=""

  for i in $(seq 1 "$attempts"); do
    runtime_state="$(compose_service_runtime_state "$svc")"
    if [ -n "$runtime_state" ]; then
      status="${runtime_state%%$'\t'*}"
      exit_code="${runtime_state#*$'\t'}"
      if [ "$exit_code" = "$runtime_state" ]; then
        exit_code=""
      fi

      case "$status" in
        exited)
          if [ "$exit_code" = "0" ]; then
            echo "  $svc: exited successfully"
            return 0
          fi
          echo "[verify-up] ERROR: $svc exited with code $exit_code"
          docker compose logs "$svc"
          return 1
          ;;
        running|restarting|created)
          ;;
        '')
          ;;
        *)
          echo "[verify-up] ERROR: $svc entered unexpected state '$status'"
          docker compose ps "$svc"
          return 1
          ;;
      esac
    fi
    sleep 2
  done

  echo "[verify-up] ERROR: $svc did not finish successfully in time"
  docker compose ps "$svc"
  return 1
}

for svc in postgres rabbitmq; do
  wait_for_healthy "$svc"
done

wait_for_minio
wait_for_successful_exit minio-create-bucket

echo "[verify-up] running live infra verification"
MAESTRIA_INFRA_LIVE=1 npx jest test/live-*.test.js --runInBand --no-color

echo "[verify-up] OK"
