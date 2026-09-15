import { requestPasswordReset } from "@/lib/auth-actions";
import { passwordRecoveryEnabled } from "@/lib/password-reset";
import { AuthCard, AuthFootLink } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";

// Reads search params and the environment, and must never be cached.
export const dynamic = "force-dynamic";

export const metadata = { title: "Forgot password" };

const ERRORS: Record<string, string> = {
  throttled: "Too many requests. Wait a few minutes and try again.",
  off: "Password recovery is not set up on this portal. Ask an administrator to reset your password.",
};

// Unauthenticated by design -- proxy.ts lets /forgot-password through. There
// is nothing to protect here: the form only ever sends mail to an address
// already on file.
export default async function ForgotPasswordPage({
  searchParams,
}: PageProps<"/forgot-password">) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;

  const sent = one(params.sent) === "1";
  const enabled = passwordRecoveryEnabled();
  const error = ERRORS[one(params.error) ?? ""] ?? (enabled ? undefined : ERRORS.off);

  return (
    <AuthCard
      eyebrow="Recovery"
      title="Forgot password"
      intro="Enter your username or email. If an account with an email on file matches, a link to choose a new password is on its way."
    >
      {/* One message whether or not anything matched. Saying "no such
          account" here would turn this form into a username directory. */}
      {sent ? (
        <Notice tone="success" label="Sent" className="mt-7">
          If there is an account for that, an email with a link is on its way.
          The link works once, for an hour. Check the spam folder before
          asking again.
        </Notice>
      ) : null}

      {error ? (
        <Notice tone="error" label="Rejected" className="mt-7">
          {error}
        </Notice>
      ) : null}

      {enabled ? (
        <form action={requestPasswordReset} className="mt-8 flex flex-col gap-6">
          <Field label="Username or email">
            <Input
              name="identifier"
              autoComplete="username"
              autoFocus
              required
              maxLength={254}
            />
          </Field>

          <Button type="submit" className="mt-1 w-full">
            Send the link
          </Button>
        </form>
      ) : null}

      <AuthFootLink href="/login">Back to sign in</AuthFootLink>
    </AuthCard>
  );
}
