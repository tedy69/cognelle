#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")/.."

compose() { docker compose --env-file "${COGNELLE_ENV_FILE:-.env}" "$@"; }
out="${1:-backups/$(date -u +%Y%m%dT%H%M%SZ)}"
stage="${out}.partial"
if [ -e "$out" ] || [ -e "$stage" ]; then
  echo "Choose a new backup destination." >&2
  exit 1
fi
mkdir -p "$stage"
running=$(compose ps --status running --services app worker)
resume() {
  if [ -n "$running" ]; then
    # Compose service names are controlled by this repository.
    # shellcheck disable=SC2086
    compose start $running
  fi
}
trap resume EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
compose stop app worker
compose exec -T db sh -eu -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-acl' > "$stage/database.dump"
compose run --rm --no-deps -T --entrypoint tar worker -czf - -C /data/uploads . > "$stage/uploads.tar.gz"
(
  cd "$stage"
  shasum -a 256 database.dump uploads.tar.gz > SHA256SUMS
  printf 'product=Cognelle\ncreated_at=%s\nformat=1\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > manifest.txt
)
mv "$stage" "$out"
printf 'Backup created at %s\n' "$out"
