import { getTools, type Tool } from "@/lib/tools";

// Where a visitor goes after signing in.
//
// This is the estate's front door, and its whole job is sending people to other
// origins -- which is exactly the shape of an open redirect. So absolute URLs
// are accepted only when their origin is one the portal already knows about,
// and everything else falls back to the launcher.
//
// Matching on `origin` (scheme + host + port) rather than on the hostname is
// deliberate: a hostname test would accept http:// where the registry says
// https://, and would happily match a lookalike port. Comparing whole origins
// against the registry means the check inherits whatever the registry says,
// including in development where a tool may legitimately be http://localhost.

function allowedOrigins(): Set<string> {
  const origins = getTools()
    .map((tool) => tool.url)
    .filter((url): url is string => Boolean(url))
    .map((url) => new URL(url).origin);

  return new Set(origins);
}

/**
 * The safe destination for a `?next=` value.
 *
 * - a same-site absolute path (`/compose`) is returned as-is;
 * - an absolute URL is returned only if its origin is a known tool;
 * - anything else -- protocol-relative `//evil.com`, an unknown origin, a
 *   malformed URL, a `javascript:` payload -- collapses to the launcher.
 */
export function resolveReturnUrl(next: string | undefined | null): string {
  if (!next) return "/";

  // Same-site path. `//` would be protocol-relative, i.e. another host.
  if (next.startsWith("/")) return next.startsWith("//") ? "/" : next;

  let url: URL;
  try {
    url = new URL(next);
  } catch {
    return "/";
  }

  return allowedOrigins().has(url.origin) ? url.toString() : "/";
}

/**
 * The tool a `?next=` points at, when it points at one. Used only to tell the
 * visitor where they are about to be sent -- never to decide whether the
 * redirect is allowed, which is resolveReturnUrl's job.
 */
export function toolForReturnUrl(
  next: string | undefined | null,
): Tool | undefined {
  if (!next) return undefined;

  let origin: string;
  try {
    origin = new URL(next).origin;
  } catch {
    return undefined;
  }

  return getTools().find(
    (tool) => tool.url && new URL(tool.url).origin === origin,
  );
}
