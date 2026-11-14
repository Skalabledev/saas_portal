#!/usr/bin/env bash
# One-time VPS setup for the saas portal. Run ON THE VPS as `ubuntu`.
#
#   DOMAIN=saas.skalable.fr DEPLOY_PUBKEY="ssh-ed25519 AAAA... deploy" bash ~/saas-deploy/provision.sh
#
# from a fresh copy of deploy/ in ubuntu's home (README.md, "First-time
# setup"), never from a directory someone else could write to.
#
# Idempotent: safe to re-run. Does NOT touch skalable-web.service,
# communication-web.service, or their nginx sites.
#
# It is also the ONLY thing that installs or updates saas-web.service and the
# sudoers rule: deploys install neither. Re-run it after a change to either.
set -euo pipefail

ROOT=/srv/saas
SHARED="${ROOT}/shared"
SERVICE=saas-web
APP_USER=ubuntu
DOMAIN="${DOMAIN:-}"
DEPLOY_PUBKEY="${DEPLOY_PUBKEY:-}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

# Written into the nginx config as root through sed: a hostname only.
if [ -n "${DOMAIN}" ] && ! [[ "${DOMAIN}" =~ ^[a-z0-9.-]+$ ]]; then
  echo "DOMAIN must be a plain lower-case hostname, got: ${DOMAIN}" >&2
  exit 1
fi
# What is installed as root comes from this directory: it must be
# ${APP_USER}'s and writable by nobody else. A directory another user made
# first (say under /tmp), or a group- or world-writable one, could have its
# files swapped under this script.
here_stat="$(stat -c '%U %a' -- "${HERE}")"
here_owner="${here_stat% *}"
here_mode="${here_stat#* }"
if [ "${here_owner}" != "${APP_USER}" ] || (( 8#${here_mode} & 8#022 )); then
  echo "refusing to run from ${HERE}: owned by ${here_owner}, mode ${here_mode}" >&2
  echo "(expected ${APP_USER}'s, not group- or world-writable). Copy deploy/ afresh:" >&2
  echo "  rm -rf ~/saas-deploy; scp -r deploy ubuntu@<host>:~/saas-deploy" >&2
  exit 1
fi

# What lands as root -- the unit, the sudoers rule, the settings file -- is
# first written into a directory only root can read (sudo mktemp -d: root,
# 0700) and installed from there. Files from this deploy/ directory are read
# with ${APP_USER}'s rights, never root's: the directory is ${APP_USER}'s, and a
# root read would follow a link planted in it (saas-web.service ->
# /etc/shadow). A link is refused outright. (Communication's provision.sh goes
# further: it runs from a git checkout and installs from the git objects of
# the checked commit. Not done here: this script is copied over with scp.)
STAGE="$(sudo mktemp -d)"
trap 'sudo rm -rf -- "${STAGE}"' EXIT
# as_app <cmd...>: runs it as ${APP_USER}, never as root.
as_app() {
  if [ "$(id -un)" = "${APP_USER}" ]; then "$@"; else sudo -u "${APP_USER}" -- "$@"; fi
}
stage() {
  local src="${HERE}/$1"
  if [ -L "${src}" ] || [ ! -f "${src}" ]; then
    echo "refusing to install $1: ${src} is not a regular file (a link?)" >&2
    exit 1
  fi
  as_app cat -- "${src}" | sudo tee "${STAGE}/$1" >/dev/null
}
stage saas-web.service
stage nginx-saas.conf

echo "==> directories"
sudo mkdir -p "${ROOT}"
sudo chown ubuntu:ubuntu "${ROOT}"
mkdir -p "${ROOT}/releases" "${ROOT}/bin" "${ROOT}/migrator" \
         "${SHARED}" "${SHARED}/backups"
chmod 750 "${SHARED}/backups"

echo "==> environment file"
# The portal's settings live in /etc/saas/env, root:ubuntu 0640, in a
# directory only root can write. systemd reads every EnvironmentFile as root,
# before it drops to User=ubuntu: under /srv (ubuntu's) the file could be
# swapped for a link to any root-only KEY=value file -- the off-box backup
# credentials -- and read back from the process environment. ubuntu still
# reads this one (remote-deploy.sh sources it); it cannot change what systemd
# reads. Edited with `sudoedit`.
ETC_DIR=/etc/saas
ENV_FILE="${ETC_DIR}/env"
OLD_ENV="${SHARED}/env"
env_template() {
  cat <<'ENVEOF'
# Read by saas-web.service (systemd EnvironmentFile), and sourced by
# remote-deploy.sh for pg_dump and the migration. root:ubuntu 0640 in a
# root-owned directory: ubuntu reads it, cannot replace it. Edit with
# `sudoedit /etc/saas/env`.
#
# systemd's parser is simpler than dotenv's: one line per value, no `export`,
# no shell interpolation. Quotes ARE stripped.

APP_BASE_URL=https://CHANGE_ME

# The user store. Create the role and database first:
#   sudo -u postgres psql -c "CREATE ROLE saas_portal LOGIN PASSWORD '...'"
#   sudo -u postgres createdb -O saas_portal saas_portal
# Connections from localhost use scram-sha-256, so the password is required.
DATABASE_URL=postgresql://saas_portal:CHANGE_ME@127.0.0.1:5432/saas_portal

# The break-glass administrator: a superuser with every tool that needs no
# database at all. It is what gets you back in when the user table is empty, the
# last admin has been demoted, or Postgres is down. Generate with:
#   npx tsx scripts/auth-credentials.ts
AUTH_USERNAME=CHANGE_ME
AUTH_PASSWORD_HASH=CHANGE_ME
AUTH_SECRET=CHANGE_ME
# Optional: the break-glass admin's Google account, for "Sign in with Google".
AUTH_EMAIL=

# "Sign in with Google". Off until both are set. The redirect URI to register
# in the Google console is <APP_BASE_URL>/auth/google/callback. Who may sign
# in this way is the Google email on each user in /users; the break-glass
# admin's is AUTH_EMAIL above.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

# Password recovery by email. Off until both are set. Sends through the OVH
# mailbox over SMTP, same MAIL_* names as the CRM; the link is built on
# APP_BASE_URL. Who can recover is whoever has an email on their row in /users.
MAIL_ADDRESS=
MAIL_PASSWORD=
MAIL_FROM_NAME=Skalable

# Makes the session cookie visible to every *.skalable.fr tool. Harmless on its
# own -- a tool only acts on it once it is taught to read this cookie name with
# this AUTH_SECRET. See README.md, "Sharing the session".
SESSION_COOKIE_DOMAIN=.skalable.fr

# Tool destinations. Empty means "not deployed yet": the card still renders,
# greyed and unlinked. Filling one in is the whole job of adding a tool.
TOOL_CLIENTS_URL=https://clients.skalable.fr
TOOL_COMMUNICATION_URL=https://comm.skalable.fr
TOOL_VITRINE_URL=https://skalable.fr
ENVEOF
}
sudo install -d -m 755 -o root -g root "${ETC_DIR}"
if sudo test -L "${ENV_FILE}" || { sudo test -e "${ENV_FILE}" && ! sudo test -f "${ENV_FILE}"; }; then
  echo "refusing: ${ENV_FILE} exists and is not a regular file -- inspect it" >&2
  exit 1
fi
if sudo test -f "${ENV_FILE}"; then
  echo "    ${ENV_FILE} exists, left alone"
elif [ -e "${OLD_ENV}" ] || [ -L "${OLD_ENV}" ]; then
  # First run since the move: copy the live file over, byte for byte. Only a
  # plain file of ubuntu's, with one name (stat does not follow links), read
  # with ubuntu's rights: a link or a hard link planted there must not turn
  # this copy into the very leak it closes. Anything else: nothing installed.
  kind="$(stat -c '%F:%U:%h' -- "${OLD_ENV}")"
  case "${kind}" in
    "regular file:${APP_USER}:1"|"regular empty file:${APP_USER}:1") ;;
    *) echo "refusing to migrate ${OLD_ENV}: ${kind} (expected a regular file owned by ${APP_USER}, one link)." >&2
       echo "Nothing installed. Inspect it (ls -la ${SHARED}), restore a plain file, re-run." >&2
       exit 1 ;;
  esac
  as_app cat -- "${OLD_ENV}" | sudo tee "${STAGE}/env" >/dev/null
  sudo install -m 640 -o root -g "${APP_USER}" "${STAGE}/env" "${ENV_FILE}"
  as_app cat -- "${OLD_ENV}" | sudo cmp -s - "${ENV_FILE}" \
    || { echo "${OLD_ENV} changed while it was copied -- re-run" >&2; sudo rm -f -- "${ENV_FILE}"; exit 1; }
  echo "    copied ${OLD_ENV} -> ${ENV_FILE}"
else
  env_template | sudo tee "${STAGE}/env" >/dev/null
  sudo install -m 640 -o root -g "${APP_USER}" "${STAGE}/env" "${ENV_FILE}"
  echo "    created ${ENV_FILE} -- FILL IN THE CHANGE_ME VALUES (sudoedit ${ENV_FILE})"
fi
# Re-asserted on every run, whoever touched it since.
sudo chown root:"${APP_USER}" "${ENV_FILE}"
sudo chmod 640 "${ENV_FILE}"

echo "==> deploy key"
if [ -n "${DEPLOY_PUBKEY}" ]; then
  mkdir -p ~/.ssh && chmod 700 ~/.ssh
  touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys
  grep -qF "${DEPLOY_PUBKEY}" ~/.ssh/authorized_keys \
    || echo "${DEPLOY_PUBKEY}" >> ~/.ssh/authorized_keys
  echo "    installed"
else
  echo "    DEPLOY_PUBKEY not set, skipping"
fi

echo "==> sudoers for the deploy restart"
# The workflow restarts the service over SSH (remote-deploy.sh: `sudo
# systemctl restart saas-web`, systemctl resolved through secure_path to
# /usr/bin/systemctl). That one command is all the deploy user gets without a
# password. No `status` rule: no deploy uses it, and `systemctl status` run as
# root opens a pager, from which a shell is one keystroke away.
SUDOERS=/etc/sudoers.d/saas-deploy
# Built in ${STAGE} (root 0700): ubuntu cannot swap its content between the
# check below and the install.
sudoers_tmp="${STAGE}/sudoers"
printf '%s\n' "${APP_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl restart ${SERVICE}" \
  | sudo tee "${sudoers_tmp}" >/dev/null
# Validate BEFORE it lands in sudoers.d: a file with a syntax error there is
# ignored with a warning on every sudo, or worse, and would sit until noticed.
sudo visudo -c -q -f "${sudoers_tmp}"
if sudo test -f "${SUDOERS}" && sudo cmp -s "${sudoers_tmp}" "${SUDOERS}"; then
  echo "    ${SUDOERS} unchanged"
else
  if sudo test -e "${SUDOERS}"; then
    echo "    ${SUDOERS} differs from the expected rule:"
    # diff exits 1 for "different", which is expected here; 2 is an error.
    { sudo diff -u "${SUDOERS}" "${sudoers_tmp}" || [ $? -eq 1 ]; } | sed 's/^/      /'
    # Outside sudoers.d: sudo reads every file in there whose name has no dot
    # or ~, and a backup must never be live.
    backup="/root/saas-deploy.bak.$(date -u +%Y%m%dT%H%M%SZ)"
    sudo install -m 440 -o root -g root "${SUDOERS}" "${backup}"
    echo "    previous rule saved to ${backup}"
  fi
  sudo install -m 440 -o root -g root "${sudoers_tmp}" "${SUDOERS}"
  echo "    ${SUDOERS} installed"
fi
sudo visudo -c -q

echo "==> systemd unit"
UNIT="/etc/systemd/system/${SERVICE}.service"
if sudo cmp -s "${STAGE}/saas-web.service" "${UNIT}"; then
  echo "    ${SERVICE}.service unchanged"
  unit_changed=""
else
  sudo install -m 644 -o root -g root "${STAGE}/saas-web.service" "${UNIT}"
  echo "    ${SERVICE}.service installed"
  unit_changed=1
fi
sudo systemctl daemon-reload
sudo systemctl enable "${SERVICE}"
# A running service keeps its old unit -- and the old env file -- until
# restarted. A stopped one picks the new unit up on its next start.
if [ -n "${unit_changed}" ]; then
  if sudo systemctl is-active --quiet "${SERVICE}"; then
    sudo systemctl restart "${SERVICE}"
    echo "    restarted ${SERVICE} (unit changed)"
  else
    echo "    ${SERVICE} not running -- new unit used on its next start"
  fi
fi

# The unit now reads ${ENV_FILE}. The old file is set aside, not deleted -- it
# is the rollback -- under a name nothing reads, and stays ubuntu's: it holds
# nothing ubuntu cannot read in ${ENV_FILE} anyway.
if [ -L "${OLD_ENV}" ]; then
  echo "    WARNING: ${OLD_ENV} is a symbolic link. Nothing reads it any more; remove it: rm ${OLD_ENV}"
elif [ -f "${OLD_ENV}" ]; then
  if ! as_app cat -- "${OLD_ENV}" | sudo cmp -s - "${ENV_FILE}"; then
    echo "    NOTE: ${OLD_ENV} differs from ${ENV_FILE}, which is the one in use."
    echo "    Compare before deleting the old one: diff ${OLD_ENV}.migrated-* ${ENV_FILE}"
  fi
  retired="${OLD_ENV}.migrated-$(date -u +%Y%m%dT%H%M%SZ)"
  as_app mv -- "${OLD_ENV}" "${retired}"
  as_app chmod 600 -- "${retired}"
  echo "    ${OLD_ENV} retired as ${retired} -- nothing reads it; delete it once the app is checked"
fi

echo "==> nginx site"
# Only install once the certificate exists. nginx-saas.conf references
# /etc/letsencrypt/live/<domain>/, so installing it early makes `nginx -t` fail,
# and a failed reload would take skalable.fr and comm.skalable.fr down too.
#
# The existence test must run through sudo: /etc/letsencrypt/live is 0700
# root:root, so a plain `[ -d ... ]` as ubuntu is false even when the
# certificate is right there -- which silently skips this step forever.
if [ -z "${DOMAIN}" ]; then
  echo "    DOMAIN not set, skipping"
elif ! sudo test -d "/etc/letsencrypt/live/${DOMAIN}"; then
  echo "    no certificate for ${DOMAIN} yet, skipping -- see README.md, 'TLS ordering'"
else
  sudo sed "s/__DOMAIN__/${DOMAIN}/g" "${STAGE}/nginx-saas.conf" \
    | sudo tee /etc/nginx/sites-available/saas >/dev/null
  sudo ln -sfn /etc/nginx/sites-available/saas /etc/nginx/sites-enabled/
  sudo nginx -t && sudo systemctl reload nginx
  echo "    installed and reloaded"
fi

echo
echo "done. next: fill in ${ENV_FILE} (sudoedit ${ENV_FILE}), then push to main."
