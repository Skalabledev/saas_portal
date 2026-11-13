# Skalable Portal

The launcher behind **saas.skalable.fr**: one login, then a board of every
Skalable tool with a link into each one.

It owns one thing: the user table — who may sign in, which tools they reach,
and the email that vouches for them for Google sign-in and password recovery.
Everything else is deliberately stateless: the tool list is `lib/tools.ts`,
the session is a signed cookie, and there is no uploads directory. That one
Postgres database is backed up nightly with the rest of the cluster by the
CRM's backup job, and `remote-deploy.sh` also dumps it before every migration
(`/srv/saas/shared/backups`, last ten kept); see "Backups and restore".

Styled from the Skalable design system — the `skalable-design-system` skill,
whose source of truth is `skalable-web-centdeux/src/app/globals.css`. This app
runs that system the same way the Communication app does: Tailwind alone, no
shadcn, no base-ui, and a `cn()` that **joins rather than merges**. Read §11 of
that skill before touching anything in `components/ui/` — there is no
`tailwind-merge` here, so two classes setting the same property resolve by
stylesheet order, not argument order.

---

## Local development

```bash
./scripts/dev.sh          # http://localhost:3000
./scripts/dev.sh -p 3005  # a different port
./scripts/dev.sh --build  # production build + next start
```

The first run copies `.env.example` to `.env` and generates a username, a
password and a signing secret, then prints the password. Without those three the
app 500s on every request, so the script does it for you rather than letting you
find out. Google sign-in is off locally unless you fill in the `GOOGLE_*` block
— see "Sign in with Google".

## Routes

| Route | What it does |
|---|---|
| `/` | The launcher. Requires a session. |
| `/login` | Email (or username) and password, and the "Continue with Google" button when that is configured. Unauthenticated. |
| `/auth/google` | Starts a Google sign-in; `/auth/google/callback` finishes it. Unauthenticated, being the login. |
| `/forgot-password` | Asks for a username or email and mails a recovery link. `/reset-password?token=…` is where the link lands. Both unauthenticated, being for people who cannot log in. |
| `/go/<tool>` | Re-checks the session, then redirects to that tool. 404 if the tool is unknown or has no address yet. |

`/go/<tool>` exists so the short links are stable and shareable: a tool can move
host and the link does not change. It is gated exactly like every other route —
the point of a link people pass around is that it must not be a way past the
login.

## Adding a tool

Add an entry to `CATALOGUE` in `lib/tools.ts`. Each one names an environment
variable and a default:

```ts
{
  id: "formations",         // also the /go/formations short link -- keep it stable
  name: "Formations",
  kind: "Training",         // mono eyebrow on the card
  description: "...",
  envVar: "TOOL_FORMATIONS_URL",
  defaultUrl: null,         // null => renders greyed, as "planned"
}
```

A tool with no resolved URL still appears on the board, greyed and unlinked. A
launcher that silently omits half the estate is worse than one that admits a
tool is not up yet.

URLs resolve at request time, not build time, so switching a tool on is an edit
to `/srv/saas/shared/env` plus a restart — no rebuild, no deploy:

```bash
sudo -u ubuntu nano /srv/saas/shared/env   # TOOL_CLIENTS_URL=https://...
sudo systemctl restart saas-web
```

## Users and permissions

`/users` (administrators only) is where accounts are created and tool access is
granted. It is backed by a Postgres table — the one thing this app owns.

| | |
|---|---|
| Email | What the account signs in with, by password or with Google, and where a recovery link goes. The login form asks for it, but the **username** is accepted there too: the break-glass admin has only one, and so does an account created without an address. |
| Administrator | Manages users, and implicitly reaches **every** tool. |
| Tool grants | Per-user list of tool ids from `lib/tools.ts`. |
| Active | Unticking is preferred to deleting: the username stays taken. |

Passwords are **generated in your browser**, not on the server. A
server-generated password has to travel back somehow — a redirect URL, a flash
cookie, a rendered page — and every one of those writes a live credential
somewhere it does not belong. Only a scrypt hash is stored, so a password cannot
be read back; reset it instead.

### Why grants live in the token

The tools check grants themselves. The launcher hiding a card is not the
control — anyone can type `comm.skalable.fr` — so each session carries a `tools`
claim, and each tool verifies its own id is in it.

A tool that is signed in but not entitled sends the visitor to this launcher
with `?denied=<id>`, never to the login page: they are not short of a session,
and the login would hand them straight back in a loop.

An **absent** `tools` claim means "no opinion, allow" — those tokens predate
grants. An **empty array** is a real grant of nothing. That distinction is what
lets the three apps deploy in any order without signing everyone out.

### Revoking access

Immediate here; eventually consistent at the tools. This portal re-reads the
database on every request, so disabling an account or removing a tool bites on
the user's next click. The tools have no database — their view is whatever the
token said, for up to the session lifetime (7 days).

To cut someone off everywhere *right now*, disable the account and rotate
`AUTH_SECRET`. That invalidates every session at once — and remember it must be
copied to each tool's `PORTAL_AUTH_SECRET`, or single sign-on stops working
until it is.

### If you are locked out

The break-glass admin (`AUTH_USERNAME` / `AUTH_PASSWORD_HASH`) needs no
database. It is a superuser with every tool, is never listed as a row, and
cannot be edited from the UI. It signs in with `AUTH_USERNAME`, or with
`AUTH_EMAIL` when that is set. It is the way back from an empty user table, a
demoted last administrator, or Postgres being down.

The UI also refuses to remove the last active administrator, or to let you
demote or disable yourself — but the break-glass account is what makes those
guardrails recoverable rather than load-bearing.
## Sign in with Google

Optional, and off until configured. It sits next to the password form rather
than replacing it: the password is the break-glass if the Google client is ever
misconfigured or revoked.

1. In [Google Cloud console → Credentials](https://console.cloud.google.com/apis/credentials),
   create an **OAuth client ID** of type *Web application*. Add
   `https://saas.skalable.fr/auth/google/callback` as an authorised redirect
   URI (and `http://localhost:3000/auth/google/callback` for local use). The
   consent screen can stay in *Testing* with your accounts listed as test
   users — nothing here needs verification, because the only scopes are
   `openid email`.
2. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `/srv/saas/shared/env`
   (or `.env` locally) and restart.
3. Give each account an **email** in `/users`. That is the whole access
   control: any Google account can complete the OAuth dance, and the email on
   the row is what turns "has a Google account" into "is this user". An
   account with no email set cannot sign in with Google; a disabled account
   cannot sign in at all. Only addresses Google reports as verified are
   matched.

The break-glass admin has no row, so it gets its email from the environment:
`AUTH_EMAIL`. Set it and you can sign in with Google before a single user
exists.

A Google sign-in ends in **exactly** the session a password sign-in ends in —
same `skalable_session` token, same `user` (the account's username, not the
email), same `tools` and `admin` claims from the same row. Nothing downstream
changes: the tools keep verifying the cookie they already know, and
`scripts/test-session-format.ts` still pins the format.
`scripts/test-google-auth.ts` pins the gate itself — the email matching and the
ID-token claim checks — and runs in CI.

Implementation notes, for whoever touches `lib/google-auth.ts` next: it is the
OIDC authorization-code flow with PKCE and no dependencies. The `state` and
verifier live in a ten-minute, host-only cookie scoped to `/auth/google`. The
ID token's signature is not checked, on purpose: it comes back in the response
to our own TLS POST to Google's token endpoint, authenticated with the client
secret, which is the one case Google documents as not needing one — the
issuer, audience, expiry and `email_verified` claims are checked instead. A
token that arrived any other way (say, from a browser) would need the JWKS
check; there is no such path.


## Password recovery

Optional, and off until configured — the login page shows no "Forgot your
password?" without it. A visitor types their username or email, and if an
active account with an email on file matches, that address gets a link to
`/reset-password?token=…` that works once, for an hour. The form says the same
thing whether or not anything matched, and the mail goes out after the
response, so neither the wording nor the timing tells anyone which usernames
exist.

1. Set `MAIL_ADDRESS` and `MAIL_PASSWORD` in `/srv/saas/shared/env` (or `.env`
   locally) and restart. They are the estate's OVH mailbox, the same variables
   the CRM sends with; `MAIL_FROM_NAME`, `MAIL_USER` and `MAIL_SMTP_*` are
   optional overrides, defaulting to `ssl0.ovh.net:465`. `APP_BASE_URL` must
   be the origin the browser sees, since it is what the link is built on.
2. Give each account an **email** in `/users`. It is the same field "Sign in
   with Google" keys on, and it is the entire access control: whoever reads
   that mailbox can take the account. An account with no email has no recovery
   path except an administrator resetting it in `/users` — on purpose.

The break-glass admin is **not** recoverable by mail. Its password is
`AUTH_PASSWORD_HASH` in the environment, and the point of the account is to
work when the database does not; regenerate it with
`npx tsx scripts/auth-credentials.ts` instead.

Only the token's SHA-256 is stored (`User.resetTokenHash`), so a database
read or a backup does not contain a working link. A new request replaces the
previous token; a completed reset clears it. A completed reset does **not**
sign out existing sessions — the cookie is stateless, so there is nothing to
revoke, exactly as with an admin reset. `scripts/test-password-reset.ts` pins
the token format, the link, the lookup normalisation and the configuration
gate, and runs in CI. Delivery failures are logged, not shown: telling the
visitor the mail bounced would tell them the account exists.

## Sharing the session

This portal is the front door for the whole estate: sign in here once and the
tools let you in. Three pieces make that work.

1. The cookie is named `skalable_session`, not after this app.
2. `SESSION_COOKIE_DOMAIN=.skalable.fr` makes it visible to every subtool.
3. Each tool carries a verifier for this app's token and trusts it when
   `PORTAL_AUTH_SECRET` matches this app's `AUTH_SECRET`.

**The shared secret is the whole trust model.** The cookie is only a signed
claim; a tool that reads it without checking the signature against the same
secret trusts anything a browser sends. A tool with no secret configured leaves
single sign-on off and falls back to its own login, which is what makes the tool
side safe to deploy before the config lands.

### What a visitor experiences

```
GET https://comm.skalable.fr/compose        no session
  → https://saas.skalable.fr/login?next=https://comm.skalable.fr/compose?sso=1
     sign in (or, if already signed in, no form at all)
  → https://comm.skalable.fr/compose?sso=1  cookie accepted
  → https://comm.skalable.fr/compose        marker stripped
```

The `?next=` is why `lib/return-url.ts` exists: this host's job is redirecting
people elsewhere, so the allowlist is what stops it being an open redirect. Only
origins in the tool registry are accepted. `scripts/test-return-url.ts` pins that.

The `sso=1` marker breaks loops. If a tool bounces a visitor here and still does
not accept the session when they return — nearly always a `PORTAL_AUTH_SECRET`
that does not match — the tool sees the marker and stops, falling through to its
own login rather than ping-ponging between two hosts forever.

### Changing the token format

Both tools carry their own copy of the verifier, in their own repositories, so a
change to `lib/auth.ts` does **not** fail their tests. It fails in production, as
"signing in stopped letting me into anything". `scripts/test-session-format.ts`
guards the format from this side and runs in CI; if it fails, update the
verifiers in Communication and the Client manager and roll all three together.

### What sign-out does

Signing out here clears `skalable_session` for every `*.skalable.fr` host, so it
ends portal-granted access everywhere. It does **not** clear a session someone
created through a tool's own break-glass login — those cookies belong to the
tool. The launcher says so on the page.

## Deployment

Deploys to the shared VPS on every push to `main`, via
`.github/workflows/deploy.yml`.

| | |
|---|---|
| Live URL | https://saas.skalable.fr |
| Service | `saas-web.service` on **127.0.0.1:3002** |
| Release root | `/srv/saas/releases/<sha>`, symlinked as `current` |
| Config | `/srv/saas/shared/env` |

Ports on the box: 3000 is `skalable-web` (skalable.fr), 3001 is
`communication-web` (comm.skalable.fr), 3002 is this. Nothing here touches the
other two — different port, different service, different nginx file — but run
`nginx -t` before any reload, because a broken config takes all three down.

### Repository secrets

The workflow needs four secrets, and **they are per-repository**: the identical
set exists on the monorepo that first hosted this app, but GitHub secrets are
write-only, so they cannot be copied across and have to be set again here.

| Secret | Value |
|---|---|
| `VPS_HOST` | the VPS IP |
| `VPS_USER` | `ubuntu` |
| `VPS_SSH_KEY` | the **private** deploy key (`~/.ssh/communication_deploy`) |
| `VPS_HOST_KEY` | the pinned `known_hosts` line for the VPS |

```bash
gh secret set VPS_HOST     --repo Skalabledev/saas_portal --body "<ip>"
gh secret set VPS_USER     --repo Skalabledev/saas_portal --body "ubuntu"
gh secret set VPS_SSH_KEY  --repo Skalabledev/saas_portal < ~/.ssh/communication_deploy
gh secret set VPS_HOST_KEY --repo Skalabledev/saas_portal --body "<ip> ssh-ed25519 AAAA..."
```

The host key is pinned rather than discovered with `ssh-keyscan`, which would
trust whatever answers on the day and defeat the point of checking. The same
deploy key already works for this box; `provision.sh` installs it if you pass
`DEPLOY_PUBKEY`.

Until these are set the workflow fails at the "Configure SSH" step, after a
successful build — so a red run there means missing secrets, not broken code.

### First-time setup

```bash
scp -r deploy ubuntu@51.68.220.148:/tmp/saas-deploy
ssh ubuntu@51.68.220.148

DOMAIN=saas.skalable.fr \
DEPLOY_PUBKEY="$(cat ~/.ssh/communication_deploy.pub)" \
  bash /tmp/saas-deploy/provision.sh
```

Then fill in `/srv/saas/shared/env` — every `CHANGE_ME`. Generate the AUTH_*
block with `npx tsx scripts/auth-credentials.ts` on your machine and paste it.

### TLS ordering

`nginx-saas.conf` references `/etc/letsencrypt/live/<domain>/`, so installing it
before the certificate exists makes `nginx -t` fail — and a failed reload takes
**skalable.fr and comm.skalable.fr down with it**. `provision.sh` therefore
skips the nginx step until the cert is there. Get the cert first, with a
temporary HTTP-only server block serving the ACME challenge:

```bash
sudo certbot certonly --webroot -w /var/www/certbot -d saas.skalable.fr \
  --non-interactive --agree-tos --keep-until-expiring

# only now, re-run provision.sh (or install the site by hand)
sudo nginx -t && sudo systemctl reload nginx
```

Renewal is webroot-based and needs `/.well-known/acme-challenge/` reachable over
plain HTTP; the `:80` block serves it before the redirect.

### Rollback

`remote-deploy.sh` health-checks `/login` for 60s and rolls back to the previous
release automatically if it never returns 200. To do it by hand:

```bash
ls -1dt /srv/saas/releases/*/          # newest first
ln -sfn /srv/saas/releases/<sha> /srv/saas/current
sudo systemctl restart saas-web
```

Rolling back the code does not roll back the database: a release whose
migration already ran keeps its schema. Every migration so far only adds, so
the previous release still runs on it; if one ever removes or renames, roll
back the data too ("Backups and restore" below).

### Backups and restore

Two kinds, from two places:

| | Nightly cluster dump | Pre-migration dump |
|---|---|---|
| Made by | the CRM's `client-manager-backup.timer`, ~03:15 server time | `deploy/remote-deploy.sh`, before every `migrate deploy` |
| Contains | the **whole Postgres cluster**: the CRM's databases, `saas_portal`, and every role with its password hash | `saas_portal` only, no roles, no owners (`pg_dump --no-owner -Fc`) |
| Where | `/var/backups/client-manager/client-manager-<UTC>.sql.gz`, `postgres` 0600, directory 0700 | `/srv/saas/shared/backups/pre-<sha>.dump`, `ubuntu` 0600, directory 0750 |
| Kept | newest 14 (two weeks) | newest 10 deploys — could be ten in one afternoon |
| Off the box | optional, `age`-encrypted, **off until a destination is chosen** | never |

The nightly dump is the backup. This repository installs nothing for it: the
CRM's `deploy/provision.sh` does, and it covers `saas_portal` simply because
it is in the same cluster. Until that has been run on the VPS, the
pre-migration dumps are all there is. How it works, how to check a run, and
the off-box copy: the CRM's `DEPLOYMENT.md`, section 7. What it does **not**
cover is a whole-cluster restore that leaves the CRM alone — that is below.

The pre-migration dumps are a short-term safety net for a bad migration, not
a backup: they are only taken when something is deployed, they sit on the
same disk, and they predate whatever changed since that deploy. Dumps taken
before 0600 was enforced are 0664; tighten them once with
`chmod 600 /srv/saas/shared/backups/pre-*.dump`.

Both hold every account's email and password hash (scrypt), and the cluster
dump every CRM client's personal data and the roles' SCRAM hashes: handle a
copy like the database itself.

**Roles.** `saas_portal` (the role) is created by hand once (see
`provision.sh`) and is not part of either restore below. A cluster dump does
contain it — in its globals section, with `DROP ROLE IF EXISTS` for *every*
role, `client_manager` included, in front — so never replay the head of a
cluster dump to restore the portal. The role normally still exists with the
password in `shared/env`, and that is all the restore needs. If it is gone or
its password no longer matches, recreate just that role from the dump
(`$DUMP` as in step 0 below), before restoring:

```bash
sudo -u postgres bash -c "gunzip -c '$DUMP' | grep -E '^(CREATE|ALTER) ROLE saas_portal[ ;]'"
#   CREATE ROLE saas_portal;
#   ALTER ROLE saas_portal WITH ... LOGIN ... PASSWORD 'SCRAM-SHA-256$...';
# Run those two lines (CREATE only if the role is missing) with
# sudo -u postgres psql -X -d postgres — or skip them and set the password
# that is in shared/env: ALTER ROLE saas_portal PASSWORD '...';
```

#### Restore only `saas_portal` from a nightly cluster dump

Do not replay the whole file: it drops and recreates every database and role
in the cluster, the CRM's included. Instead cut out the `saas_portal` section
— `pg_dumpall` writes one section per database, opening with
`-- Database "<name>" dump`; the `DROP DATABASE` and `DROP`/`CREATE ROLE`
statements all sit in the file's head, outside it — and replay only that. The live database is renamed aside rather than dropped, so
undoing the restore is a rename. The CRM keeps running throughout.

Do it away from 03:15–03:30 (the nightly dump connects to every database,
which blocks the rename) and do not merge to `main` meanwhile (a deploy
migrates and restarts `saas-web`).

```bash
# 0. Pick a dump. Step 1 copies what it needs out of it, so the nightly
#    rotation deleting the file later does not matter.
sudo ls -1t /var/backups/client-manager/
DUMP=/var/backups/client-manager/client-manager-<stamp>.sql.gz
sudo -u postgres gzip -t "$DUMP" && echo ok

# 1. Cut out the saas_portal section, into a directory only postgres reads.
WORK=$(sudo -u postgres mktemp -d /var/lib/postgresql/saas-restore.XXXXXX)
sudo -u postgres bash -s -- "$DUMP" "$WORK/saas_portal.sql" <<'EOF'
set -euo pipefail
gunzip -c "$1" | awk '
  /^-- Database ".*" dump$/ { keep = ($0 == "-- Database \"saas_portal\" dump") }
  /^-- PostgreSQL database cluster dump complete$/ { keep = 0 }
  keep' > "$2"
EOF

# 2. Check the cut: it must be complete, create saas_portal and nothing else,
#    and touch no role.
sudo -u postgres grep -E '^(CREATE|ALTER|DROP) (DATABASE|ROLE)|^\\connect|^-- PostgreSQL database dump complete' "$WORK/saas_portal.sql"
#    Expect exactly these (SET lines only for settings that existed; an
#    `ALTER ROLE ... IN DATABASE saas_portal SET` would be a per-database
#    setting, fine too):
#      CREATE DATABASE saas_portal WITH TEMPLATE = template0 ...;
#      ALTER DATABASE saas_portal OWNER TO saas_portal;
#      \connect saas_portal
#      ALTER DATABASE saas_portal SET ...;
#      \connect saas_portal
#      -- PostgreSQL database dump complete
#    Nothing at all: that dump predates saas_portal; pick another.

# 3. Stop the portal and cut what is still connected to saas_portal — and
#    only to it.
sudo systemctl stop saas-web
sudo -u postgres psql -X -d postgres -c "SELECT pid, usename, pg_terminate_backend(pid)
  FROM pg_stat_activity WHERE datname = 'saas_portal' AND pid <> pg_backend_pid();"

# 4. Move the live database aside: this is the undo.
#    "is being accessed by other users": repeat step 3, then this.
sudo -u postgres psql -X -d postgres -c 'ALTER DATABASE saas_portal RENAME TO saas_portal_pre_restore;'

# 5. Replay the section. Unlike the whole file it creates or drops no role,
#    so ON_ERROR_STOP can be on: any error is real and stops the replay
#    there (then see "Undo"). A few empty `set_config` rows are normal.
sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 -d postgres -f "$WORK/saas_portal.sql"

# 6. Check the data, and that the schema is not behind the code.
sudo -u postgres psql -X -d saas_portal -c 'SELECT username, email, "isAdmin", "isActive" FROM "User" ORDER BY username;'
sudo -u postgres psql -X -d saas_portal -c 'SELECT migration_name FROM _prisma_migrations ORDER BY migration_name;'
ls /srv/saas/migrator/prisma/migrations/
#    A migration in that directory but not in the table was deployed after
#    the dump: apply it now, as remote-deploy.sh does.
( set -a; . /srv/saas/shared/env; set +a
  cd /srv/saas/migrator && node node_modules/prisma/build/index.js migrate deploy )

# 7. Restart and smoke-test (200), then sign in with an account you know.
sudo systemctl start saas-web
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/login

# 8. Once satisfied: drop the old copy (until then the nightly dump carries
#    it too) and the extracted section.
sudo -u postgres psql -X -d postgres -c 'DROP DATABASE saas_portal_pre_restore;'
sudo rm -rf -- "$WORK"
```

**Undo** (any time before step 8's `DROP`): put the old database back.

```bash
sudo systemctl stop saas-web
sudo -u postgres psql -X -d postgres -c "SELECT pg_terminate_backend(pid)
  FROM pg_stat_activity WHERE datname = 'saas_portal' AND pid <> pg_backend_pid();"
sudo -u postgres psql -X -d postgres -c 'DROP DATABASE IF EXISTS saas_portal;'
sudo -u postgres psql -X -d postgres -c 'ALTER DATABASE saas_portal_pre_restore RENAME TO saas_portal;'
sudo systemctl start saas-web
```

From an off-box copy: decrypt it as the CRM's `DEPLOYMENT.md` section 7
shows, put it on the server as
`sudo install -o postgres -g postgres -m 600 <file>.sql.gz /var/lib/postgresql/`,
and use that path as `$DUMP`.

#### Restore from a pre-migration dump

`pre-<sha>.dump` is the database as it was just *before* `<sha>` was deployed,
so its schema is the previous release's. Either roll the code back to that
release as well ("Rollback" above), or stay on the current code and re-run
`migrate deploy` after the restore (step 6 above). Same rename-aside approach,
into an empty database the restore fills:

```bash
ls -1t /srv/saas/shared/backups/
FILE=/srv/saas/shared/backups/pre-<sha>.dump

sudo systemctl stop saas-web
sudo -u postgres psql -X -d postgres -c "SELECT pg_terminate_backend(pid)
  FROM pg_stat_activity WHERE datname = 'saas_portal' AND pid <> pg_backend_pid();"
sudo -u postgres psql -X -d postgres -c 'ALTER DATABASE saas_portal RENAME TO saas_portal_pre_restore;'
sudo -u postgres psql -X -d postgres -c 'CREATE DATABASE saas_portal OWNER saas_portal;'

# As the saas_portal role (DATABASE_URL), so it owns what is created.
# --single-transaction: an error leaves the new database empty, not half-full.
( set -a; . /srv/saas/shared/env; set +a
  pg_restore --no-owner --single-transaction --exit-on-error -d "$DATABASE_URL" "$FILE" )

sudo -u postgres psql -X -d saas_portal -c 'SELECT username, email, "isAdmin", "isActive" FROM "User" ORDER BY username;'
sudo systemctl start saas-web
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/login
# Once satisfied:
sudo -u postgres psql -X -d postgres -c 'DROP DATABASE saas_portal_pre_restore;'
```

Undo is the same as above. A pre-migration dump carries no database-level
settings (`ALTER DATABASE ... SET`); the portal sets none.

Both procedures were rehearsed against Postgres 18 in throwaway containers —
a cluster holding a stand-in CRM database and role next to `saas_portal`, the
CRM left untouched — not on the VPS.
