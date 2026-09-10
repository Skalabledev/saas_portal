import { ToolBoard } from "@/components/launcher/tool-board";
import { Notice } from "@/components/ui/notice";
import { PageHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth-actions";
import { getTools } from "@/lib/tools";

// Reads the session cookie and resolves tool URLs from the environment at
// request time, so there is nothing here worth prerendering.
export const dynamic = "force-dynamic";

export default async function LauncherPage({ searchParams }: PageProps<"/">) {
  // proxy.ts has already turned anonymous traffic away; this is the check that
  // does not depend on the edge gate having run, and the one that reads live
  // grants rather than whatever the cookie was minted with.
  const principal = await requireSession();

  // Only what this user may reach. Hiding a card is not the access control --
  // /go/<tool> and the tools themselves enforce it -- but showing someone a
  // door they cannot open is its own small cruelty.
  const granted = new Set(principal.tools);
  const tools = getTools().filter((tool) => granted.has(tool.id));
  const live = tools.filter((tool) => tool.status === "live").length;

  // A tool bounces people here when it refuses them, so that they land on what
  // they *can* reach instead of a bare 403 in someone else's design.
  const params = await searchParams;
  const deniedId = Array.isArray(params.denied) ? params.denied[0] : params.denied;
  const denied = deniedId
    ? getTools().find((tool) => tool.id === deniedId)
    : undefined;

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow={`Signed in as ${principal.username}`}
        title="Tools"
        description="Every Skalable system behind one door. Pick where you are working."
        action={
          <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
            {live} of {tools.length} live
          </span>
        }
      />

      {denied ? (
        <Notice tone="error" label="No access">
          You are signed in, but your account has not been granted{" "}
          {denied.name}. Ask an administrator if you need it.
        </Notice>
      ) : null}

      {tools.length === 0 ? (
        <div className="flex flex-col gap-1.5 bg-[var(--fill-1)] px-5 py-4 shadow-[inset_2px_0_0_var(--border),inset_0_0_0_1px_var(--border)]">
          <span className="font-mono text-[10.5px] font-semibold tracking-[0.16em] text-subtle uppercase">
            No access yet
          </span>
          <p className="text-[14px] leading-relaxed text-muted-foreground">
            Your account has not been granted any tools. Ask an administrator to
            open one up.
          </p>
        </div>
      ) : (
        <ToolBoard tools={tools} />
      )}

      {/* Sign-out clears the shared cookie across *.skalable.fr, but cannot
          touch a cookie a tool set itself. Saying so is cheaper than the
          support conversation that follows from not saying so. */}
      <div className="flex flex-col gap-1.5 bg-[var(--fill-1)] px-5 py-4 shadow-[inset_2px_0_0_var(--border),inset_0_0_0_1px_var(--border)]">
        <span className="font-mono text-[10.5px] font-semibold tracking-[0.16em] text-subtle uppercase">
          Access
        </span>
        <p className="text-[14px] leading-relaxed text-muted-foreground">
          This sign-in covers every tool listed here. Signing out ends that
          access everywhere — though not a session opened through a
          tool&rsquo;s own login.
        </p>
      </div>
    </div>
  );
}
