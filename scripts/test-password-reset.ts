// The parts of password recovery that decide whether a link can be forged or
// guessed, pinned.
//
//   npx tsx scripts/test-password-reset.ts
//
// The database legs (mint, look up, burn) are three Prisma calls and are not
// exercised here. What can quietly go wrong is the token itself -- its size,
// that only a hash of it is stored, that a malformed one is refused before it
// reaches the database -- and the configuration gate that decides whether the
// login page offers recovery at all. The mail transport is one nodemailer call
// and is not mocked.

import {
  RESET_TOKEN_TTL_SECONDS,
  hashResetToken,
  looksLikeResetToken,
  newResetToken,
  passwordRecoveryEnabled,
  resetEmail,
  resetLink,
} from "../lib/password-reset";
import { hashPassword } from "../lib/auth";
import { authenticate, identifierLookup } from "../lib/users";

let failures = 0;
const check = (label: string, ok: boolean) => {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
};

// --- the token ----------------------------------------------------------------

const token = newResetToken();
check("token is 43 base64url chars (32 random bytes)", looksLikeResetToken(token));
check("two tokens differ", newResetToken() !== token);
check(
  "hash is hex SHA-256, and deterministic",
  /^[0-9a-f]{64}$/.test(hashResetToken(token)) &&
    hashResetToken(token) === hashResetToken(token),
);
check("hash is not the token", hashResetToken(token) !== token);

check("empty is not a token", !looksLikeResetToken(""));
check("too short is not a token", !looksLikeResetToken(token.slice(1)));
check("too long is not a token", !looksLikeResetToken(token + "A"));
check("padding or plain base64 chars are refused", !looksLikeResetToken(token.slice(0, 42) + "="));
check("a hash pasted as a token is refused", !looksLikeResetToken(hashResetToken(token)));

check("TTL is an hour", RESET_TOKEN_TTL_SECONDS === 3600);

// --- the link -----------------------------------------------------------------

check(
  "link is built on the given base, with the token as a query param",
  resetLink(token, "https://saas.skalable.fr") ===
    `https://saas.skalable.fr/reset-password?token=${token}`,
);
check(
  "a base with a path still lands on /reset-password",
  resetLink(token, "https://saas.skalable.fr/somewhere/") ===
    `https://saas.skalable.fr/reset-password?token=${token}`,
);
check("no base => no link", resetLink(token, undefined) === null);
check("blank base => no link", resetLink(token, "  ") === null);
check("unparseable base => no link", resetLink(token, "not a url") === null);

const mail = resetEmail({ username: "hugo", link: "https://saas.skalable.fr/reset-password?token=x" });
check("email names the account", mail.text.includes('"hugo"'));
check("email carries the link", mail.text.includes("https://saas.skalable.fr/reset-password?token=x"));
check("email says how long it lasts", mail.text.includes("60 minutes"));

// --- the lookup (shared with the login form) ----------------------------------

check(
  "an address is looked up by email, lowercased and trimmed",
  JSON.stringify(identifierLookup("  Hugo@Skalable.FR ")) ===
    JSON.stringify({ email: "hugo@skalable.fr" }),
);
check(
  "anything else is looked up by username, lowercased and trimmed",
  JSON.stringify(identifierLookup(" Hugo ")) === JSON.stringify({ username: "hugo" }),
);
check("blank => nothing to look up", identifierLookup("   ") === null);
check("absurdly long => nothing to look up", identifierLookup("a".repeat(300)) === null);

// --- the break-glass admin signs in by email too -------------------------------
// The one authenticate() path with no database behind it. A row-backed user
// is one findUnique on whichever column identifierLookup picked.

// (a function, not top-level await: tsx compiles these scripts as CommonJS)
async function envAdminChecks() {
  const env = process.env;
  env.AUTH_USERNAME = "Root";
  env.AUTH_PASSWORD_HASH = hashPassword("correct horse battery");
  env.AUTH_EMAIL = "Root@Skalable.fr";

  const byName = await authenticate("root", "correct horse battery");
  check("env admin by username", byName?.username === "root" && byName.source === "env");
  const byEmail = await authenticate(" ROOT@skalable.fr ", "correct horse battery");
  check("env admin by AUTH_EMAIL, normalised", byEmail?.username === "root" && byEmail.source === "env");
  check(
    "env admin by email, wrong password => refused",
    (await authenticate("root@skalable.fr", "wrong horse battery")) === null,
  );
  check("blank identifier => refused", (await authenticate("   ", "correct horse battery")) === null);
}

// --- the configuration gate ---------------------------------------------------

const env = process.env;
env.MAIL_ADDRESS = "portal@skalable.fr";
env.MAIL_PASSWORD = "secret";
env.APP_BASE_URL = "https://saas.skalable.fr";
check("with mailbox and base URL => on", passwordRecoveryEnabled());

env.MAIL_PASSWORD = "";
check("blank mail password => off", !passwordRecoveryEnabled());
env.MAIL_PASSWORD = "secret";

env.MAIL_ADDRESS = "  ";
check("blank mail address => off", !passwordRecoveryEnabled());
env.MAIL_ADDRESS = "portal@skalable.fr";

delete env.APP_BASE_URL;
check("no APP_BASE_URL => off (the link could not be right)", !passwordRecoveryEnabled());

// --- verdict ------------------------------------------------------------------

envAdminChecks().then(() => {
  if (failures > 0) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("\nall checks passed");
});
