// The parts of "Sign in with Google" that decide who gets in, pinned.
//
//   npx tsx scripts/test-google-auth.ts
//
// The network legs (redirect to Google, code exchange) are not exercised here:
// they are a URL builder and one fetch. What can quietly go wrong is the claim
// validation -- and the email normalisation the user lookup relies on. An
// off-by-one there is "anyone with a Google account can open the client base",
// and it would not show up as a failing build. So this is the test that has to
// exist. The database lookup itself is one findUnique and is not mocked here.

import {
  authorizationUrl,
  codeChallenge,
  googleConfig,
  newHandshake,
  portalUrl,
  validateIdToken,
  type IdTokenClaims,
} from "../lib/google-auth";
import { emailProblem, normalizeEmail } from "../lib/users";

let failures = 0;
const check = (label: string, ok: boolean) => {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
};

// --- configuration gate ------------------------------------------------------

const env = process.env;
env.GOOGLE_CLIENT_ID = "id.apps.googleusercontent.com";
env.GOOGLE_CLIENT_SECRET = "secret";
env.APP_BASE_URL = "https://saas.skalable.fr";

const config = googleConfig();
check("with id, secret and base URL => on", config !== null);
check(
  "redirect_uri is built from APP_BASE_URL",
  config?.redirectUri === "https://saas.skalable.fr/auth/google/callback",
);

env.GOOGLE_CLIENT_SECRET = "";
check("blank secret => off", googleConfig() === null);
env.GOOGLE_CLIENT_SECRET = "secret";
delete env.APP_BASE_URL;
check("no APP_BASE_URL => off (redirect_uri could not be right)", googleConfig() === null);
env.APP_BASE_URL = "https://saas.skalable.fr";

check(
  "redirects are built on APP_BASE_URL, not the bind address",
  portalUrl("/login?error=x", "http://127.0.0.1:3002/auth/google/callback").toString() ===
    "https://saas.skalable.fr/login?error=x",
);
check(
  "an absolute return URL is kept as-is",
  portalUrl("https://clients.skalable.fr/x?sso=1", "http://127.0.0.1:3002/").toString() ===
    "https://clients.skalable.fr/x?sso=1",
);

// --- outbound URL ------------------------------------------------------------

const handshake = newHandshake("/go/clients");
const url = new URL(authorizationUrl(config!, handshake));
check("authorize URL is Google's", url.origin === "https://accounts.google.com");
check("carries the state", url.searchParams.get("state") === handshake.state);
check("uses PKCE S256", url.searchParams.get("code_challenge_method") === "S256");
check(
  "challenge is the SHA-256 of the verifier",
  url.searchParams.get("code_challenge") === codeChallenge(handshake.verifier),
);
check("verifier is RFC 7636 length", handshake.verifier.length >= 43 && handshake.verifier.length <= 128);
check("asks for the email scope only", url.searchParams.get("scope") === "openid email");
check("does not ask for offline access", url.searchParams.get("access_type") === null);
check("two handshakes differ", newHandshake("/").state !== handshake.state);

// --- ID token claims ---------------------------------------------------------

const CLIENT = "id.apps.googleusercontent.com";
const NOW = 1_800_000_000_000;
const good: IdTokenClaims = {
  iss: "https://accounts.google.com",
  aud: CLIENT,
  exp: NOW / 1000 + 60,
  email: "Hugo@Skalable.fr",
  email_verified: true,
  sub: "1",
};
const result = (claims: IdTokenClaims | null) => validateIdToken(claims, CLIENT, NOW);
const failure = (claims: IdTokenClaims | null) => {
  const r = result(claims);
  return "failure" in r ? r.failure : "accepted";
};

const ok = result(good);
check("a good token is accepted", "email" in ok);
check("...as the lowercased email", "email" in ok && ok.email === "hugo@skalable.fr");
check("legacy issuer without scheme is accepted", "email" in result({ ...good, iss: "accounts.google.com" }));

check("null claims => malformed", failure(null) === "malformed");
check("another issuer is refused", failure({ ...good, iss: "https://evil.example" }) === "issuer");
check("another audience is refused", failure({ ...good, aud: "someone-else" }) === "audience");
check("expired is refused", failure({ ...good, exp: NOW / 1000 - 1 }) === "expired");
check("missing exp is refused", failure({ ...good, exp: undefined }) === "expired");
check("unverified email is refused", failure({ ...good, email_verified: false }) === "unverified-email");
check("missing email_verified is refused", failure({ ...good, email_verified: undefined }) === "unverified-email");
check("missing email is refused", failure({ ...good, email: undefined }) === "unverified-email");

// --- the email a row is matched on -------------------------------------------

check("emails are matched lowercased and trimmed", normalizeEmail("  Hugo@Skalable.FR ") === "hugo@skalable.fr");
check(
  "the token's email and the row's email normalise the same way",
  "email" in ok && ok.email === normalizeEmail(good.email!),
);
check("an empty email is fine (password-only account)", emailProblem("") === null);
check("a plausible email is fine", emailProblem("hugo@skalable.fr") === null);
check("a truncated email is refused", emailProblem("hugo@") !== null);
check("a bare word is refused", emailProblem("hugo") !== null);

console.log(failures === 0 ? "\nall passed" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
