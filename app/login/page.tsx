import { redirect } from "next/navigation";
import { cookies } from "next/headers";

import { login } from "@/lib/auth-actions";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";
import { resolveReturnUrl, toolForReturnUrl } from "@/lib/return-url";
import { currentPrincipal } from "@/lib/users";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";

// Reads cookies and search params, and must never be cached.
export const dynamic = "force-dynamic";

export const metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  invalid: "Incorrect username or password.",
  throttled: "Too many attempts. Wait a few minutes and try again.",
  // requireSession() clears the cookie and sends people here when the account
  // behind a still-valid session has been disabled or removed.
  revoked: "That account is no longer active. Ask an administrator.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;

  const error = ERRORS[one(params.error) ?? ""];
  const username = one(params.u) ?? "";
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

  return (
    // The grid overlay gives the otherwise empty page the same schematic ground
    // as the marketing site's hero.
    <div className="grid-bg relative -my-[clamp(2.5rem,5vw,4.5rem)] flex min-h-[70vh] items-center justify-center py-20">
      <div className="w-full max-w-[420px] bg-card p-8 shadow-[inset_0_0_0_1px_var(--border)] sm:p-10">
        <p className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
          Restricted
        </p>
        <h1 className="mt-3 font-heading text-[2rem] leading-[1.02] font-bold tracking-tight">
          Sign in
        </h1>
        <p className="mt-3 text-[15px] text-muted-foreground">
          {destination ? (
            <>
              Sign in to continue to{" "}
              <span className="text-foreground">{destination.name}</span>.
            </>
          ) : (
            "One door to every Skalable tool. Past here are live client and publishing systems."
          )}
        </p>

        {/* Naming the host you are about to be handed to, not just the tool.
            The visitor arrived here by being redirected off another site, so
            showing where they end up is worth four words of chrome. */}
        {destination?.host ? (
          <p className="mt-2 font-mono text-[10.5px] tracking-[0.14em] text-subtle uppercase">
            {destination.host}
          </p>
        ) : null}

        {error ? (
          <Notice tone="error" label="Rejected" className="mt-7">
            {error}
          </Notice>
        ) : null}

        <form action={login} className="mt-8 flex flex-col gap-6">
          <input type="hidden" name="next" value={next} />

          <Field label="Username">
            <Input
              name="username"
              defaultValue={username}
              autoComplete="username"
              autoFocus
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
      </div>
    </div>
  );
}
