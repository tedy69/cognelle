#!/bin/sh
set -eu
backup="$(cd "${1:?Specify the Cognelle backup directory}" && pwd)"
cd "$(dirname "$0")/.."

compose() { docker compose --env-file "${COGNELLE_ENV_FILE:-.env}" "$@"; }
volume() { compose run --rm --no-deps -T --entrypoint sh worker -eu -c "$1"; }

(
  cd "$backup"
  test "$(sed -n 's/^format=//p' manifest.txt)" = 1
  shasum -a 256 -c SHA256SUMS
)

if [ -n "$(compose ps --status running --services app worker)" ]; then
  echo "Use a fresh Compose project with the app and worker stopped." >&2
  exit 1
fi

compose up -d --wait db
empty=$(compose exec -T db sh -eu -c 'psql -XAt -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT to_regclass(\$\$public.workspaces\$\$) IS NULL"')
if [ "$empty" != t ]; then
  echo "The database contains an existing Cognelle installation." >&2
  exit 1
fi

volume '
  cd /data/uploads
  if [ -n "$(ls -A)" ]; then
    echo "The upload volume is not empty." >&2
    exit 1
  fi
  mkdir -m 700 .cognelle-restore
  if ! tar -xzf - --no-same-owner --no-same-permissions -C .cognelle-restore; then
    find .cognelle-restore -depth -delete
    exit 1
  fi
' < "$backup/uploads.tar.gz"

if ! compose exec -T db sh -eu -c '
  pg_restore --exit-on-error --single-transaction --no-acl --no-owner --no-comments \
    -U "$COGNELLE_DB_USER" -d "$POSTGRES_DB"
' < "$backup/database.dump"; then
  volume 'find /data/uploads/.cognelle-restore -depth -delete'
  exit 1
fi

if ! volume '
  cd /data/uploads
  find .cognelle-restore -mindepth 1 -maxdepth 1 -type f -exec mv -t . -- {} +
  rmdir .cognelle-restore
'; then
  echo "The database restored. Finish moving the staged originals from /data/uploads/.cognelle-restore before starting web and worker." >&2
  exit 1
fi
printf 'Restored Cognelle. Start the app after verifying the environment and provider profile.\n'
