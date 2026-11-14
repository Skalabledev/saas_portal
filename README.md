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
to `/etc/saas/env` plus a restart — no rebuild, no deploy:

```bash
sudoedit /etc/saas/env                     # TOOL_CLIENTS_URL=https://...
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
2. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `/etc/saas/env`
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

1. Set `MAIL_ADDRESS` and `MAIL_PASSWORD` in `/etc/saas/env` (or `.env`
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
| Config | `/etc/saas/env` (root:ubuntu 0640, `sudoedit`; "Settings file" below) |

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
# A fresh copy every time: scp -r into an existing directory would nest it
# (~/saas-deploy/deploy/) and the OLD provision.sh would run.
ssh ubuntu@51.68.220.148 'rm -rf ~/saas-deploy'
scp -r deploy ubuntu@51.68.220.148:~/saas-deploy
ssh ubuntu@51.68.220.148

DOMAIN=saas.skalable.fr \
DEPLOY_PUBKEY="$(cat ~/.ssh/communication_deploy.pub)" \
  bash ~/saas-deploy/provision.sh
```

Then fill in `/etc/saas/env` — every `CHANGE_ME` — with `sudoedit
/etc/saas/env`. Generate the AUTH_* block with `npx tsx
scripts/auth-credentials.ts` on your machine and paste it.

`provision.sh` is the only thing that installs `saas-web.service` and the
sudoers rule; a deploy installs neither. Re-run it (copied over as above)
after changing either.

### Settings file

`/etc/saas/env`: read by `saas-web.service` as an `EnvironmentFile`, and
sourced by `remote-deploy.sh` (`set -a; .`) for `pg_dump` and the migration.
`root:ubuntu 0640`, in `/etc/saas` (`root:root 0755`): `ubuntu` — and so the
deploy — reads it, nobody but root writes it. `provision.sh` re-imposes both
on every run, and refuses a link there. Edit it with `sudoedit
/etc/saas/env` (ubuntu's password; the file is written in place, owner and
mode kept), then `sudo systemctl restart saas-web`.

Why not `/srv/saas/shared/env`, where it used to be: systemd reads an
`EnvironmentFile` **as root**, before it drops to `User=ubuntu`. In a
directory `ubuntu` owns, `ubuntu` (any shell as it, the CI deploy key) could
swap the file for a link to any root-only `KEY=value` or INI file — the
off-box backup credentials in `/etc/skalable/` — restart the service, and
read the values back from `/proc/<pid>/environ`. In `/etc/saas` it cannot
choose what systemd reads.

**Moving an existing box over.** In this order:

1. **Merge to `main` first, let the deploy run.** The new `remote-deploy.sh`
   reads `/etc/saas/env` when it exists and the old `/srv/saas/shared/env`
   otherwise (it says so: `note: /etc/saas/env missing, reading ...`), so it
   works on the box as it is.
2. **Then copy `deploy/` over and re-run `provision.sh`** (as in "First-time
   setup": a fresh `~/saas-deploy`, never `/tmp`). Not while a deploy runs.
   **Communication's `provision.sh` must have been re-run with its own move
   to `/etc` first**: `/etc/saas/env` is group `ubuntu`, and only that
   version of `communication-backup.service` hides `/etc/saas` from
   `comm-backup`, which runs with the `ubuntu` group. On its first run since
   the change it:
   - refuses, and installs nothing, if `/srv/saas/shared/env` is a link, a
     hard link or anything but a plain file owned by `ubuntu`;
   - copies it byte for byte into `/etc/saas/env` (read with `ubuntu`'s
     rights, written by root, `root:ubuntu 0640`) and checks the copy;
   - replaces the sudoers rule (below), installs the unit reading
     `/etc/saas/env`, reloads systemd and restarts `saas-web` if it runs;
   - renames the old file to `/srv/saas/shared/env.migrated-<UTC>`, `ubuntu`
     0600: nothing reads it, it is the rollback. It stays `ubuntu`'s, where
     it was: it holds nothing `ubuntu` cannot read in `/etc/saas/env`
     anyway, and putting it back needs no root.

   Re-runs change nothing. A link later planted at the old path is only
   reported: nothing reads it.
3. **Check**, then delete the old copy:

```bash
sudo stat -c '%U:%G %a %n' /etc/saas /etc/saas/env           # root:root 755, root:ubuntu 640
grep '^EnvironmentFile=' /etc/systemd/system/saas-web.service  # /etc/saas/env
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/login   # 200
sudo cat /etc/sudoers.d/saas-deploy; sudo -l -U ubuntu         # restart saas-web only, no status
ls -l /srv/saas/shared/env*                                    # only env.migrated-<UTC>
rm /srv/saas/shared/env.migrated-*                             # once satisfied
```

Rollback (before deleting the `.migrated-` copy): put the file back, and the
previous unit — from the previous commit's `deploy/saas-web.service`, or by
hand:

```bash
mv /srv/saas/shared/env.migrated-<UTC> /srv/saas/shared/env && chmod 600 /srv/saas/shared/env
sudo sed -i 's|^EnvironmentFile=/etc/saas/env$|EnvironmentFile=/srv/saas/shared/env|' /etc/systemd/system/saas-web.service
sudo systemctl daemon-reload && sudo systemctl restart saas-web
sudo rm /etc/saas/env      # or the new remote-deploy.sh keeps reading it rather than the restored file
```

**Sudo rule.** `/etc/sudoers.d/saas-deploy` holds exactly

```
ubuntu ALL=(root) NOPASSWD: /usr/bin/systemctl restart saas-web
```

— what `remote-deploy.sh` runs (`sudo systemctl restart saas-web`), nothing
more. It used to allow `systemctl status saas-web` too, which no deploy uses
and which, run as root, opens a pager a shell is one keystroke away from.
`provision.sh` writes the rule in a root-only temporary directory, checks it
with `visudo -c -f` before it lands, and, when a different rule is there,
shows the diff and saves it to `/root/saas-deploy.bak.<UTC>` (0440, outside
`sudoers.d`, so never live) before replacing it; then `visudo -c` on the
whole configuration. Keep a second SSH session open with `sudo -s` while it
runs. Rollback, from that root shell:

```bash
install -m 440 -o root -g root /root/saas-deploy.bak.<UTC> /etc/sudoers.d/saas-deploy && visudo -c
```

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
same disk, and they predate whatever changed since that deploy. One per sha:
redeploying a sha whose `pre-<sha>.dump` is still there keeps that file — the
first deploy's, taken before its migrations — rather than dumping the
already-migrated database over it, and says so in the deploy log. A dump is
written to `pre-<sha>.dump.partial` and renamed only once `pg_dump` succeeded,
so a failed dump never stands in for a good one. Dumps taken before 0600 was
enforced are 0664, and a kept file keeps its mode; tighten them once with
`chmod 600 /srv/saas/shared/backups/pre-*.dump`.

Both hold every account's email and password hash (scrypt), and the cluster
dump every CRM client's personal data and the roles' SCRAM hashes: handle a
copy like the database itself.

**Roles.** `saas_portal` (the role) is created by hand once (see
`provision.sh`) and is not part of either restore below. A cluster dump does
contain it — in its globals section, with `DROP ROLE IF EXISTS` for *every*
role, `client_manager` included, in front — so never replay the head of a
cluster dump to restore the portal. The role normally still exists with the
password in `/etc/saas/env`, and that is all a restore needs; step 2b below
covers the case where it does not.

#### Before and after either restore

Two things must not run meanwhile. A deploy: do not merge to `main` until you
are done (it migrates and restarts `saas-web`). The CRM's nightly dump: it
connects to every database, which blocks the rename below — pause it.

```bash
sudo systemctl stop client-manager-backup.timer client-manager-backup.service

# The name the live database is moved aside to: unique, so a leftover from an
# earlier attempt is never taken for this one. Keep this shell open: the last
# step and "Undo" use $PRE.
PRE=saas_portal_pre_restore_$(date -u +%Y%m%d_%H%M%S)

# Leftovers from earlier attempts. Normally none; if there are, find out what
# they hold before going on — and never drop one blindly.
sudo -u postgres psql -X -tA -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE 'saas_portal_pre_restore%';"
```

Both procedures, and "Undo", end with
`sudo systemctl start client-manager-backup.timer`. The timer is
`Persistent=true`: if 03:15 went by while it was stopped, the missed dump runs
as soon as it starts again.

#### Restore only `saas_portal` from a nightly cluster dump

Do not replay the whole file: it drops and recreates every database and role
in the cluster, the CRM's included. Instead cut out the `saas_portal` section
— `pg_dumpall` writes one section per database, opening with
`-- Database "<name>" dump` — and replay only that. With `--clean`, every
`DROP`/`CREATE ROLE` and the `DROP DATABASE` of every ordinary database sit in
the file's head, outside any section; only `template1` and `postgres` carry a
`DROP DATABASE` inside their own sections, and neither is the one cut out.
The live database is renamed aside rather than dropped, so undoing the restore
is a rename. The CRM keeps running throughout.

```bash
# 0. A private working directory (only postgres reads it: what goes in holds
#    every password hash), then pick a dump. Step 1 copies what it needs out
#    of it, so the nightly rotation deleting the file later does not matter.
WORK=$(sudo -u postgres mktemp -d /var/lib/postgresql/saas-restore.XXXXXX)
sudo ls -1t /var/backups/client-manager/
DUMP=/var/backups/client-manager/client-manager-<stamp>.sql.gz
sudo -u postgres gzip -t "$DUMP" && echo ok

# 1. Cut out the saas_portal section. Lines inside COPY data are skipped when
#    looking for section headers, so a row that happens to read like one
#    cannot move the cut.
sudo -u postgres bash -s -- "$DUMP" "$WORK/saas_portal.sql" <<'EOF'
set -euo pipefail
gunzip -c "$1" | awk '
  !c && /^-- Database ".*" dump$/ { keep = ($0 == "-- Database \"saas_portal\" dump") }
  !c && /^-- PostgreSQL database cluster dump complete$/ { keep = 0 }
  keep { print }
  !c && /^COPY .* FROM stdin;$/ { c = 1; next }
  c && /^\\\.$/ { c = 0 }' > "$2"
EOF

# 2. Check the cut: one complete section, which creates saas_portal and
#    nothing else, and creates or drops no role.
sudo -u postgres bash -s -- "$WORK/saas_portal.sql" <<'EOF'
f=$1; ok=1
grep -E '^(CREATE|ALTER|DROP) (DATABASE|ROLE)|^\\connect' "$f"
key=$(awk 'NF && !/^--/ { if ($1 == "\\restrict") print $2; exit }' "$f")
[ -n "$key" ] || { echo "FAIL: the section does not open with \\restrict"; ok=; }
last=$(awk 'NF && !/^--/ { l = $0 } END { print l }' "$f")
[ -n "$key" ] && [ "$last" = "\\unrestrict $key" ] || { echo "FAIL: the section does not close with its \\unrestrict"; ok=; }
[ "$(grep -c '^-- PostgreSQL database dump complete$' "$f")" = 1 ] || { echo "FAIL: not exactly one 'dump complete' line"; ok=; }
[ "$(grep -c '^CREATE DATABASE ' "$f")" = 1 ] || { echo "FAIL: not exactly one CREATE DATABASE"; ok=; }
grep -qE '^(CREATE|DROP) ROLE |^DROP DATABASE ' "$f" && { echo "FAIL: role or DROP DATABASE statement in the cut"; ok=; }
grep -E '^\\connect' "$f" | grep -qvx '\\connect saas_portal' && { echo "FAIL: connects to another database"; ok=; }
[ -n "$ok" ] && echo "section OK" || echo "STOP: do not replay this file"
EOF
#    Expect "section OK", after these lines:
#      CREATE DATABASE saas_portal WITH TEMPLATE = template0 ...;
#      ALTER DATABASE saas_portal OWNER TO saas_portal;
#      \connect saas_portal
#    and, only if the database had settings of its own, also
#      ALTER DATABASE saas_portal SET ...;      (or ALTER ROLE ... IN DATABASE saas_portal SET ...)
#      \connect saas_portal
#    Empty output and FAILs: that dump predates saas_portal; pick another.

# 2b. Only if the role saas_portal is missing or its password no longer
#     matches /etc/saas/env: take just its lines from the same dump. Through a
#     file in $WORK, so the hash never lands in a shell history.
sudo -u postgres bash -s -- "$DUMP" "$WORK/role.sql" <<'EOF'
gunzip -c "$1" | grep -E '^(CREATE ROLE saas_portal;|ALTER ROLE saas_portal WITH )' > "$2"
EOF
sudo -u postgres cut -c1-60 "$WORK/role.sql"
#     Expect two lines, CREATE ROLE saas_portal; and ALTER ROLE saas_portal
#     WITH ... PASSWORD .... (A broader grep for "ROLE saas_portal" also
#     finds ALTER ROLE ... SET and ALTER ROLE ... IN DATABASE ... SET lines:
#     those are settings, the section replays its own.) The CREATE fails
#     harmlessly if the role exists; the ALTER resets the password to the
#     dump's, which must be the one in /etc/saas/env.
sudo -u postgres psql -X -d postgres -f "$WORK/role.sql"
#     Or keep the role and give it the password from /etc/saas/env: run
#     `sudo -u postgres psql -X -d postgres`, then `\password saas_portal`.

# 3. Stop the portal and cut what is still connected to saas_portal — and
#    only to it.
sudo systemctl stop saas-web
sudo -u postgres psql -X -d postgres -c "SELECT pid, usename, pg_terminate_backend(pid)
  FROM pg_stat_activity WHERE datname = 'saas_portal' AND pid <> pg_backend_pid();"

# 4. Move the live database aside to $PRE (that is the undo), then replay the
#    section. Chained: the rename fails, and nothing else runs, if $PRE is
#    empty or already exists, or if someone is still connected ("is being
#    accessed by other users": repeat step 3, then this). The section creates
#    and drops no role, so ON_ERROR_STOP can be on: any error is real and
#    stops the replay there (then see "Undo"). A few empty `set_config` rows
#    are normal.
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres -c "ALTER DATABASE saas_portal RENAME TO \"$PRE\";" \
  && sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 -d postgres -f "$WORK/saas_portal.sql"

# 5. Check the data, and that the schema is not behind the code.
sudo -u postgres psql -X -d saas_portal -c 'SELECT username, email, "isAdmin", "isActive" FROM "User" ORDER BY username;'
sudo -u postgres psql -X -d saas_portal -c 'SELECT migration_name FROM _prisma_migrations ORDER BY migration_name;'
ls /srv/saas/migrator/prisma/migrations/
#    A migration in that directory but not in the table was deployed after
#    the dump: apply it now, as remote-deploy.sh does.
( set -a; . /etc/saas/env; set +a
  cd /srv/saas/migrator && node node_modules/prisma/build/index.js migrate deploy )

# 6. Restart and smoke-test (200), then sign in with an account you know.
sudo systemctl start saas-web
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/login

# 7. Once satisfied: drop the old copy (as long as it exists, the nightly
#    dump carries it too), delete the working directory — clear-text hashes,
#    and the decrypted dump if it came from off the box — and turn the
#    nightly dump back on.
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE \"$PRE\";"
sudo -u postgres find /var/lib/postgresql -maxdepth 1 -name 'saas-restore.*' -exec rm -rf -- {} +
sudo systemctl start client-manager-backup.timer
```

**Undo** (any time before step 7's `DROP`): put the old database back. It
acts only if `$PRE` names a database that exists; lost the shell, set `PRE`
again from the leftover list in "Before and after".

```bash
if sudo -u postgres psql -X -tA -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '$PRE';" | grep -qx 1; then
  sudo systemctl stop saas-web
  sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres -c 'DROP DATABASE IF EXISTS saas_portal WITH (FORCE);' \
    && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres -c "ALTER DATABASE \"$PRE\" RENAME TO saas_portal;" \
    && sudo systemctl start saas-web
else
  echo "no database named '$PRE': nothing undone"
fi
sudo -u postgres find /var/lib/postgresql -maxdepth 1 -name 'saas-restore.*' -exec rm -rf -- {} +
sudo systemctl start client-manager-backup.timer
```

From an off-box copy: decrypt it as the CRM's `DEPLOYMENT.md` section 7
shows, copy it to the server, and after step 0's `mktemp` put it in the
working directory instead of picking a local dump — so step 7 deletes it:

```bash
sudo install -o postgres -g postgres -m 600 ~/client-manager-<stamp>.sql.gz "$WORK/"
rm -- ~/client-manager-<stamp>.sql.gz          # and the copy where you decrypted it
DUMP=$WORK/client-manager-<stamp>.sql.gz
```

#### Restore from a pre-migration dump

`pre-<sha>.dump` is the database as it was just *before* `<sha>` was deployed,
so its schema is the previous release's. Either roll the code back to that
release as well ("Rollback" above), or stay on the current code and re-run
`migrate deploy` after the restore (step 5 above). First "Before and after"
(which sets `$PRE`); the same rename-aside approach follows, into an empty
database the restore fills. If the role is missing, recreate it first (step
2b above, from a cluster dump).

```bash
ls -1t /srv/saas/shared/backups/
FILE=/srv/saas/shared/backups/pre-<sha>.dump

sudo systemctl stop saas-web
sudo -u postgres psql -X -d postgres -c "SELECT pid, usename, pg_terminate_backend(pid)
  FROM pg_stat_activity WHERE datname = 'saas_portal' AND pid <> pg_backend_pid();"

# Chained as in step 4 above. pg_restore runs as the saas_portal role
# (DATABASE_URL), so it owns what is created; --single-transaction: an error
# leaves the new database empty, not half-full (then see "Undo").
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres -c "ALTER DATABASE saas_portal RENAME TO \"$PRE\";" \
  && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres -c 'CREATE DATABASE saas_portal OWNER saas_portal;' \
  && ( set -a; . /etc/saas/env; set +a
       pg_restore --no-owner --single-transaction --exit-on-error -d "$DATABASE_URL" "$FILE" )

sudo -u postgres psql -X -d saas_portal -c 'SELECT username, email, "isAdmin", "isActive" FROM "User" ORDER BY username;'
sudo systemctl start saas-web
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/login

# Once satisfied:
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE \"$PRE\";"
sudo systemctl start client-manager-backup.timer
```

"Undo" above works the same here. A pre-migration dump carries no
database-level settings (`ALTER DATABASE ... SET`); the portal sets none.

Both procedures were rehearsed against Postgres 18 in throwaway containers —
a cluster holding a stand-in CRM database and role next to `saas_portal`, the
CRM left untouched, a leftover `saas_portal_pre_restore_*` database present,
and a COPY row in each database that reads like a section header — not on the
VPS.
