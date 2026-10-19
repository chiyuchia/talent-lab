#!/usr/bin/env bash
set -Eeuo pipefail

readonly DEPLOY_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly COMPOSE_FILE="${DEPLOY_DIR}/docker-compose.yml"
readonly PROD_ENV_FILE="${DEPLOY_DIR}/.env.production"
readonly RELEASE_ENV_FILE="${DEPLOY_DIR}/.env.release"
readonly HEALTH_TIMEOUT=90
release_temp=""
trap '[[ -z "$release_temp" ]] || rm -f -- "$release_temp"' EXIT

fail() { echo "Deployment error: $1" >&2; exit 1; }
assert_root_controlled() {
  local mode
  [[ "$(stat -c '%u' "$1")" == 0 ]] || fail "$1 must be owned by root"
  mode="$(stat -c '%a' "$1")"
  (( (8#$mode & 8#022) == 0 )) || fail "$1 must not be group/world writable"
}
compose() {
  local env_file="$1"
  shift
  docker compose --project-directory "$DEPLOY_DIR" --env-file "$env_file" -f "$COMPOSE_FILE" "$@"
}

[[ $# == 1 ]] || fail 'Pass ghcr.io/chiyuchia/talent-lab@sha256:<digest>'
image_ref="$1"
[[ "$image_ref" =~ ^ghcr\.io/chiyuchia/talent-lab@sha256:[[:xdigit:]]{64}$ ]] || fail 'Invalid image digest'
for path in "$DEPLOY_DIR" "${DEPLOY_DIR}/deploy.sh" "$COMPOSE_FILE" "$PROD_ENV_FILE"; do
  [[ -e "$path" ]] || fail "Missing $path"
  assert_root_controlled "$path"
done
release_temp="$(mktemp "${DEPLOY_DIR}/.env.release.XXXXXX")"
printf 'APP_IMAGE=%s\n' "$image_ref" > "$release_temp"
chmod 600 "$release_temp"
compose "$release_temp" config -q
compose "$release_temp" pull app
# D1 Time Travel/export handles database recovery; preserve the historical /data volume.
# A wrong gateway environment fails before any migration query can execute.
compose "$release_temp" run --rm --no-deps app node scripts/init-db.mjs --environment=production
if ! compose "$release_temp" up -d --no-build --wait --wait-timeout "$HEALTH_TIMEOUT" app; then
  if [[ -f "$RELEASE_ENV_FILE" ]]; then
    compose "$RELEASE_ENV_FILE" up -d --no-build --wait --wait-timeout "$HEALTH_TIMEOUT" app || true
  fi
  fail 'The new application did not become healthy; inspect logs and the D1 recovery bookmark'
fi
mv "$release_temp" "$RELEASE_ENV_FILE"
release_temp=""
echo "Deployment complete: $image_ref"
# Keep the previous image available for an explicit rollback.
