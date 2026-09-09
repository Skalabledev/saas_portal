// The catalogue the portal launches. Deliberately a module rather than a table:
// tools are added by deploying one, which is a code change anyway, and a
// database here would mean a second thing to back up for no gain.
//
// Every destination is overridable by environment variable so a tool can be
// pointed at a staging host, or switched on, without a rebuild of this app.
// A tool with no resolved URL still renders -- greyed, unlinked, labelled --
// because a launcher that silently omits half the estate is worse than one
// that admits a tool is not up yet.

export type ToolStatus = "live" | "planned";

export type Tool = {
  /** URL slug. Also the /go/<id> short link, so keep it stable. */
  id: string;
  name: string;
  /** Mono eyebrow above the title. Two or three words, uppercase at render. */
  kind: string;
  description: string;
  /** Resolved destination, or null when the tool is not reachable yet. */
  url: string | null;
  status: ToolStatus;
  /** Bare host for display, e.g. "comm.skalable.fr". */
  host: string | null;
};

type ToolSpec = Omit<Tool, "url" | "status" | "host"> & {
  envVar: string;
  defaultUrl: string | null;
};

const CATALOGUE: ToolSpec[] = [
  {
    id: "clients",
    name: "Clients",
    kind: "CRM",
    description:
      "Client records, follow-ups and the relance pipeline. The book of record for who owes what and when they were last chased.",
    envVar: "TOOL_CLIENTS_URL",
    // client-manager-web.service, fronted by nginx on the same box as this app.
    defaultUrl: "https://clients.skalable.fr",
  },
  {
    id: "communication",
    name: "Communication",
    kind: "Publishing",
    description:
      "Compose and schedule posts across the connected social accounts, and keep the account tokens in one place.",
    envVar: "TOOL_COMMUNICATION_URL",
    defaultUrl: "https://comm.skalable.fr",
  },
  {
    id: "vitrine",
    name: "Vitrine",
    kind: "Public site",
    description:
      "The public skalable.fr site — the design source of truth every tool in this list is styled from.",
    envVar: "TOOL_VITRINE_URL",
    defaultUrl: "https://skalable.fr",
  },
];

/**
 * Only absolute http(s) URLs are accepted, so a typo'd env var fails loudly.
 *
 * An env var that is *present but empty* means "this tool is off" and wins over
 * the built-in default -- that is the documented kill switch for a tool that is
 * down, and the only way to retire one without a deploy. It is distinct from an
 * *absent* var, which means "no opinion, use the default". `|| defaultUrl`
 * cannot tell those apart, because an empty string is falsy.
 */
function resolveUrl(spec: ToolSpec): string | null {
  const raw =
    spec.envVar in process.env
      ? (process.env[spec.envVar] ?? "").trim()
      : spec.defaultUrl;
  if (!raw) return null;

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

/**
 * Read at call time rather than at module load: with `output: standalone` the
 * server process is started by systemd with an EnvironmentFile, and a
 * module-level constant would freeze whatever was set during the CI build.
 */
export function getTools(): Tool[] {
  return CATALOGUE.map((spec) => {
    const url = resolveUrl(spec);
    return {
      id: spec.id,
      name: spec.name,
      kind: spec.kind,
      description: spec.description,
      url,
      status: url ? "live" : "planned",
      host: url ? new URL(url).host : null,
    };
  });
}

export function getTool(id: string): Tool | undefined {
  return getTools().find((tool) => tool.id === id);
}
