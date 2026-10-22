#!/bin/bash
# UstaDesk automation entry point. Compatible with Apple's Bash 3.2.
set -euo pipefail
if [ -L "${BASH_SOURCE[0]}" ]; then
  printf '%s\n' 'Run the real auto-codex.sh path, not a symbolic link.' >&2
  exit 2
fi
USTADESK_ROOT="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
command -v python3 >/dev/null 2>&1 || {
  printf '%s\n' 'Python 3 is required (brew install python).' >&2
  exit 2
}
# exec preserves SIGINT/SIGTERM and the process identity. Python supplies only
# stdlib process supervision, atomic state, flock and the sequential stage loop.
# Runner-owned GitHub gate publishes only verified subtasks of the nine stages to
# codex/ustadesk-development; use github-check for read-only setup diagnostics.
exec python3 "$USTADESK_ROOT/scripts/automation/runner.py" --root "$USTADESK_ROOT" "$@"
