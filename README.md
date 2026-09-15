# Skalable Portal

The launcher behind **saas.skalable.fr**: one login, then a board of every
Skalable tool with a link into each one.

It owns one thing: the user table — who may sign in, which tools they reach,
and the email that vouches for them for Google sign-in and password recovery.
Everything else is deliberately stateless: the tool list is `lib/tools.ts`,
the session is a signed cookie, and there is no uploads directory. That one
Postgres database is small enough that `remote-deploy.sh` dumps it before every
migration (`/srv/saas/shared/backups`, last ten kept); see "Users and
permissions".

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
