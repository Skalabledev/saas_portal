import { ToolBoard } from "@/components/launcher/tool-board";
import { PageHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth-actions";
import { getTools } from "@/lib/tools";

// Reads the session cookie and resolves tool URLs from the environment at
// request time, so there is nothing here worth prerendering.
export const dynamic = "force-dynamic";

export default async function LauncherPage() {
  // proxy.ts has already turned anonymous traffic away; this is the check that
  // does not depend on the edge gate having run.
  const session = await requireSession();

  const tools = getTools();
  const live = tools.filter((tool) => tool.status === "live").length;

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow={`Signed in as ${session.user}`}
        title="Tools"
        description="Every Skalable system behind one door. Pick where you are working."
        action={
          <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
            {live} of {tools.length} live
          </span>
        }
      />

      <ToolBoard tools={tools} />

      {/* Sign-out here clears the portal session only. Saying so is cheaper
          than the support conversation that follows from not saying so. */}
      <div className="flex flex-col gap-1.5 bg-[var(--fill-1)] px-5 py-4 shadow-[inset_2px_0_0_var(--border),inset_0_0_0_1px_var(--border)]">
        <span className="font-mono text-[10.5px] font-semibold tracking-[0.16em] text-subtle uppercase">
          Access
        </span>
        <p className="text-[14px] leading-relaxed text-muted-foreground">
          Each tool still keeps its own sign-in. Signing out of the portal does
          not end a session you already opened elsewhere.
        </p>
      </div>
    </div>
  );
}
