// Guards the one place the portal can be turned into an open redirect.
//
//   npx tsx scripts/test-return-url.ts
//
// Run in CI. This is a plain assertion script rather than a test framework:
// the app has no test dependency and one file does not justify adding one.

import { resolveReturnUrl, toolForReturnUrl } from "../lib/return-url";

// getTools() reads the environment at call time, so pin it here rather than
// depending on whatever the shell happens to carry.
process.env.TOOL_CLIENTS_URL = "https://clients.skalable.fr";
process.env.TOOL_COMMUNICATION_URL = "https://comm.skalable.fr";
process.env.TOOL_VITRINE_URL = "https://skalable.fr";

let failures = 0;

function check(label: string, actual: string, expected: string) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(
    `${ok ? "ok  " : "FAIL"}  ${label}\n        got ${JSON.stringify(actual)}` +
      (ok ? "" : `\n        want ${JSON.stringify(expected)}`),
  );
}

// --- allowed -----------------------------------------------------------------

check("same-site path", resolveReturnUrl("/compose"), "/compose");
check("same-site path with query", resolveReturnUrl("/a?b=c"), "/a?b=c");
check(
  "known tool origin",
  resolveReturnUrl("https://comm.skalable.fr/compose"),
  "https://comm.skalable.fr/compose",
);
check(
  "known tool origin, query preserved",
  resolveReturnUrl("https://clients.skalable.fr/x?y=1"),
  "https://clients.skalable.fr/x?y=1",
);

// --- refused -----------------------------------------------------------------

check("empty", resolveReturnUrl(""), "/");
check("undefined", resolveReturnUrl(undefined), "/");
check("protocol-relative", resolveReturnUrl("//evil.com"), "/");
check("unknown origin", resolveReturnUrl("https://evil.com/x"), "/");
check(
  "suffix lookalike",
  resolveReturnUrl("https://comm.skalable.fr.evil.com/x"),
  "/",
);
check(
  "credentials trick",
  resolveReturnUrl("https://comm.skalable.fr@evil.com/x"),
  "/",
);
// The registry says https, so http is a different origin and is refused --
// this is why the check compares origins and not hostnames.
check("scheme downgrade", resolveReturnUrl("http://comm.skalable.fr/x"), "/");
check("odd port", resolveReturnUrl("https://comm.skalable.fr:8443/x"), "/");
check("javascript:", resolveReturnUrl("javascript:alert(1)"), "/");
check("data:", resolveReturnUrl("data:text/html,<script>"), "/");
check("garbage", resolveReturnUrl("not a url"), "/");

// --- naming the destination --------------------------------------------------

check(
  "names the tool",
  toolForReturnUrl("https://comm.skalable.fr/x")?.name ?? "(none)",
  "Communication",
);
check(
  "names nothing for a stranger",
  toolForReturnUrl("https://evil.com")?.name ?? "(none)",
  "(none)",
);

// A tool with no configured URL must not lend its origin to anything.
process.env.TOOL_CLIENTS_URL = "";
check(
  "unconfigured tool is not an allowed origin",
  resolveReturnUrl("https://clients.skalable.fr/x"),
  "/",
);

console.log(failures === 0 ? "\nall passed" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
