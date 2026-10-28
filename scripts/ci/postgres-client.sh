#!/bin/bash
# Only the disposable Ubuntu CI/test host. Never configures the developer's Mac.
set -euo pipefail
if [ "$(uname -s)" != Linux ] || { [ "${CI:-}" != 1 ] && [ "${CI:-}" != true ]; }; then
  echo 'PostgreSQL client setup requires a disposable Linux CI host.' >&2
  exit 1
fi
. /etc/os-release
if [ "${ID:-}" != ubuntu ] || [ "${VERSION_CODENAME:-}" != noble ]; then
  echo 'PostgreSQL client setup requires the pinned Ubuntu 24.04 CI image.' >&2
  exit 1
fi
root_command() {
  if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi
}
# Official manual PGDG setup; trust is restricted to this repository's key.
# https://www.postgresql.org/download/linux/ubuntu/
root_command apt-get -o Acquire::Retries=2 update
root_command apt-get install -y --no-install-recommends curl ca-certificates
root_command install -d /usr/share/postgresql-common/pgdg
root_command curl --fail --show-error --silent --retry 2 --max-time 60 \
  -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
  https://www.postgresql.org/media/keys/ACCC4CF8.asc
architecture=$(dpkg --print-architecture)
printf '%s\n' 'Types: deb' 'URIs: https://apt.postgresql.org/pub/repos/apt' \
  'Suites: noble-pgdg' "Architectures: $architecture" 'Components: main' \
  'Signed-By: /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc' \
  | root_command tee /etc/apt/sources.list.d/pgdg.sources >/dev/null
root_command apt-get -o Acquire::Retries=2 update
root_command apt-get install -y --no-install-recommends postgresql-client-17
for command in pg_dump pg_restore; do
  version=$(/usr/lib/postgresql/17/bin/"$command" --version)
  case "$version" in
    *' (PostgreSQL) 17.'*) printf '%s\n' "$version" ;;
    *) echo 'Unexpected PostgreSQL client major version.' >&2; exit 1 ;;
  esac
done
