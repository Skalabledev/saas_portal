import { cn } from "@/lib/cn";
import type { Tool } from "@/lib/tools";

// The launcher. Structure is the design system's hairline grid: a 1px gap over
// a border-coloured ground, so the rules between cells ARE the gaps -- no
// borders on the cells, no drop shadows separating them, no rounded corners.
//
// cn() joins rather than merges here (no tailwind-merge), so each group of
// classes below owns its own properties: CELL owns layout and motion, and the
// live/planned split owns colour and interactivity. Nothing is passed in
// through className.

const CELL =
  "group/tool relative flex min-h-[232px] flex-col bg-background p-7 outline-none";

// The physical nudge from the design system: a translate with a slight tilt,
// never a scale. Rotating a grid cell lets the border-coloured ground show at
// its edges, which is what sells the lift.
const LIVE =
  "cursor-pointer transition-[transform,background-color,box-shadow] duration-200 ease-[var(--ease)] hover:z-10 hover:-translate-y-[4px] hover:translate-x-[2px] hover:rotate-[-0.5deg] hover:bg-card hover:shadow-[-4px_8px_22px_-10px_rgb(0_0_0_/_55%)] focus-visible:z-10 focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring/30 motion-reduce:transform-none motion-reduce:transition-none";

const PLANNED = "cursor-default";

function StatusTag({ status }: { status: Tool["status"] }) {
  const live = status === "live";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold tracking-[0.14em] whitespace-nowrap uppercase",
        live ? "text-success" : "text-subtle",
      )}
    >
      <span
        className={cn("size-[6px] shrink-0", live ? "bg-success" : "bg-subtle")}
        aria-hidden
      />
      {live ? "Live" : "Planned"}
    </span>
  );
}

function Arrow() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-3.5 transition-transform duration-200 ease-[var(--ease)] group-hover/tool:translate-x-1 motion-reduce:transition-none"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

function ToolBody({ tool }: { tool: Tool }) {
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
          {tool.kind}
        </span>
        <StatusTag status={tool.status} />
      </div>

      <h2 className="mt-5 font-heading text-[clamp(21px,2.1vw,28px)] leading-[1.1] font-bold tracking-tight transition-colors duration-150 group-hover/tool:text-accent-tx">
        {tool.name}
      </h2>

      <p className="mt-3 flex-1 text-[15px] leading-relaxed text-muted-foreground">
        {tool.description}
      </p>

      <div className="mt-7 flex items-center justify-between gap-4 border-t pt-4">
        <span className="truncate font-mono text-[10.5px] tracking-[0.14em] text-subtle uppercase">
          {tool.host ?? "Not deployed"}
        </span>
        {tool.url ? (
          <span className="inline-flex shrink-0 items-center gap-2 font-mono text-[11px] tracking-[0.1em] text-foreground uppercase">
            Open
            <Arrow />
          </span>
        ) : null}
      </div>
    </>
  );
}

export function ToolBoard({ tools }: { tools: Tool[] }) {
  return (
    // The 1px ring stands in for an outer border: an inset ring does not
    // participate in layout, so the hairlines stay exactly 1px wide.
    <div className="grid gap-px bg-border shadow-[0_0_0_1px_var(--border)] sm:grid-cols-2 lg:grid-cols-3">
      {tools.map((tool, i) => {
        // 70ms stagger, the system's entrance cadence. `.reveal` is
        // scroll-driven CSS and already no-ops under prefers-reduced-motion.
        const style = { animationDelay: `${i * 70}ms` };

        return tool.url ? (
          // A document navigation, not next/link: every destination is another
          // origin, so there is nothing for the client router to prefetch.
          // /go/<id> rather than the raw URL keeps the short link canonical and
          // re-checks the session on the way out.
          <a
            key={tool.id}
            href={`/go/${tool.id}`}
            className={cn("reveal", CELL, LIVE)}
            style={style}
          >
            <span
              aria-hidden
              className="absolute top-0 left-0 h-full w-[2px] origin-top scale-y-0 bg-primary transition-transform duration-[280ms] ease-[var(--ease)] group-hover/tool:scale-y-100 group-focus-visible/tool:scale-y-100 motion-reduce:transition-none"
            />
            <ToolBody tool={tool} />
          </a>
        ) : (
          <div
            key={tool.id}
            className={cn("reveal", CELL, PLANNED)}
            style={style}
          >
            <ToolBody tool={tool} />
          </div>
        );
      })}
    </div>
  );
}
