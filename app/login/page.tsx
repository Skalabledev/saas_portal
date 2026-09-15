import { redirect } from "next/navigation";
import { cookies } from "next/headers";

import { login } from "@/lib/auth-actions";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";
import { googleSignInEnabled } from "@/lib/google-auth";
import { passwordRecoveryEnabled } from "@/lib/password-reset";
import { resolveReturnUrl, toolForReturnUrl } from "@/lib/return-url";
import { currentPrincipal } from "@/lib/users";
import { AuthCard, AuthFootLink } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { ButtonAnchor } from "@/components/ui/button-link";
import { Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";

// Reads cookies and search params, and must never be cached.
export const dynamic = "force-dynamic";

export const metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  invalid: "Incorrect email or password.",
  throttled: "Too many attempts. Wait a few minutes and try again.",
  // From app/auth/google/*. Only "not allowed" names a cause the visitor can
  // recognise -- it is them, on the wrong account. The rest is one message:
  // the detail is in the server log, and repeating it here helps nobody.
  google_not_allowed:
    "No account here uses that Google address. Try another account, sign in with the password, or ask an administrator to add it to yours.",
  google_cancelled: "Google sign-in was cancelled.",
  google_state:
    "The Google sign-in took too long, or did not start here. Try again.",
  google: "Google sign-in failed. Try again, or sign in with the password.",
  google_off: "Google sign-in is not set up on this portal.",
  // requireSession() clears the cookie and sends people here when the account
  // behind a still-valid session has been disabled or removed.
  revoked: "That account is no longer active. Ask an administrator.",
};

const NOTICES: Record<string, string> = {
  // From /reset-password, once the new password is in.
  done: "Password changed. Sign in with the new one.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;

  const error = ERRORS[one(params.error) ?? ""];
  const notice = NOTICES[one(params.reset) ?? ""];
  const identifier = one(params.u) ?? "";
  const next = one(params.next) ?? "";

  // Already signed in? Go straight where they were headed. This is the case
  // that makes the second tool open without a prompt: it bounces the visitor
  // here, the cookie is already good, and they are sent back before the form
  // ever renders. A tool that keeps bouncing despite a valid session is
  // misconfigured, and its own loop guard stops that after one round trip.
  //
  // The principal is re-checked, not just the signature. A user disabled while
  // signed in still holds a perfectly valid cookie; trusting it here would
  // redirect them to a page that bounces them straight back, forever.
  const store = await cookies();
  const session = verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (session && (await currentPrincipal(session.user))) {
    redirect(resolveReturnUrl(next));
  }

  const destination = toolForReturnUrl(next);
  const google = googleSignInEnabled();
  const googleHref = `/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  const recovery = passwordRecoveryEnabled();

  return (
    <AuthCard
      eyebrow="Restricted"
      title="Sign in"
      intro={
        destination ? (
          <>
            Sign in to continue to{" "}
            <span className="text-foreground">{destination.name}</span>.
          </>
        ) : (
          "One door to every Skalable tool. Past here are live client and publishing systems."
        )
      }
    >
      {/* Naming the host you are about to be handed to, not just the tool.
          The visitor arrived here by being redirected off another site, so
          showing where they end up is worth four words of chrome. */}
      {destination?.host ? (
        <p className="mt-2 font-mono text-[10.5px] tracking-[0.14em] text-subtle uppercase">
          {destination.host}
        </p>
      ) : null}

      {notice ? (
        <Notice tone="success" label="Done" className="mt-7">
          {notice}
        </Notice>
      ) : null}

      {error ? (
        <Notice tone="error" label="Rejected" className="mt-7">
          {error}
        </Notice>
      ) : null}

      {/* Google first when it is on: it is the sign-in that names a person
          rather than a shared password, and the one the operator set up on
          purpose. A plain anchor, not a form -- the target is another
          origin, and ButtonAnchor exists for exactly that. */}
      {google ? (
        <>
          <ButtonAnchor href={googleHref} variant="ghost" className="mt-8 w-full">
            <GoogleMark />
            Continue with Google
          </ButtonAnchor>
          <div className="mt-6 flex items-center gap-4">
            <span className="h-px flex-1 bg-border" />
            <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
              or with the password
            </span>
            <span className="h-px flex-1 bg-border" />
          </div>
        </>
      ) : null}

      <form action={login} className={google ? "mt-6 flex flex-col gap-6" : "mt-8 flex flex-col gap-6"}>
        <input type="hidden" name="next" value={next} />

        {/* Labelled "Email", and that is what people should type -- but a
            username is accepted too, because the break-glass admin has only
            AUTH_USERNAME and an account can exist without an address. So the
            input is type="text", not type="email": the browser would refuse
            a username before the server ever saw it. autoComplete stays
            "username" -- that is the token password managers key the saved
            login on, whatever the field is called. */}
        <Field label="Email">
          <Input
            name="identifier"
            defaultValue={identifier}
            autoComplete="username"
            inputMode="email"
            spellCheck={false}
            autoFocus={!google}
            required
          />
        </Field>

        <Field label="Password">
          <Input
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </Field>

        <Button type="submit" className="mt-1 w-full">
          Sign in
        </Button>
      </form>

      {/* Only when there is a mailbox to send from: a link to a form that
          can only say "not set up" is a worse experience than no link. */}
      {recovery ? (
        <AuthFootLink href="/forgot-password">Forgot your password?</AuthFootLink>
      ) : null}
    </AuthCard>
  );
}

// Google's four-colour "G", per their sign-in branding guidelines: the mark
// itself is never recoloured, whatever the theme.
function GoogleMark() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.87c2.27-2.09 3.55-5.17 3.55-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.94-2.91l-3.87-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.2 7.2 0 0 1 4.89 12c0-.8.14-1.57.38-2.29V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}
