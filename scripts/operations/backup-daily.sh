#!/bin/bash
# Explicit operator entry point; no scheduler, remote copy or cleanup is installed.
set -euo pipefail
umask 077
PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
: "${DATABASE_URL:?private DATABASE_URL required}"
: "${USTADESK_BACKUP_DIRECTORY:?private backup directory required}"
: "${USTADESK_BACKUP_RECIPIENT:?public recipient certificate required}"
args=(backup --recipient "$USTADESK_BACKUP_RECIPIENT" --output "$USTADESK_BACKUP_DIRECTORY/database-$(date -u +%Y%m%dT%H%M%SZ)-$$.p7m")
if [[ "${USTADESK_ALLOW_REMOTE_BACKUP:-false}" == "true" ]]; then
  args+=(--allow-remote)
elif [[ "${USTADESK_ALLOW_REMOTE_BACKUP:-false}" != "false" ]]; then
  echo 'Invalid USTADESK_ALLOW_REMOTE_BACKUP flag' >&2
  exit 2
fi
cd -- "$PROJECT_DIR"
node scripts/operations/encrypted-backup.js "${args[@]}"
echo 'Local encrypted snapshot only; off-host copy and object backup require separate configured operations.'
