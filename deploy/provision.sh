#!/usr/bin/env bash
# One-time VPS setup for the saas portal. Run ON THE VPS as `ubuntu`.
#
#   DOMAIN=saas.skalable.fr DEPLOY_PUBKEY="ssh-ed25519 AAAA... deploy" bash provision.sh
#
# Idempotent: safe to re-run. Does NOT touch skalable-web.service,
# communication-web.service, or their nginx sites.
set -euo pipefail

ROOT=/srv/saas
SHARED="${ROOT}/shared"
SERVICE=saas-web
DOMAIN="${DOMAIN:-}"
DEPLOY_PUBKEY="${DEPLOY_PUBKEY:-}"

echo "==> directories"
sudo mkdir -p "${ROOT}"
sudo chown ubuntu:ubuntu "${ROOT}"
mkdir -p "${ROOT}/releases" "${ROOT}/bin" "${ROOT}/migrator" \
         "${SHARED}" "${SHARED}/backups"
chmod 750 "${SHARED}/backups"

echo "==> environment file"
if [ ! -f "${SHARED}/env" ]; then
  cat > "${SHARED}/env" <<'ENVEOF'
# Read by saas-web.service (systemd EnvironmentFile).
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
  echo "    created ${SHARED}/env -- FILL IN THE CHANGE_ME VALUES"
else
  echo "    ${SHARED}/env exists, left alone"
fi
chmod 600 "${SHARED}/env"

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
# The workflow restarts the service over SSH. Grant exactly that, rather than
# relying on the box's current blanket passwordless sudo.
sudo tee /etc/sudoers.d/saas-deploy >/dev/null <<SUDOEOF
ubuntu ALL=(root) NOPASSWD: /usr/bin/systemctl restart ${SERVICE}, /usr/bin/systemctl status ${SERVICE}
SUDOEOF
sudo chmod 440 /etc/sudoers.d/saas-deploy
sudo visudo -c -f /etc/sudoers.d/saas-deploy

echo "==> systemd unit"
sudo cp "$(dirname "$0")/saas-web.service" "/etc/systemd/system/${SERVICE}.service"
sudo systemctl daemon-reload
sudo systemctl enable "${SERVICE}"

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
  sed "s/__DOMAIN__/${DOMAIN}/g" "$(dirname "$0")/nginx-saas.conf" \
    | sudo tee /etc/nginx/sites-available/saas >/dev/null
  sudo ln -sfn /etc/nginx/sites-available/saas /etc/nginx/sites-enabled/
  sudo nginx -t && sudo systemctl reload nginx
  echo "    installed and reloaded"
fi

echo
echo "done. next: fill in ${SHARED}/env, then push to main."
