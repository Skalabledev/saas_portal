import { ButtonLink } from "@/components/ui/button-link";

export const metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <div className="grid-bg relative -my-[clamp(2.5rem,5vw,4.5rem)] flex min-h-[60vh] items-center py-20">
      <div>
        <p className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
          404
        </p>
        <h1 className="mt-3 font-heading text-[clamp(1.875rem,4.2vw,3.125rem)] leading-[1.02] font-bold tracking-tight">
          No such tool
        </h1>
        <p className="mt-4 max-w-[52ch] text-[15px] text-muted-foreground">
          That short link points at nothing the portal knows about — either the
          tool was renamed, or it has no address configured yet.
        </p>
        <ButtonLink href="/" className="mt-8">
          Back to the launcher
        </ButtonLink>
      </div>
    </div>
  );
}
