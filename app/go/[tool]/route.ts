import { notFound, redirect } from "next/navigation";
import type { NextRequest } from "next/server";

import { requireSession } from "@/lib/auth-actions";
import { getTool } from "@/lib/tools";

// Stable short links: /go/clients is bookmarkable and survives a tool moving
// host, because only lib/tools.ts (or an env var) has to change.
//
// proxy.ts already redirects anonymous traffic here to /login, but this checks
// for itself -- the point of these URLs is that they are handed around, so
// they are exactly the ones that must not depend on the edge gate having run.
export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  ctx: RouteContext<"/go/[tool]">,
) {
  const principal = await requireSession();

  const { tool: id } = await ctx.params;
  const tool = getTool(id);

  // A tool that exists but has no URL yet is a 404 rather than a redirect to
  // the launcher: silently landing somewhere else is worse than being told the
  // destination does not exist.
  if (!tool?.url) notFound();

  // Not granted reads as "no such link", deliberately. Distinguishing "exists
  // but you may not" from "does not exist" tells someone probing these URLs
  // which tools are worth attacking, and they cannot act on the difference
  // either way. Grants come from requireSession(), so they are live.
  if (!principal.tools.includes(tool.id)) notFound();

  redirect(tool.url);
}
