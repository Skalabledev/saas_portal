"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  createSessionToken,
  sessionCookieOptions,
  verifySessionToken,
} from "@/lib/auth";
import { sendMail } from "@/lib/mail";
import {
  RESET_PATH,
  beginPasswordReset,
  completePasswordReset,
  passwordRecoveryEnabled,
  resetEmail,
  resetLink,
} from "@/lib/password-reset";
import { resolveReturnUrl } from "@/lib/return-url";
import {
  authenticate,
  currentPrincipal,
  passwordProblem,
  type Principal,
} from "@/lib/users";

// Per-process, in-memory throttle. Next may run several workers, so this is a
// speed bump rather than a guarantee -- enough to make online guessing of a
// long random password hopeless, not a substitute for a real rate limiter.
const attempts = new Map<string, { count: number; first: number }>();
const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 10;

function throttled(key: string, max = MAX_ATTEMPTS): boolean {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || now - rec.first > WINDOW_MS) {
    attempts.set(key, { count: 1, first: now });
    return false;
  }
  rec.count += 1;
  return rec.count > max;
}

export async function login(formData: FormData) {
  // An email address or a username; lib/users.ts authenticate() tells them
  // apart. The form asks for the email, but see identifierLookup for why a
  // username still has to work.
  const user = String(formData.get("identifier") ?? "");
  const password = String(formData.get("password") ?? "");
  const next = String(formData.get("next") ?? "");

  // Same-site paths, plus absolute URLs at origins the tool registry knows --
  // the tools redirect here when a visitor arrives without a session, and have
  // to be able to say where to send them back to. Everything else collapses to
  // the launcher; see lib/return-url.ts for why the check is on whole origins.
  const safeNext = resolveReturnUrl(next);

  if (throttled("login")) {
    redirect(`/login?error=throttled${next ? `&next=${encodeURIComponent(next)}` : ""}`);
  }

  const principal = await authenticate(user, password);

  if (!principal) {
    // Blunt the timing difference between "no such user", "wrong password" and
    // "deactivated", and slow down scripted guessing. lib/users.ts already
    // spends a scrypt hash on a missing user for the same reason.
    await new Promise((r) => setTimeout(r, 400));
    redirect(
      `/login?error=invalid&u=${encodeURIComponent(user)}${
        next ? `&next=${encodeURIComponent(next)}` : ""
      }`,
    );
  }

  attempts.delete("login");

  const store = await cookies();
  store.set(
    SESSION_COOKIE,
    createSessionToken({
      user: principal.username,
      tools: principal.tools,
      admin: principal.isAdmin,
    }),
    { ...sessionCookieOptions(), maxAge: SESSION_MAX_AGE },
  );

  redirect(safeNext);
}

// --- password recovery -------------------------------------------------------

// The request form is unauthenticated and makes the server send mail, so it
// gets a tighter budget than the login: a few per address, and a cap on the
// total so a scripted run cannot turn the estate's mailbox into a spam source.
const RESET_PER_IDENTIFIER = 3;
const RESET_TOTAL = 20;

export async function requestPasswordReset(formData: FormData) {
  const identifier = String(formData.get("identifier") ?? "");

  // The page hides the form in this state, so this is a stale tab or a
  // hand-built request. Say why rather than pretending to send.
  if (!passwordRecoveryEnabled()) redirect("/forgot-password?error=off");

  const key = identifier.trim().toLowerCase();
  if (throttled("reset", RESET_TOTAL) || throttled(`reset:${key}`, RESET_PER_IDENTIFIER)) {
    redirect("/forgot-password?error=throttled");
  }

  const reset = await beginPasswordReset(identifier);

  // The response is the same whether or not an account matched -- the page
  // says "if there is an account, mail is on its way" -- and the send happens
  // after the response goes out, so a matched account does not take an SMTP
  // round trip longer than an unmatched one. Delivery failures land in the
  // server log; telling the visitor would tell them the account exists.
  if (reset) {
    const link = resetLink(reset.token);
    if (link) {
      after(async () => {
        try {
          await sendMail({
            to: reset.email,
            ...resetEmail({ username: reset.username, link }),
          });
        } catch (error) {
          console.error(
            `password reset: could not email ${reset.username}:`,
            error instanceof Error ? error.message : error,
          );
        }
      });
    }
  }

  redirect("/forgot-password?sent=1");
}

export async function resetPassword(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  const back = (error: string): never =>
    redirect(
      `${RESET_PATH}?token=${encodeURIComponent(token)}&error=${encodeURIComponent(error)}`,
    );

  // Same rule as an admin setting it in /users, from the same place.
  const problem = passwordProblem(password);
  if (problem) back(problem);
  if (password !== confirm) back("The two passwords do not match.");

  // The page already checked the token when it rendered the form, but that
  // was then: it may have expired, been replaced by a newer request, or been
  // used from another tab since. This is the check that counts.
  if (!(await completePasswordReset(token, password))) {
    redirect(`${RESET_PATH}?error=expired`);
  }

  redirect("/login?reset=done");
}

export async function logout() {
  const store = await cookies();
  // Delete with the same attributes it was set with. A Domain-scoped cookie is
  // not cleared by a plain delete(name), which would leave the session live on
  // every other *.skalable.fr host.
  store.set(SESSION_COOKIE, "", {
    ...sessionCookieOptions(),
    maxAge: 0,
  });
  redirect("/login");
}

/**
 * Authorisation check for use inside pages, route handlers and actions.
 * proxy.ts already redirects unauthenticated traffic, but it is a network-edge
 * gate: anything that matters should verify for itself rather than trust it.
 *
 * The grants come from the database, not from the cookie. The cookie says what
 * was true when it was minted; deactivating a user or taking a tool away should
 * bite on the next request here, not in seven days. (The tools cannot do this --
 * they have no database -- so their view is the token's. See README, "Revoking
 * access".)
 */
export async function requireSession(): Promise<Principal> {
  const store = await cookies();
  const session = verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!session) redirect("/login");

  const principal = await currentPrincipal(session.user);
  // Signed in as somebody who has since been deleted or disabled.
  //
  // Note what is NOT happening here: the stale cookie is not cleared. Most
  // callers of this are Server Components, and cookies().set() throws during a
  // render -- only actions and route handlers may set them. Clearing here made
  // the launcher return 500 while /go/<tool> worked, which is a confusing way
  // to find that out.
  //
  // Leaving the cookie is safe because nothing trusts it on its own: the login
  // page re-checks the principal too, so a revoked user gets the form rather
  // than being bounced straight back here. Signing in again overwrites it.
  if (!principal) redirect("/login?error=revoked");

  return principal;
}

/** For pages and actions that manage users. */
export async function requireAdmin(): Promise<Principal> {
  const principal = await requireSession();
  if (!principal.isAdmin) redirect("/");
  return principal;
}
