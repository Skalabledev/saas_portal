// The session token is a published contract, not an internal detail.
//
//   npx tsx scripts/test-session-format.ts
//
// Communication and the Client manager each carry their own verifier for this
// format, in their own repositories, because there is no package shared between
// the three. That means a change here does NOT fail their tests -- it fails
// silently, in production, as "signing in at the portal stopped letting me into
// anything". This file is the guard that lives on the side that can break it.
//
// If a change to lib/auth.ts makes this fail, that is the signal to update the
// verifiers in the other two repositories and roll all three together.

import { createSessionToken, verifySessionToken } from "../lib/auth";

const SECRET = "golden-vector-secret-for-format-contract-test";

// Minted with the secret above, expiring in 2100. Any change to the payload
// shape, the encoding, the separator or the MAC makes this stop verifying.
const GOLDEN =
  "eyJ1c2VyIjoiaHVnbyIsImV4cCI6NDEwMzA0OTYwMH0.udsHoX87u1vx-LeWcgjCXx8PW7g0o96jazbxk55OZBw";

process.env.AUTH_SECRET = SECRET;

let failures = 0;
const check = (label: string, ok: boolean) => {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
};

// --- the contract ------------------------------------------------------------

const golden = verifySessionToken(GOLDEN);
check("the golden token still verifies", golden !== null);
check("...and still carries its user", golden?.user === "hugo");

const [body, mac, ...rest] = GOLDEN.split(".");
check("shape is exactly two dot-separated segments", rest.length === 0);
check("both segments are base64url", /^[A-Za-z0-9_-]+$/.test(body) && /^[A-Za-z0-9_-]+$/.test(mac));

const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
check("payload is JSON with `user`", typeof payload.user === "string");
check("payload is JSON with numeric `exp` in seconds", typeof payload.exp === "number");

// --- round trip and rejections -----------------------------------------------

const fresh = createSessionToken({ user: "hugo", tools: ["comm"], admin: false });
check("a freshly minted token verifies", verifySessionToken(fresh)?.user === "hugo");

// --- grants ------------------------------------------------------------------
// The tools read `tools` and enforce it. Two properties matter as much as the
// signature: that new tokens carry it, and that OLD ones without it still
// verify -- the tools treat an absent claim as "no opinion, allow", which is
// the only reason the three apps can be deployed in any order.

const withGrants = verifySessionToken(fresh);
check("a new token carries its tool grants", JSON.stringify(withGrants?.tools) === '["comm"]');
check("a new token carries the admin flag", withGrants?.admin === false);
check("the legacy golden token still verifies", golden !== null);
check(
  "...and has no `tools` claim, which tools must read as allow",
  golden !== null && golden.tools === undefined,
);
check("rejects a tampered payload", verifySessionToken(`${body}x.${mac}`) === null);
check("rejects a tampered signature", verifySessionToken(`${body}.${mac}x`) === null);
check("rejects a missing signature", verifySessionToken(body) === null);
check("rejects garbage", verifySessionToken("nonsense") === null);
check("rejects undefined", verifySessionToken(undefined) === null);

process.env.AUTH_SECRET = "a-completely-different-secret-of-sufficient-length";
check("rejects the golden token under another secret", verifySessionToken(GOLDEN) === null);

console.log(failures === 0 ? "\nall passed" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
