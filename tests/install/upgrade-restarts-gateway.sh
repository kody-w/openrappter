#!/usr/bin/env bash
# Install, start the gateway, install again: a new gateway must answer, at the same port.
#   tests/install/upgrade-restarts-gateway.sh --this-machine-is-thrown-away [installer]
# Only for a machine that is thrown away (a CI runner, a container): it installs for real and uses the person's own service
# manager, whose job has one fixed name. On a machine in use it would take hold of the gateway that runs there.
set -euo pipefail
[[ "${1:-}" == --this-machine-is-thrown-away ]] || { echo "Refusing: read the first lines of this script"; exit 2; }
SRC="${2:-$(cd "$(dirname "$0")/../.." && pwd)/install.sh}"
PORT=18890; note="$HOME/.openrappter/gateway-run.json"; log="$(mktemp)"
install() { bash "$SRC" --method git --no-prompt --no-onboard --no-copilot > "$log" 2>&1 || { tail -30 "$log"; echo "FAIL: the installer"; exit 1; }; }
run_id() { sed -n 's/.*"id":"\([^"]*\)".*/\1/p' "$note"; }
healthy() { curl -fsS --max-time 10 "http://127.0.0.1:$PORT/health" >/dev/null; }

install
export PATH="$HOME/.local/bin:$HOME/.openrappter/node/bin:$PATH"
[[ "$(uname -s)" != Darwin ]] || OPENRAPPTER_PORT=$PORT openrappter gateway autostart on
OPENRAPPTER_PORT=$PORT openrappter gateway start
healthy; before="$(run_id)"
[[ -n "$before" ]] || { echo "FAIL: the gateway left no note"; exit 1; }

install # Without the port, as a person would.
healthy || { echo "FAIL: no gateway at its port after the upgrade"; tail -30 "$log"; exit 1; }
after="$(run_id)"
if [[ -z "$after" || "$after" == "$before" ]]; then echo "FAIL: the old gateway still runs"; tail -30 "$log"; exit 1; fi
grep -q "Gateway restarted" "$log" || { echo "FAIL: the installer did not say so"; exit 1; }
OPENRAPPTER_PORT=$PORT openrappter gateway stop
echo "PASS: gateway $before was replaced by $after at port $PORT"
