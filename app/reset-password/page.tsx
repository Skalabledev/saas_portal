import { resetPassword } from "@/lib/auth-actions";
import { lookupPasswordReset } from "@/lib/password-reset";
import { AuthCard, AuthFootLink } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";

// Reads search params and the database, and must never be cached.
export const dynamic = "force-dynamic";

export const metadata = { title: "Reset password" };

// The one error with a fixed code; the rest arrive as text from the action,
// the way /users does it, because they are the password rule's own words.
const EXPIRED =
  "That link is no longer valid: it has expired, been used, or been replaced by a newer request. Ask for a new one.";

// Unauthenticated by design -- proxy.ts lets /reset-password through. The
// token in the URL is the credential here, and it is checked twice: once now,
// to decide whether to show a form at all, and again when the form is
// submitted, which is the check that counts.
export default async function ResetPasswordPage({
  searchParams,
}: PageProps<"/reset-password">) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;

  const token = one(params.token) ?? "";
  const errorParam = one(params.error) ?? "";

  const target = token ? await lookupPasswordReset(token) : null;

  if (!target) {
    return (
      <AuthCard
        eyebrow="Recovery"
        title="Reset password"
        intro="This page is reached from the link in a password-recovery email."
      >
        <Notice tone="error" label="Rejected" className="mt-7">
          {EXPIRED}
        </Notice>
        <AuthFootLink href="/forgot-password">Request a new link</AuthFootLink>
      </AuthCard>
    );
  }

  const error = errorParam === "expired" ? EXPIRED : errorParam || undefined;

  return (
    <AuthCard
      eyebrow="Recovery"
      title="Reset password"
      intro={
        <>
          Choose a new password for{" "}
          <span className="text-foreground">{target.username}</span>.
        </>
      }
    >
      {error ? (
        <Notice tone="error" label="Rejected" className="mt-7">
          {error}
        </Notice>
      ) : null}

      <form action={resetPassword} className="mt-8 flex flex-col gap-6">
        <input type="hidden" name="token" value={token} />
        {/* Lets a password manager file the new password under the right
            account, though nothing submits it. */}
        <input
          type="hidden"
          name="username"
          value={target.username}
          autoComplete="username"
        />

        <Field label="New password" hint="At least 12 characters.">
          <Input
            name="password"
            type="password"
            autoComplete="new-password"
            autoFocus
            required
            minLength={12}
          />
        </Field>

        <Field label="Confirm password">
          <Input
            name="confirm"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
          />
        </Field>

        <Button type="submit" className="mt-1 w-full">
          Set the password
        </Button>

        <p className="text-[13px] text-muted-foreground">
          Sessions already signed in stay signed in until they expire.
        </p>
      </form>

      <AuthFootLink href="/login">Back to sign in</AuthFootLink>
    </AuthCard>
  );
}
