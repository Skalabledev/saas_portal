import Link from "next/link";

// The one card every unauthenticated page is: sign in, forgot password, reset
// password. Centred on the grid ground the marketing site's hero uses, so the
// otherwise empty page has the same schematic feel.
export function AuthCard({
  eyebrow,
  title,
  intro,
  children,
}: {
  eyebrow: string;
  title: string;
  intro: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid-bg relative -my-[clamp(2.5rem,5vw,4.5rem)] flex min-h-[70vh] items-center justify-center py-20">
      <div className="w-full max-w-[420px] bg-card p-8 shadow-[inset_0_0_0_1px_var(--border)] sm:p-10">
        <p className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
          {eyebrow}
        </p>
        <h1 className="mt-3 font-heading text-[2rem] leading-[1.02] font-bold tracking-tight">
          {title}
        </h1>
        <p className="mt-3 text-[15px] text-muted-foreground">{intro}</p>
        {children}
      </div>
    </div>
  );
}

// The quiet way back to the sign-in form, and between the recovery pages.
export function AuthFootLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <p className="mt-7 text-center">
      <Link
        href={href}
        className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase transition-colors hover:text-accent-tx"
      >
        {children}
      </Link>
    </p>
  );
}
