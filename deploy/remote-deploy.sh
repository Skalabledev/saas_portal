#!/usr/bin/env bash
# Runs ON THE VPS, invoked by the deploy workflow after the release artifact has
# been rsynced into place.
#
# Simpler than the communication app's equivalent: this app owns no database and
# no uploads, so there is nothing to back up and nothing to migrate. The swap,
# the health check and the rollback are the same.
#
# Required env: REMOTE_ROOT SERVICE PORT SHA
set -euo pipefail

: "${REMOTE_ROOT:?}" "${SERVICE:?}" "${PORT:?}" "${SHA:?}"

RELEASE="${REMOTE_ROOT}/releases/${SHA}"
PREVIOUS="$(readlink -f "${REMOTE_ROOT}/current" 2>/dev/null || true)"

[ -f "${RELEASE}/server.js" ] || { echo "no server.js in ${RELEASE}"; exit 1; }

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
