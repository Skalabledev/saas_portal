#!/usr/bin/env bash
# Runs ON THE VPS, invoked by the deploy workflow after the release artifact has
# been rsynced into place.
#
# The portal owns one thing worth protecting: the user table. So this dumps
# before it migrates, and migrates before it swaps -- new code must never meet
# an old schema.
#
# Required env: REMOTE_ROOT SERVICE PORT SHA
set -euo pipefail

: "${REMOTE_ROOT:?}" "${SERVICE:?}" "${PORT:?}" "${SHA:?}"

SHARED="${REMOTE_ROOT}/shared"
RELEASE="${REMOTE_ROOT}/releases/${SHA}"
PREVIOUS="$(readlink -f "${REMOTE_ROOT}/current" 2>/dev/null || true)"

[ -f "${RELEASE}/server.js" ] || { echo "no server.js in ${RELEASE}"; exit 1; }

# DATABASE_URL and the AUTH_* values live here. `set -a` exports them for
# pg_dump and the Prisma CLI, both of which read DATABASE_URL from the
# environment. Note the scrypt hash uses ':' separators precisely so that
# sourcing this file cannot mangle it.
# /etc/saas/env (root:ubuntu 0640) once provision.sh has moved it there; until
# then, the old ${SHARED}/env. Present but unreadable fails here, on purpose:
# never fall back to a stale copy.
ENV_FILE=/etc/saas/env
if [ ! -e "${ENV_FILE}" ] && [ ! -L "${ENV_FILE}" ]; then
  ENV_FILE="${SHARED}/env"
  echo "note: /etc/saas/env missing, reading ${ENV_FILE} -- re-run deploy/provision.sh (README.md, 'Settings file')"
fi
set -a
# shellcheck source=/dev/null
. "${ENV_FILE}"
set +a

if [ -n "${DATABASE_URL:-}" ]; then
  mkdir -p "${SHARED}/backups"
  # Losing the accounts means nobody can sign in to anything, and the break-glass
  # admin is the only way back. A dump costs a second; take one per new sha.
  # One per sha: a redeploy of the same sha would dump the already-migrated
  # database over the one taken before its migrations, so keep the first.
  # Written aside and renamed on success, so a failed dump never stands in
  # for one. 0600: it holds every password hash; umask in a subshell so
  # nothing else in this script (releases, symlinks) changes mode.
  dump="${SHARED}/backups/pre-${SHA}.dump"
  if [ -e "${dump}" ]; then
    echo "keeping existing ${dump} (taken before ${SHA}'s first deploy)"
  else
    ( umask 077
      pg_dump --no-owner --format=custom --file "${dump}.partial" "${DATABASE_URL}"
      mv -- "${dump}.partial" "${dump}" )
  fi
  ls -1t "${SHARED}/backups"/pre-*.dump 2>/dev/null | tail -n +11 | xargs -r rm --

  # Migrate before the swap. The CLI is not self-contained -- it needs
  # @prisma/config and friends from a sibling node_modules -- so the workflow
  # ships a minimal tree for it.
  ( cd "${REMOTE_ROOT}/migrator" && node node_modules/prisma/build/index.js migrate deploy )
else
  echo "DATABASE_URL is not set in ${ENV_FILE} -- skipping backup and migrate" >&2
fi

ln -sfn "${RELEASE}" "${REMOTE_ROOT}/current"
sudo systemctl restart "${SERVICE}"

# Hit /login rather than /: it is the one route the proxy lets through, and a
# 200 there proves the app rendered a page. "/" only ever 307s to /login for an
# anonymous request, which curl treats as success even if rendering is broken.
ok=""
for _ in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/login" || true)
  if [ "$code" = "200" ]; then ok=1; break; fi
  sleep 2
done

if [ -z "$ok" ]; then
  echo "health check failed: /login on :${PORT} did not return 200" >&2
  journalctl -u "${SERVICE}" -n 40 --no-pager || true
  if [ -n "${PREVIOUS}" ] && [ -d "${PREVIOUS}" ] && [ "${PREVIOUS}" != "${RELEASE}" ]; then
    echo "rolling back to ${PREVIOUS}" >&2
    ln -sfn "${PREVIOUS}" "${REMOTE_ROOT}/current"
    sudo systemctl restart "${SERVICE}"
  fi
  exit 1
fi

echo "deployed ${SHA}"

# Keep the last 5 releases so a rollback target always exists.
ls -1dt "${REMOTE_ROOT}/releases"/*/ 2>/dev/null | tail -n +6 | xargs -r rm -rf --
